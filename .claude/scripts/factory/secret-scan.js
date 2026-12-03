#!/usr/bin/env node
/**
 * secret-scan.js — 에이전트 세션이 남긴 글에 비밀값으로 보이는 문자열이 있는지 검사한다. AI 가 아니라 정한 규칙이다
 *
 *   node .claude/scripts/factory/secret-scan.js dir <폴더> [--redact] [--report <파일>]
 *       폴더 안의 글 파일(.md, .json, .txt)을 검사한다. --redact 면 찾은 문자열을 [가림] 으로 바꿔 다시 쓴다.
 *       찾았으면 --report 파일에 { files: [{ file, rules }] } 를 쓴다. 종료 코드는 늘 0 이다(찾은 뒤의 처리는 슈퍼바이저가 한다)
 *
 * 외부 글(이슈, 댓글)을 읽은 세션은 속아서 환경 변수나 파일의 비밀값을 출력에 옮길 수 있다. 러너는 이 검사를 통과한 출력만
 * 이슈 댓글, 메신저, 실행 결과물로 내보낸다. 찾으면 아무것도 게시하지 않고 사람에게 알린다.
 * 규칙은 흔한 키 형식(GitHub 토큰, Anthropic 키, 클라우드 키, 개인 키, 메신저 웹훅, JWT)과 「비밀 이름 = 긴 값」 꼴이다.
 * 모든 비밀값을 잡지는 못한다. 세션에 비밀값을 주지 않는 것이 먼저다(issue-handle.yml 의 읽기 세션에는 GitHub 토큰이 없다).
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");

const RULES = [
  { id: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g },
  { id: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { id: "openai-key", re: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { id: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: "slack-token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { id: "messenger-webhook", re: /https:\/\/(?:hooks\.slack\.com\/services|(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks)\/[A-Za-z0-9/_-]{20,}/g },
  { id: "private-key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { id: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // 비밀 이름 뒤에 = 나 : 와 따옴표 없는 긴 값. 예: DB_PASSWORD=p4ssw0rd-long-value, "api_key": "abcd..."
  { id: "assigned-secret", re: /\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Za-z0-9_]*["']?\s*[:=]\s*["']?(?=[A-Za-z0-9/+_.-]{16,})(?=[^\s"']*\d)(?=[^\s"']*[A-Za-z])[A-Za-z0-9/+_.-]{16,}/gi },
];

const TEXT_EXT = new Set([".md", ".json", ".txt", ".jsonl", ".yml", ".yaml"]);

/** 글에서 찾은 규칙과 위치. 순수 함수라 시험한다 */
function scan(text) {
  const hits = [];
  for (const r of RULES) {
    for (const m of String(text).matchAll(r.re)) hits.push({ rule: r.id, index: m.index, length: m[0].length });
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** 찾은 문자열을 [가림] 으로 바꾼다. 순수 함수라 시험한다 */
function redact(text) {
  let out = String(text);
  for (const r of RULES) out = out.replace(r.re, `[가림:${r.id}]`);
  return out;
}

function walk(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...walk(p));
    else if (TEXT_EXT.has(path.extname(e.name).toLowerCase())) files.push(p);
  }
  return files;
}

/** 폴더를 검사한다. redactFiles 면 찾은 파일을 가려서 다시 쓴다 */
function scanDir(dir, { redactFiles = false, skip = [] } = {}) {
  const found = [];
  for (const f of walk(dir)) {
    if (skip.some((s) => path.resolve(f) === path.resolve(s))) continue;
    const text = fs.readFileSync(f, "utf-8");
    const hits = scan(text);
    if (!hits.length) continue;
    found.push({ file: path.relative(dir, f).replace(/\\/g, "/"), rules: [...new Set(hits.map((h) => h.rule))] });
    if (redactFiles) fs.writeFileSync(f, redact(text), "utf-8");
  }
  return found;
}

module.exports = { RULES, scan, redact, scanDir };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const get = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv[0] !== "dir" || !argv[1]) {
    console.error("사용법: secret-scan.js dir <폴더> [--redact] [--report <파일>]");
    process.exit(2);
  }
  const report = get("--report");
  const found = scanDir(argv[1], { redactFiles: argv.includes("--redact"), skip: report ? [report] : [] });
  if (found.length) {
    console.error(`::warning::비밀값으로 보이는 문자열: ${found.map((f) => `${f.file}(${f.rules.join(", ")})`).join(", ")}`);
    if (report) {
      fs.mkdirSync(path.dirname(report), { recursive: true });
      fs.writeFileSync(report, JSON.stringify({ files: found }, null, 2), "utf-8");
    }
  } else {
    console.error("비밀값으로 보이는 문자열 없음");
  }
}

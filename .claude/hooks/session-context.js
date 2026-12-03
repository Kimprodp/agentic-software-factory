#!/usr/bin/env node
/**
 * session-context.js — SessionStart 훅. 진행 중인 작업의 상태를 세션 맥락에 주입한다
 *
 * 커맨드는 진행 상태를 `.draft/` 의 progress 파일에 기록한다. 새 세션을 시작하거나 대화가 압축되면 AI 는
 * 어느 커맨드의 어느 단계를 진행하던 중인지 알지 못하므로, 세션 시작(startup, resume, clear)과 압축 직후(compact)에
 * progress 파일을 읽어 현재 단계, 사람의 결정, 진행 중 합의를 요약해 전달한다. 요약은 진입점일 뿐이며,
 * 이어서 진행하기 전에 AI 가 progress 파일 원문을 읽는다.
 *
 * 지난 릴리스의 보관 폴더(`.draft/plan.<timestamp>/` 등)와 백업은 읽지 않는다. progress 파일이 없으면 아무것도 출력하지 않는다.
 *
 * 입력: Claude Code 의 SessionStart 훅 JSON(stdin). source 로 시작과 압축을 구분한다.
 * 출력: hookSpecificOutput.additionalContext
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const MAX_DEPTH = 3;
const MAX_AGREEMENTS = 15;
const MAX_CHARS = 6000;

function root() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** .draft/ 아래 progress 파일 목록. 보관 폴더(이름에 점과 숫자가 이어지는 폴더)와 backup 폴더는 제외 */
function findProgressFiles(dir = root()) {
  const base = path.join(dir, ".draft");
  const out = [];
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !/\.\d/.test(e.name) && !/backup/i.test(e.name)) walk(p, depth + 1);
      } else if (/progress[^/]*\.md$/i.test(e.name)) {
        out.push(p);
      }
    }
  };
  walk(base, 1);
  return out.sort();
}

/** 제목이 heading 인 절의 본문 줄. 다음 같은 수준 이상의 제목에서 끝난다 */
function section(lines, heading) {
  const i = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, "").trim().startsWith(heading));
  if (i < 0) return [];
  const body = [];
  for (const l of lines.slice(i + 1)) {
    if (/^#{1,2}\s/.test(l)) break;
    if (l.trim()) body.push(l.trim());
  }
  return body;
}

/** progress 파일 하나의 요약. 순수 함수 */
function summarize(text, rel) {
  const lines = String(text || "").split(/\r?\n/);
  const title = (lines.find((l) => /^#\s/.test(l)) || rel).replace(/^#\s+/, "").trim();
  const steps = lines.filter((l) => /^\s*-\s*\[[ xX]\]/.test(l));
  const done = steps.filter((l) => /\[[xX]\]/.test(l)).length;
  const current = lines.find((l) => /^\s*-\s*\[ \].*⏳/.test(l)) || steps.find((l) => /\[ \]/.test(l));
  const decisions = section(lines, "사람의 결정").filter((l) => /:\s*\S/.test(l.replace(/^-\s*/, "").replace(/<[^>]*>/g, "")));
  const agreements = section(lines, "진행 중 합의").filter((l) => !/^-?\s*<.*>$/.test(l));
  if (steps.length && done === steps.length && !agreements.length) return null;
  const out = [`### ${title} (\`${rel}\`)`];
  if (steps.length) out.push(`- 진행: ${done}/${steps.length} 단계 완료${current ? `, 현재 단계: ${current.replace(/^\s*-\s*\[ \]\s*/, "").replace(/⏳/g, "").trim()}` : ""}`);
  if (decisions.length) out.push("- 사람의 결정:", ...decisions.map((l) => `  ${l.startsWith("-") ? l : `- ${l}`}`));
  if (agreements.length) {
    const shown = agreements.slice(-MAX_AGREEMENTS);
    out.push(`- 진행 중 합의${agreements.length > shown.length ? `(최근 ${shown.length}건, 전체는 파일 참조)` : ""}:`, ...shown.map((l) => `  ${l.startsWith("-") ? l : `- ${l}`}`));
  }
  return out.join("\n");
}

function branch(dir = root()) {
  const r = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf-8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

/** 주입할 맥락 문자열. 진행 중인 작업이 없으면 빈 문자열 */
function buildContext(dir = root(), source = "startup") {
  const parts = [];
  for (const f of findProgressFiles(dir)) {
    let text;
    try { text = fs.readFileSync(f, "utf-8"); } catch { continue; }
    const s = summarize(text, path.relative(dir, f).replace(/\\/g, "/"));
    if (s) parts.push(s);
  }
  if (!parts.length) return "";
  const b = branch(dir);
  const head = [
    `## 진행 중인 팩토리 작업 (${source === "compact" ? "대화 압축 직후" : "세션 시작"} 자동 요약)`,
    b ? `- 현재 브랜치: ${b}` : null,
    "- 이어서 진행하기 전에 해당 progress 파일과 진행 중인 초안을 읽는다. 아래 요약은 진입점이다.",
    source === "compact"
      ? "- 압축 전 대화에서 사람과 합의했으나 progress 파일의 「진행 중 합의」에 기록하지 않은 내용이 있으면, 추측하지 않고 사람에게 확인한 뒤 기록한다."
      : null,
  ].filter(Boolean);
  let ctx = [head.join("\n"), ...parts].join("\n\n");
  if (ctx.length > MAX_CHARS) ctx = ctx.slice(0, MAX_CHARS) + "\n…(이하 생략. progress 파일 원문 참조)";
  return ctx;
}

function main() {
  let input = "";
  try { input = fs.readFileSync(0, "utf-8"); } catch { /* 입력 없음 */ }
  let source = "startup";
  try { source = JSON.parse(input || "{}").source || source; } catch { /* 기본값 */ }
  const ctx = buildContext(root(), source);
  if (!ctx) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: ctx } }));
}

if (require.main === module) {
  try { main(); } catch { /* 훅 실패가 세션 시작을 차단하지 않게 한다 */ }
}

module.exports = { findProgressFiles, summarize, buildContext };

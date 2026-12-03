#!/usr/bin/env node
/**
 * post-edit.js — PostToolUse Hook (Edit / Write / MultiEdit / NotebookEdit)
 *
 * 파일을 고친 직후 프로젝트가 정한 검사를 돌린다.
 *   1. 민감 파일(.env, 비밀 키 등)을 고쳤으면 알린다
 *   2. .factory/edit-checks.json 에 등록된 검사 가운데 고친 파일에 맞는 것을 돌린다
 *      - fix: true  → 포매터처럼 파일을 고쳐 주는 명령. 실패해도 알리기만 한다
 *      - fix: false → 린터처럼 검사만 하는 명령. 실패하면 출력을 Claude 에게 돌려준다(exit 2)
 *
 * .factory/edit-checks.json 이 없으면 민감 파일 알림만 하고 끝난다.
 *
 *   {
 *     "checks": [
 *       { "match": "**\/*.py", "run": "ruff format {file}", "fix": true },
 *       { "match": "src/**\/*.ts", "run": "npx eslint {file}", "fix": false }
 *     ]
 *   }
 *
 *   match   : 프로젝트 루트 기준 경로 패턴. ** 는 여러 단계 폴더, * 는 한 단계 안의 글자
 *   run     : 실행할 명령. {file} 은 고친 파일 경로(루트 기준)로 바뀐다
 *   fix     : true 면 고쳐 주는 명령, false 면 검사만 하는 명령 (기본 false)
 *   timeout : 초. 기본 30
 *
 * 규칙: 외부 의존성 없음. 훅 자체가 실패해도 작업을 막지 않는다(exit 0).
 */

const fs = require("fs");
const path = require("path");
const { execSync, spawnSync } = require("child_process");

/**
 * 검사 명령을 돌릴 셸. Windows 에서는 Git Bash 를 쓴다. 팩토리 문서와 설정의 명령이 bash 기준이라
 * cmd.exe 로 돌리면 `.venv/Scripts/python` 같은 슬래시 경로가 깨진다. Git Bash 를 못 찾으면 기본 셸(cmd.exe)을 쓴다.
 * WSL 의 bash(System32 의 bash.exe)는 쓰지 않는다. 다른 환경이라 프로젝트 경로와 도구가 다르다
 */
function shellFor(platform = process.platform, exists = fs.existsSync) {
  if (platform !== "win32") return true;
  const candidates = [process.env.FACTORY_BASH];
  try {
    const exec = spawnSync("git", ["--exec-path"], { encoding: "utf-8", timeout: 5000 }).stdout.trim();
    if (exec) candidates.push(path.join(exec, "..", "..", "..", "bin", "bash.exe"));
  } catch {
    // git 이 없으면 아래 기본 위치를 본다
  }
  candidates.push("C:/Program Files/Git/bin/bash.exe", "C:/Program Files (x86)/Git/bin/bash.exe");
  return candidates.find((c) => c && exists(c)) || true;
}

function readPayload() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf-8") || "{}");
  } catch {
    return null;
  }
}

function toRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // "**/" 는 0 단계 이상의 폴더
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") {
      re += "[^/]*";
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp("^" + re + "$");
}

/** 수정한 줄 번호 집합. Edit, MultiEdit 는 새 문자열이 놓인 줄, Write 는 전체(null). 순수 함수 */
function changedLines(text, tool, input) {
  if (tool !== "Edit" && tool !== "MultiEdit") return null;
  const news = tool === "Edit" ? [input.new_string] : (input.edits || []).map((e) => e.new_string);
  const lines = new Set();
  for (const n of news) {
    if (!n) continue;
    let from = 0;
    let i;
    while ((i = text.indexOf(n, from)) >= 0) {
      const start = text.slice(0, i).split("\n").length;
      const count = n.split("\n").length;
      for (let k = 0; k < count; k++) lines.add(start + k);
      from = i + n.length;
    }
  }
  return lines;
}

/** 제품 문서의 문체 위반 문장. 이번에 수정한 줄만 본다. 없으면 null */
function docStyle(root, rel, tool, input) {
  if (!/^(docs\/.+|AGENTS|CLAUDE)\.md$/i.test(rel)) return null;
  let check;
  try {
    ({ check } = require(path.join(root, ".claude", "scripts", "factory", "doc-style.js")));
  } catch {
    return null;
  }
  const text = fs.readFileSync(path.join(root, rel), "utf-8").replace(/\r\n/g, "\n");
  const only = changedLines(text, tool, input || {});
  const v = check(text, { product: true }).filter((x) => !only || only.has(x.line));
  if (!v.length) return null;
  const lines = v.slice(0, 30).map((x) => `${rel}:${x.line}: 「${x.text}」 → ${x.fix}`);
  if (v.length > 30) lines.push(`… 외 ${v.length - 30}건`);
  return `문체 검사(.claude/rules/document-standards.md) 위반 ${v.length}건. 문장을 공식 문서체로 고친다\n${lines.join("\n")}`;
}

function main() {
  const payload = readPayload();
  if (!payload) return 0;

  const tool = payload.tool_name;
  if (!["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) return 0;

  const input = payload.tool_input || {};
  const abs = input.file_path || input.notebook_path;
  if (!abs) return 0;

  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const rel = path.relative(root, path.resolve(root, abs)).split(path.sep).join("/");
  if (rel.startsWith("..")) return 0;

  // 1. 민감 파일 알림
  const SENSITIVE = [/(^|\/)\.env(\..+)?$/, /credentials?\.json$/, /secret/i, /private[._-]?key/i];
  if (SENSITIVE.some((p) => p.test(rel))) {
    console.log(`⚠️  민감 파일 수정: ${rel} — .gitignore 와 커밋 대상을 확인하세요`);
  }

  // 1-1. 분리 저장소 구성의 워크플로 원본(.factory/workflows/)을 고치면 .github/workflows/ 의 호출 파일과 재사용 워크플로를 다시 생성한다
  if (/^\.factory\/workflows\/[^/]+\.ya?ml$/.test(rel)) {
    try {
      const done = require(path.join(root, ".claude", "scripts", "factory", "workflow-split.js")).syncAll(root, rel);
      if (done.length) process.stdout.write(`워크플로 생성: ${done.join(", ")}\n`);
    } catch (e) {
      process.stderr.write(`워크플로 생성 실패 — ${rel}: ${e.message}\n`);
      return 2;
    }
  }

  // 2. 문서 문체 검사. 제품 문서(docs/ 의 Markdown, AGENTS.md, CLAUDE.md)를 고치면 문서 작성 기준의 위반을 돌려준다
  const styleFailure = docStyle(root, rel, tool, input);

  // 3. 등록된 검사
  const file = path.join(root, ".factory", "edit-checks.json");
  if (!fs.existsSync(file)) {
    if (styleFailure) {
      process.stderr.write(`편집 후 검사 실패 — ${rel}\n\n${styleFailure}\n`);
      return 2;
    }
    return 0;
  }
  let checks = [];
  try {
    checks = JSON.parse(fs.readFileSync(file, "utf-8")).checks || [];
  } catch (err) {
    console.log(`⚠️  .factory/edit-checks.json 을 읽지 못했습니다: ${err.message}`);
    return 0;
  }

  const failures = styleFailure ? [styleFailure] : [];
  const shell = shellFor();
  for (const c of checks) {
    if (!c || !c.match || !c.run) continue;
    if (!toRegex(c.match).test(rel)) continue;
    const cmd = c.run.split("{file}").join(`"${rel}"`);
    try {
      execSync(cmd, { cwd: root, stdio: "pipe", shell, timeout: (c.timeout || 30) * 1000 });
    } catch (err) {
      const out = `${err.stdout || ""}${err.stderr || ""}`.trim().split("\n").slice(-30).join("\n");
      if (c.fix) {
        console.log(`⚠️  ${cmd} 실패(고치기 명령이라 막지 않음)\n${out}`);
      } else {
        failures.push(`$ ${cmd}\n${out || err.message}`);
      }
    }
  }

  if (failures.length) {
    process.stderr.write(`편집 후 검사 실패 — ${rel}\n\n${failures.join("\n\n")}\n`);
    return 2;
  }
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch {
    process.exit(0);
  }
}

module.exports = { shellFor, changedLines };

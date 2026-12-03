#!/usr/bin/env node
/**
 * repo-layout-guard.js — PreToolUse Hook (Bash). 분리 저장소 구성에서만 동작한다
 *
 * 분리 저장소 구성(.factory/config.yaml 의 repo.layout: split)에서는 작업 폴더 하나를 제품 저장소와 작업 저장소가 경로로 나눠 관리한다.
 * 에이전트가 git 의 커밋, 스테이징, 브랜치 생성과 전환, 푸시, merge 를 직접 실행하면 제품 저장소에만 반영되어 두 저장소의 브랜치와 문서가 어긋난다.
 * 이 훅은 그런 명령을 실행 전에 차단하고 repo-layout.js 의 같은 동작을 안내한다.
 *
 * 차단하지 않는 것: 조회 명령(status, log, diff, show, fetch 등), repo-layout.js 실행, --git-dir 을 지정한 명령, 단일 저장소 구성.
 * 규칙: 외부 의존성 없음. 훅 자체가 실패하면 막지 않는다(exit 0).
 */

const fs = require("fs");
const path = require("path");

const BLOCK = [
  { re: /^git\s+(?:-C\s+\S+\s+)?commit\b/, use: 'repo-layout.js commit -m "<메시지>" [-- <경로>...]' },
  { re: /^git\s+(?:-C\s+\S+\s+)?add\b/, use: "repo-layout.js add <경로>..." },
  { re: /^git\s+(?:-C\s+\S+\s+)?push\b/, use: "repo-layout.js push [-u]" },
  { re: /^git\s+(?:-C\s+\S+\s+)?(?:switch\s+-c|checkout\s+-b)\b/, use: "repo-layout.js branch <이름>" },
  { re: /^git\s+(?:-C\s+\S+\s+)?(?:switch|checkout)\s+(?!-)[^\s.][^\s]*\s*$/, use: "repo-layout.js switch <이름>" },
  { re: /^git\s+(?:-C\s+\S+\s+)?merge\b/, use: "repo-layout.js sync(슬라이스 브랜치 합치기) 또는 repo-layout.js work merge ..." },
];

/** 명령에서 막을 조각과 대체 명령. 없으면 null. 순수 함수 */
function blocked(command) {
  if (/repo-layout\.js/.test(command) || /--git-dir\b/.test(command)) return null;
  const parts = String(command).split(/&&|\|\||;|\n|\|/).map((s) => s.trim().replace(/^\(+/, "")).filter(Boolean);
  for (const p of parts) {
    const hit = BLOCK.find((b) => b.re.test(p));
    if (hit) return { part: p, use: hit.use };
  }
  return null;
}

function layout(root) {
  try {
    const text = fs.readFileSync(path.join(root, ".factory", "config.yaml"), "utf-8");
    const cfg = require(path.join(root, ".claude", "scripts", "factory", "yaml-lite")).parse(text) || {};
    return (cfg.repo || {}).layout === "split" ? "split" : "single";
  } catch {
    return "single";
  }
}

function main() {
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, "utf-8"));
  } catch {
    return 0;
  }
  if (!payload || payload.tool_name !== "Bash") return 0;
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  if (layout(root) !== "split") return 0;
  const b = blocked((payload.tool_input || {}).command || "");
  if (!b) return 0;
  process.stderr.write(
    `분리 저장소 구성이다. 「${b.part}」 는 제품 저장소에만 반영되어 작업 저장소(팩토리 파일과 문서)와 어긋난다.\n` +
      `대신 node .claude/scripts/factory/repo-layout.js 의 같은 동작을 사용한다: node .claude/scripts/factory/${b.use}\n` +
      "작업 저장소에만 git 명령을 실행하려면 node .claude/scripts/factory/repo-layout.js work <git 인자>"
  );
  return 2;
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch {
    process.exit(0);
  }
}

module.exports = { blocked };

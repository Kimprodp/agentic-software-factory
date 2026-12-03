#!/usr/bin/env node
/**
 * claude-code.js — 운영 러너에 설치하는 Claude Code CLI 의 버전. 버전은 이 파일 한 곳에서 정한다
 *
 *   node .claude/scripts/factory/claude-code.js install   # 정한 버전을 npm 으로 전역 설치한다
 *   node .claude/scripts/factory/claude-code.js version   # 설치할 버전을 출력한다
 *
 * 그때그때 최신 버전을 설치하지 않는다. 패키지의 새 버전이 오염되면 토큰을 가진 운영 세션이 그 코드를 그대로 실행하기 때문이다.
 * 버전을 올리는 방법은 두 가지다.
 *   - 팩토리 새 판: 팩토리가 시험한 버전을 아래 DEFAULT_VERSION 에 적어 내보낸다
 *   - 저장소 변수 CLAUDE_CODE_VERSION: 팩토리 새 판을 기다리지 않고 이 저장소에서만 올리거나 내린다. 정확한 버전(예: 2.1.317)만 받는다
 *
 * 규칙: 외부 의존성 없음.
 */

const { spawnSync } = require("child_process");

const DEFAULT_VERSION = "2.1.317";

/** 설치할 버전. 저장소 변수가 있으면 그 값. 정확한 버전이 아니면 예외 */
function resolveVersion(override = process.env.CLAUDE_CODE_VERSION) {
  const v = (override || "").trim() || DEFAULT_VERSION;
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`CLAUDE_CODE_VERSION 은 정확한 버전(예: ${DEFAULT_VERSION})이어야 한다: ${v}`);
  return v;
}

function main(argv) {
  const cmd = argv[0];
  const version = resolveVersion();
  if (cmd === "version") {
    console.log(version);
    return 0;
  }
  if (cmd === "install") {
    const r = spawnSync("npm", ["install", "-g", `@anthropic-ai/claude-code@${version}`], { stdio: "inherit", shell: process.platform === "win32" });
    if (r.status !== 0) return r.status || 1;
    console.log(`Claude Code ${version} 설치`);
    return 0;
  }
  console.error("사용법: claude-code.js install | version");
  return 2;
}

module.exports = { DEFAULT_VERSION, resolveVersion };

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

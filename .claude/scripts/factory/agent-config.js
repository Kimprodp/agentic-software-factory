/**
 * agent-config.js — 에이전트 설정 파일의 경로 목록. 세션이 읽고 실행하는 설정이라 공급망 공격의 표적이 된다
 *
 *   Claude Code 설정(.claude/settings*.json), 훅(.claude/hooks/), MCP 서버 설정(.mcp.json),
 *   에이전트 지침(CLAUDE.md, AGENTS.md), 편집기 설정(.vscode/, .cursor/)
 *
 * 쓰는 곳
 *   - 훅 protect-config.js: 세션 중 편집을 사람 확인으로 돌리고, 무인 실행에서는 차단한다
 *   - review-checks.js supply: PR 이 이 경로를 바꾸면 보고하고 자동 merge 보류 신호를 낸다
 *
 * 설계 초안(.draft/)은 대상이 아니다. 설계 확정 때 프로젝트 루트로 옮기는 단계가 대상이 된다.
 * 사용자 홈의 Claude Code 설정(~/.claude/settings*.json, ~/.claude/hooks/, ~/.claude/CLAUDE.md, ~/.claude.json)도 같은 이유로 대상이다.
 *
 * 규칙: 외부 의존성 없음.
 */

const PROJECT = [
  { re: /^\.claude\/settings[^/]*\.json$/i, kind: "Claude Code 설정" },
  { re: /^\.claude\/hooks\//i, kind: "훅" },
  { re: /(^|\/)\.mcp\.json$/i, kind: "MCP 서버 설정" },
  { re: /(^|\/)CLAUDE\.md$/i, kind: "에이전트 지침" },
  { re: /(^|\/)AGENTS\.md$/i, kind: "에이전트 지침" },
  { re: /^\.vscode\//i, kind: "편집기 설정" },
  { re: /^\.cursor\//i, kind: "편집기 설정" },
];

const HOME = [
  { re: /^\.claude\/settings[^/]*\.json$/i, kind: "사용자 Claude Code 설정" },
  { re: /^\.claude\/hooks\//i, kind: "사용자 훅" },
  { re: /^\.claude\/CLAUDE\.md$/i, kind: "사용자 에이전트 지침" },
  { re: /^\.claude\.json$/i, kind: "사용자 MCP 서버 설정" },
];

const DRAFT = /^\.draft\//i;

/** 프로젝트 기준 경로(/ 구분)가 에이전트 설정 파일이면 종류, 아니면 null. 순수 함수 */
function agentConfigKind(rel) {
  const p = String(rel || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("../") || DRAFT.test(p)) return null;
  const hit = PROJECT.find((x) => x.re.test(p));
  return hit ? hit.kind : null;
}

/** 사용자 홈 기준 경로가 사용자 Claude Code 설정이면 종류, 아니면 null. 순수 함수 */
function homeConfigKind(relHome) {
  const p = String(relHome || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("../")) return null;
  const hit = HOME.find((x) => x.re.test(p));
  return hit ? hit.kind : null;
}

module.exports = { agentConfigKind, homeConfigKind, PROJECT, HOME };

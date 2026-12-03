#!/usr/bin/env node
/**
 * unattended-guard.js — PreToolUse Hook (Bash). 무인 실행(/factory-run)에서만 돈다
 *
 * 무인 세션은 허용 목록에 있는 명령만 돈다. 여러 명령을 &&, ;, |, 반복문으로 묶으면 하나만 허용 밖이어도
 * Claude Code 가 묶은 명령 전체를 "승인이 필요하다" 며 거절하고, 에이전트는 무엇이 문제인지 모른 채 다시 시도한다.
 * 이 훅은 묶은 명령에서 허용 목록 밖의 조각을 찾아 실행 전에 막고, 그 조각과 고칠 방법을 알려 준다.
 *
 * 실행기(run.js)가 FACTORY_UNATTENDED=1 과 FACTORY_ALLOW(허용 목록 JSON)를 넘긴다. 없으면 아무것도 하지 않는다.
 * 명령 하나짜리는 보지 않는다. 그 거절은 Claude Code 가 그대로 한다.
 *
 * 규칙: 외부 의존성 없음. 훅 자체가 실패하면 막지 않는다(exit 0).
 */

const fs = require("fs");

/** 명령을 &&, ||, ;, |, 줄바꿈으로 나눈다. 따옴표 안과 heredoc 본문은 나누지 않는다 */
function splitSegments(command) {
  const cmd = String(command).replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, " ");
  const out = [];
  let cur = "";
  let q = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      cur += c;
      if (c === q) q = null;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      cur += c;
      continue;
    }
    if (c === ";" || c === "\n" || c === "|" || (c === "&" && cmd[i + 1] === "&")) {
      out.push(cur);
      cur = "";
      if ((c === "|" && cmd[i + 1] === "|") || c === "&") i++;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** "Bash(x:*)", "Bash(x*)", "Bash(x)" 규칙이 명령 조각과 맞는가 */
function ruleMatches(rule, seg) {
  const m = /^Bash\((.*)\)$/.exec(rule);
  if (!m) return false;
  const body = m[1];
  if (body.endsWith(":*")) {
    const p = body.slice(0, -2);
    return seg === p || seg.startsWith(p + " ");
  }
  if (body.endsWith("*")) return seg.startsWith(body.slice(0, -1));
  return seg === body;
}

/** 묶은 명령에서 허용 목록 밖의 조각들. 묶지 않았거나 모두 허용이면 빈 목록 */
function disallowedSegments(command, allow) {
  const segs = splitSegments(command);
  if (segs.length < 2) return [];
  const rules = allow.filter((r) => r.startsWith("Bash("));
  return segs.filter((s) => {
    if (/^cd(\s|$)/.test(s)) return false; // 프로젝트 안의 cd 는 Claude Code 가 따로 판단한다
    const words = s.replace(/^(\w+=\S*\s+)+/, ""); // 앞의 환경 변수 지정은 빼고 본다
    return !rules.some((r) => ruleMatches(r, words));
  });
}

function main() {
  if (process.env.FACTORY_UNATTENDED !== "1") return 0;
  let payload;
  let allow;
  try {
    payload = JSON.parse(fs.readFileSync(0, "utf-8") || "{}");
    allow = JSON.parse(process.env.FACTORY_ALLOW || "[]");
  } catch {
    return 0;
  }
  if (payload.tool_name !== "Bash") return 0;
  const bad = disallowedSegments(String((payload.tool_input || {}).command || ""), allow);
  if (!bad.length) return 0;
  const loop = bad.some((s) => /^(for|while|until|do|done)\b/.test(s));
  process.stderr.write(
    `무인 실행에서는 묶은 명령 가운데 하나만 허용 목록 밖이어도 전체가 거절된다. 허용 목록 밖: ${bad.slice(0, 3).map((s) => "`" + s.slice(0, 120) + "`").join(", ")}. ` +
      `명령을 하나씩 따로 부른다. ${loop ? "셸 반복문 대신 명령을 하나씩 부르거나, 파일 읽기는 Read, Grep, Glob 도구로 한다. " : ""}` +
      `허용 목록 밖 명령이 꼭 필요하면 쓰지 않고, 필요한 이유를 마지막 응답에 적는다(사람이 run.allow 에 더한다).\n`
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

module.exports = { splitSegments, ruleMatches, disallowedSegments };

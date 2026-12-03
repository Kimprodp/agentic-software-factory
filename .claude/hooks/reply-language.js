#!/usr/bin/env node
/**
 * reply-language.js — Stop 훅. 세션의 마지막 응답이 한국어인지 확인한다
 *
 * 공통 작업 규칙의 언어 규칙(사람에게 하는 말은 한국어)을 강제한다. 긴 세션에서 코드, 시험 이름, 영어 자료가 쌓이면
 * 응답이 영어로 넘어가는 일이 있다. 마지막 응답에서 코드 블록, 인라인 코드, 주소를 뺀 본문의 글자를 세어
 * 한글 비율이 기준보다 낮으면 응답을 한 번 되돌려 한국어로 다시 쓰게 한다.
 *
 * 도구와 기능 이름, 식별자, 업계 표준 용어처럼 원어로 쓰는 말은 허용한다. 그래서 기준은 낮게 두고(한글 15%),
 * 본문이 짧으면(라틴 문자와 한글 합계 200자 미만) 검사하지 않는다. 같은 응답에서 두 번 막지 않는다(stop_hook_active).
 *
 * 입력: Claude Code 의 Stop 훅 JSON(stdin). transcript_path 의 마지막 assistant 메시지를 읽는다.
 */

const fs = require("fs");

const MIN_LETTERS = 200;
const MIN_HANGUL_RATIO = 0.15;

/** 본문에서 코드와 주소를 뺀 뒤 한글 비율. 순수 함수 */
function hangulRatio(text) {
  const body = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  const hangul = (body.match(/[가-힣]/g) || []).length;
  const latin = (body.match(/[A-Za-z]/g) || []).length;
  const total = hangul + latin;
  return { hangul, latin, total, ratio: total ? hangul / total : 1 };
}

/** 되돌릴지 판정. 되돌리면 이유 문장, 아니면 null. 순수 함수 */
function verdict(text, { stopHookActive = false } = {}) {
  if (stopHookActive) return null;
  const r = hangulRatio(text);
  if (r.total < MIN_LETTERS || r.ratio >= MIN_HANGUL_RATIO) return null;
  return "마지막 응답이 영어로 작성됐다. 공통 작업 규칙의 언어 규칙대로 같은 내용을 한국어로 다시 작성한다. 도구와 기능 이름, 코드 식별자, 업계 표준 용어처럼 원어로 쓰는 말은 번역하지 않고 그대로 둔다.";
}

/** transcript(JSONL)의 마지막 assistant 메시지 본문 */
function lastAssistantText(file) {
  const lines = fs.readFileSync(file, "utf-8").split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { continue; }
    const msg = e.message || e;
    if ((e.type || msg.role) !== "assistant") continue;
    const content = msg.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      const text = content.filter((c) => c && c.type === "text").map((c) => c.text).join("\n");
      if (text.trim()) return text;
    }
  }
  return "";
}

function main() {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf-8") || "{}"); } catch { return 0; }
  let text = input.last_assistant_message || "";
  if (!text && input.transcript_path) {
    try { text = lastAssistantText(input.transcript_path); } catch { return 0; }
  }
  const reason = verdict(text, { stopHookActive: Boolean(input.stop_hook_active) });
  if (reason) process.stdout.write(JSON.stringify({ decision: "block", reason }));
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { hangulRatio, verdict, lastAssistantText };

#!/usr/bin/env node
/**
 * doc-style.js — 문서 작성 기준(.claude/rules/document-standards.md)의 문체 검사
 *
 *   node .claude/scripts/factory/doc-style.js <파일 또는 폴더>...            Markdown 문서를 검사한다. 위반이 있으면 종료 코드 1
 *   node .claude/scripts/factory/doc-style.js --product <파일 또는 폴더>...  제품 문서로 검사한다. 템플릿 작성 안내 주석이나 미완성 표기가 잔존하면 위반
 *
 * 보는 것
 *   - 구어 동사와 비유어(담는다, 잇는다, 고른다, 돈다 등). 격식 있는 대체어를 함께 제시한다
 *   - 「정본」과 「~가 정본이다」, 「~가 원문이다」 같은 문장
 *   - 안내성 메타 문장(「이 문서는 ~」, 「현재 상태만 담는다」)
 *   - 장과 절 제목, 표의 열 이름이 동사형인 경우(「정하는 단계」, 「꼭 정할 결정」, 「누가 쓰나」)
 *   - (--product) 템플릿의 작성 안내 주석(<!-- ... -->)이 남은 경우. 도구가 읽는 표시(factory:, 생성:)는 제외
 *   - (--product) 작성 중 미완성 표기(*(작성 예정: …)*, *(작성 메모: …)*)가 잔존하는 경우. 확정 단계에서 삭제한다
 *   - (--product) 제목 바로 아래의 안내 인용 문단(문서 범위, 관련 문서). AGENTS.md, CLAUDE.md 는 제외
 * 코드 블록, 인라인 코드, 주석 안의 글은 문체 검사에서 제외한다. 주석은 작성 안내이므로 본문 기준을 적용하지 않는다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");

// 앞에 오는 글자가 한글이면 다른 낱말의 일부다(예: 「포함한다」 안의 「한다」). 낱말 처음에서만 찾는다
const W = "(?<![가-힣])";

/** 구어 동사, 비유어와 대체어. re 는 낱말 처음에서 시작하는 형태만 찾는다 */
const BANNED = [
  [`${W}담(?:는다|는|고|아|았|긴|을)`, "포함한다, 기록한다"],
  [`${W}(?:잇는다|잇는|잇고|이어 (?:쓴다|간다|붙))`, "연결한다"],
  [`${W}(?:고른다|고르는|고르고|골라|고른)`, "선택한다"],
  [`${W}(?:돈다|도는 |돌린다|돌리는|돌려 )`, "실행한다, 수행한다"],
  [`${W}(?:부른다|부르는|불러|부르고)`, "호출한다"],
  [`${W}(?:막는다|막는|막고|막아|막지 )`, "차단한다, 방지한다"],
  [`${W}(?:뺀다|빼고|빼서|뺀 )`, "제외한다"],
  [`${W}(?:더한다|더하고|더해|더한 )`, "추가한다"],
  [`${W}(?:남는다|남긴다|남기고|남겨 )`, "유지된다, 기록한다"],
  [`${W}(?:지운다|지우고|지워 )`, "삭제한다"],
  [`${W}(?:세운다|세우고)`, "구성한다, 수립한다"],
  [`${W}(?:돌려준다|돌려주는)`, "반환한다"],
  [`${W}(?:주고받는다|주고받는)`, "연계한다"],
  [`${W}(?:쌓인다|쌓이는)`, "누적된다"],
  [`${W}(?:깨지는|깨진다|깨지면)`, "위반되는, 훼손되는"],
  [`${W}(?:지키는|지킨다|지키고)`, "준수한다, 보장한다"],
  [`${W}(?:부딪히는|부딪힌다)`, "상충하는"],
  [`${W}(?:붙인다|붙이고|붙는다)`, "적용한다, 추가한다"],
  [`${W}(?:넘긴다|넘기는|넘겨 )`, "전달한다, 이관한다"],
  [`${W}(?:적는다|적고|적어 )`, "기록한다, 기재한다"],
  [`${W}(?:멈춘다|멈추고)`, "중단한다"],
  [`${W}(?:고친다|고치고)`, "수정한다"],
  [`${W}(?:바꾼다|바꾸고)`, "변경한다"],
  [`${W}(?:옮긴다|옮기고)`, "이관한다, 이동한다"],
  [`${W}(?:보인다|보이고)`, "제시한다, 표시된다"],
  [`${W}그린다`, "작성한다"],
  [`${W}(?:흩어져|흩어진)`, "분산된"],
  [`${W}(?:켠다|끈다)`, "활성화한다, 비활성화한다"],
  [`${W}통째로`, "일괄"],
  [`${W}가져다 쓴다`, "활용한다, 참조한다"],
  [`${W}(?:그릇|열린다|열리는 단계)`, "비유어. 실제 대상의 이름으로"],
  [`${W}정본`, "기준 문서"],
  [`(?:이|가) 원문이다`, "「~에 정의된다」, 「~를 참조한다」"],
  [`${W}이 문서는`, "메타 문장. 문서가 정의하는 내용만 쓴다"],
  [`현재 상태만`, "메타 문장. 작성 안내는 템플릿 주석에 둔다"],
].map(([re, fix]) => ({ re: new RegExp(re, "g"), fix }));

// 제목과 열 이름의 동사형 끝. 「~하는 단계」, 「~할 결정」, 「~나」(물음)
// 「할」로 끝나는 명사(역할, 분할)는 동사형이 아니다
const VERBAL_HEAD = /(?:하는|되는|쓰는|보는|않을|있는|없는|(?<!역|분)할|볼)\s+[가-힣]+$|(?:하나|쓰나|되나|보나|인가|는가|을까|할까)\s*$/;

/** 코드, 주석을 지운 본문 줄. 줄 번호는 유지한다 */
function bodyLines(text) {
  let s = String(text).replace(/\r\n/g, "\n");
  s = s.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, " "));
  s = s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  // 인라인 코드, 「」 로 인용한 예시와 라벨, 대체어 안내(→ ...)는 본문 문장이 아니다
  const blank = (m) => " ".repeat(m.length);
  return s.split("\n").map((l) => l.replace(/`[^`\n]*`/g, blank).replace(/「[^」\n]*」/g, blank).replace(/\(→[^)\n]*\)/g, blank));
}

/** 템플릿 작성 안내 주석. 도구가 읽는 표시는 제외 */
function leftoverComments(text) {
  const out = [];
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) inCode = !inCode;
    if (inCode) return;
    const m = l.match(/<!--\s*([\s\S]*?)(?:-->|$)/);
    if (m && !/^(?:factory:|생성:)/.test(m[1].trim())) out.push({ line: i + 1, text: l.trim().slice(0, 60), fix: "템플릿 작성 안내 주석. 채운 뒤 삭제한다" });
  });
  return out;
}

/** 작성 중 미완성 표기. 확정 문서에 남으면 위반. 코드 블록과 인라인 코드 안의 예시는 제외 */
function leftoverMarkers(text) {
  const out = [];
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) inCode = !inCode;
    if (inCode) return;
    const m = l.replace(/`[^`\n]*`/g, "").match(/\*\((작성 예정|작성 메모)/);
    if (m) out.push({ line: i + 1, text: l.trim().slice(0, 60), fix: `미완성 표기(${m[1]}). 내용을 채우거나 삭제한다` });
  });
  return out;
}

/** 문서 하나의 위반 목록. 순수 함수 */
function check(text, { product = false } = {}) {
  const out = [];
  // 금지 표현을 예시로 나열하는 기준 문서는 검사하지 않는다
  if (/<!--\s*doc-style:\s*off\b/.test(String(text).slice(0, 2000))) return out;
  const lines = bodyLines(text);
  lines.forEach((l, i) => {
    for (const b of BANNED) {
      b.re.lastIndex = 0;
      let m;
      while ((m = b.re.exec(l))) out.push({ line: i + 1, text: m[0].trim(), fix: b.fix });
    }
    const heading = l.match(/^#{1,6}\s+(.+?)\s*$/);
    if (heading) {
      const t = heading[1].replace(/^[\d.]+\s*/, "").replace(/\s*\(.*\)\s*$/, "");
      if (VERBAL_HEAD.test(t)) out.push({ line: i + 1, text: heading[1], fix: "제목은 격식 있는 명사형으로" });
    }
    if (/^\s*\|/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || "")) {
      for (const cell of l.split("|").map((c) => c.trim()).filter(Boolean)) {
        if (VERBAL_HEAD.test(cell)) out.push({ line: i + 1, text: cell, fix: "열 이름은 그 열의 내용을 규정하는 명사구로" });
      }
    }
  });
  if (product) out.push(...leftoverComments(text), ...leftoverMarkers(text), ...topNotes(text));
  return out.sort((a, b) => a.line - b.line);
}

/** 제목 바로 아래의 안내 인용 문단(문서 범위, 관련 문서, 작성 규칙). 관련 문서는 끝의 「관련 문서」 절로, 작성 규칙은 템플릿 주석으로 */
function topNotes(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  const h1 = lines.findIndex((l) => /^#\s/.test(l));
  if (h1 < 0 || /^#\s+(AGENTS|CLAUDE)(\.md)?\s*$/.test(lines[h1])) return [];
  for (let i = h1 + 1; i < lines.length && i <= h1 + 4; i++) {
    if (!lines[i].trim()) continue;
    if (/^>\s/.test(lines[i])) return [{ line: i + 1, text: lines[i].slice(0, 40), fix: "제목 아래 안내 문단. 관련 문서는 끝의 「관련 문서」 절로 옮긴다" }];
    break;
  }
  return [];
}

function markdownFiles(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return /\.md(\.template)?$/i.test(target) ? [target] : [];
  const out = [];
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".git")) continue;
    out.push(...markdownFiles(path.join(target, e.name)));
  }
  return out;
}

function main(argv) {
  const product = argv.includes("--product");
  const targets = argv.filter((a) => !a.startsWith("--"));
  if (!targets.length) {
    console.error("사용법: doc-style.js [--product] <파일 또는 폴더>...");
    return 2;
  }
  let count = 0;
  for (const t of targets) {
    if (!fs.existsSync(t)) continue;
    for (const f of markdownFiles(t)) {
      for (const v of check(fs.readFileSync(f, "utf-8"), { product })) {
        console.log(`${f.replace(/\\/g, "/")}:${v.line}: 「${v.text}」 → ${v.fix}`);
        count++;
      }
    }
  }
  if (count) console.log(`문체 위반 ${count}건. 기준: .claude/rules/document-standards.md`);
  return count ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, BANNED };

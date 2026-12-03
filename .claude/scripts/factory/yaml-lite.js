/**
 * yaml-lite.js — .factory/config.yaml 을 읽는 작은 YAML 해석기
 *
 * 팩토리 설정 파일이 쓰는 모양만 다룬다. 외부 의존성을 두지 않으려고 직접 쓴다.
 *   - 들여쓰기로 중첩한 맵
 *   - 스칼라: 문자열(따옴표 있거나 없거나), 숫자, true/false, null
 *   - 한 줄 목록 [a, "b"], 한 줄 맵 { to: P3-7, when: 조건 }, 빈 맵 {}
 *   - "- 값" 으로 쓴 목록(값은 스칼라, 한 줄 목록, 한 줄 맵)
 *   - # 주석(따옴표 밖)
 * 앵커, 여러 줄 문자열, 목록 항목 아래에 들여 쓴 맵은 다루지 않는다.
 */

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function scalar(raw) {
  const v = raw.trim();
  if (v === "") return null;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  if (v === "{}") return {};
  if (v.startsWith("{") && v.endsWith("}")) {
    const out = {};
    for (const part of splitTop(v.slice(1, -1))) {
      const i = part.indexOf(":");
      if (i < 0) throw new Error(`한 줄 맵의 항목이 "키: 값" 꼴이 아니다: ${part}`);
      out[scalar(part.slice(0, i))] = scalar(part.slice(i + 1));
    }
    return out;
  }
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return splitTop(inner).map(scalar);
  }
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null" || v === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

function splitTop(s) {
  const out = [];
  let cur = "";
  let quote = null;
  let depth = 0;
  for (const c of s) {
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === "[" || c === "{") {
      depth++;
      cur += c;
    } else if (c === "]" || c === "}") {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function parse(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => stripComment(l).replace(/\s+$/, ""))
    .filter((l) => l.trim() !== "");

  const root = {};
  // 스택: { indent, container, key(부모 맵에서 이 컨테이너를 가리키는 키), parent }
  const stack = [{ indent: -1, container: root }];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const indent = line.length - line.trimStart().length;
    const body = line.trim();

    const isItem = body.startsWith("- ") || body === "-";
    // "키:" 바로 아래에 같은 들여쓰기로 "- 값" 을 써도 그 키의 목록으로 본다
    while (stack.length > 1 && (indent < stack[stack.length - 1].indent || (indent === stack[stack.length - 1].indent && !(isItem && stack[stack.length - 1].openedEmpty)))) stack.pop();
    let top = stack[stack.length - 1];

    if (isItem) {
      // 목록 항목. 부모가 아직 빈 맵(키만 열린 상태)이면 목록으로 바꾼다
      if (!Array.isArray(top.container)) {
        if (top.parent && Object.keys(top.container).length === 0) {
          const arr = [];
          top.parent[top.key] = arr;
          top.container = arr;
        } else {
          throw new Error(`목록 항목의 자리가 맞지 않습니다: ${line}`);
        }
      }
      top.container.push(scalar(body.slice(1)));
      continue;
    }

    const m = body.match(/^("[^"]+"|'[^']+'|[^:]+?)\s*:(\s+(.*))?$/);
    if (!m) throw new Error(`해석할 수 없는 줄: ${line}`);
    const key = scalar(m[1]);
    const rest = m[3];
    if (Array.isArray(top.container)) throw new Error(`목록 안의 맵은 다루지 않습니다: ${line}`);

    if (rest === undefined || rest.trim() === "") {
      const child = {};
      top.container[key] = child;
      stack.push({ indent, container: child, key, parent: top.container, openedEmpty: true });
    } else {
      top.container[key] = scalar(rest);
    }
  }
  return root;
}

module.exports = { parse };

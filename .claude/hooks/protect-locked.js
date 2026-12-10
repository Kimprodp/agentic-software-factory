#!/usr/bin/env node
/**
 * protect-locked.js — PreToolUse Hook (Edit / Write / NotebookEdit / Bash / PowerShell)
 *
 * 확정한 인수 테스트와 시나리오 E2E(.feature)는 "어디까지 하면 끝인가" 를 정한 판정 기준이다.
 * 에이전트가 구현하다 테스트를 고쳐 통과시키지 못하게 막는다.
 *
 * 잠근 파일 목록: .factory/locks.json(시나리오 E2E 등)과 .factory/locks.d/<슬라이스>.json(슬라이스의 인수 테스트).
 *   슬라이스마다 파일을 따로 두어 병렬 슬라이스가 같은 파일을 고치지 않게 한다. 형식은 같다
 *   {
 *     "locked": [
 *       { "path": "src/test/java/app/bookmark/BookmarkAcceptanceTest.java",
 *         "kind": "acceptance", "ids": ["AC-012-01"], "owner": "slice/bookmark-add-remove",
 *         "locked_at": "2026-10-22" },
 *       { "path": "tests/e2e/uc-003-bookmark.feature", "kind": "scenario", "owner": "M2",
 *         "locked_at": "2026-10-22" }
 *     ]
 *   }
 *
 * 동작
 *   - 잠긴 파일을 고치는 Edit / Write / NotebookEdit → 막는다(exit 2, 이유는 Claude 에게)
 *   - 잠긴 파일이나 locks.json 경로가 들어간 Bash / PowerShell 명령 가운데 쓰기로 보이는 것 → 막는다
 *     (읽기, 테스트 실행, git add 는 막지 않는다)
 *   - .factory/locks.json 에 항목을 더하거나 다시 잠그는 것 → 허용
 *   - .factory/locks.json 에서 항목을 빼거나 "unlocked": true 로 푸는 것 → 막는다
 *     잠금을 푸는 것은 사람이 편집기에서 직접 한다
 *   - 항목에 "unlocked": true 가 있으면 그 파일은 고칠 수 있다(사람이 푼 상태)
 *
 * 규칙: 외부 의존성 없음. 훅 자체가 실패하면 막지 않는다(exit 0).
 */

const fs = require("fs");
const path = require("path");

const LOCKS_REL = ".factory/locks.json";
const LOCKS_DIR_REL = ".factory/locks.d";

/** 잠금 파일인가(.factory/locks.json 이나 .factory/locks.d/*.json) */
function isLockFile(rel) {
  return rel === LOCKS_REL || /^\.factory\/locks\.d\/[^/]+\.json$/.test(rel);
}

/** 있는 잠금 파일의 상대 경로 목록 */
function lockFiles(root) {
  const out = [];
  if (fs.existsSync(path.join(root, LOCKS_REL))) out.push(LOCKS_REL);
  const dir = path.join(root, LOCKS_DIR_REL);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) if (f.endsWith(".json")) out.push(`${LOCKS_DIR_REL}/${f}`);
  }
  return out;
}

function readPayload() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf-8") || "{}");
  } catch {
    return null;
  }
}

function relOf(root, p) {
  return path.relative(root, path.resolve(root, p)).split(path.sep).join("/");
}

function lockedPaths(json) {
  const list = (json && Array.isArray(json.locked)) ? json.locked : [];
  return new Set(list.filter((e) => e && e.path && e.unlocked !== true).map((e) => e.path.replace(/\\/g, "/")));
}

function block(msg) {
  process.stderr.write(msg + "\n");
  return 2;
}

const STOP =
  "판정 기준을 바꾸는 일이라 에이전트가 하지 않는다. 멈추고 사람에게 알린다. " +
  "인수 기준이 틀렸으면 /slice-start 로 기능 명세를, 시나리오가 틀렸으면 마일스톤 착수의 시나리오를 다시 본다. " +
  "사람이 고치기로 하면 사람이 편집기에서 .factory/locks.json 의 그 항목에 \"unlocked\": true 를 넣는다.";

// 쓰기 명령. 리디렉션(>)은 따로 본다
const WRITE_CMDS = /(\btee\b|\bsed\s+-[a-zA-Z]*i|\bperl\s+-[a-zA-Z]*i|\b(mv|cp|rm|truncate|touch)\b|\bgit\s+(checkout|restore|rm|mv|apply|stash)\b|\b(Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|Clear-Content|New-Item)\b|WriteAllText|writeFile)/i;

/**
 * 셸 명령이 paths 가운데 하나를 쓰면 그 경로를, 아니면 null 을 돌려준다.
 * heredoc 본문(커밋 메시지 등)은 보지 않는다. 명령을 &&, ||, ;, |, 줄바꿈으로 나눠
 * 조각마다 리디렉션 대상이 그 경로인지, 그 경로를 다루는 쓰기 명령인지 본다.
 * 그래서 `git add <잠긴 파일> && git commit -F - <<EOF ... <메일> ... EOF` 나 `pytest <경로> 2>/dev/null` 는 막지 않는다.
 * 명령 안의 `cd` 를 따라가 낱말을 프로젝트 기준 경로로 바꿔 비교하고, `*.py` 같은 와일드카드가 잠긴 파일에 걸리는지도 본다.
 * `cd` 로 프로젝트 밖이나 알 수 없는 곳에 가면 파일 이름만 같아도 막는다(쪽을 막는 편).
 */
function normRoot(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/([a-zA-Z])\//, "$1:/").replace(/\/+$/, "").toLowerCase();
}

function unquote(s) {
  return s.replace(/^(['"])(.*)\1$/, "$2");
}

/** 명령을 &&, ||, ;, |, 줄바꿈으로 나눈다. 따옴표 안의 구분자(sed 치환식의 ; 등)로는 나누지 않는다 */
function splitSegments(cmd) {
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
  return out;
}

function globToRegex(g) {
  return new RegExp("^" + g.replace(/[.+^${}()|[\]]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*").replace(/\?/g, "[^/]") + "$");
}

/**
 * match 를 주면 경로 목록 대신 match(프로젝트 기준 경로(소문자) 또는 null, 원래 낱말) 가 돌려준 값을 걸린 것으로 본다.
 * 경로 목록으로 정할 수 없는 대상(폴더 아래 전체, 이름 규칙)을 같은 방식으로 보려고 쓴다(protect-config.js)
 */
function shellWriteTarget(command, paths, root, startCwd, match) {
  let cmd = command.replace(/\\/g, "/");
  // heredoc 본문을 지운다: <<EOF, <<'EOF', <<"EOF", <<-EOF 부터 구분자만 있는 줄까지
  cmd = cmd.replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, " ");
  const rootN = normRoot(root);
  // 경로는 소문자로 비교한다(Windows 는 대소문자를 가리지 않는다)
  const lower = paths.map((p) => p.toLowerCase());
  // 절대 경로 → 프로젝트 기준 상대 경로. 프로젝트 밖이면 null
  const relOfAbs = (w) => {
    const n = normRoot(w);
    if (!rootN || !(n === rootN || n.startsWith(rootN + "/"))) return null;
    return n.slice(rootN.length).replace(/^\//, "") || ".";
  };
  // 지금 폴더(프로젝트 기준). null 이면 프로젝트 밖이나 알 수 없는 곳
  let cwd = startCwd ? relOfAbs(startCwd) : ".";
  // 낱말 → 프로젝트 기준 경로(소문자). 알 수 없으면 null
  const resolve = (word) => {
    const w = unquote(word);
    if (/^([a-zA-Z]:\/|\/)/.test(w)) return relOfAbs(w);
    if (cwd === null) return null;
    return path.posix.normalize(path.posix.join(cwd, w)).toLowerCase();
  };
  const hits = (word) => {
    const w = unquote(word);
    const r = resolve(word);
    if (match) return match(r, w) || null;
    for (let i = 0; i < paths.length; i++) {
      const p = lower[i];
      if (r !== null) {
        if (r === p) return paths[i];
        if (/[*?]/.test(w) && globToRegex(r).test(p)) return paths[i];
      } else {
        const b = path.posix.basename(w).toLowerCase();
        if (b === path.posix.basename(p) || (/[*?]/.test(b) && globToRegex(b).test(path.posix.basename(p)))) return paths[i];
      }
    }
    return null;
  };
  const segments = splitSegments(cmd);
  for (const seg of segments) {
    const s = seg.trim();
    const cdm = s.match(/^cd\s+("[^"]+"|'[^']+'|\S+)\s*$/);
    if (cdm) {
      const r = resolve(cdm[1]);
      cwd = r === null || r.startsWith("..") ? null : r;
      continue;
    }
    // 리디렉션 대상: >, >>, 2>, &> 다음의 낱말
    const targets = [...seg.matchAll(/(?:\d|&)?>>?\s*("[^"]+"|'[^']+'|[^\s;&|]+)/g)].map((m) => m[1]);
    for (const t of targets) {
      const h = hits(t);
      if (h) return h;
    }
    const rest = seg.replace(/(?:\d|&)?>>?\s*("[^"]+"|'[^']+'|[^\s;&|]+)/g, " ");
    if (!WRITE_CMDS.test(rest)) continue;
    for (const p of paths) if (rest.includes(p)) return p;
    for (const word of rest.match(/"[^"]+"|'[^']+'|\S+/g) || []) {
      const h = hits(word);
      if (h) return h;
    }
  }
  return null;
}

function main() {
  const payload = readPayload();
  if (!payload) return 0;

  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const files = lockFiles(root);
  if (!files.length) return 0;

  const byFile = {}; // 잠금 파일 → 내용
  for (const f of files) {
    try {
      byFile[f] = JSON.parse(fs.readFileSync(path.join(root, f), "utf-8"));
    } catch {
      byFile[f] = null; // 깨진 파일은 막지 않는다. 고치는 일은 사람이
    }
  }
  const locked = new Set();
  for (const f of files) for (const p of lockedPaths(byFile[f])) locked.add(p);
  const entries = files.flatMap((f) => ((byFile[f] && byFile[f].locked) || []));

  const tool = payload.tool_name;
  const input = payload.tool_input || {};

  // 셸 명령: 잠긴 경로나 잠금 파일을 쓰는 명령이면 막는다
  if (tool === "Bash" || tool === "PowerShell") {
    const hit = shellWriteTarget(String(input.command || ""), [...files, ...locked], root, payload.cwd);
    if (hit && isLockFile(hit)) {
      return block(`${hit} 을 셸 명령으로 바꾸지 않는다. 잠금을 더할 때는 Edit 나 Write 를 쓴다.`);
    }
    if (hit) return block(`잠긴 파일(${hit})을 바꾸는 명령으로 보인다. ${STOP}`);
    return 0;
  }

  if (!["Edit", "Write", "NotebookEdit"].includes(tool)) return 0;
  const target = input.file_path || input.notebook_path;
  if (!target) return 0;
  const rel = relOf(root, target);

  // 잠금 파일 자체: 잠금을 빼거나 푸는 변경만 막는다. 새 잠금 파일을 만드는 것은 허용
  if (isLockFile(rel)) {
    const before = lockedPaths(byFile[rel]);
    let next;
    try {
      if (tool === "Write") {
        next = JSON.parse(input.content || "{}");
      } else if (tool === "Edit") {
        const text = fs.readFileSync(path.join(root, rel), "utf-8");
        const replaced = input.replace_all
          ? text.split(input.old_string).join(input.new_string)
          : text.replace(input.old_string, () => input.new_string);
        next = JSON.parse(replaced);
      } else {
        return 0;
      }
    } catch {
      return block(`${rel} 을 JSON 으로 읽을 수 없는 내용으로 바꾸려 한다. 형식을 지켜 다시 쓴다.`);
    }
    const after = lockedPaths(next);
    const removed = [...before].filter((p) => !after.has(p));
    if (removed.length) {
      return block(`잠금을 풀거나 빼는 변경이다: ${removed.join(", ")}. ${STOP}`);
    }
    return 0;
  }

  if (locked.has(rel)) {
    const entry = entries.find((e) => e && e.path && e.path.replace(/\\/g, "/") === rel) || {};
    const what = entry.kind === "scenario" ? "확정한 시나리오 E2E" : "확정한 인수 테스트";
    const ids = entry.ids && entry.ids.length ? ` (${entry.ids.join(", ")})` : "";
    return block(`${what}${ids} 파일 ${rel} 을 고치려 한다. ${STOP}`);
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

module.exports = { shellWriteTarget, isLockFile, lockFiles };

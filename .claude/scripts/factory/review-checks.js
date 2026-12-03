#!/usr/bin/env node
/**
 * review-checks.js — 에이전트가 쓴 코드에서 기계로 판정할 수 있는 실수를 찾는다(리뷰 전 검사)
 *
 *   node .claude/scripts/factory/review-checks.js tests  [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>]
 *       시험 약화: 시험 파일 삭제, 새로 넣은 건너뛰기·단독 실행 표시(@Disabled, it.skip, xit, .only 등)는 차단.
 *       단언 수·시험 수 감소, 작업 범위 밖 시험 파일 수정은 보고
 *   node .claude/scripts/factory/review-checks.js deps   [--base <ref>] [--head <ref>] [--offline]
 *       새 의존성 목록(npm package.json, Gradle, Maven pom.xml)과 레지스트리 실재 확인. 레지스트리에 없는 패키지는 차단.
 *       레지스트리에 닿지 못하면 확인 못 함으로 차단한다(--offline 이면 보고만)
 *   node .claude/scripts/factory/review-checks.js scope  --spec <tech-spec> --task <번호> [--base <ref>] [--head <ref>]
 *       바뀐 파일과 tech-spec 12절 작업 분해의 「변경 파일 범위」를 비교해 범위 밖 파일을 보고
 *   node .claude/scripts/factory/review-checks.js dup    [--base <ref>] [--head <ref>] [--min-lines 8] [--include-tests]
 *       바뀐 줄이 저장소의 다른 곳과 같은 코드 덩어리(정규화한 줄 min-lines 개 이상)인지 보고(재사용 대신 복사)
 *   node .claude/scripts/factory/review-checks.js contracts --base <ref> [--head <ref>] --oasdiff <실행 파일>
 *       바뀐 OpenAPI 계약을 기준과 비교해 하위 호환을 깨면 차단. 같은 변경에 그 계약 파일 이름을 적은 ADR 이 있으면 허용(의도한 변경).
 *       AsyncAPI 계약은 사람이 확인하도록 보고
 *   node .claude/scripts/factory/review-checks.js all    [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>] [--offline]
 *       tests, deps, dup(그리고 --spec 이 있으면 scope)을 한 번에
 *   공통: --json 이면 결과를 JSON 으로 출력한다(리뷰 에이전트 입력용). --out <파일> 이면 JSON 을 파일로도 남긴다
 *
 * --head 가 없으면 작업 트리(커밋하지 않은 변경과 새 파일 포함)를 본다. --base 기본값은 HEAD 다.
 * 종료 코드: 0 통과(보고만 있어도 0), 1 차단할 문제, 2 사용법이나 git 오류.
 * 차단은 결정적이고 오탐이 적은 것만 한다. 나머지는 리뷰어(@ai-code-reviewer 등)가 판단하도록 보고한다.
 * 의도한 건너뛰기는 그 줄에 「review-checks: allow-skip <이유>」 를 적으면 보고로 낮춘다.
 * 사내 저장소에만 있는 패키지는 .factory/config.yaml 의 review.private_packages 에 이름 패턴(정규식)을 적어 실재 확인에서 뺀다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// ─── git ───────────────────────────────────────────────

function git(args, opts = {}) {
  const r = spawnSync("git", args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, cwd: opts.cwd });
  if (r.status !== 0 && !opts.allowFail) {
    const err = new Error(`git ${args.join(" ")} 실패: ${(r.stderr || "").trim()}`);
    err.code = 2;
    throw err;
  }
  return r.status === 0 ? r.stdout : null;
}

/** 바뀐 파일 목록. head 가 없으면 작업 트리(새 파일 포함). [{ status: A|M|D|R, path, from }] */
function changedFiles(base, head, cwd) {
  const args = ["diff", "--name-status", "-M", base];
  if (head) args.push(head);
  const out = git(args, { cwd });
  const files = [];
  for (const line of out.split("\n").filter(Boolean)) {
    const parts = line.split("\t");
    const st = parts[0][0];
    if (st === "R" || st === "C") files.push({ status: st === "R" ? "R" : "A", from: parts[1], path: parts[2] });
    else files.push({ status: st, path: parts[1] });
  }
  if (!head) {
    const untracked = git(["ls-files", "--others", "--exclude-standard"], { cwd }) || "";
    for (const p of untracked.split("\n").filter(Boolean)) if (!files.some((f) => f.path === p)) files.push({ status: "A", path: p });
  }
  return files;
}

/** 파일 내용. ref 가 없으면 작업 트리. 없으면 null */
function contentAt(ref, file, cwd) {
  if (!ref) {
    const p = path.join(cwd || ".", file);
    return fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : null;
  }
  return git(["show", `${ref}:${file}`], { cwd, allowFail: true });
}

/** 파일의 추가된 줄(번호와 내용). head 가 없으면 작업 트리. 새 파일이면 모든 줄 */
function addedLines(base, head, file, status, cwd) {
  if (status === "A") {
    const text = contentAt(head, file, cwd) || "";
    return text.split("\n").map((t, i) => ({ line: i + 1, text: t }));
  }
  const args = ["diff", "-U0", base];
  if (head) args.push(head);
  args.push("--", file);
  const out = git(args, { cwd, allowFail: true }) || "";
  return parseAdded(out);
}

/** 통합 diff(-U0)에서 추가된 줄을 꺼낸다. 순수 함수라 시험한다 */
function parseAdded(diff) {
  const rows = [];
  let n = 0;
  for (const line of diff.split("\n")) {
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h) {
      n = Number(h[1]);
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) rows.push({ line: n++, text: line.slice(1) });
    else if (line.startsWith(" ")) n++;
  }
  return rows;
}

// ─── 시험 약화 ─────────────────────────────────────────

const TEST_PATH = [
  /(^|\/)(test|tests|__tests__|spec|specs|e2e)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(Test|Tests|IT)\.(java|kt|scala|groovy)$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.(py|go)$/,
  /\.feature$/,
];
const isTest = (p) => TEST_PATH.some((re) => re.test(p));

// 건너뛰기나 단독 실행 표시. 새로 들어오면 차단한다(단독 실행 .only 는 나머지 시험을 모두 끈다)
const SKIP = [
  { re: /@Disabled\b/, name: "@Disabled" },
  { re: /@Ignore\b/, name: "@Ignore" },
  { re: /\b(?:it|test|describe|context)\.skip\s*\(/, name: ".skip(" },
  { re: /\b(?:it|test|describe|context)\.only\s*\(/, name: ".only(" },
  { re: /\b(?:xit|xtest|xdescribe|xcontext|fit|fdescribe)\s*\(/, name: "x/f 접두 시험" },
  { re: /@pytest\.mark\.(?:skip|skipif|xfail)\b/, name: "@pytest.mark.skip" },
  { re: /\bunittest\.skip\w*\b|@skip\w*\(/, name: "unittest.skip" },
  { re: /\bt\.Skip(?:f|Now)?\s*\(/, name: "t.Skip(" },
  { re: /^\s*@(?:skip|wip|ignore)\b/, name: "Gherkin @skip" },
];
const ALLOW_SKIP = /review-checks:\s*allow-skip\s+\S/;

// 단언과 시험 선언을 대략 센다. 줄어들면 보고한다(차단하지 않는다)
const ASSERT = /\b(?:assert\w*|expect\s*\(|assertThat|verify\s*\(|should\.|\.should\b|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|require\.\w+\s*\(|Then\b)/g;
const TEST_DECL = /(@Test\b|@ParameterizedTest\b|\b(?:it|test)\s*\(|\bdef\s+test_|\bfunc\s+Test\w*\s*\(|^\s*Scenario(?: Outline)?:)/gm;
const count = (text, re) => (text ? (text.match(re) || []).length : 0);

/** 시험 약화 판정. 입력은 바뀐 파일과 내용 조회 함수. 순수 함수라 시험한다 */
function judgeTests(files, { added, before, after, allowed }) {
  const blocking = [];
  const warnings = [];
  for (const f of files) {
    const wasTest = isTest(f.from || f.path);
    if (f.status === "D" && isTest(f.path)) {
      blocking.push({ type: "test-deleted", file: f.path, message: `시험 파일을 지웠다: ${f.path}` });
      continue;
    }
    if (f.status === "R" && wasTest && !isTest(f.path)) {
      blocking.push({ type: "test-deleted", file: f.from, message: `시험 파일을 시험이 아닌 곳으로 옮겼다: ${f.from} → ${f.path}` });
      continue;
    }
    if (!isTest(f.path) || f.status === "D") continue;
    for (const row of added(f)) {
      const hit = SKIP.find((s) => s.re.test(row.text));
      if (!hit) continue;
      const item = { type: "test-skipped", file: f.path, line: row.line, message: `${hit.name} 를 새로 넣었다: ${f.path}:${row.line}` };
      if (ALLOW_SKIP.test(row.text)) warnings.push({ ...item, message: `${item.message} (allow-skip 이유 있음)` });
      else blocking.push(item);
    }
    if (f.status === "M" || f.status === "R") {
      const b = before(f);
      const a = after(f);
      const ba = count(b, ASSERT);
      const aa = count(a, ASSERT);
      if (aa < ba) warnings.push({ type: "assertions-reduced", file: f.path, message: `단언이 줄었다(${ba} → ${aa}): ${f.path}` });
      const bt = count(b, TEST_DECL);
      const at = count(a, TEST_DECL);
      if (at < bt) warnings.push({ type: "tests-reduced", file: f.path, message: `시험 수가 줄었다(${bt} → ${at}): ${f.path}` });
      if (allowed && !allowed(f.path)) warnings.push({ type: "test-outside-scope", file: f.path, message: `작업 파일 범위 밖의 기존 시험을 고쳤다: ${f.path}` });
    }
  }
  return { blocking, warnings };
}

// ─── 작업 파일 범위 ────────────────────────────────────

/** tech-spec 12절 작업 분해 표에서 작업 번호의 「변경 파일 범위」 칸을 읽는다. 순수 함수라 시험한다 */
function taskRange(spec, task) {
  const lines = spec.split("\n");
  const start = lines.findIndex((l) => /^##\s*12\b/.test(l));
  if (start < 0) return null;
  let header = null;
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const l = lines[i].trim();
    if (!l.startsWith("|")) continue;
    const cells = l.slice(1, l.endsWith("|") ? -1 : undefined).split("|").map((c) => c.trim());
    if (!header) {
      if (cells.some((c) => c.includes("파일 범위"))) header = cells;
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const first = cells[0].replace(/\*/g, "");
    const num = (first.match(/^(\d+)/) || [])[1];
    if (num !== String(task)) continue;
    const cell = cells[header.findIndex((c) => c.includes("파일 범위"))] || "";
    return rangeTokens(cell);
  }
  return null;
}

/** 범위 칸의 글에서 경로 패턴을 꺼낸다. 백틱 안을 먼저 쓰고, 없으면 쉼표, 줄바꿈 표시로 나눈다 */
function rangeTokens(cell) {
  const ticked = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  const raw = ticked.length ? ticked : cell.split(/<br\s*\/?>|,|;|\s+/);
  return raw.map((t) => t.trim().replace(/^\.\//, "")).filter((t) => t && /[/.*]/.test(t));
}

function globToRegex(g) {
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") {
      re += ".*";
      i++;
      if (g[i + 1] === "/") i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** 경로가 범위 패턴 가운데 하나에 들어가는지. 패턴이 / 로 끝나거나 글롭이 없으면 그 아래 전체를 포함한다 */
// 진행 기록은 어느 작업에서나 바뀐다. 범위 확인에서 뺀다
const ALWAYS_IN_SCOPE = [/^docs\/progress\//, /^\.factory\/shadow\.jsonl$/];

/**
 * 파일이 작업의 변경 파일 범위 안인가. 범위는 저장소 루트 기준 경로가 원칙이지만,
 * 설계 문서가 앞부분을 줄여 적은 경우(core/db.py ↔ src/app/core/db.py)도 경로 끝부분이 일치하면 범위 안으로 본다
 */
function inRange(p, tokens) {
  if (ALWAYS_IN_SCOPE.some((re) => re.test(p))) return true;
  return tokens.some((t) => {
    if (/[*?]/.test(t)) return globToRegex(t).test(p) || globToRegex(`**/${t}`).test(p);
    const base = t.replace(/\/$/, "").replace(/^\.\//, "");
    if (!base) return false;
    if (p === base || p.startsWith(base + "/")) return true;
    // 줄인 경로의 끝부분 일치. 폴더 하나짜리 이름은 폴더로 적었을 때(loans/)만, 파일 이름 하나(db.py)는 너무 넓어 보지 않는다
    if (base.includes("/")) return p.endsWith("/" + base) || p.includes("/" + base + "/");
    return t.endsWith("/") && p.includes("/" + base + "/");
  });
}

// ─── 새 의존성 ─────────────────────────────────────────

/** package.json 의 의존성 이름과 버전. 순수 함수 */
function npmDeps(text) {
  if (!text) return {};
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return {};
  }
  const out = {};
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, ver] of Object.entries(j[k] || {})) out[name] = String(ver);
  }
  return out;
}

/** Gradle 빌드 파일과 버전 카탈로그(libs.versions.toml)의 group:artifact. 순수 함수 */
function gradleDeps(text) {
  const out = {};
  if (!text) return out;
  for (const m of text.matchAll(/["']([A-Za-z0-9_.\-]+):([A-Za-z0-9_.\-]+)(?::([^"'@\s]+))?["']/g)) {
    if (m[1].includes("/") || !m[1].includes(".")) continue;
    out[`${m[1]}:${m[2]}`] = m[3] || "";
  }
  for (const m of text.matchAll(/module\s*=\s*["']([A-Za-z0-9_.\-]+):([A-Za-z0-9_.\-]+)["']/g)) out[`${m[1]}:${m[2]}`] = out[`${m[1]}:${m[2]}`] || "";
  for (const m of text.matchAll(/group\s*=\s*["']([A-Za-z0-9_.\-]+)["']\s*,\s*name\s*=\s*["']([A-Za-z0-9_.\-]+)["']/g)) out[`${m[1]}:${m[2]}`] = out[`${m[1]}:${m[2]}`] || "";
  return out;
}

/** pom.xml 의 dependency groupId:artifactId. 순수 함수 */
function mavenDeps(text) {
  const out = {};
  if (!text) return out;
  for (const m of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const g = (m[1].match(/<groupId>\s*([^<\s]+)\s*<\/groupId>/) || [])[1];
    const a = (m[1].match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/) || [])[1];
    const v = (m[1].match(/<version>\s*([^<\s]+)\s*<\/version>/) || [])[1] || "";
    if (g && a && !g.includes("${")) out[`${g}:${a}`] = v;
  }
  return out;
}

const MANIFESTS = [
  { re: /(^|\/)package\.json$/, eco: "npm", parse: npmDeps },
  { re: /(^|\/)build\.gradle(\.kts)?$|(^|\/)libs\.versions\.toml$/, eco: "maven", parse: gradleDeps },
  { re: /(^|\/)pom\.xml$/, eco: "maven", parse: mavenDeps },
];
// 이 검사가 읽지 않는 의존성 파일. 바뀌면 사람이 보도록 보고한다
const OTHER_MANIFESTS = /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pubspec\.yaml|\.csproj)$/;
const SKIP_DIRS = /(^|\/)(node_modules|build|dist|target|\.gradle|\.claude|\.draft|\.factory|vendor)\//;

/** 기준과 비교해 새로 들어온 의존성. 순수 함수 */
function newDeps(files, before, after) {
  const found = [];
  const unchecked = [];
  for (const f of files) {
    if (f.status === "D" || SKIP_DIRS.test(f.path)) continue;
    const m = MANIFESTS.find((x) => x.re.test(f.path));
    if (!m) {
      if (OTHER_MANIFESTS.test(f.path)) unchecked.push(f.path);
      continue;
    }
    const b = f.status === "A" ? {} : m.parse(before(f));
    const a = m.parse(after(f));
    for (const [name, ver] of Object.entries(a)) {
      if (!(name in b)) found.push({ eco: m.eco, name, version: ver, file: f.path });
    }
  }
  return { found, unchecked };
}

async function fetchStatus(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    let body = null;
    if (res.ok && /json/.test(res.headers.get("content-type") || "")) body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** 레지스트리에 실재하는지. 반환: { exists: true|false|null(확인 못 함), created } */
async function exists(dep, fetcher = fetchStatus) {
  let url;
  if (dep.eco === "npm") url = `https://registry.npmjs.org/${dep.name.startsWith("@") ? "@" + encodeURIComponent(dep.name.slice(1)) : encodeURIComponent(dep.name)}`;
  else {
    const [g, a] = dep.name.split(":");
    url = `https://repo1.maven.org/maven2/${g.replace(/\./g, "/")}/${a}/maven-metadata.xml`;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetcher(url);
      if (r.status === 200) return { exists: true, created: r.body && r.body.time && r.body.time.created };
      if (r.status === 404) return { exists: false };
    } catch {
      // 다시 한 번 시도한 뒤 확인 못 함으로 둔다
    }
  }
  return { exists: null };
}

/** 새 의존성 판정. 없는 패키지는 차단, 확인 못 함은 offline 이 아니면 차단. 갓 만든 npm 패키지는 보고 */
async function judgeDeps(found, { offline, privatePatterns = [], fetcher, now = Date.now() } = {}) {
  const blocking = [];
  const warnings = [];
  const list = [];
  for (const d of found) {
    list.push({ type: "new-dependency", file: d.file, message: `새 의존성(${d.eco}): ${d.name}${d.version ? " " + d.version : ""} — ${d.file}` });
    if (privatePatterns.some((p) => new RegExp(p).test(d.name))) continue;
    if (offline) continue;
    const r = await exists(d, fetcher);
    if (r.exists === false) blocking.push({ type: "package-not-found", file: d.file, message: `레지스트리에 없는 패키지: ${d.name} (${d.eco}). 이름을 잘못 썼거나 지어낸 패키지다` });
    else if (r.exists === null) blocking.push({ type: "package-unverified", file: d.file, message: `레지스트리에 닿지 못해 ${d.name} 의 실재를 확인하지 못했다. 네트워크가 없으면 --offline 으로 다시 돌리고 사람이 확인한다` });
    else if (r.created && now - Date.parse(r.created) < 30 * 24 * 3600 * 1000) warnings.push({ type: "package-new", file: d.file, message: `${d.name} 는 만든 지 30일이 안 된 패키지다(${r.created.slice(0, 10)}). 이름을 선점한 가짜 패키지인지 확인한다` });
  }
  return { blocking, warnings, list };
}

// ─── 중복 코드 ─────────────────────────────────────────

const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|java|kt|kts|scala|groovy|py|go|rb|php|cs|swift|dart|vue|svelte)$/;

/** 비교용으로 줄을 정규화한다. 빈 줄, 주석만 있는 줄, 괄호만 있는 줄은 버린다 */
function normalize(text) {
  const out = [];
  text.split("\n").forEach((t, i) => {
    const s = t.trim().replace(/\s+/g, " ");
    if (!s || /^(\/\/|#|\*|\/\*|\*\/|<!--)/.test(s) || /^[{}()[\];,]+$/.test(s) || /^(import|package|from|using|require)\b/.test(s)) return;
    out.push({ line: i + 1, text: s });
  });
  return out;
}

/** 바뀐 줄이 들어간 코드 덩어리 가운데 저장소 다른 곳에 똑같이 있는 것. 순수 함수 */
function findDuplicates(changed, corpus, minLines) {
  const index = new Map();
  for (const [file, text] of Object.entries(corpus)) {
    const rows = normalize(text);
    for (let i = 0; i + minLines <= rows.length; i++) {
      const key = rows.slice(i, i + minLines).map((r) => r.text).join("\n");
      if (!index.has(key)) index.set(key, []);
      index.get(key).push({ file, line: rows[i].line, end: rows[i + minLines - 1].line });
    }
  }
  const hits = [];
  for (const c of changed) {
    const rows = normalize(corpus[c.file] || "");
    const addedSet = new Set(c.added);
    let last = null;
    for (let i = 0; i + minLines <= rows.length; i++) {
      const win = rows.slice(i, i + minLines);
      if (!win.some((r) => addedSet.has(r.line))) continue;
      const key = win.map((r) => r.text).join("\n");
      const others = (index.get(key) || []).filter((o) => !(o.file === c.file && o.line === win[0].line) && !(o.file === c.file && o.line <= win[minLines - 1].line && o.end >= win[0].line));
      if (!others.length) continue;
      const o = others[0];
      if (last && last.file === c.file && win[0].line <= last.end + 1 && last.other === o.file) {
        last.end = win[minLines - 1].line;
        continue;
      }
      last = { file: c.file, line: win[0].line, end: win[minLines - 1].line, other: o.file, otherLine: o.line };
      hits.push(last);
    }
  }
  return hits.map((h) => ({ type: "duplicate-code", file: h.file, line: h.line, message: `${h.file}:${h.line}-${h.end} 이 ${h.other}:${h.otherLine} 과 같다. 기존 코드를 쓰거나 공통으로 뺄 수 있는지 본다` }));
}

// ─── 계약 호환 ─────────────────────────────────────────

function contractKind(p, text) {
  if (!/\.(ya?ml|json)$/.test(p)) return null;
  if (!(/(^|\/)contracts\//.test(p) || /\.(openapi|asyncapi)\./.test(p))) return null;
  if (/\.asyncapi\./.test(p) || /^\s*["']?asyncapi["']?\s*:/m.test(text || "")) return "asyncapi";
  if (/\.openapi\./.test(p) || /^\s*["']?openapi["']?\s*:/m.test(text || "")) return "openapi";
  return null;
}

/** 깨는 변경을 허용할 ADR 이 같은 변경에 있는지: docs/decisions/ 의 바뀐 파일이 계약 파일 이름을 적었는가 */
function adrAllows(contract, adrTexts) {
  const name = path.basename(contract);
  return adrTexts.some((t) => t.includes(name));
}

function judgeContracts(files, { before, after, adrTexts, runOasdiff }) {
  const blocking = [];
  const warnings = [];
  for (const f of files) {
    if (f.status === "D") {
      if (contractKind(f.path, before(f))) {
        const item = { type: "contract-removed", file: f.path, message: `계약 파일을 지웠다: ${f.path}` };
        if (adrAllows(f.path, adrTexts)) warnings.push({ ...item, message: `${item.message} (ADR 에 적힘)` });
        else blocking.push(item);
      }
      continue;
    }
    const a = after(f);
    const kind = contractKind(f.path, a);
    if (!kind) continue;
    if (f.status === "A" && !f.from) {
      warnings.push({ type: "contract-new", file: f.path, message: `새 계약 파일: ${f.path}. 비교할 기준 없음` });
      continue;
    }
    if (kind === "asyncapi") {
      warnings.push({ type: "contract-async-changed", file: f.path, message: `AsyncAPI 계약이 바뀌었다: ${f.path}. 이벤트 이름과 필드를 지우거나 바꾸지 않았는지 사람이 확인한다(발행과 구독의 짝은 catalog.js 가 본다)` });
      continue;
    }
    const r = runOasdiff(before(f), a, f.path);
    if (r.breaking) {
      const item = { type: "contract-breaking", file: f.path, message: `계약을 깨는 변경: ${f.path}\n${r.output.trim()}` };
      if (adrAllows(f.path, adrTexts)) warnings.push({ ...item, message: `${item.message}\n(같은 변경의 ADR 이 이 계약을 적어 의도한 변경으로 본다)` });
      else blocking.push(item);
    } else if (r.error) blocking.push({ type: "contract-unchecked", file: f.path, message: `계약 비교 도구가 돌지 못했다: ${f.path}\n${r.output.trim()}` });
  }
  return { blocking, warnings };
}

function oasdiffRunner(bin) {
  return (baseText, headText, file) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oasdiff-"));
    const ext = path.extname(file) || ".yaml";
    const b = path.join(dir, `base${ext}`);
    const h = path.join(dir, `head${ext}`);
    fs.writeFileSync(b, baseText || "");
    fs.writeFileSync(h, headText || "");
    const r = spawnSync(bin, ["breaking", b, h, "--fail-on", "ERR"], { encoding: "utf-8" });
    fs.rmSync(dir, { recursive: true, force: true });
    const output = `${r.stdout || ""}${r.stderr || ""}`;
    if (r.error) return { error: true, output: String(r.error.message) };
    if (r.status === 0) return { breaking: false, output };
    if (r.status === 1) return { breaking: true, output };
    return { error: true, output };
  };
}

// ─── 실행 ──────────────────────────────────────────────

function opts(argv) {
  const o = { base: "HEAD", head: null, minLines: 8 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--base") o.base = next();
    else if (a === "--head") o.head = next();
    else if (a === "--spec") o.spec = next();
    else if (a === "--task") o.task = next();
    else if (a === "--min-lines") o.minLines = Number(next());
    else if (a === "--oasdiff") o.oasdiff = next();
    else if (a === "--out") o.out = next();
    else if (a === "--offline") o.offline = true;
    else if (a === "--json") o.json = true;
    else if (a === "--include-tests") o.includeTests = true;
    else o._ = (o._ || []).concat(a);
  }
  return o;
}

function privatePackages(cwd) {
  const f = path.join(cwd || ".", ".factory", "config.yaml");
  if (!fs.existsSync(f)) return [];
  try {
    const cfg = require("./yaml-lite").parse(fs.readFileSync(f, "utf-8"));
    return ((cfg.review || {}).private_packages || []).map(String);
  } catch {
    return [];
  }
}

async function run(cmd, o, cwd = ".") {
  const files = changedFiles(o.base, o.head, cwd);
  const before = (f) => contentAt(o.base, f.from || f.path, cwd);
  const after = (f) => contentAt(o.head, f.path, cwd);
  const added = (f) => addedLines(o.base, o.head, f.path, f.status, cwd);
  const result = {};
  let range = null;
  if (o.spec) {
    const spec = fs.existsSync(o.spec) ? fs.readFileSync(o.spec, "utf-8") : null;
    range = spec && o.task ? taskRange(spec, o.task) : null;
  }
  if (cmd === "tests" || cmd === "all") {
    result.tests = judgeTests(files, { added, before, after, allowed: range && range.length ? (p) => inRange(p, range) : null });
  }
  if (cmd === "deps" || cmd === "all") {
    const { found, unchecked } = newDeps(files, before, after);
    const r = await judgeDeps(found, { offline: o.offline, privatePatterns: privatePackages(cwd) });
    for (const u of unchecked) r.warnings.push({ type: "manifest-unchecked", file: u, message: `이 검사가 읽지 않는 의존성 파일이 바뀌었다: ${u}. 새 의존성을 사람이 확인한다` });
    if (o.offline && found.length) r.warnings.push({ type: "package-unverified", file: "", message: "--offline: 새 의존성의 실재를 확인하지 않았다" });
    result.deps = r;
  }
  if (cmd === "scope" || (cmd === "all" && o.spec)) {
    const r = { blocking: [], warnings: [] };
    if (!range) r.warnings.push({ type: "scope-unknown", file: o.spec || "", message: `tech-spec 12절에서 작업 ${o.task || "?"} 의 변경 파일 범위를 찾지 못했다. 범위 확인을 건너뛴다` });
    else {
      for (const f of files) {
        if (isTest(f.path)) continue;
        if (!inRange(f.path, range)) r.warnings.push({ type: "out-of-scope", file: f.path, message: `작업 파일 범위 밖 변경: ${f.path}` });
      }
    }
    result.scope = r;
  }
  if (cmd === "dup" || cmd === "all") {
    const tracked = (git(["ls-files"], { cwd }) || "").split("\n").filter(Boolean);
    const all = new Set(tracked);
    for (const f of files) if (f.status !== "D") all.add(f.path);
    const corpus = {};
    for (const p of all) {
      if (!CODE_EXT.test(p) || SKIP_DIRS.test(p) || (!o.includeTests && isTest(p))) continue;
      const full = path.join(cwd, p);
      if (!o.head && fs.existsSync(full) && fs.statSync(full).size > 512 * 1024) continue;
      const text = contentAt(o.head, p, cwd);
      if (text != null && text.length <= 512 * 1024) corpus[p] = text;
    }
    const changed = files
      .filter((f) => f.status !== "D" && corpus[f.path] != null)
      .map((f) => ({ file: f.path, added: added(f).map((r) => r.line) }));
    result.dup = { blocking: [], warnings: findDuplicates(changed, corpus, o.minLines).slice(0, 30) };
  }
  if (cmd === "contracts") {
    if (!o.oasdiff) throw Object.assign(new Error("--oasdiff <실행 파일> 이 필요하다"), { code: 2 });
    const adrTexts = files.filter((f) => f.status !== "D" && /^docs\/decisions\//.test(f.path)).map((f) => after(f) || "");
    result.contracts = judgeContracts(files, { before, after, adrTexts, runOasdiff: oasdiffRunner(o.oasdiff) });
  }
  return result;
}

function report(result) {
  const lines = [];
  let blocked = 0;
  const NAME = { tests: "시험 약화", deps: "새 의존성", scope: "작업 범위", dup: "중복 코드", contracts: "계약 호환" };
  for (const [k, r] of Object.entries(result)) {
    lines.push(`[${NAME[k] || k}] 차단 ${r.blocking.length}, 보고 ${r.warnings.length}${r.list ? `, 새 의존성 ${r.list.length}` : ""}`);
    for (const x of r.blocking) lines.push(`  차단: ${x.message}`);
    for (const x of r.list || []) lines.push(`  목록: ${x.message}`);
    for (const x of r.warnings) lines.push(`  보고: ${x.message}`);
    blocked += r.blocking.length;
  }
  return { text: lines.join("\n"), blocked };
}

module.exports = {
  isTest, judgeTests, parseAdded, taskRange, rangeTokens, inRange, globToRegex,
  npmDeps, gradleDeps, mavenDeps, newDeps, judgeDeps, exists,
  normalize, findDuplicates, contractKind, adrAllows, judgeContracts, run, report,
};

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  const COMMANDS = ["tests", "deps", "scope", "dup", "contracts", "all"];
  if (!COMMANDS.includes(cmd)) {
    console.error(`사용법: review-checks.js <${COMMANDS.join("|")}> [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>] [--offline] [--json] [--out <파일>]`);
    process.exit(2);
  }
  const o = opts(rest);
  if (cmd === "scope" && (!o.spec || !o.task)) {
    console.error("scope 에는 --spec 과 --task 가 필요하다");
    process.exit(2);
  }
  run(cmd, o)
    .then((result) => {
      const { text, blocked } = report(result);
      if (o.out) fs.writeFileSync(o.out, JSON.stringify(result, null, 2));
      console.log(o.json ? JSON.stringify(result, null, 2) : text);
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + text + "\n```\n");
      process.exit(blocked ? 1 : 0);
    })
    .catch((e) => {
      console.error(`::error::${e.message}`);
      process.exit(2);
    });
}

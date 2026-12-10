#!/usr/bin/env node
/**
 * review-checks.js — 에이전트가 쓴 코드에서 기계로 판정할 수 있는 실수를 찾는다(리뷰 전 검사)
 *
 *   node .claude/scripts/factory/review-checks.js tests  [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>]
 *       시험 약화: 시험 파일 삭제, 새로 넣은 건너뛰기·단독 실행 표시(@Disabled, it.skip, xit, .only 등)는 차단.
 *       단언 수·시험 수 감소, 작업 범위 밖 시험 파일 수정은 보고
 *   node .claude/scripts/factory/review-checks.js deps   [--base <ref>] [--head <ref>] [--offline] [--automerge]
 *       새 의존성 목록(npm package.json, Gradle, Maven pom.xml, PyPI requirements*.txt·pyproject.toml, Go go.mod, Cargo Cargo.toml)과
 *       레지스트리 실재 확인. 레지스트리에 없는 패키지는 차단. 레지스트리에 닿지 못하면 확인 못 함으로 차단한다(--offline 이면 보고만).
 *       유명 패키지(.claude/factory/popular-packages.json)와 이름이 비슷한 패키지, 유명 그룹 ID 와 비슷한 Maven 그룹은 보고한다.
 *       공급망(supply) 검사를 함께 돌린다
 *   node .claude/scripts/factory/review-checks.js supply [--base <ref>] [--head <ref>] [--automerge]
 *       자동 merge 를 멈춰야 하는 변경(보류): 에이전트 설정 파일(.claude/settings*.json, .claude/hooks/, .mcp.json, CLAUDE.md, AGENTS.md,
 *       .vscode/, .cursor/) 변경, 잠금 파일(package-lock.json, pnpm-lock.yaml, yarn.lock, poetry.lock, uv.lock, Cargo.lock, go.sum)에
 *       새로 생긴 하위 의존성, 새 설치 스크립트(잠금 파일의 hasInstallScript·requiresBuild, package.json 의 preinstall·install·postinstall)
 *   node .claude/scripts/factory/review-checks.js scope  --spec <tech-spec> --task <번호> [--base <ref>] [--head <ref>]
 *       바뀐 파일과 tech-spec 12절 작업 분해의 「변경 파일 범위」를 비교해 범위 밖 파일을 보고
 *   node .claude/scripts/factory/review-checks.js dup    [--base <ref>] [--head <ref>] [--min-lines 8] [--include-tests]
 *       바뀐 줄이 저장소의 다른 곳과 같은 코드 덩어리(정규화한 줄 min-lines 개 이상)인지 보고(재사용 대신 복사)
 *   node .claude/scripts/factory/review-checks.js contracts --base <ref> [--head <ref>] --oasdiff <실행 파일>
 *       바뀐 OpenAPI 계약을 기준과 비교해 하위 호환을 깨면 차단. 같은 변경에 그 계약 파일 이름을 적은 ADR 이 있으면 허용(의도한 변경).
 *       AsyncAPI 계약은 사람이 확인하도록 보고
 *   node .claude/scripts/factory/review-checks.js all    [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>] [--offline]
 *       tests, deps, supply, dup(그리고 --spec 이 있으면 scope)을 한 번에
 *   공통: --json 이면 결과를 JSON 으로 출력한다(리뷰 에이전트 입력용). --out <파일> 이면 JSON 을 파일로도 남긴다
 *   --automerge: 보류가 하나라도 있으면 차단처럼 종료 코드 1 로 끝낸다. 자동 merge 워크플로(dependabot-automerge.yml)가 쓴다.
 *       보류는 사람이 리뷰하면 merge 할 수 있는 변경이라 평소(CI, 작업 마감)에는 보고로만 다룬다
 *
 * --head 가 없으면 작업 트리(커밋하지 않은 변경과 새 파일 포함)를 본다. --base 기본값은 HEAD 다.
 * 종료 코드: 0 통과(보고와 보류만 있어도 0), 1 차단할 문제(--automerge 면 보류 포함), 2 사용법이나 git 오류.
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
const { agentConfigKind } = require("./agent-config");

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

/** PyPI 이름 정규화(PEP 503). 대소문자와 -, _, . 의 차이를 같은 이름으로 본다 */
const pypiName = (n) => String(n).toLowerCase().replace(/[-_.]+/g, "-");

/** 요구사항 문자열(PEP 508)의 패키지 이름과 버전 조건. 직접 주소(name @ url)와 로컬 경로는 레지스트리 패키지가 아니므로 null */
function pep508(spec) {
  const t = String(spec).trim();
  if (!t || /\s@\s/.test(t) || /^(git\+|https?:|file:|\.|\/)/.test(t)) return null;
  const m = t.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?/);
  if (!m) return null;
  return { name: pypiName(m[1]), version: (t.slice(m[0].length).split(";")[0].match(/[<>=!~].*/) || [""])[0].trim() };
}

/** requirements*.txt 의 패키지 이름과 버전 조건. 옵션 줄(-r, -e, --index-url)과 주석은 건너뛴다. 순수 함수 */
function requirementsDeps(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line || line.startsWith("-")) continue;
    const r = pep508(line);
    if (r) out[r.name] = r.version;
  }
  return out;
}

/** 대괄호 배열 본문에서 문자열 항목만 꺼낸다. 인라인 표({ include-group = "x" })는 제외한다 */
function tomlArrayStrings(body) {
  return [...String(body).replace(/\{[^}]*\}/g, " ").matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => (m[1] !== undefined ? m[1] : m[2]));
}

/**
 * pyproject.toml 의 의존성. PEP 621([project] dependencies, [project.optional-dependencies]), PEP 735([dependency-groups]),
 * uv 의 dev-dependencies, Poetry([tool.poetry.dependencies], [tool.poetry.group.<이름>.dependencies]). 경로, git, url 의존성은 제외. 순수 함수
 */
function pyprojectDeps(text) {
  const out = {};
  const lines = String(text || "").split(/\r?\n/);
  let table = "";
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].replace(/\s+#.*$/, "").trim();
    const h = t.match(/^\[{1,2}\s*([^\]]+?)\s*\]{1,2}$/);
    if (h) {
      table = h[1].replace(/["']/g, "");
      continue;
    }
    const kv = t.match(/^("?)([A-Za-z0-9_.-]+)\1\s*=\s*(.*)$/);
    if (!kv) continue;
    const key = kv[2];
    let value = kv[3];
    const arrayTable = (table === "project" && key === "dependencies") || table === "project.optional-dependencies" || table === "dependency-groups" || (table === "tool.uv" && key === "dev-dependencies");
    if (arrayTable && value.startsWith("[")) {
      let depth = (value.match(/\[/g) || []).length - (value.match(/\]/g) || []).length;
      while (depth > 0 && i + 1 < lines.length) {
        const next = lines[++i].replace(/\s+#.*$/, "");
        value += "\n" + next;
        depth += (next.match(/\[/g) || []).length - (next.match(/\]/g) || []).length;
      }
      for (const spec of tomlArrayStrings(value)) {
        const r = pep508(spec);
        if (r) out[r.name] = r.version;
      }
      continue;
    }
    if (/^tool\.poetry\.(dev-)?dependencies$/.test(table) || /^tool\.poetry\.group\.[^.]+\.dependencies$/.test(table)) {
      if (key.toLowerCase() === "python" || /\b(path|git|url)\s*=/.test(value)) continue;
      const ver = (value.match(/^["']([^"']*)["']/) || value.match(/version\s*=\s*["']([^"']*)["']/) || [])[1] || "";
      out[pypiName(key)] = ver;
    }
  }
  return out;
}

/** go.mod 의 require 모듈과 버전(블록과 한 줄 형식). replace, exclude 는 보지 않는다. 순수 함수 */
function goModDeps(text) {
  const out = {};
  let inBlock = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (inBlock) {
      if (line === ")") { inBlock = false; continue; }
      const m = line.match(/^(\S+)\s+(\S+)/);
      if (m) out[m[1]] = m[2];
      continue;
    }
    if (/^require\s*\($/.test(line)) { inBlock = true; continue; }
    const one = line.match(/^require\s+(\S+)\s+(\S+)/);
    if (one) out[one[1]] = one[2];
  }
  return out;
}

/**
 * Cargo.toml 의 의존성([dependencies], [dev-dependencies], [build-dependencies], [workspace.dependencies],
 * [target.<조건>.dependencies], [dependencies.<이름>] 형식). package = "<실제 이름>" 으로 바꾼 이름은 실제 이름으로,
 * 경로(path), git, workspace = true 의존성은 제외한다. 순수 함수
 */
function cargoDeps(text) {
  const out = {};
  const DEP_TABLE = /^(workspace\.|target\.[^\]]+?\.)?(dev-|build-)?dependencies$/;
  let table = "";
  let single = null; // [dependencies.<이름>] 표의 { name, skip, version }
  const flush = () => {
    if (single && !single.skip) out[single.name] = single.version || "";
    single = null;
  };
  for (const raw of String(text || "").split(/\r?\n/)) {
    const t = raw.replace(/\s+#.*$/, "").trim();
    const h = t.match(/^\[\s*([^\]]+?)\s*\]$/);
    if (h) {
      flush();
      table = h[1].replace(/["']/g, "");
      const sub = table.match(/^(?:workspace\.|target\..+?\.)?(?:dev-|build-)?dependencies\.([A-Za-z0-9_-]+)$/);
      if (sub) single = { name: sub[1], skip: false, version: "" };
      continue;
    }
    const kv = t.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
    if (!kv) continue;
    if (single) {
      if (/^(path|git|workspace)$/.test(kv[1])) single.skip = true;
      else if (kv[1] === "package") single.name = (kv[2].match(/["']([^"']+)["']/) || [])[1] || single.name;
      else if (kv[1] === "version") single.version = (kv[2].match(/["']([^"']+)["']/) || [])[1] || "";
      continue;
    }
    if (!DEP_TABLE.test(table)) continue;
    const value = kv[2];
    if (/\b(path|git)\s*=|\bworkspace\s*=\s*true/.test(value)) continue;
    const renamed = (value.match(/\bpackage\s*=\s*["']([^"']+)["']/) || [])[1];
    const ver = (value.match(/^["']([^"']*)["']/) || value.match(/version\s*=\s*["']([^"']*)["']/) || [])[1] || "";
    out[renamed || kv[1]] = ver;
  }
  flush();
  return out;
}

const MANIFESTS = [
  { re: /(^|\/)package\.json$/, eco: "npm", parse: npmDeps },
  { re: /(^|\/)build\.gradle(\.kts)?$|(^|\/)libs\.versions\.toml$/, eco: "maven", parse: gradleDeps },
  { re: /(^|\/)pom\.xml$/, eco: "maven", parse: mavenDeps },
  { re: /(^|\/)requirements[^/]*\.txt$/, eco: "pypi", parse: requirementsDeps },
  { re: /(^|\/)pyproject\.toml$/, eco: "pypi", parse: pyprojectDeps },
  { re: /(^|\/)go\.mod$/, eco: "go", parse: goModDeps },
  { re: /(^|\/)Cargo\.toml$/, eco: "cargo", parse: cargoDeps },
];
// 이 검사가 읽지 않는 의존성 파일. 바뀌면 사람이 보도록 보고한다
const OTHER_MANIFESTS = /(^|\/)(Pipfile|Gemfile|composer\.json|pubspec\.yaml|[^/]+\.csproj)$/;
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
    // crates.io 는 User-Agent 가 없는 요청을 거절한다
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json", "user-agent": "sw-factory-review-checks" } });
    let body = null;
    if (res.ok && /json/.test(res.headers.get("content-type") || "")) body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Go 모듈 프록시의 경로 표기. 대문자는 ! 와 소문자로 바꾼다 */
const goEscape = (m) => m.replace(/[A-Z]/g, (c) => "!" + c.toLowerCase());

/** 레지스트리 조회 주소. 순수 함수 */
function registryUrl(dep) {
  if (dep.eco === "npm") return `https://registry.npmjs.org/${dep.name.startsWith("@") ? "@" + encodeURIComponent(dep.name.slice(1)) : encodeURIComponent(dep.name)}`;
  if (dep.eco === "pypi") return `https://pypi.org/pypi/${encodeURIComponent(dep.name)}/json`;
  if (dep.eco === "go") return `https://proxy.golang.org/${goEscape(dep.name)}/@latest`;
  if (dep.eco === "cargo") return `https://crates.io/api/v1/crates/${encodeURIComponent(dep.name)}`;
  const [g, a] = dep.name.split(":");
  return `https://repo1.maven.org/maven2/${g.replace(/\./g, "/")}/${a}/maven-metadata.xml`;
}

/** 응답 본문에서 패키지를 처음 만든 시각. npm 은 time.created, PyPI 는 가장 이른 배포 시각, crates.io 는 crate.created_at */
function createdAt(dep, body) {
  if (!body) return undefined;
  if (dep.eco === "npm") return body.time && body.time.created;
  if (dep.eco === "cargo") return body.crate && body.crate.created_at;
  if (dep.eco === "pypi" && body.releases) {
    const times = Object.values(body.releases).flat().map((f) => f && f.upload_time_iso_8601).filter(Boolean).sort();
    return times[0];
  }
  return undefined;
}

/** 레지스트리에 실재하는지. 반환: { exists: true|false|null(확인 못 함), created } */
async function exists(dep, fetcher = fetchStatus) {
  const url = registryUrl(dep);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetcher(url);
      if (r.status === 200) return { exists: true, created: createdAt(dep, r.body) };
      // Go 모듈 프록시는 없는 모듈에 410 을 준다
      if (r.status === 404 || (dep.eco === "go" && r.status === 410)) return { exists: false };
    } catch {
      // 다시 한 번 시도한 뒤 확인 못 함으로 둔다
    }
  }
  return { exists: null };
}

// ─── 이름 유사성 ───────────────────────────────────────

/** 편집 거리(Damerau-Levenshtein 의 제한형). 이웃한 두 글자의 자리 바꿈(lodash → lodahs)도 한 번으로 센다. 순수 함수 */
function editDistance(a, b) {
  if (a === b) return 0;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** 비교용 이름. 생태계마다 레지스트리가 같은 이름으로 보는 차이(대소문자, -와 _)를 없앤다 */
function canonical(eco, name) {
  const n = String(name).toLowerCase();
  if (eco === "pypi") return pypiName(n);
  if (eco === "cargo") return n.replace(/_/g, "-");
  return n;
}

/** 이름이 비슷하다고 볼 거리. 짧은 이름은 우연히 비슷한 이름이 많아 1, 8자 이상은 2. 4자 미만은 보지 않는다 */
const nearLimit = (len) => (len < 4 ? 0 : len < 8 ? 1 : 2);

function loadPopular(file = path.join(__dirname, "..", "..", "factory", "popular-packages.json")) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return {};
  }
}

/**
 * 유명 패키지와 이름이 비슷한 새 의존성(이름 바꿔치기, Typosquatting 의심). 목록에 있는 이름 그대로면 보지 않는다.
 * Maven 은 group:artifact 전체 비교에 더해, 유명 artifact 를 다른 그룹이 배포한 경우와 유명 그룹 ID 접두사와 비슷한 그룹을 본다. 순수 함수
 */
function similarNames(dep, popular) {
  const out = [];
  const list = (popular && popular[dep.eco]) || [];
  const name = canonical(dep.eco, dep.name);
  const known = new Set(list.map((p) => canonical(dep.eco, p)));
  if (known.has(name)) return out;
  if (dep.eco === "maven") {
    const [g, a] = name.split(":");
    for (const p of known) {
      const [pg, pa] = p.split(":");
      if (pa === a && pg !== g && editDistance(pg, g) <= 2) out.push(`${p} 와 artifact 가 같고 그룹 ID 가 비슷하다`);
    }
    const groups = ((popular && popular.maven_groups) || []).map((x) => x.toLowerCase());
    if (!groups.some((pg) => g === pg || g.startsWith(pg + "."))) {
      for (const pg of groups) {
        const head = g.slice(0, pg.length);
        const d = editDistance(head, pg);
        if (d > 0 && d <= nearLimit(pg.length)) {
          out.push(`그룹 ID ${g} 가 유명 그룹 ${pg} 와 비슷하다(편집 거리 ${d})`);
          break;
        }
      }
    }
    return out;
  }
  for (const p of known) {
    const limit = nearLimit(p.length);
    if (!limit || Math.abs(p.length - name.length) > limit) continue;
    const d = editDistance(name, p);
    if (d > 0 && d <= limit) out.push(`유명 패키지 ${p} 와 이름이 비슷하다(편집 거리 ${d})`);
  }
  return out;
}

/** 새 의존성 판정. 없는 패키지는 차단, 확인 못 함은 offline 이 아니면 차단. 갓 만든 패키지와 유명 패키지와 이름이 비슷한 패키지는 보고 */
async function judgeDeps(found, { offline, privatePatterns = [], fetcher, now = Date.now(), popular = loadPopular() } = {}) {
  const blocking = [];
  const warnings = [];
  const list = [];
  for (const d of found) {
    list.push({ type: "new-dependency", file: d.file, message: `새 의존성(${d.eco}): ${d.name}${d.version ? " " + d.version : ""} — ${d.file}` });
    if (privatePatterns.some((p) => new RegExp(p).test(d.name))) continue;
    for (const why of similarNames(d, popular)) {
      warnings.push({ type: "package-similar-name", file: d.file, message: `${d.name}: ${why}. 이름 바꿔치기(Typosquatting)인지 레지스트리의 배포 주체와 내려받기 수로 확인한다` });
    }
    if (offline) continue;
    const r = await exists(d, fetcher);
    if (r.exists === false) blocking.push({ type: "package-not-found", file: d.file, message: `레지스트리에 없는 패키지: ${d.name} (${d.eco}). 이름을 잘못 썼거나 지어낸 패키지다` });
    else if (r.exists === null) blocking.push({ type: "package-unverified", file: d.file, message: `레지스트리에 닿지 못해 ${d.name} 의 실재를 확인하지 못했다. 네트워크가 없으면 --offline 으로 다시 돌리고 사람이 확인한다` });
    else if (r.created && now - Date.parse(r.created) < 30 * 24 * 3600 * 1000) warnings.push({ type: "package-new", file: d.file, message: `${d.name} 는 만든 지 30일이 안 된 패키지다(${String(r.created).slice(0, 10)}). 이름을 선점한 가짜 패키지인지 확인한다` });
  }
  return { blocking, warnings, list };
}

// ─── 공급망(자동 merge 보류) ───────────────────────────

/**
 * npm 잠금 파일(package-lock.json, npm-shrinkwrap.json)의 패키지. 반환: Map(이름 → { install: 설치 스크립트 여부 }).
 * lockfileVersion 2, 3 은 packages 의 node_modules 경로, 1 은 중첩된 dependencies 에서 읽는다. 순수 함수
 */
function npmLock(text) {
  const out = new Map();
  let j;
  try { j = JSON.parse(text || ""); } catch { return out; }
  const add = (name, install) => {
    if (!name) return;
    const prev = out.get(name);
    out.set(name, { install: !!install || !!(prev && prev.install) });
  };
  if (j.packages && typeof j.packages === "object") {
    for (const [key, v] of Object.entries(j.packages)) {
      if (!key || !v || v.link) continue;
      const i = key.lastIndexOf("node_modules/");
      add(i >= 0 ? key.slice(i + "node_modules/".length) : v.name, v.hasInstallScript);
    }
  } else {
    const walk = (deps) => {
      for (const [name, v] of Object.entries(deps || {})) {
        add(name, false);
        if (v && v.dependencies) walk(v.dependencies);
      }
    };
    walk(j.dependencies);
  }
  return out;
}

/** 이름@버전 꼴에서 이름. 스코프(@scope/name)의 앞 @ 는 이름에 포함한다 */
function nameOfSpec(spec) {
  const s = String(spec).trim().replace(/^["']|["']$/g, "").replace(/^\//, "").replace(/\(.*$/, "");
  const at = s.indexOf("@", 1);
  return at > 0 ? s.slice(0, at) : s;
}

/** pnpm-lock.yaml 의 packages 절. requiresBuild: true 는 설치 스크립트. 순수 함수 */
function pnpmLock(text) {
  const out = new Map();
  let inPackages = false;
  let current = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      current = null;
      continue;
    }
    if (!inPackages) continue;
    const key = line.match(/^ {2}(\S.*):\s*$/);
    if (key) {
      current = nameOfSpec(key[1]);
      if (!out.has(current)) out.set(current, { install: false });
      continue;
    }
    if (current && /^ {4}requiresBuild:\s*true\s*$/.test(line)) out.get(current).install = true;
  }
  return out;
}

/** yarn.lock(classic, berry)의 항목 머리줄에서 이름. 순수 함수 */
function yarnLock(text) {
  const out = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!/^\S.*:\s*$/.test(line) || line.startsWith("#") || /^"?__metadata/.test(line)) continue;
    for (const spec of line.replace(/:\s*$/, "").split(/,\s*/)) {
      const name = nameOfSpec(spec);
      if (name) out.set(name, { install: false });
    }
  }
  return out;
}

/** [[package]] 표마다 name 을 쓰는 잠금 파일(poetry.lock, uv.lock, Cargo.lock). 순수 함수 */
function tomlPackageLock(eco) {
  return (text) => {
    const out = new Map();
    for (const chunk of String(text || "").split(/^\[\[package\]\]\s*$/m).slice(1)) {
      const m = chunk.match(/^name\s*=\s*"([^"]+)"/m);
      if (m) out.set(canonical(eco, m[1]), { install: false });
    }
    return out;
  };
}

/** go.sum 의 모듈 경로. 순수 함수 */
function goSum(text) {
  const out = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^(\S+)\s+v\S+\s+h1:/);
    if (m) out.set(m[1], { install: false });
  }
  return out;
}

const LOCKFILES = [
  { re: /(^|\/)(package-lock|npm-shrinkwrap)\.json$/, eco: "npm", parse: npmLock },
  { re: /(^|\/)pnpm-lock\.yaml$/, eco: "npm", parse: pnpmLock },
  { re: /(^|\/)yarn\.lock$/, eco: "npm", parse: yarnLock },
  { re: /(^|\/)(poetry|uv)\.lock$/, eco: "pypi", parse: tomlPackageLock("pypi") },
  { re: /(^|\/)Cargo\.lock$/, eco: "cargo", parse: tomlPackageLock("cargo") },
  { re: /(^|\/)go\.sum$/, eco: "go", parse: goSum },
];

// 의존성을 설치할 때 자동으로 실행되는 package.json 스크립트
const INSTALL_HOOKS = ["preinstall", "install", "postinstall"];

function installScripts(text) {
  try {
    const s = JSON.parse(text || "{}").scripts || {};
    return Object.fromEntries(INSTALL_HOOKS.filter((k) => s[k]).map((k) => [k, String(s[k])]));
  } catch {
    return {};
  }
}

/**
 * 자동 merge 를 멈춰야 하는 변경. 반환: { blocking: [], warnings, hold }. hold 항목은 사람이 리뷰하면 merge 할 수 있는 변경이다.
 *   - 에이전트 설정 파일 변경: 의존성 갱신 PR 에 섞여 들어오면 다음 세션에서 실행된다
 *   - 잠금 파일에 새로 생긴 하위 의존성: 버전 갱신에 끼어든 패키지는 package.json 에 보이지 않는다
 *   - 새 설치 스크립트: 설치만 해도 코드가 실행된다
 * 순수 함수라 시험한다
 */
function judgeSupply(files, before, after) {
  const warnings = [];
  const hold = [];
  for (const f of files) {
    const kind = agentConfigKind(f.path) || (f.from && agentConfigKind(f.from));
    if (kind) hold.push({ type: "agent-config-changed", file: f.path, message: `에이전트 설정 파일(${kind})이 바뀌었다: ${f.path}. 다음 세션의 동작이 바뀌므로 사람이 리뷰한다` });
    if (f.status === "D" || SKIP_DIRS.test(f.path)) continue;
    const lock = LOCKFILES.find((x) => x.re.test(f.path));
    if (lock) {
      const b = f.status === "A" ? new Map() : lock.parse(before(f));
      const a = lock.parse(after(f));
      const added = [...a.keys()].filter((n) => !b.has(n)).sort();
      if (added.length) {
        const shown = added.slice(0, 30).join(", ") + (added.length > 30 ? ` 외 ${added.length - 30}개` : "");
        hold.push({ type: "lock-new-package", file: f.path, packages: added, message: `${f.path} 에 새 하위 의존성 ${added.length}개: ${shown}. 버전 갱신에 끼어든 패키지인지 사람이 확인한다` });
      }
      for (const [n, v] of a) {
        if (v.install && !(b.get(n) || {}).install) hold.push({ type: "install-script-new", file: f.path, message: `${n} 에 설치 스크립트(install, postinstall 등)가 새로 생겼다(${f.path}). 설치만 해도 실행되는 코드이므로 사람이 확인한다` });
      }
      continue;
    }
    if (/(^|\/)package\.json$/.test(f.path)) {
      const b = f.status === "A" ? {} : installScripts(before(f));
      const a = installScripts(after(f));
      for (const [k, v] of Object.entries(a)) {
        if (b[k] !== v) hold.push({ type: "install-script-new", file: f.path, message: `${f.path} 의 ${k} 스크립트가 새로 생기거나 바뀌었다: ${v.slice(0, 200)}` });
      }
    }
  }
  return { blocking: [], warnings, hold };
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
    else if (a === "--automerge") o.automerge = true;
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
  if (cmd === "deps" || cmd === "supply" || cmd === "all") {
    result.supply = judgeSupply(files, before, after);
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

/** 결과 글과 차단 수, 보류 수. 보류(자동 merge 를 멈출 변경)는 평소에는 보고처럼 다루고 --automerge 에서만 종료 코드에 반영한다 */
function report(result) {
  const lines = [];
  let blocked = 0;
  let held = 0;
  const NAME = { tests: "시험 약화", deps: "새 의존성", supply: "공급망", scope: "작업 범위", dup: "중복 코드", contracts: "계약 호환" };
  for (const [k, r] of Object.entries(result)) {
    const hold = r.hold || [];
    lines.push(`[${NAME[k] || k}] 차단 ${r.blocking.length}${r.hold ? `, 보류 ${hold.length}` : ""}, 보고 ${r.warnings.length}${r.list ? `, 새 의존성 ${r.list.length}` : ""}`);
    for (const x of r.blocking) lines.push(`  차단: ${x.message}`);
    for (const x of hold) lines.push(`  보류: ${x.message}`);
    for (const x of r.list || []) lines.push(`  목록: ${x.message}`);
    for (const x of r.warnings) lines.push(`  보고: ${x.message}`);
    blocked += r.blocking.length;
    held += hold.length;
  }
  return { text: lines.join("\n"), blocked, held };
}

module.exports = {
  isTest, judgeTests, parseAdded, taskRange, rangeTokens, inRange, globToRegex,
  npmDeps, gradleDeps, mavenDeps, requirementsDeps, pyprojectDeps, goModDeps, cargoDeps, newDeps, judgeDeps, exists, registryUrl,
  editDistance, similarNames, npmLock, pnpmLock, yarnLock, tomlPackageLock, goSum, judgeSupply,
  normalize, findDuplicates, contractKind, adrAllows, judgeContracts, run, report,
};

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  const COMMANDS = ["tests", "deps", "supply", "scope", "dup", "contracts", "all"];
  if (!COMMANDS.includes(cmd)) {
    console.error(`사용법: review-checks.js <${COMMANDS.join("|")}> [--base <ref>] [--head <ref>] [--spec <tech-spec> --task <번호>] [--offline] [--automerge] [--json] [--out <파일>]`);
    process.exit(2);
  }
  const o = opts(rest);
  if (cmd === "scope" && (!o.spec || !o.task)) {
    console.error("scope 에는 --spec 과 --task 가 필요하다");
    process.exit(2);
  }
  run(cmd, o)
    .then((result) => {
      const { text, blocked, held } = report(result);
      if (o.out) fs.writeFileSync(o.out, JSON.stringify(result, null, 2));
      console.log(o.json ? JSON.stringify(result, null, 2) : text);
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + text + "\n```\n");
      process.exit(blocked || (o.automerge && held) ? 1 : 0);
    })
    .catch((e) => {
      console.error(`::error::${e.message}`);
      process.exit(2);
    });
}

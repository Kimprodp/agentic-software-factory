#!/usr/bin/env node
/**
 * factory-update.js — 제품에 설치한 팩토리를 새 버전으로 반영하고, 제품에서 고친 팩토리 파일을 팩토리 저장소로 올린다
 *
 *   node .claude/scripts/factory/factory-update.js scan                         설치 기록(.factory/installed-templates.json)에 템플릿에서 만든 파일을 등록
 *   node .claude/scripts/factory/factory-update.js plan --source <팩토리 경로>    설치 버전과 원본 버전, 그 사이 변경 내역, 반영할 템플릿 파일, 제품에서 고친 팩토리 파일
 *   node .claude/scripts/factory/factory-update.js local --source <팩토리 경로>   제품에서 고친 팩토리 파일(설치 버전과 다른 .claude 파일, 고친 copy 파일)
 *   node .claude/scripts/factory/factory-update.js apply --source <팩토리 경로>   템플릿에서 만든 파일에 새 버전 반영(copy 는 교체, base 는 3-way 병합). install.sh --force 뒤에 실행
 *   node .claude/scripts/factory/factory-update.js config --source <팩토리 경로>  설정(.factory/config.yaml)에 새 항목을 기본값으로 추가
 *   node .claude/scripts/factory/factory-update.js upstream --source <팩토리 경로> --branch <이름> [--only <제품 경로>,...]
 *        제품에서 고친 팩토리 파일을 팩토리 저장소의 새 브랜치에 3-way 병합으로 반영(커밋과 PR 은 커맨드가 수행).
 *        제품에만 해당하는 수정(제품 이름, 서버 주소 등)은 --only 로 제외한다
 *
 * 버전: 설치 버전은 .claude/factory-version 첫 줄(install.sh 가 git describe --tags 로 기록). 원본 버전은 팩토리 저장소의 git describe.
 * 옛 템플릿은 팩토리 저장소의 git 이력에서 읽는다(git show <버전>:<경로>). 제품에 템플릿 사본을 보관하지 않는다.
 * 템플릿에서 만든 파일 목록은 .claude/factory/template-map.json 이다. 분리 저장소 구성에서 워크플로 원본은 .factory/workflows/ 에 있다.
 * 변경 내역은 팩토리 저장소의 CHANGELOG.md(「## vX.Y.Z」 절마다 「변경」과 「업데이트 조치」)에서 읽는다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MANIFEST = path.join(".factory", "installed-templates.json");
const MAP = path.join(__dirname, "..", "..", "factory", "template-map.json");
// 제품에서 고쳐도 팩토리 수정으로 보지 않는 .claude 경로(설치가 만들거나 기계마다 다른 것)
const LOCAL_ONLY = [/^\.claude\/rules\//, /^\.claude\/state\//, /^\.claude\/node_modules\//, /^\.claude\/settings\.local\.json$/, /^\.claude\/factory-version$/, /^\.claude\/package-lock\.json$/];

function root() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, ...opts });
}

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return fallback; }
}

function read(p) {
  try { return fs.readFileSync(p, "utf-8"); } catch { return null; }
}

function normalize(text) {
  return text === null ? null : String(text).replace(/\r\n/g, "\n");
}

/** 설치 기록의 버전 문자열을 git 리비전으로. v1.2.0-3-g12ab → 12ab, -dirty 는 제거. 순수 함수 */
function revOf(version) {
  const v = String(version || "").trim().replace(/-dirty$/, "");
  const m = v.match(/-g([0-9a-f]{7,40})$/);
  return m ? m[1] : v;
}

/** 버전 비교용 숫자 배열. v1.2.3 → [1,2,3], 형식이 아니면 null. 순수 함수 */
function semver(v) {
  const m = String(v || "").match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : null;
}

function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** CHANGELOG 에서 from 초과 to 이하 버전의 절. 순수 함수 */
function changelogBetween(text, from, to) {
  const out = [];
  const lo = semver(from);
  const hi = semver(to);
  const parts = normalize(text || "").split(/^## /m).slice(1);
  for (const p of parts) {
    const ver = p.split("\n")[0].trim().split(/\s/)[0];
    const s = semver(ver);
    if (!s) continue;
    if (lo && cmp(s, lo) <= 0) continue;
    if (hi && cmp(s, hi) > 0) continue;
    out.push({ version: ver, text: `## ${p.trim()}` });
  }
  return out.sort((a, b) => cmp(semver(a.version), semver(b.version)));
}

function installedVersion(dir = root()) {
  return (read(path.join(dir, ".claude", "factory-version")) || "").split(/\r?\n/)[0].trim();
}

function sourceVersion(src) {
  const r = sh("git", ["-C", src, "describe", "--tags", "--always", "--dirty"]);
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

/** 팩토리 저장소의 특정 버전 파일 내용. 없으면 null */
function showAt(src, version, rel) {
  const r = sh("git", ["-C", src, "show", `${revOf(version)}:${rel.replace(/\\/g, "/")}`]);
  return r.status === 0 ? normalize(r.stdout) : null;
}

function layout(dir) {
  try { return require("./repo-layout").layoutOf(require("./yaml-lite").parse(read(path.join(dir, ".factory", "config.yaml")) || "") || {}); } catch { return "single"; }
}

/** 분리 저장소 구성의 워크플로 원본 위치 반영. 순수 함수 */
function destFor(dest, splitLayout) {
  if (splitLayout && /^\.github\/workflows\/[^/]+\.yml$/.test(dest)) return path.posix.join(".factory/workflows", path.posix.basename(dest));
  return dest;
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, base));
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

/** 템플릿 목록을 파일 단위로 펼친다(폴더 항목은 템플릿 폴더의 파일마다) */
function expandMap(srcTemplatesDir) {
  const map = readJson(MAP, { files: [] }).files;
  const out = [];
  for (const f of map) {
    if (f.template.endsWith("/")) {
      for (const rel of listFiles(path.join(srcTemplatesDir, f.template))) out.push({ template: f.template + rel, dest: f.dest + rel, mode: f.mode, when: f.when });
    } else out.push(f);
  }
  return out;
}

/** 제품 폴더에 있는 템플릿 파일을 설치 기록에 등록한다. 이미 등록한 것은 두고 새로 생긴 것만 더한다 */
function scan(dir = root()) {
  const manifest = readJson(path.join(dir, MANIFEST), { entries: [] });
  const split = layout(dir) === "split";
  const version = installedVersion(dir);
  const have = new Set(manifest.entries.map((e) => e.dest));
  const added = [];
  const all = expandMap(path.join(dir, ".claude", "templates"));
  // 같은 파일을 만드는 템플릿이 둘이면 조건(when) 파일이 있는 쪽을 쓴다(예: 서비스가 여럿이면 ci-services.yml)
  const pick = all.filter((f) => (f.when ? fs.existsSync(path.join(dir, f.when)) : !all.some((g) => g.when && g.dest === f.dest && fs.existsSync(path.join(dir, g.when)))));
  for (const f of pick) {
    const dest = destFor(f.dest, split);
    if (have.has(dest) || !fs.existsSync(path.join(dir, dest))) continue;
    const e = { dest, template: `.claude/templates/${f.template}`, mode: f.mode, version };
    manifest.entries.push(e);
    have.add(dest);
    added.push(e);
  }
  manifest.entries.sort((a, b) => a.dest.localeCompare(b.dest));
  fs.mkdirSync(path.join(dir, ".factory"), { recursive: true });
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2) + "\n");
  return added;
}

/** 템플릿 파일 하나의 반영 방식. 순수 함수 */
function decide({ mode, ours, base, theirs }) {
  if (theirs === null) return "template-removed";
  if (base === theirs) return "unchanged";
  if (ours === theirs) return "already";
  if (base === null) return ours === null ? "add" : "merge";
  if (ours === base) return "replace";
  return mode === "copy" ? "merge-copy-modified" : "merge";
}

/** git merge-file 로 3-way 병합. { text, conflicts } */
function merge3(ours, base, theirs) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fu-"));
  const [o, b, t] = ["ours", "base", "theirs"].map((n) => path.join(d, n));
  fs.writeFileSync(o, ours || "");
  fs.writeFileSync(b, base || "");
  fs.writeFileSync(t, theirs || "");
  const r = sh("git", ["merge-file", "-p", "-L", "제품", "-L", "이전 템플릿", "-L", "새 템플릿", o, b, t]);
  fs.rmSync(d, { recursive: true, force: true });
  return { text: r.stdout, conflicts: r.status > 0 ? r.status : 0 };
}

function templatePlan(dir, src) {
  const manifest = readJson(path.join(dir, MANIFEST), { entries: [] });
  const out = [];
  for (const e of manifest.entries) {
    const ours = normalize(read(path.join(dir, e.dest)));
    const base = showAt(src, e.version, e.template);
    const theirs = normalize(read(path.join(src, e.template)));
    out.push({ ...e, action: decide({ mode: e.mode, ours, base, theirs }), ours, base, theirs });
  }
  return out;
}

/** 제품에서 고친 팩토리 파일. .claude 는 설치 버전과 다른 파일, copy 템플릿 파일은 설치 기록의 버전과 다른 파일 */
function localChanges(dir, src) {
  const ver = installedVersion(dir);
  const out = [];
  const tracked = sh("git", ["-C", src, "ls-tree", "-r", "--name-only", revOf(ver), ".claude"]);
  if (tracked.status !== 0) throw new Error(`팩토리 저장소에서 설치 버전 ${ver} 을 찾지 못했다. 팩토리 저장소를 최신으로 받았는지 확인한다`);
  for (const rel of tracked.stdout.split("\n").filter(Boolean)) {
    if (LOCAL_ONLY.some((re) => re.test(rel))) continue;
    const mine = normalize(read(path.join(dir, rel)));
    if (mine === null) continue;
    if (mine !== showAt(src, ver, rel)) out.push({ kind: "factory", path: rel, upstream: rel });
  }
  for (const e of readJson(path.join(dir, MANIFEST), { entries: [] }).entries) {
    if (e.mode !== "copy") continue;
    const mine = normalize(read(path.join(dir, e.dest)));
    const base = showAt(src, e.version, e.template);
    if (mine !== null && base !== null && mine !== base) out.push({ kind: "template-copy", path: e.dest, upstream: e.template, version: e.version });
  }
  return out;
}

function apply(dir, src) {
  const ver = sourceVersion(src);
  const manifestPath = path.join(dir, MANIFEST);
  const manifest = readJson(manifestPath, { entries: [] });
  const result = [];
  for (const p of templatePlan(dir, src)) {
    const entry = manifest.entries.find((e) => e.dest === p.dest);
    if (["unchanged", "template-removed"].includes(p.action)) { result.push({ dest: p.dest, action: p.action }); continue; }
    if (p.action === "already" || p.action === "replace" || p.action === "add") {
      if (p.action !== "already") fs.writeFileSync(path.join(dir, p.dest), p.theirs);
      entry.version = ver;
      result.push({ dest: p.dest, action: p.action });
      continue;
    }
    const m = merge3(p.ours, p.base, p.theirs);
    fs.writeFileSync(path.join(dir, p.dest), m.text);
    entry.version = ver;
    result.push({ dest: p.dest, action: m.conflicts ? "conflict" : "merged", conflicts: m.conflicts, copyModified: p.action === "merge-copy-modified" });
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return result;
}

/** 맨 위 키 블록. { 키: { start, end, children: { 키: { start, end } } } }. 순수 함수 */
function yamlBlocks(text) {
  const lines = normalize(text).split("\n");
  const out = {};
  let top = null;
  let child = null;
  lines.forEach((l, i) => {
    const t = l.match(/^([A-Za-z_][\w-]*):/);
    if (t) {
      if (top) { out[top].end = i; if (child) out[top].children[child].end = i; }
      top = t[1];
      child = null;
      out[top] = { start: i, end: lines.length, children: {} };
      return;
    }
    const c = l.match(/^ {2}([A-Za-z_][\w-]*):/);
    if (top && c) {
      if (child) out[top].children[child].end = i;
      child = c[1];
      out[top].children[child] = { start: i, end: lines.length };
    }
  });
  if (top && child) out[top].children[child].end = lines.length;
  return { lines, blocks: out };
}

/** 설정에 없는 항목을 템플릿에서 가져와 추가한 텍스트와 추가한 키 목록. 순수 함수 */
function migrateConfigText(productText, templateText) {
  const p = yamlBlocks(productText);
  const t = yamlBlocks(templateText);
  const added = [];
  const lines = p.lines.slice();
  const inserts = [];
  for (const [key, tb] of Object.entries(t.blocks)) {
    const pb = p.blocks[key];
    if (!pb) {
      const body = t.lines.slice(tb.start, tb.end);
      while (body.length && !body[body.length - 1].trim()) body.pop();
      let at = lines.length;
      while (at > 0 && !lines[at - 1].trim()) at--;
      inserts.push({ at, text: [""].concat(body) });
      added.push(key);
      continue;
    }
    // 한 줄 값(예: level: A1)이면 아래 항목을 비교하지 않는다
    for (const [ck, cb] of Object.entries(tb.children)) {
      if (pb.children[ck] || Object.keys(pb.children).length === 0 && /^[A-Za-z_][\w-]*:\s*\S/.test(p.lines[pb.start].replace(/#.*$/, ""))) continue;
      let at = pb.end;
      while (at > pb.start + 1 && !lines[at - 1].trim()) at--;
      inserts.push({ at, text: t.lines.slice(cb.start, cb.end).filter((l) => l.trim()) });
      added.push(`${key}.${ck}`);
    }
  }
  inserts.sort((a, b) => b.at - a.at).forEach((ins) => lines.splice(ins.at, 0, ...ins.text));
  return { text: lines.join("\n"), added };
}

function upstream(dir, src, branch, only) {
  if (!/^[\w./-]+$/.test(branch || "")) throw new Error("--branch <이름> 이 필요하다");
  const changes = localChanges(dir, src).filter((c) => !only || only.includes(c.path));
  if (!changes.length) return { branch, files: [] };
  const status = sh("git", ["-C", src, "status", "--porcelain"]);
  if (status.stdout.trim()) throw new Error("팩토리 저장소에 커밋하지 않은 변경이 있다. 정리한 뒤 다시 실행한다");
  sh("git", ["-C", src, "fetch", "-q", "origin", "main"]);
  const baseRef = sh("git", ["-C", src, "rev-parse", "--verify", "-q", "origin/main"]).status === 0 ? "origin/main" : "main";
  const sw = sh("git", ["-C", src, "switch", "-c", branch, baseRef]);
  if (sw.status !== 0) throw new Error(`팩토리 저장소에 브랜치를 만들지 못했다: ${sw.stderr.trim()}`);
  const ver = installedVersion(dir);
  const files = [];
  for (const c of changes) {
    const theirs = normalize(read(path.join(dir, c.path)));
    const base = showAt(src, c.version || ver, c.upstream);
    const ours = normalize(read(path.join(src, c.upstream)));
    const m = merge3(ours, base, theirs);
    fs.mkdirSync(path.dirname(path.join(src, c.upstream)), { recursive: true });
    fs.writeFileSync(path.join(src, c.upstream), m.text);
    files.push({ path: c.upstream, from: c.path, conflicts: m.conflicts });
  }
  return { branch, files };
}

function opt(argv, k) {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const [cmd] = argv;
  const dir = root();
  const src = opt(argv, "--source");
  const needSrc = () => {
    if (!src || !fs.existsSync(path.join(src, "install.sh"))) throw new Error("--source <팩토리 저장소 경로> 가 필요하다(install.sh 가 있는 폴더)");
  };
  if (cmd === "scan") {
    const added = scan(dir);
    console.log(added.length ? `설치 기록에 ${added.length}개 등록:\n${added.map((e) => `  ${e.dest} (${e.mode})`).join("\n")}` : "새로 등록할 템플릿 파일 없음");
    return 0;
  }
  needSrc();
  if (cmd === "plan") {
    const from = installedVersion(dir);
    const to = sourceVersion(src);
    console.log(`설치 버전: ${from || "(기록 없음)"}\n원본 버전: ${to}`);
    const notes = changelogBetween(read(path.join(src, "CHANGELOG.md")), from, to);
    console.log(notes.length ? `\n# 변경 내역\n\n${notes.map((n) => n.text).join("\n\n")}` : "\n변경 내역: 해당 버전 절 없음(태그가 없거나 같은 버전)");
    const plan = templatePlan(dir, src).filter((p) => !["unchanged"].includes(p.action));
    console.log(`\n# 템플릿 파일 반영 ${plan.length}건`);
    plan.forEach((p) => console.log(`  ${p.dest}: ${p.action} (${p.mode})`));
    const local = localChanges(dir, src);
    console.log(`\n# 제품에서 고친 팩토리 파일 ${local.length}건${local.length ? " — 반영 전에 팩토리 저장소로 올릴지 정한다(upstream)" : ""}`);
    local.forEach((c) => console.log(`  ${c.path}${c.kind === "template-copy" ? ` (템플릿 ${c.upstream})` : ""}`));
    return 0;
  }
  if (cmd === "local") {
    const local = localChanges(dir, src);
    local.forEach((c) => console.log(`${c.path}\t${c.upstream}`));
    if (!local.length) console.log("제품에서 고친 팩토리 파일 없음");
    return 0;
  }
  if (cmd === "apply") {
    const r = apply(dir, src);
    const show = r.filter((x) => x.action !== "unchanged");
    show.forEach((x) => console.log(`${x.dest}: ${x.action}${x.conflicts ? ` (충돌 ${x.conflicts}곳)` : ""}${x.copyModified ? " — 제품에서 고친 copy 파일" : ""}`));
    if (!show.length) console.log("반영할 템플릿 파일 없음");
    if (layout(dir) === "split") {
      const done = require("./workflow-split").syncAll(dir);
      if (done.length) console.log(`워크플로 생성: ${done.join(", ")}`);
    }
    return r.some((x) => x.action === "conflict") ? 3 : 0;
  }
  if (cmd === "config") {
    const p = path.join(dir, ".factory", "config.yaml");
    const t = path.join(src, ".claude", "templates", "factory-config.yaml");
    const r = migrateConfigText(read(p) || "", read(t) || "");
    if (r.added.length) fs.writeFileSync(p, r.text.replace(/\n*$/, "\n"));
    console.log(r.added.length ? `설정에 추가: ${r.added.join(", ")}` : "설정에 추가할 항목 없음");
    return 0;
  }
  if (cmd === "upstream") {
    const only = opt(argv, "--only");
    const r = upstream(dir, src, opt(argv, "--branch"), only ? only.split(",").map((s) => s.trim()) : null);
    if (!r.files.length) { console.log("팩토리 저장소로 올릴 수정 없음"); return 0; }
    console.log(`팩토리 저장소 브랜치 ${r.branch} 에 반영:`);
    r.files.forEach((f) => console.log(`  ${f.path} ← ${f.from}${f.conflicts ? ` (충돌 ${f.conflicts}곳)` : ""}`));
    return r.files.some((f) => f.conflicts) ? 3 : 0;
  }
  console.error("사용법: factory-update.js scan | plan | local | apply | config | upstream (머리 주석 참조)");
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { revOf, semver, changelogBetween, decide, merge3, migrateConfigText, destFor, expandMap };

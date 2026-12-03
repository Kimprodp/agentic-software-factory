#!/usr/bin/env node
/**
 * repo-layout.js — 저장소 구성(단일, 분리)과 분리 저장소 구성의 git 작업
 *
 * 저장소 구성은 설정 repo.layout 으로 정한다.
 *   single  단일 저장소 구성. 제품 저장소 하나에 코드, 팩토리, 문서를 모두 둔다
 *   split   분리 저장소 구성. 코드는 제품 저장소에, 팩토리와 문서(WORK_PATHS)는 작업 저장소(repo.work_repo, 비공개)에 둔다.
 *           repo.product_paths 에 지정한 문서(파일, 폴더)는 작업 저장소 경로 안에 있어도 제품 저장소에 둔다
 * 두 구성 모두 작업 폴더의 배치는 같다. 분리 구성은 작업 저장소의 git 정보를 제품 저장소의 .git/work 에 두고,
 * 같은 작업 폴더를 두 저장소가 경로로 나눠 관리한다. 경로 구분은 커밋하지 않는 제외 설정(.git/info/exclude, .git/work/info/exclude)에 두어
 * 제품 저장소에 팩토리 파일 이름이 남지 않게 한다.
 *
 *   node .claude/scripts/factory/repo-layout.js layout                       구성 출력(single 또는 split)
 *   node .claude/scripts/factory/repo-layout.js init --repo <owner/name> [--url <원격 주소>]   작업 저장소 연결. 원격에 main 이 있으면 받아 온다
 *   node .claude/scripts/factory/repo-layout.js status                       두 저장소의 브랜치와 변경 파일
 *   node .claude/scripts/factory/repo-layout.js branch <이름>                두 저장소에 같은 이름의 브랜치를 만들고 전환
 *   node .claude/scripts/factory/repo-layout.js switch <이름>                두 저장소를 같은 브랜치로 전환(작업 저장소에 없으면 만든다)
 *   node .claude/scripts/factory/repo-layout.js add <경로>...                경로를 소속 저장소에 나눠 스테이징
 *   node .claude/scripts/factory/repo-layout.js commit -m "<메시지>" [-- <경로>...]   두 저장소에 같은 메시지로 커밋(스테이징한 것이 있는 저장소만)
 *   node .claude/scripts/factory/repo-layout.js push [-u]                    두 저장소의 현재 브랜치를 푸시
 *   node .claude/scripts/factory/repo-layout.js sync                         제품 저장소의 기본 브랜치에 merge 된 슬라이스 브랜치를 작업 저장소 main 에 합친다
 *   node .claude/scripts/factory/repo-layout.js work <git 인자>...           작업 저장소에 git 명령 실행
 *   node .claude/scripts/factory/repo-layout.js owner <경로>                 경로의 소속(product 또는 work)
 *   node .claude/scripts/factory/repo-layout.js excludes                     두 저장소의 경로 구분 설정만 다시 쓴다(러너가 작업 저장소를 받은 뒤 호출)
 *
 * 단일 저장소 구성에서는 branch, switch, add, commit, push 가 제품 저장소의 git 명령과 같게 동작하고 sync 는 아무것도 하지 않는다.
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

// 분리 저장소 구성에서 작업 저장소가 관리하는 경로. 끝이 / 이면 폴더
const WORK_PATHS = [".claude/", ".factory/", "docs/", "AGENTS.md", "CLAUDE.md", ".mcp.json"];
// 작업 저장소의 재사용 워크플로 파일 이름 끝. 제품 저장소의 호출 파일과 같은 폴더(.github/workflows/)에 놓인다
const IMPL_SUFFIX = "-impl.yml";
const WORK_GIT_DIR = path.join(".git", "work");
const MARK = "# repo-layout: 작업 저장소 경로(커밋하지 않는 설정)";

function norm(p) {
  return String(p).replace(/\\/g, "/").replace(/^\.?\//, "");
}

function matches(rel, w) {
  return w.endsWith("/") ? rel === w.slice(0, -1) || rel.startsWith(w) : rel === w;
}

/** 설정 repo.product_paths: 작업 저장소 경로 안에 있지만 제품 저장소에 둘 파일과 폴더(예: docs/product/prd.md, docs/product/features/). 순수 함수 */
function productPathsOf(config) {
  return [].concat(((config && config.repo) || {}).product_paths || []).map(norm).filter(Boolean);
}

/** 경로의 소속. 작업 저장소 경로면 "work", 그 밖은 "product". product_paths 에 지정한 경로는 작업 저장소 경로 안에 있어도 "product". 순수 함수 */
function ownerOf(p, workPaths = WORK_PATHS, productPaths = []) {
  const rel = norm(p);
  if (/^\.github\/workflows\/[^/]+-impl\.ya?ml$/.test(rel)) return "work";
  if (productPaths.some((pp) => matches(rel, pp))) return "product";
  return workPaths.some((w) => matches(rel, w)) ? "work" : "product";
}

/** 경로 목록을 소속별로 나눈다. 순수 함수 */
function partition(paths, workPaths = WORK_PATHS, productPaths = []) {
  const out = { product: [], work: [] };
  for (const p of paths) out[ownerOf(p, workPaths, productPaths)].push(p);
  return out;
}

/**
 * 제외한 폴더 안의 경로를 다시 포함하는 줄. git 은 상위 폴더가 제외되면 그 안의 파일을 다시 포함할 수 없으므로,
 * 작업 저장소 폴더부터 대상의 상위 폴더까지 「폴더 안 전부 제외 → 다음 단계 폴더 다시 포함」을 반복한다. 순수 함수
 */
function reincludeLines(workPaths, productPaths) {
  const exclude = new Map(); // 깊이별 「/<폴더>/*」
  const include = new Map(); // 깊이별 「!/<경로>」
  const add = (m, depth, line) => { if (!m.has(depth)) m.set(depth, []); if (!m.get(depth).includes(line)) m.get(depth).push(line); };
  for (const pp of productPaths) {
    const w = workPaths.find((x) => x.endsWith("/") && pp.startsWith(x) && pp !== x);
    if (!w) continue;
    const segs = pp.replace(/\/$/, "").split("/");
    const isDir = pp.endsWith("/");
    const base = w.replace(/\/$/, "").split("/").length;
    for (let d = base; d < segs.length; d++) {
      const dir = segs.slice(0, d).join("/");
      const child = segs.slice(0, d + 1).join("/") + (d + 1 < segs.length || isDir ? "/" : "");
      add(exclude, d, `/${dir}/*`);
      add(include, d, `!/${child}`);
    }
  }
  const out = [];
  for (const d of [...new Set([...exclude.keys(), ...include.keys()])].sort((a, b) => a - b)) out.push(...(exclude.get(d) || []), ...(include.get(d) || []));
  return out;
}

/** 제품 저장소의 .git/info/exclude 에 넣을 줄. 작업 저장소 경로를 무시하고, product_paths 는 다시 포함한다. 순수 함수 */
function productExcludeLines(workPaths = WORK_PATHS, productPaths = []) {
  const re = reincludeLines(workPaths, productPaths);
  const parents = new Set(productPaths.map((pp) => workPaths.find((x) => x.endsWith("/") && pp.startsWith(x) && pp !== x)).filter(Boolean));
  // 다시 포함할 경로가 있는 폴더는 「/<폴더>/」 대신 「/<폴더>/*」 로 제외해야 안쪽을 되살릴 수 있다(reincludeLines 가 그 줄을 만든다)
  const base = workPaths.filter((w) => !parents.has(w)).map((w) => `/${w}`);
  return [MARK, ...base, ...re, `/.github/workflows/*${IMPL_SUFFIX}`, "/.draft/", "/.claude.backup-*/"];
}

// 작업 저장소에서도 커밋하지 않는 팩토리 실행 파일. 단일 저장소 구성에서 install.sh 가 .gitignore 에 넣는 항목과 같다
const WORK_RUNTIME = [
  "/.claude/node_modules/", "/.claude/state/perf-baseline.json", "/.claude/state/tools-installed.json", "/.claude/settings.local.json",
  "/.claude/scripts/*/reports/", "/.claude/scripts/*/snapshots/", "/.claude/scripts/*/mockups/", "/.claude/scripts/design-review/shotgun/",
  "/.factory/run-state.json", "/.factory/run-log.jsonl", "/.factory/parallel/", "/.factory/ops-out/", "/.factory/diagram-check/",
];

// 작업 저장소의 줄바꿈 규칙(.git/work/info/attributes). 제품 저장소의 .gitattributes 에 팩토리 경로를 두지 않기 위함
const WORK_ATTRIBUTES = ["*.sh text eol=lf", "*.bash text eol=lf", "*.env text eol=lf", "*.env.example text eol=lf", ".claude/templates/deploy/** text eol=lf", ".claude/templates/infra/** text eol=lf"];

/** 단일 저장소 구성에서 install.sh 가 넣은 팩토리 블록을 지운다(제품 저장소 .gitignore, .gitattributes). 순수 함수 */
function withoutFactoryBlock(text, marker) {
  const lines = String(text || "").split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(marker));
  if (i < 0) return text;
  let j = i + 1;
  while (j < lines.length && lines[j].trim() !== "") j++;
  return lines.slice(0, i).concat(lines.slice(j + 1)).join("\n").replace(/\n{3,}/g, "\n\n");
}

/** 작업 저장소의 info/exclude. 모든 경로를 무시하고 작업 저장소 경로만 되살린다. 순수 함수 */
function workExcludeLines(workPaths = WORK_PATHS, productPaths = []) {
  return [MARK, "/*", ...workPaths.map((w) => `!/${w}`), "!/.github/", "/.github/*", "!/.github/workflows/", "/.github/workflows/*", `!/.github/workflows/*${IMPL_SUFFIX}`, ...WORK_RUNTIME, ...productPaths.map((pp) => `/${pp}`)];
}

/** 제외 설정 파일 내용에 줄을 넣는다. 이미 있는 표시 블록은 교체한다. 순수 함수 */
function withBlock(text, lines) {
  const kept = String(text || "").split(/\r?\n/);
  const i = kept.indexOf(MARK);
  let base = kept;
  if (i >= 0) {
    let j = i + 1;
    while (j < kept.length && kept[j] !== "" ) j++;
    base = kept.slice(0, i).concat(kept.slice(j + 1));
  }
  const head = base.join("\n").replace(/\n+$/, "");
  return (head ? head + "\n\n" : "") + lines.join("\n") + "\n\n";
}

function root() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function loadConfig(dir = root()) {
  try {
    return require("./yaml-lite").parse(fs.readFileSync(path.join(dir, ".factory", "config.yaml"), "utf-8")) || {};
  } catch {
    return {};
  }
}

/** 설정의 저장소 구성. 순수 함수 */
function layoutOf(config) {
  const r = (config && config.repo) || {};
  return r.layout === "split" ? "split" : "single";
}

function git(args, opts = {}) {
  const r = spawnSync("git", args, { cwd: root(), encoding: "utf-8", ...opts });
  if (opts.check !== false && r.status !== 0) throw new Error(`git ${args.join(" ")} 실패: ${(r.stderr || r.stdout || "").trim()}`);
  return r;
}

function workArgs(args) {
  return ["--git-dir", path.join(root(), WORK_GIT_DIR), "--work-tree", root(), ...args];
}

function wgit(args, opts) {
  return git(workArgs(args), opts);
}

function hasWork() {
  return fs.existsSync(path.join(root(), WORK_GIT_DIR, "HEAD"));
}

function requireSplit() {
  if (layoutOf(loadConfig()) !== "split") return false;
  if (!hasWork()) throw new Error("분리 저장소 구성인데 작업 저장소가 연결되어 있지 않다: node .claude/scripts/factory/repo-layout.js init --repo <owner/name>");
  return true;
}

function currentBranch(fn) {
  return fn(["branch", "--show-current"]).stdout.trim();
}

function writeExcludes() {
  const pe = path.join(root(), ".git", "info", "exclude");
  fs.mkdirSync(path.dirname(pe), { recursive: true });
  const pps = productPathsOf(loadConfig());
  fs.writeFileSync(pe, withBlock(fs.existsSync(pe) ? fs.readFileSync(pe, "utf-8") : "", productExcludeLines(WORK_PATHS, pps)));
  const we = path.join(root(), WORK_GIT_DIR, "info", "exclude");
  fs.mkdirSync(path.dirname(we), { recursive: true });
  fs.writeFileSync(we, withBlock(fs.existsSync(we) ? fs.readFileSync(we, "utf-8") : "", workExcludeLines(WORK_PATHS, pps)));
  fs.writeFileSync(path.join(root(), WORK_GIT_DIR, "info", "attributes"), WORK_ATTRIBUTES.join("\n") + "\n");
}

/** 제품 저장소의 .gitignore 와 .gitattributes 에서 팩토리 블록을 지운다. 바꾼 파일 목록을 반환한다 */
function cleanProductFiles() {
  const changedFiles = [];
  for (const [file, marker] of [[".gitignore", "# sw-factory 런타임"], [".gitattributes", "# sw-factory 줄바꿈"]]) {
    const p = path.join(root(), file);
    if (!fs.existsSync(p)) continue;
    const before = fs.readFileSync(p, "utf-8");
    let after = withoutFactoryBlock(before, marker);
    if (file === ".gitattributes" && after !== before) after = after.replace(/\n*$/, "\n") + "\n# 줄바꿈\n*.sh text eol=lf\n*.bash text eol=lf\n*.env text eol=lf\n*.env.example text eol=lf\n";
    if (file === ".gitignore") after = after.split("\n").filter((l) => l.trim() !== ".draft/").join("\n");
    if (after !== before) {
      fs.writeFileSync(p, after.replace(/^\n+/, ""));
      changedFiles.push(file);
    }
  }
  return changedFiles;
}

function init(repo, url) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "")) throw new Error("--repo <owner/name> 이 필요하다");
  if (!fs.existsSync(path.join(root(), ".git"))) throw new Error("제품 저장소(.git)가 없다. git init 이나 clone 을 먼저 한다");
  if (!hasWork()) {
    git(["init", "-q", "--bare", path.join(root(), WORK_GIT_DIR)]);
    wgit(["config", "core.bare", "false"]);
    wgit(["remote", "add", "origin", url || `https://github.com/${repo}.git`]);
  }
  writeExcludes();
  const cleaned = cleanProductFiles();
  if (cleaned.length) console.log(`제품 저장소의 ${cleaned.join(", ")} 에서 팩토리 항목을 지웠다. 제품 저장소에 커밋한다`);
  const remote = wgit(["ls-remote", "--heads", "origin", "main"], { check: false });
  if (remote.status === 0 && remote.stdout.trim()) {
    wgit(["fetch", "-q", "origin", "main:refs/remotes/origin/main"]);
    // 작업 폴더에 이미 있는 파일(설치한 .claude 등)을 덮어쓰지 않도록 브랜치만 맞추고, 없는 파일만 받아 온다
    wgit(["symbolic-ref", "HEAD", "refs/heads/main"]);
    wgit(["reset", "-q", "--mixed", "origin/main"]);
    wgit(["branch", "-q", "--set-upstream-to", "origin/main", "main"], { check: false });
    const missing = wgit(["ls-files", "--deleted"]).stdout.split("\n").filter(Boolean);
    if (missing.length) wgit(["checkout", "-q", "--", ...missing]);
    console.log(`작업 저장소 연결: ${repo} (원격 main 을 받아 옴)`);
  } else {
    wgit(["symbolic-ref", "HEAD", "refs/heads/main"]);
    console.log(`작업 저장소 연결: ${repo} (원격이 비어 있음. 첫 커밋 뒤 push 한다)`);
  }
  console.log("제품 저장소는 작업 저장소 경로를 무시한다(.git/info/exclude). 이 설정은 커밋되지 않는다");
}

function changed(fn) {
  return fn(["status", "--porcelain", "--untracked-files=all"]).stdout.split("\n").filter(Boolean).map((l) => l.slice(3));
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "layout") {
    console.log(layoutOf(loadConfig()));
    return 0;
  }
  if (cmd === "excludes") {
    if (!hasWork()) throw new Error("작업 저장소(.git/work)가 없다");
    writeExcludes();
    return 0;
  }
  if (cmd === "owner") {
    console.log(ownerOf(rest[0] || "", WORK_PATHS, productPathsOf(loadConfig())));
    return 0;
  }
  if (cmd === "init") {
    const i = rest.indexOf("--repo");
    const u = rest.indexOf("--url");
    init(i >= 0 ? rest[i + 1] : (loadConfig().repo || {}).work_repo, u >= 0 ? rest[u + 1] : undefined);
    return 0;
  }
  const split = requireSplit();
  const both = (args, opts) => {
    git(args, opts);
    if (split) wgit(args, opts);
  };
  if (cmd === "status") {
    console.log(`제품 저장소 [${currentBranch(git)}]`);
    changed(git).forEach((f) => console.log(`  ${f}`));
    if (split) {
      console.log(`작업 저장소 [${currentBranch(wgit)}]`);
      changed(wgit).forEach((f) => console.log(`  ${f}`));
    }
    return 0;
  }
  if (cmd === "branch") {
    if (!rest[0]) throw new Error("브랜치 이름이 필요하다");
    both(["switch", "-q", "-c", rest[0]]);
    console.log(`브랜치 생성: ${rest[0]}${split ? " (제품, 작업 저장소)" : ""}`);
    return 0;
  }
  if (cmd === "switch") {
    if (!rest[0]) throw new Error("브랜치 이름이 필요하다");
    git(["switch", "-q", rest[0]]);
    if (split) {
      const has = wgit(["rev-parse", "--verify", "-q", rest[0]], { check: false }).status === 0;
      wgit(has ? ["switch", "-q", rest[0]] : ["switch", "-q", "-c", rest[0]]);
    }
    console.log(`브랜치 전환: ${rest[0]}`);
    return 0;
  }
  if (cmd === "add") {
    const parts = split ? partition(rest, WORK_PATHS, productPathsOf(loadConfig())) : { product: rest, work: [] };
    if (parts.product.length) git(["add", "--", ...parts.product]);
    if (parts.work.length) wgit(["add", "--", ...parts.work]);
    const cached = (fn) => fn(["diff", "--cached", "--name-only"], { check: false }).stdout.split("\n").filter(Boolean).length;
    console.log(`스테이징된 파일: 제품 ${cached(git)}개${split ? `, 작업 ${cached(wgit)}개` : ""}`);
    return 0;
  }
  if (cmd === "commit") {
    const m = rest.indexOf("-m");
    if (m < 0 || !rest[m + 1]) throw new Error('-m "<메시지>" 가 필요하다');
    const msg = rest[m + 1];
    const dd = rest.indexOf("--");
    if (dd >= 0) main(["add", ...rest.slice(dd + 1)]);
    const staged = (fn) => fn(["diff", "--cached", "--quiet"], { check: false }).status !== 0;
    let n = 0;
    if (staged(git)) { git(["commit", "-q", "-m", msg]); n++; console.log(`제품 저장소 커밋: ${git(["rev-parse", "--short", "HEAD"]).stdout.trim()}`); }
    if (split && staged(wgit)) { wgit(["commit", "-q", "-m", msg]); n++; console.log(`작업 저장소 커밋: ${wgit(["rev-parse", "--short", "HEAD"]).stdout.trim()}`); }
    if (!n) console.log("스테이징한 변경이 없다");
    return 0;
  }
  if (cmd === "push") {
    const up = rest.includes("-u");
    const pushOne = (fn, label) => {
      const b = currentBranch(fn);
      fn(["push", "-q", ...(up ? ["-u"] : []), "origin", b], { stdio: "inherit" });
      console.log(`${label} 푸시: ${b}`);
    };
    pushOne(git, "제품 저장소");
    if (split) pushOne(wgit, "작업 저장소");
    return 0;
  }
  if (cmd === "sync") {
    if (!split) return 0;
    const base = (loadConfig().repo || {}).base || "main";
    git(["fetch", "-q", "origin", base], { check: false });
    const branches = wgit(["for-each-ref", "--format=%(refname:short)", "refs/heads/"]).stdout.split("\n").filter((b) => b && b !== "main");
    const cur = currentBranch(wgit);
    let merged = 0;
    for (const b of branches) {
      const tip = git(["rev-parse", "--verify", "-q", b], { check: false });
      if (tip.status !== 0) continue;
      if (git(["merge-base", "--is-ancestor", tip.stdout.trim(), `origin/${base}`], { check: false }).status !== 0) continue;
      if (cur !== "main") wgit(["switch", "-q", "main"]);
      wgit(["merge", "-q", "--no-ff", "-m", `Merge ${b}`, b]);
      wgit(["branch", "-q", "-d", b]);
      merged++;
      console.log(`작업 저장소: ${b} 를 main 에 합침(제품 저장소 ${base} 에 merge 됨)`);
    }
    if (merged) wgit(["push", "-q", "origin", "main"], { stdio: "inherit" });
    else console.log("합칠 작업 저장소 브랜치 없음");
    return 0;
  }
  if (cmd === "work") {
    if (!split) throw new Error("단일 저장소 구성에는 작업 저장소가 없다");
    const r = wgit(rest, { check: false, stdio: "inherit" });
    return r.status === null ? 1 : r.status;
  }
  console.error("사용법: repo-layout.js layout | init | status | branch | switch | add | commit | push | sync | work | owner (머리 주석 참조)");
  return 2;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { WORK_PATHS, IMPL_SUFFIX, WORK_RUNTIME, withoutFactoryBlock, productPathsOf, reincludeLines, ownerOf, partition, productExcludeLines, workExcludeLines, withBlock, layoutOf };

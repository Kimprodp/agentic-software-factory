#!/usr/bin/env node
/**
 * pr-meta.js — PR 의 제목 형식, 담당자, 라벨, 마일스톤을 정해 PR 을 생성한다. 커맨드는 gh pr create 대신 이 스크립트를 호출한다
 *
 *   node .claude/scripts/factory/pr-meta.js create --title "<제목>" --body-file <파일> [--base main] [--milestone "<제목>"] [--label <라벨>]...
 *        제목 형식을 확인하고, 저장소에 없는 라벨을 생성(labels.js sync)한 뒤, 담당자와 라벨과 마일스톤을 붙여 gh pr create 를 실행한다
 *   node .claude/scripts/factory/pr-meta.js check-title "<제목>"            제목 형식 확인. 어긋나면 종료 코드 1
 *   node .claude/scripts/factory/pr-meta.js labels --title "<제목>" [--base main]   붙일 라벨을 한 줄씩 출력
 *   node .claude/scripts/factory/pr-meta.js branch <슬라이스 ID>          슬라이스 브랜치 이름(milestones.md 의 슬라이스 종류로 feat/ 또는 infra/)
 *   node .claude/scripts/factory/pr-meta.js milestone open "<제목>" [--description "<목표>"]   GitHub 마일스톤을 생성(이미 있으면 유지)
 *   node .claude/scripts/factory/pr-meta.js milestone close "<제목>"         GitHub 마일스톤을 닫음
 *
 * 제목 형식: <유형>(<범위>): <한국어 요약>. 범위는 선택이며 모듈 ID 를 쓴다. 하위 호환이 깨지면 유형 뒤에 ! 를 붙인다
 *   유형: feat, fix, refactor, perf, test, docs, infra(환경 구성: 워크플로, 빌드, 배포, 서버 설정을 함께 바꿈), build, ci, chore, deps, release, improve
 * 브랜치: 기능 슬라이스 feat/<슬라이스 ID>, 인프라 슬라이스 infra/<슬라이스 ID>, 수정 fix/<이슈 번호>-<설명> 또는 fix/<설명>, 그 밖은 release/v, hotfix/v, patch/v, ops/
 * 라벨: 제목의 유형에서 유형 라벨 하나, 바뀐 파일 경로에서 영역 라벨(BE, FE). 경로 규칙은 설정 github.areas 로 바꿀 수 있다
 * 담당자: 설정 github.assignee. 비어 있으면 code_owners 의 첫 사용자
 *
 * 규칙: 외부 의존성 없음. GitHub 호출은 gh CLI.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const TYPES = ["feat", "fix", "refactor", "perf", "test", "docs", "infra", "build", "ci", "chore", "deps", "release", "improve"];
const TITLE = new RegExp(`^(${TYPES.join("|")})(\\([a-z0-9][a-z0-9-]*\\))?!?: \\S.*$`);

// 제목의 유형 → 유형 라벨. 라벨 이름은 .claude/factory/labels.json 의 「유형」 묶음과 같다
const TYPE_LABEL = {
  feat: "✨ 기능", fix: "🐛 버그", refactor: "♻️ 리팩터링", perf: "♻️ 리팩터링", test: "🧪 테스트", docs: "📝 문서",
  infra: "🔧 인프라", build: "🔧 인프라", ci: "🔧 인프라", chore: "🔧 인프라", deps: "⬆️ 의존성", release: "🚀 출시", improve: "💡 개선",
};

// 영역 판정의 기본 경로 규칙. 앞의 규칙이 먼저 적용된다. 팩토리 파일과 문서, 배포 설정은 영역을 매기지 않는다
const DEFAULT_AREAS = [
  { label: null, re: /^(\.claude|\.factory|\.github|docs|deploy|infra)\/|^(AGENTS|CLAUDE|README)\.md$/ },
  { label: "FE", re: /(^|\/)(web|frontend|client)\/|\.(tsx|jsx|vue|svelte|css|scss|html)$/ },
  { label: "BE", re: /^(src|server|backend|services?|app)\/|\.(py|java|kt|go|rs|cs|rb|php|sql)$/ },
];

// 팩토리가 만드는 브랜치. slice/ 는 이전 버전의 슬라이스 브랜치
const FACTORY_BRANCH = /^(feat\/|infra\/|slice\/|fix\/|release\/v|hotfix\/v|patch\/v|ops\/|docs\/kickoff)/;

/** 슬라이스 브랜치 이름. 인프라 슬라이스는 infra/, 기능 슬라이스는 feat/. 순수 함수 */
function sliceBranch(slice, kind = "feature") {
  return `${kind === "infra" ? "infra" : "feat"}/${slice}`;
}

/** milestones.md 의 슬라이스 표에서 슬라이스의 종류. 행에 「인프라」가 있으면 infra. 순수 함수 */
function sliceKind(milestonesText, slice) {
  const row = String(milestonesText || "").split(/\r?\n/).find((l) => /^\s*\|/.test(l) && l.split("|")[1] && l.split("|")[1].trim().split(/\s/)[0] === slice);
  return row && /인프라/.test(row) ? "infra" : "feature";
}

/** 제목 형식 확인. 어긋나면 이유, 맞으면 null. 순수 함수 */
function titleProblem(title) {
  const t = String(title || "").trim();
  if (TITLE.test(t)) return null;
  return `PR 제목 형식이 아니다: 「${t}」. <유형>(<범위>): <요약> 으로 쓴다. 유형: ${TYPES.join(", ")}. 예: feat(loans): 대여 요청 API`;
}

function typeOf(title) {
  const m = String(title || "").trim().match(TITLE);
  return m ? m[1] : null;
}

/** 경로 규칙. 설정 github.areas({ FE: [정규식 문자열], BE: [...] })가 있으면 그것을 앞에 둔다 */
function areaRules(config) {
  const custom = ((config && config.github) || {}).areas || {};
  const rules = [];
  for (const [label, pats] of Object.entries(custom)) for (const p of [].concat(pats || [])) rules.push({ label, re: new RegExp(p) });
  return rules.concat(DEFAULT_AREAS);
}

/** 붙일 라벨: 유형 하나와 영역. 순수 함수 */
function labelsFor({ title, files = [], config = {}, extra = [] }) {
  const out = [];
  const type = typeOf(title);
  if (type) out.push(TYPE_LABEL[type]);
  const rules = areaRules(config);
  for (const f of files) {
    const hit = rules.find((r) => r.re.test(f));
    if (hit && hit.label && !out.includes(hit.label)) out.push(hit.label);
  }
  for (const l of extra) if (l && !out.includes(l)) out.push(l);
  return out;
}

/** 담당자. 설정 github.assignee, 없으면 code_owners 의 첫 사용자(팀이 아닌 @아이디). 순수 함수 */
function assigneeOf(config = {}) {
  const a = ((config.github || {}).assignee || "").replace(/^@/, "").trim();
  if (a) return a;
  const owner = [].concat(config.code_owners || []).map((x) => String(x).trim()).find((x) => /^@[^/]+$/.test(x));
  return owner ? owner.slice(1) : "";
}

function loadConfig(root = ".") {
  try {
    return require("./yaml-lite").parse(fs.readFileSync(path.join(root, ".factory", "config.yaml"), "utf-8")) || {};
  } catch {
    return {};
  }
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf-8", ...opts });
}

function changedFiles(base) {
  const r = run("git", ["diff", "--name-only", `${base}...HEAD`]);
  return r.status === 0 ? r.stdout.split("\n").filter(Boolean) : [];
}

function opt(argv, k) {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

function optAll(argv, k) {
  const out = [];
  argv.forEach((a, i) => { if (a === k && argv[i + 1]) out.push(argv[i + 1]); });
  return out;
}

function milestone(action, title, description) {
  const list = run("gh", ["api", "repos/{owner}/{repo}/milestones?state=all&per_page=100", "--jq", ".[] | [.number, .title, .state] | @tsv"]);
  if (list.status !== 0) throw new Error(`마일스톤 목록을 읽지 못했다: ${list.stderr.trim()}`);
  const found = list.stdout.split("\n").filter(Boolean).map((l) => l.split("\t")).find(([, t]) => t === title);
  if (action === "open") {
    if (found) return console.log(`마일스톤 유지: ${title}(${found[2]})`);
    const args = ["api", "repos/{owner}/{repo}/milestones", "-f", `title=${title}`];
    if (description) args.push("-f", `description=${description}`);
    const r = run("gh", args);
    if (r.status !== 0) throw new Error(`마일스톤을 만들지 못했다: ${r.stderr.trim()}`);
    return console.log(`마일스톤 생성: ${title}`);
  }
  if (action === "close") {
    if (!found) return console.log(`닫을 마일스톤이 없다: ${title}`);
    const r = run("gh", ["api", "-X", "PATCH", `repos/{owner}/{repo}/milestones/${found[0]}`, "-f", "state=closed"]);
    if (r.status !== 0) throw new Error(`마일스톤을 닫지 못했다: ${r.stderr.trim()}`);
    return console.log(`마일스톤 닫음: ${title}`);
  }
  throw new Error("milestone 은 open 또는 close");
}

/**
 * 분리 저장소 구성의 PR 대상. 노트북에서는 제품 저장소 PR 만 만든다(작업 저장소의 같은 이름 브랜치는 merge 뒤 repo-layout.js sync 가 합친다).
 * 러너에서는 작업 저장소에 바뀐 문서가 있으면 작업 저장소 PR 도 만든다(러너 기록은 사람이 확인 후 merge). 순수 함수
 */
function prTargets({ layout, runner, productChanged, workChanged }) {
  if (layout !== "split") return { product: true, work: false };
  return { product: productChanged || !workChanged, work: runner && workChanged };
}

function workChangedFiles() {
  const args = ["--git-dir", path.join(".git", "work"), "--work-tree", ".", "diff", "--name-only", "origin/main...HEAD"];
  const r = run("git", args);
  return r.status === 0 ? r.stdout.split("\n").filter(Boolean) : [];
}

function createSplitAware({ args, title, bodyFile, base, assignee, productChanged }) {
  const layout = require("./repo-layout").layoutOf(loadConfig());
  const workRepo = (loadConfig().repo || {}).work_repo;
  const runner = process.env.GITHUB_ACTIONS === "true";
  const t = prTargets({ layout, runner, productChanged, workChanged: layout === "split" && workChangedFiles().length > 0 });
  let productUrl = "";
  if (t.product) {
    const r = run("gh", args, { stdio: ["inherit", "pipe", "inherit"] });
    if (r.status !== 0) return r.status === null ? 1 : r.status;
    productUrl = r.stdout.trim();
    console.log(productUrl);
  }
  if (t.work) {
    if (!workRepo) { console.error("repo.work_repo 가 없어 작업 저장소 PR 을 만들지 못했다"); return 1; }
    // 링크는 작업 저장소 PR 에서 제품 PR 로만 건다. 제품 저장소에는 작업 저장소를 언급하지 않는다
    const wb = path.join(require("os").tmpdir(), `pr-work-${process.pid}.md`);
    fs.writeFileSync(wb, fs.readFileSync(bodyFile, "utf-8") + (productUrl ? `\n\n제품 저장소 PR: ${productUrl}\n` : ""));
    const branch = run("git", ["--git-dir", path.join(".git", "work"), "branch", "--show-current"]).stdout.trim();
    const wargs = ["pr", "create", "--repo", workRepo, "--head", branch, "--base", "main", "--title", title, "--body-file", wb];
    if (assignee) wargs.push("--assignee", assignee);
    const r = run("gh", wargs, { stdio: "inherit" });
    fs.rmSync(wb, { force: true });
    if (r.status !== 0) return r.status === null ? 1 : r.status;
  }
  if (!t.product && !t.work) console.log("만들 PR 이 없다. 문서만 바꾼 노트북 작업은 작업 저장소 main 에 커밋한다");
  return 0;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const config = loadConfig();
  if (cmd === "check-title") {
    const p = titleProblem(rest[0]);
    if (p) { console.error(p); return 1; }
    return 0;
  }
  if (cmd === "labels") {
    const title = opt(rest, "--title");
    labelsFor({ title, files: changedFiles(opt(rest, "--base") || "main"), config }).forEach((l) => console.log(l));
    return 0;
  }
  if (cmd === "branch") {
    let text = "";
    try { text = fs.readFileSync(path.join("docs", "progress", "milestones.md"), "utf-8"); } catch { /* 없으면 기능 슬라이스 */ }
    console.log(sliceBranch(rest[0], sliceKind(text, rest[0])));
    return 0;
  }
  if (cmd === "milestone") {
    milestone(rest[0], rest[1], opt(rest, "--description"));
    return 0;
  }
  if (cmd === "create") {
    const title = opt(rest, "--title");
    const bodyFile = opt(rest, "--body-file");
    const base = opt(rest, "--base") || "main";
    const p = titleProblem(title);
    if (p) { console.error(p); return 1; }
    if (!bodyFile) { console.error("--body-file 이 필요하다"); return 2; }
    const sync = run("node", [path.join(__dirname, "labels.js"), "sync"]);
    if (sync.status !== 0) console.error(`라벨 동기화 실패. 저장소에 없는 라벨은 PR 생성을 실패시킬 수 있다: ${sync.stderr.trim()}`);
    const labels = labelsFor({ title, files: changedFiles(base), config, extra: optAll(rest, "--label") });
    const args = ["pr", "create", "--title", title, "--body-file", bodyFile, "--base", base];
    const assignee = assigneeOf(config);
    if (assignee) args.push("--assignee", assignee);
    for (const l of labels) args.push("--label", l);
    const ms = opt(rest, "--milestone");
    if (ms) args.push("--milestone", ms);
    return createSplitAware({ args, title, bodyFile, base, assignee, productChanged: changedFiles(base).length > 0 });
  }
  console.error("사용법: pr-meta.js create | check-title | labels | milestone open|close (머리 주석 참조)");
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { titleProblem, typeOf, labelsFor, assigneeOf, sliceBranch, sliceKind, prTargets, FACTORY_BRANCH, TYPE_LABEL, TYPES };

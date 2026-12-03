const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const rl = require("./repo-layout");
const ws = require("./workflow-split");
const guard = require("../../hooks/repo-layout-guard");
const prMeta = require("./pr-meta");

test("repo-layout: 경로의 소속과 제외 설정", () => {
  assert.equal(rl.ownerOf("docs/product/prd.md"), "work");
  assert.equal(rl.ownerOf(".claude/scripts/factory/run.js"), "work");
  assert.equal(rl.ownerOf("AGENTS.md"), "work");
  assert.equal(rl.ownerOf(".github/workflows/ci-impl.yml"), "work");
  assert.equal(rl.ownerOf(".github/workflows/ci.yml"), "product");
  assert.equal(rl.ownerOf("src/app.py"), "product");
  assert.equal(rl.ownerOf("docsx/a.md"), "product");
  assert.deepEqual(rl.partition(["src/a.py", "docs/b.md", "README.md"]), { product: ["src/a.py", "README.md"], work: ["docs/b.md"] });
  assert.ok(rl.productExcludeLines().includes("/docs/"));
  assert.ok(rl.workExcludeLines().includes("/*"));
  assert.ok(rl.workExcludeLines().includes("!/.claude/"));
  assert.equal(rl.layoutOf({ repo: { layout: "split" } }), "split");
  assert.equal(rl.layoutOf({}), "single");
  const once = rl.withBlock("a\n", ["# repo-layout: 작업 저장소 경로(커밋하지 않는 설정)", "/x/"]);
  assert.equal(rl.withBlock(once, ["# repo-layout: 작업 저장소 경로(커밋하지 않는 설정)", "/y/"]).match(/repo-layout/g).length, 1, "표시 블록은 교체한다");
  assert.equal(rl.withoutFactoryBlock("a\n\n# sw-factory 런타임\n.claude/x\n\nb\n", "# sw-factory 런타임"), "a\n\nb\n");
});

test("repo-layout: 한 작업 폴더를 두 저장소가 나눠 커밋하고, merge 된 슬라이스 브랜치를 작업 저장소 main 에 합친다", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rl-"));
  const g = (cwd, ...a) => {
    const r = spawnSync("git", a, { cwd, encoding: "utf-8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  g(tmp, "init", "-q", "--bare", "-b", "main", "prod.git");
  g(tmp, "init", "-q", "--bare", "-b", "main", "work.git");
  const p = path.join(tmp, "p");
  g(tmp, "init", "-q", "-b", "main", "p");
  g(p, "remote", "add", "origin", path.join(tmp, "prod.git"));
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) g(p, "config", k, v);
  fs.mkdirSync(path.join(p, ".factory"), { recursive: true });
  fs.mkdirSync(path.join(p, "docs"));
  fs.mkdirSync(path.join(p, "src"));
  fs.writeFileSync(path.join(p, ".factory", "config.yaml"), "repo:\n  layout: split\n  work_repo: o/w\n");
  fs.writeFileSync(path.join(p, "docs", "d.md"), "doc\n");
  fs.writeFileSync(path.join(p, "src", "a.py"), "code\n");
  fs.writeFileSync(path.join(p, ".gitignore"), "x.log\n\n# sw-factory 런타임\n.claude/node_modules/\n.draft/\n");
  const script = path.join(__dirname, "repo-layout.js");
  const run = (...a) => {
    const r = spawnSync("node", [script, ...a], { cwd: p, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: p } });
    assert.equal(r.status, 0, `repo-layout ${a.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  run("init", "--repo", "o/w", "--url", path.join(tmp, "work.git"));
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) g(p, "--git-dir", path.join(p, ".git", "work"), "config", k, v);
  assert.equal(fs.readFileSync(path.join(p, ".gitignore"), "utf-8").includes("sw-factory"), false, "제품 저장소 .gitignore 에서 팩토리 블록을 삭제한다");
  run("add", "src/a.py", "docs/d.md", ".factory/config.yaml", ".gitignore");
  run("commit", "-m", "first");
  assert.match(g(p, "ls-files"), /src\/a\.py/);
  assert.doesNotMatch(g(p, "ls-files"), /docs\/d\.md/, "제품 저장소에는 문서가 없다");
  const wls = g(p, "--git-dir", path.join(p, ".git", "work"), "--work-tree", p, "ls-files");
  assert.match(wls, /docs\/d\.md/);
  assert.doesNotMatch(wls, /src\/a\.py/, "작업 저장소에는 코드가 없다");
  run("push", "-u");
  run("branch", "feat/x");
  fs.appendFileSync(path.join(p, "src", "a.py"), "more\n");
  fs.appendFileSync(path.join(p, "docs", "d.md"), "more\n");
  run("commit", "-m", "change", "--", "src/a.py", "docs/d.md");
  g(p, "switch", "-q", "main");
  g(p, "merge", "-q", "--no-ff", "-m", "m", "feat/x");
  g(p, "push", "-q", "origin", "main");
  const out = run("sync");
  assert.match(out, /feat\/x 를 main 에 합침/);
  assert.match(g(path.join(tmp, "work.git"), "log", "--oneline", "main"), /Merge feat\/x/);
});

const TEMPLATE = `# 팩토리 설명 주석
name: demo

on:
  push:
    branches: [main]  # 줄 끝 주석
  workflow_dispatch:
    inputs:
      commit:
        description: 커밋
        required: true
      dry:
        type: boolean
        default: false

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@abc # v4
        with:
          persist-credentials: false
      - name: 실행
        run: node .claude/scripts/factory/x.js
  agent:
    runs-on: ubuntu-latest
    permissions:
      issues: write
    steps:
      - name: 토큰
        id: app
        uses: actions/create-github-app-token@fee1f7d63c2ff003460e3d139729b119787bc349 # v2.2.2
        with:
          app-id: \${{ secrets.FACTORY_APP_ID }}
      - name: 받기
        uses: actions/checkout@abc # v4
        with:
          persist-credentials: true
      - run: echo ok
`;

test("workflow-split: 호출 파일은 트리거와 권한만, 재사용 워크플로는 체크아웃마다 작업 저장소를 받는다", () => {
  const r = ws.split(TEMPLATE, { name: "demo", workRepo: "o/demo-ops" });
  assert.doesNotMatch(r.caller, /#/, "호출 파일에 주석이 없다");
  assert.doesNotMatch(r.caller, /\.claude|팩토리/, "호출 파일에 팩토리 경로가 없다");
  assert.match(r.caller, /uses: o\/demo-ops\/\.github\/workflows\/demo-impl\.yml@main/);
  assert.match(r.caller, /secrets: inherit/);
  assert.match(r.caller, /packages: write/);
  assert.match(r.caller, /issues: write/);
  assert.match(r.caller, /dry: \$\{\{ inputs\.dry == true \}\}/);
  assert.match(r.impl, /on:\n {2}workflow_call:\n {4}inputs:\n {6}commit:\n {8}type: string\n {8}required: false/);
  assert.equal((r.impl.match(/- name: 작업 저장소 받기/g) || []).length, 2);
  assert.match(r.impl, /id: work-token\n/);
  assert.match(r.impl, /id: work-token-1\n/);
  assert.match(r.impl, /PERSIST: "false"[\s\S]*PERSIST: "true"/);
  assert.match(r.impl, /repositories: \$\{\{ github\.event\.repository\.name \}\},demo-ops/, "러너의 App 토큰 범위에 작업 저장소를 포함한다");
  assert.ok(r.impl.indexOf("작업 저장소 받기") > r.impl.indexOf("persist-credentials: false"), "체크아웃 단계 뒤에 넣는다");
  assert.deepEqual(ws.unionPermissions(TEMPLATE.split("\n")), { contents: "read", packages: "write", issues: "write" });
});

test("workflow-split: 팩토리 워크플로 템플릿 모두 변환된다", () => {
  const dir = path.join(__dirname, "..", "..", "templates", "workflows");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
    const r = ws.split(fs.readFileSync(path.join(dir, f), "utf-8"), { name: f.replace(/\.yml$/, ""), workRepo: "o/w" });
    assert.doesNotMatch(r.caller, /\.claude\/|# /, `${f}: 호출 파일에 팩토리 경로와 주석이 없다`);
    const checkouts = (fs.readFileSync(path.join(dir, f), "utf-8").match(/actions\/checkout@/g) || []).length;
    assert.equal((r.impl.match(/- name: 작업 저장소 받기/g) || []).length, checkouts, `${f}: 체크아웃마다 작업 저장소를 받는다`);
  }
});

test("repo-layout-guard: 분리 저장소 구성에서 git 쓰기 명령을 막고 조회는 허용한다", () => {
  assert.ok(guard.blocked("git commit -m x"));
  assert.ok(guard.blocked("git add a && git commit -m b"));
  assert.ok(guard.blocked("git switch -c feat/a"));
  assert.ok(guard.blocked("git push -u origin feat/a"));
  assert.equal(guard.blocked("git status"), null);
  assert.equal(guard.blocked("git diff main...HEAD"), null);
  assert.equal(guard.blocked("git checkout -- file"), null);
  assert.equal(guard.blocked("node .claude/scripts/factory/repo-layout.js commit -m x"), null);
  assert.equal(guard.blocked("git --git-dir=.git/work log"), null);
});

test("pr-meta: 분리 저장소 구성의 PR 대상", () => {
  assert.deepEqual(prMeta.prTargets({ layout: "single", runner: true, productChanged: false, workChanged: true }), { product: true, work: false });
  assert.deepEqual(prMeta.prTargets({ layout: "split", runner: false, productChanged: true, workChanged: true }), { product: true, work: false });
  assert.deepEqual(prMeta.prTargets({ layout: "split", runner: true, productChanged: true, workChanged: true }), { product: true, work: true });
  assert.deepEqual(prMeta.prTargets({ layout: "split", runner: true, productChanged: false, workChanged: true }), { product: false, work: true });
  assert.deepEqual(prMeta.prTargets({ layout: "split", runner: false, productChanged: false, workChanged: true }), { product: false, work: false });
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const rl = require("./repo-layout");

test("repo-layout: product_paths 로 지정한 문서는 작업 저장소 경로 안에 있어도 제품 저장소 소속", () => {
  const pp = rl.productPathsOf({ repo: { product_paths: ["./docs/product/prd.md", "docs/product/features/"] } });
  assert.deepEqual(pp, ["docs/product/prd.md", "docs/product/features/"]);
  assert.equal(rl.ownerOf("docs/product/prd.md", rl.WORK_PATHS, pp), "product");
  assert.equal(rl.ownerOf("docs/product/features/F-001/spec.md", rl.WORK_PATHS, pp), "product");
  assert.equal(rl.ownerOf("docs/product/use-cases.md", rl.WORK_PATHS, pp), "work");
  assert.equal(rl.ownerOf(".claude/rules/x.md", rl.WORK_PATHS, pp), "work");
  const lines = rl.productExcludeLines(rl.WORK_PATHS, pp);
  assert.ok(!lines.includes("/docs/"), "다시 포함할 경로가 있는 폴더는 통째로 제외하지 않는다");
  assert.ok(lines.indexOf("/docs/*") < lines.indexOf("!/docs/product/"));
  assert.ok(lines.indexOf("/docs/product/*") < lines.indexOf("!/docs/product/prd.md"));
  assert.ok(rl.workExcludeLines(rl.WORK_PATHS, pp).includes("/docs/product/prd.md"));
});

test("repo-layout: 선택한 문서만 제품 저장소에, 나머지 문서는 작업 저장소에 커밋된다", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpp-"));
  const g = (cwd, ...a) => {
    const r = spawnSync("git", a, { cwd, encoding: "utf-8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  g(tmp, "init", "-q", "--bare", "-b", "main", "work.git");
  const p = path.join(tmp, "p");
  g(tmp, "init", "-q", "-b", "main", "p");
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) g(p, "config", k, v);
  const files = {
    ".factory/config.yaml": "repo:\n  layout: split\n  work_repo: o/w\n  product_paths:\n    - docs/product/prd.md\n    - docs/product/features/\n",
    "docs/product/prd.md": "prd\n",
    "docs/product/use-cases.md": "uc\n",
    "docs/product/features/F-001/spec.md": "spec\n",
    "docs/engineering/data-architecture.md": "dm\n",
    "src/app.py": "code\n",
  };
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(p, f)), { recursive: true });
    fs.writeFileSync(path.join(p, f), c);
  }
  const run = (...a) => {
    const r = spawnSync("node", [path.join(__dirname, "repo-layout.js"), ...a], { cwd: p, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: p } });
    assert.equal(r.status, 0, `repo-layout ${a.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  run("init", "--repo", "o/w", "--url", path.join(tmp, "work.git"));
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) g(p, "--git-dir", path.join(p, ".git", "work"), "config", k, v);
  // git 이 무시하지 않고 보이는 파일이 각 저장소의 소속과 같아야 한다
  const untracked = (args) => g(p, ...args, "ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean).sort();
  assert.deepEqual(untracked([]), ["docs/product/features/F-001/spec.md", "docs/product/prd.md", "src/app.py"]);
  assert.deepEqual(untracked(["--git-dir", path.join(p, ".git", "work"), "--work-tree", p]), [".factory/config.yaml", "docs/engineering/data-architecture.md", "docs/product/use-cases.md"]);
  run("commit", "-m", "first", "--", ...Object.keys(files));
  assert.deepEqual(g(p, "ls-files").split("\n").filter(Boolean).sort(), ["docs/product/features/F-001/spec.md", "docs/product/prd.md", "src/app.py"]);
});

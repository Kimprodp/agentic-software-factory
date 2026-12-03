const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ws = require("./workflow-split");

test("workflow-split: 작업 저장소를 CI 와 연결하지 않는 구성(repo.work_ci: false)이면 워크플로를 생성하지 않는다", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wci-"));
  fs.mkdirSync(path.join(tmp, ".factory", "workflows"), { recursive: true });
  fs.writeFileSync(path.join(tmp, ".factory", "workflows", "ci.yml"), "name: ci\non: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n");
  const cfg = (extra) => fs.writeFileSync(path.join(tmp, ".factory", "config.yaml"), `repo:\n  layout: split\n  work_repo: o/w\n${extra}`);
  cfg("  work_ci: false\n");
  assert.deepEqual(ws.syncAll(tmp), []);
  assert.ok(!fs.existsSync(path.join(tmp, ".github", "workflows", "ci.yml")));
  cfg("");
  assert.ok(ws.syncAll(tmp).length > 0, "기본값(work_ci 미기재)은 기존대로 생성");
});

test("repo-layout add: 넘긴 경로 수가 아니라 실제로 스테이징된 파일 수를 표시한다", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rla-"));
  const g = (...a) => { const r = spawnSync("git", a, { cwd: tmp, encoding: "utf-8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(tmp, "src", "a"), { recursive: true });
  for (const f of ["src/a/1.txt", "src/a/2.txt", "src/3.txt"]) fs.writeFileSync(path.join(tmp, f), "x\n");
  const r = spawnSync("node", [path.join(__dirname, "repo-layout.js"), "add", "src"], { cwd: tmp, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: tmp } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /스테이징된 파일: 제품 3개/);
});

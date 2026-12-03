const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const fu = require("./factory-update");

test("factory-update: 버전 문자열과 변경 내역 구간", () => {
  assert.equal(fu.revOf("v1.2.0-3-g12ab34c"), "12ab34c");
  assert.equal(fu.revOf("v1.2.0-3-g12ab34c-dirty"), "12ab34c");
  assert.equal(fu.revOf("v1.2.0"), "v1.2.0");
  assert.equal(fu.revOf("f262b8a"), "f262b8a");
  assert.deepEqual(fu.semver("v1.2.3-4-gabc"), [1, 2, 3]);
  assert.equal(fu.semver("f262b8a"), null);
  const log = "# 변경 내역\n\n## v1.2.0 — a\n\n- c\n\n## v1.1.0 — b\n\n- b\n\n## v1.0.0 — x\n\n- a\n";
  assert.deepEqual(fu.changelogBetween(log, "v1.0.0", "v1.2.0").map((x) => x.version), ["v1.1.0", "v1.2.0"]);
  assert.deepEqual(fu.changelogBetween(log, "v1.1.0", "v1.1.0-2-gabc").map((x) => x.version), []);
  assert.deepEqual(fu.changelogBetween(log, "f262b8a", "v1.0.0").map((x) => x.version), ["v1.0.0"], "이전 설치가 해시면 새 버전까지 모두");
});

test("factory-update: 템플릿 파일의 반영 방식", () => {
  assert.equal(fu.decide({ mode: "copy", ours: "a", base: "a", theirs: "a" }), "unchanged");
  assert.equal(fu.decide({ mode: "copy", ours: "a", base: "a", theirs: "b" }), "replace");
  assert.equal(fu.decide({ mode: "base", ours: "x", base: "a", theirs: "b" }), "merge");
  assert.equal(fu.decide({ mode: "copy", ours: "x", base: "a", theirs: "b" }), "merge-copy-modified");
  assert.equal(fu.decide({ mode: "base", ours: "b", base: "a", theirs: "b" }), "already");
  assert.equal(fu.decide({ mode: "copy", ours: "a", base: "a", theirs: null }), "template-removed");
  const m = fu.merge3("1\n제품\n3\n4\n5\n", "1\n2\n3\n4\n5\n", "1\n2\n3\n4\n새\n");
  assert.equal(m.conflicts, 0);
  assert.equal(m.text, "1\n제품\n3\n4\n새\n");
  const c = fu.merge3("1\n제품\n3\n", "1\n2\n3\n", "1\n새\n3\n");
  assert.ok(c.conflicts > 0);
  assert.match(c.text, /<<<<<<< 제품/);
});

test("factory-update: 설정에 없는 항목만 템플릿에서 추가한다", () => {
  const product = "level:\n  default: A1   # 값\n\ngithub:\n  plan: free\n\nlimits:\n  task_check: 3\n";
  const template = "level:\n  default: A0\n\ngithub:\n  plan: \"\"\n  assignee: \"\"   # 담당자\n\nrepo:\n  layout: single\n  base: main\n\nlimits:\n  task_check: 3\n  slice_integration: 2\n";
  const r = fu.migrateConfigText(product, template);
  assert.deepEqual(r.added.sort(), ["github.assignee", "limits.slice_integration", "repo"].sort());
  assert.match(r.text, /plan: free\n {2}assignee: ""/, "기존 값은 그대로 두고 블록 끝에 추가");
  assert.match(r.text, /default: A1/);
  assert.match(r.text, /\n\nrepo:\n {2}layout: single\n {2}base: main/);
  assert.equal(fu.migrateConfigText(r.text, template).added.length, 0, "두 번 실행해도 같다");
});

test("factory-update: 분리 저장소 구성의 워크플로 원본 위치와 템플릿 목록", () => {
  assert.equal(fu.destFor(".github/workflows/ci.yml", true), ".factory/workflows/ci.yml");
  assert.equal(fu.destFor(".github/workflows/ci.yml", false), ".github/workflows/ci.yml");
  assert.equal(fu.destFor("deploy/lib.sh", true), "deploy/lib.sh");
  const tpl = path.join(__dirname, "..", "..", "templates");
  const files = fu.expandMap(tpl);
  for (const f of files) assert.ok(fs.existsSync(path.join(tpl, f.template)), `템플릿이 있다: ${f.template}`);
  assert.ok(files.some((f) => f.template === "deploy/runner/Dockerfile" && f.dest === "deploy/runner/Dockerfile"), "폴더 항목을 파일로 펼친다");
});

test("factory-update: 설치 기록 생성, 새 버전 반영(교체와 병합), 제품 수정의 팩토리 반영", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fu-"));
  const g = (cwd, ...a) => {
    const r = spawnSync("git", a, { cwd, encoding: "utf-8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  // 팩토리 저장소: v1.0.0 과 v1.1.0
  const src = path.join(tmp, "factory");
  fs.mkdirSync(path.join(src, ".claude", "templates", "deploy"), { recursive: true });
  fs.mkdirSync(path.join(src, ".claude", "scripts"), { recursive: true });
  g(tmp, "init", "-q", "-b", "main", "factory");
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"]]) g(src, "config", k, v);
  fs.writeFileSync(path.join(src, "install.sh"), "#!/bin/sh\n");
  fs.writeFileSync(path.join(src, ".claude", "templates", "deploy", "lib.sh"), "a\nb\nc\n");
  fs.writeFileSync(path.join(src, ".claude", "templates", "deploy", "platform.sh"), "p1\np2\np3\np4\np5\n");
  fs.writeFileSync(path.join(src, ".claude", "scripts", "x.js"), "x1\n");
  g(src, "add", "-A");
  g(src, "commit", "-q", "-m", "v1");
  g(src, "tag", "v1.0.0");
  // 제품: v1.0.0 설치
  const p = path.join(tmp, "product");
  fs.mkdirSync(path.join(p, "deploy"), { recursive: true });
  fs.mkdirSync(path.join(p, ".claude", "scripts"), { recursive: true });
  fs.mkdirSync(path.join(p, ".claude", "templates"), { recursive: true });
  fs.cpSync(path.join(src, ".claude", "templates"), path.join(p, ".claude", "templates"), { recursive: true });
  fs.writeFileSync(path.join(p, ".claude", "factory-version"), "v1.0.0\n2026-11-05\n");
  fs.writeFileSync(path.join(p, ".claude", "scripts", "x.js"), "x1\n제품 수정\n");
  fs.writeFileSync(path.join(p, "deploy", "lib.sh"), "a\nb\nc\n");
  fs.writeFileSync(path.join(p, "deploy", "platform.sh"), "p1\n제품 명령\np3\np4\np5\n");
  // 팩토리 v1.1.0: lib.sh 변경, platform.sh 끝부분 변경
  fs.writeFileSync(path.join(src, ".claude", "templates", "deploy", "lib.sh"), "a\nB\nc\n");
  fs.writeFileSync(path.join(src, ".claude", "templates", "deploy", "platform.sh"), "p1\np2\np3\np4\nP5\n");
  g(src, "commit", "-q", "-am", "v1.1");
  g(src, "tag", "v1.1.0");
  const script = path.join(__dirname, "factory-update.js");
  const run = (...a) => spawnSync("node", [script, ...a], { cwd: p, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: p } });
  let r = run("scan");
  assert.equal(r.status, 0, r.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(p, ".factory", "installed-templates.json"), "utf-8"));
  assert.deepEqual(manifest.entries.map((e) => `${e.dest}:${e.mode}:${e.version}`).sort(), ["deploy/lib.sh:copy:v1.0.0", "deploy/platform.sh:base:v1.0.0"]);
  r = run("local", "--source", src);
  assert.match(r.stdout, /\.claude\/scripts\/x\.js/, "설치 버전과 다른 팩토리 파일을 찾는다");
  r = run("apply", "--source", src);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(p, "deploy", "lib.sh"), "utf-8"), "a\nB\nc\n", "수정하지 않은 copy 파일은 교체");
  assert.equal(fs.readFileSync(path.join(p, "deploy", "platform.sh"), "utf-8"), "p1\n제품 명령\np3\np4\nP5\n", "base 파일은 3-way 병합");
  const after = JSON.parse(fs.readFileSync(path.join(p, ".factory", "installed-templates.json"), "utf-8"));
  assert.ok(after.entries.every((e) => e.version === "v1.1.0"), "반영한 항목의 버전 갱신");
  r = run("upstream", "--source", src, "--branch", "fix/from-product");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(g(src, "branch", "--show-current"), "fix/from-product");
  assert.equal(fs.readFileSync(path.join(src, ".claude", "scripts", "x.js"), "utf-8"), "x1\n제품 수정\n", "제품 수정이 팩토리 브랜치에 반영");
});

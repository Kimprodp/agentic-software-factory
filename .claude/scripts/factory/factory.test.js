// node --test .claude/scripts/factory/
const test = require("node:test");
const assert = require("node:assert/strict");
const yaml = require("./yaml-lite");
const state = require("./state");
const run = require("./run");

test("yaml-lite: 팩토리 설정 모양을 읽는다", () => {
  const cfg = yaml.parse(`
# 주석
level:
  default: A1            # 기본
  ask_each_milestone: false
  by_step:
    P3-7: A2
limits:
  fix_loop: 3
run:
  max_commands: 20
  allow:
    - "Bash(./gradlew:*)"
    - Bash(npm test:*)
  deny: []
  after_command: "./gradlew --stop"
release:
  patch_every: none
empty: {}
inline: [a, "b c"]
`);
  assert.equal(cfg.level.default, "A1");
  assert.equal(cfg.level.ask_each_milestone, false);
  assert.equal(cfg.level.by_step["P3-7"], "A2");
  assert.equal(cfg.limits.fix_loop, 3);
  assert.deepEqual(cfg.run.allow, ["Bash(./gradlew:*)", "Bash(npm test:*)"]);
  assert.deepEqual(cfg.run.deny, []);
  assert.equal(cfg.run.after_command, "./gradlew --stop");
  assert.deepEqual(cfg.empty, {});
  assert.deepEqual(cfg.inline, ["a", "b c"]);
});

test("state.update: 필드를 바꾸고 이력을 남긴다", () => {
  const a = state.update(null, { step: "P3-5", next: "/slice-plan", status: "ready", milestone: "M1" }, "t1");
  assert.equal(a.next, "/slice-plan");
  assert.equal(a.history.length, 1);
  const b = state.update(a, { status: "stopped", reason: "팩토리가 만든 인수 기준 승인" }, "t2");
  assert.equal(b.status, "stopped");
  assert.equal(b.milestone, "M1");
  assert.equal(b.history.length, 2);
  const c = state.update(b, { status: "ready" }, "t3");
  assert.equal(c.reason, null, "멈춤이 풀리면 이유를 지운다");
});

test("state.update: 잘못된 값을 거절한다", () => {
  assert.throws(() => state.update(null, { status: "whatever" }));
  assert.throws(() => state.update(null, { next: "123 start" }));
  assert.equal(state.update(null, { next: "slice-start" }).next, "/slice-start");
  assert.equal(state.update(null, { next: "C:/Program Files/Git/task-close" }).next, "/task-close", "Git Bash 경로 변환을 되돌린다");
});

test("decide: 멈출 때와 이어 부를 때", () => {
  assert.equal(run.decide(null).stop, true);
  assert.equal(run.decide({ status: "paused" }).stop, true);
  assert.equal(run.decide({ status: "stopped", reason: "x" }).stop, true);
  assert.equal(run.decide({ status: "done" }).stop, true);
  assert.equal(run.decide({ status: "running", next: "/task-close" }).stop, true);
  assert.equal(run.decide({ status: "ready" }).stop, true);
  assert.equal(run.decide({ status: "ready", next: "/milestone-start" }).stop, true, "마일스톤 착수는 사람이 부른다");
  const d = run.decide({ status: "ready", next: "/task-close" });
  assert.equal(d.stop, false);
  assert.equal(d.command, "/task-close");
});

test("toolLists: 설정의 허용·금지를 기본 목록에 더한다", () => {
  const { allow, deny } = run.toolLists({ run: { allow: ["Bash(./gradlew:*)"], deny: ["Bash(curl:*)"] } });
  assert.ok(allow.includes("Bash(./gradlew:*)"));
  assert.ok(allow.includes("Edit"));
  assert.ok(deny.includes("Bash(curl:*)"));
  assert.ok(deny.includes("Bash(git push --force:*)"));
  assert.ok(!allow.some((a) => a.startsWith("Bash(git push origin main")));
});

test("yaml-lite: 키와 같은 들여쓰기로 쓴 목록도 읽는다", () => {
  const cfg = yaml.parse(`run:
  allow:
  - Bash(pytest:*)
  - Bash(ruff:*)
  max_commands: 5
`);
  assert.deepEqual(cfg.run.allow, ["Bash(pytest:*)", "Bash(ruff:*)"]);
  assert.equal(cfg.run.max_commands, 5);
});

test("state.update: 일시정지 중에는 ready 를 적어도 일시정지를 지킨다", () => {
  const p = state.update(null, { status: "paused", reason: "사람 작업 중" }, "t1");
  const q = state.update(p, { status: "ready", next: "/task-start", step: "P3-7" }, "t2");
  assert.equal(q.status, "paused");
  assert.equal(q.next, "/task-start");
  const r = state.update(q, { status: "ready", resume: true }, "t3");
  assert.equal(r.status, "ready");
  const s = state.update(p, { status: "stopped", reason: "판정 불가" }, "t4");
  assert.equal(s.status, "stopped", "멈춤은 일시정지보다 우선 기록한다");
});

test("childEnv: 부모 세션 값을 넘기지 않는다", () => {
  process.env.CLAUDE_CODE_SESSION_ID = "x";
  process.env.CLAUDECODE = "1";
  const env = run.childEnv("/tmp/p");
  assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined);
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.MSYS_NO_PATHCONV, "1");
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "token";
  assert.equal(run.childEnv("/tmp/p").CLAUDE_CODE_OAUTH_TOKEN, "token", "운영 러너의 인증값은 넘긴다");
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  delete process.env.CLAUDECODE;
});

test("state: 다른 위치에 설치한 Git Bash 의 경로 변환도 되돌린다", () => {
  assert.equal(state.update(null, { next: "D:/scoop/apps/git/current/slice-close" }).next, "/slice-close");
});

test("yaml-lite: 한 줄 맵과 맵의 목록을 읽는다", () => {
  const m = yaml.parse(`steps:
  P3-7:
    judge: { agents: [spec-reviewer, code-reviewer], checks: [테스트, "린트, 형식"] }
    next:
      - { to: P3-7, when: 슬라이스에 작업이 남음 }
      - { to: P3-8, when: "작업이 모두 끝남: 통합으로" }
`);
  assert.deepEqual(m.steps["P3-7"].judge, { agents: ["spec-reviewer", "code-reviewer"], checks: ["테스트", "린트, 형식"] });
  assert.deepEqual(m.steps["P3-7"].next, [
    { to: "P3-7", when: "슬라이스에 작업이 남음" },
    { to: "P3-8", when: "작업이 모두 끝남: 통합으로" },
  ]);
});

const path = require("path");
const factoryModel = require("./model");
const ROOT = path.resolve(__dirname, "..", "..", "..");
// 팩토리 저장소에서만 도는 시험. 설치한 프로젝트에는 docs/flows 가 없다
const IN_FACTORY = require("fs").existsSync(path.join(ROOT, "docs", "flows"));

test("팩토리 모델: 참조가 모두 맞다", () => {
  const m = factoryModel.load(ROOT);
  assert.deepEqual(factoryModel.validate(m), []);
});

test("allowedCommands: 그 단계와 다음 단계의 커맨드, 같은 커맨드가 맡은 뒤 단계를 지나 그 다음까지", () => {
  const m = factoryModel.load(ROOT);
  const p37 = factoryModel.allowedCommands(m, "P3-7");
  for (const c of ["/task-start", "/task-close", "/slice-close", "/slice-plan", "/slice-start"]) assert.ok(p37.includes(c), c);
  assert.ok(!p37.includes("/milestone-close"));
  // P3-9 에서 사람이 merge 한 뒤: /slice-close 가 맡은 P3-10 을 지나 /slice-start, /milestone-close
  const p39 = factoryModel.allowedCommands(m, "P3-9");
  assert.ok(p39.includes("/slice-start") && p39.includes("/milestone-close"));
  assert.ok(factoryModel.allowedCommands(m, "P3-13").includes("/slice-start"));
  assert.equal(factoryModel.allowedCommands(m, "P9-1"), null);
});

test("decide: 모델의 전이에 없는 커맨드면 멈춘다", () => {
  const m = factoryModel.load(ROOT);
  assert.equal(run.decide({ status: "ready", step: "P3-6", next: "/task-start" }, m).stop, false);
  const d = run.decide({ status: "ready", step: "P3-6", next: "/milestone-close" }, m);
  assert.equal(d.stop, true);
  assert.match(d.reason, /전이가 팩토리 모델에 없다/);
  assert.equal(run.decide({ status: "ready", step: "없는 단계", next: "/task-start" }, m).stop, true);
  assert.equal(run.decide({ status: "ready", step: "P3-6", next: "/milestone-close" }).stop, false, "모델이 없으면 검사하지 않는다");
});

test("check-model: 저장소의 문서가 모델과 맞다", { skip: !IN_FACTORY }, () => {
  assert.deepEqual(require("./check-model").check(ROOT), []);
});

test("flows: 저장소의 흐름도가 모델과 같다", { skip: !IN_FACTORY }, () => {
  const fs = require("fs");
  const files = require("./flows").render(factoryModel.load(ROOT));
  assert.deepEqual(Object.keys(files).sort(), ["P1.md", "P2.md", "P3.md", "P4.md", "P5.md", "P6.md"]);
  for (const [f, md] of Object.entries(files)) {
    assert.equal(fs.readFileSync(path.join(ROOT, "docs", "flows", f), "utf-8").replace(/\r\n/g, "\n"), md, f);
  }
});

const shadow = require("./shadow");

test("shadow.makeEntry: 판정 값을 검사하고 일치를 적는다", () => {
  const e = shadow.makeEntry({ step: "P3-6", judge: "pass", human: "fix", slice: "s1" }, "t");
  assert.deepEqual(e, { at: "t", step: "P3-6", judge: "pass", human: "fix", agree: false, slice: "s1" });
  assert.throws(() => shadow.makeEntry({ step: "P3-6", judge: "ok", human: "pass" }, "t"), /judge/);
  assert.throws(() => shadow.makeEntry({ judge: "pass", human: "pass" }, "t"), /step/);
});

test("shadow.readiness: 최근 10번 중 9번 일치와 A2 판정이 있어야 근거가 있다", () => {
  const m = factoryModel.load(ROOT);
  const rec = (step, n, agreeN) =>
    Array.from({ length: n }, (_, i) => shadow.makeEntry({ step, judge: "pass", human: i < agreeN ? "pass" : "fix" }, String(i)));
  assert.equal(shadow.readiness(rec("P3-6", 8, 8), m, "P3-6").ok, false, "기록이 모자람");
  assert.equal(shadow.readiness(rec("P3-6", 10, 8), m, "P3-6").ok, false, "일치가 모자람");
  const r = shadow.readiness(rec("P3-6", 12, 11), m, "P3-6");
  assert.equal(r.recent, 10);
  assert.equal(r.ok, r.recent_agree >= 9);
  const ok = shadow.readiness(rec("P3-6", 10, 10), m, "P3-6");
  assert.equal(ok.ok, true);
  assert.ok(ok.reasons.some((x) => /에이전트 판정뿐/.test(x)), "P3-6 은 기계 검사가 없다");
  assert.ok(!shadow.readiness(rec("P3-7", 10, 10), m, "P3-7").reasons.some((x) => /에이전트 판정뿐/.test(x)));
  assert.equal(shadow.readiness(rec("P3-1", 10, 10), m, "P3-1").ok, false, "A2 판정이 없는 단계");
});

test("a11y.summarize: critical, serious 는 막는 위반, 나머지는 기록", () => {
  const { summarize } = require("../qa/a11y");
  const v = (id, impact) => ({ id, impact, help: id, nodes: [{ target: ["#a"] }, { target: ["#b"] }] });
  const r = summarize("http://x", [v("image-alt", "critical"), v("color-contrast", "serious"), v("region", "moderate"), v("x", null)]);
  assert.deepEqual(r.blocking.map((i) => i.id), ["image-alt", "color-contrast"]);
  assert.deepEqual(r.other.map((i) => [i.id, i.impact]), [["region", "moderate"], ["x", "minor"]]);
  assert.deepEqual(r.blocking[0].targets, ["#a", "#b"]);
});

test("protect-locked: 슬라이스별 잠금 파일(.factory/locks.d/)도 읽고 지킨다", () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const hook = path.join(__dirname, "..", "..", "hooks", "protect-locked.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"));
  fs.mkdirSync(path.join(root, ".factory", "locks.d"), { recursive: true });
  const T = "tests/acceptance/test_a.py";
  const lockA = { locked: [{ path: T, kind: "acceptance", ids: ["AC-001-01"], owner: "slice/a" }] };
  fs.writeFileSync(path.join(root, ".factory", "locks.d", "a.json"), JSON.stringify(lockA));
  const run = (tool, input) =>
    spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: root }), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf-8" }).status;
  assert.equal(run("Edit", { file_path: path.join(root, T), old_string: "a", new_string: "b" }), 2, "잠긴 인수 테스트 편집");
  assert.equal(run("Write", { file_path: path.join(root, ".factory", "locks.d", "a.json"), content: JSON.stringify({ locked: [] }) }), 2, "잠금 빼기");
  assert.equal(run("Write", { file_path: path.join(root, ".factory", "locks.d", "b.json"), content: JSON.stringify({ locked: [{ path: "tests/acceptance/test_b.py" }] }) }), 0, "새 슬라이스의 잠금 파일 만들기");
  assert.equal(run("Bash", { command: `echo x > ${T}` }), 2, "잠긴 파일을 쓰는 셸 명령");
  assert.equal(run("Edit", { file_path: path.join(root, "src", "app.py"), old_string: "a", new_string: "b" }), 0, "잠기지 않은 파일");
});

test("protect-locked: 잠긴 파일을 쓰는 셸 명령만 막는다", () => {
  const { shellWriteTarget } = require("../../hooks/protect-locked");
  const P = ["tests/acceptance/test_f001_borrow.py", ".factory/locks.json"];
  const ok = (c) => assert.equal(shellWriteTarget(c, P), null, c);
  const blocked = (c, p) => assert.equal(shellWriteTarget(c, P), p, c);
  // 막지 않는다: 커밋 메시지 안의 > , 다른 곳으로 가는 리디렉션, 읽기와 테스트 실행
  ok("git add tests/acceptance/test_f001_borrow.py .factory/locks.json && git commit -q -F - <<'EOF'\ntest: 인수 테스트\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nEOF\ngit log --oneline -1");
  ok("cat .factory/locks.json 2>/dev/null; ls tests");
  ok(".venv/Scripts/python -m pytest tests/acceptance/test_f001_borrow.py > out.txt");
  ok("git commit -m \"a > b\" && cat tests/acceptance/test_f001_borrow.py");
  // 막는다: 리디렉션 대상, 쓰기 명령
  blocked("echo x > tests/acceptance/test_f001_borrow.py", "tests/acceptance/test_f001_borrow.py");
  blocked("cat a.json >> .factory/locks.json", ".factory/locks.json");
  blocked("git add -A && sed -i 's/a/b/' tests/acceptance/test_f001_borrow.py", "tests/acceptance/test_f001_borrow.py");
  blocked("cp other.py tests/acceptance/test_f001_borrow.py", "tests/acceptance/test_f001_borrow.py");
  blocked("cat x | tee .factory/locks.json", ".factory/locks.json");
  blocked("git checkout -- tests/acceptance/test_f001_borrow.py", "tests/acceptance/test_f001_borrow.py");
  // cd 를 따라가고, 와일드카드와 절대 경로도 본다(시운전에서 cd 뒤 파일 이름만 써서 빠져나간 경로)
  const T = "tests/acceptance/test_f001_borrow.py";
  const ROOTP = "C:/proj";
  const B = (c, cwd) => assert.equal(shellWriteTarget(c, P, ROOTP, cwd), T, c);
  const OK = (c, cwd) => assert.equal(shellWriteTarget(c, P, ROOTP, cwd), null, c);
  B("cd tests/acceptance && sed -i 's/\"E0001\"/BORROWER/g' test_f001_borrow.py");
  B("cd tests/acceptance && sed -i 's/\"E0001\"/BORROWER/g; s/\"E0002\"/OTHER_EMPLOYEE/g' test_f001_borrow.py", null);
  B("cd tests && sed -i 's/a/b/' acceptance/*.py");
  B("sed -i 's/a/b/' tests/acceptance/*.py");
  B("sed -i 's/a/b/' /c/proj/tests/acceptance/test_f001_borrow.py");
  B("sed -i 's/a/b/' C:/proj/tests/acceptance/test_f001_borrow.py");
  B("sed -i 's/a/b/' test_f001_borrow.py", "C:/proj/tests/acceptance");
  B("cd /tmp/x && cp other.py ../../test_f001_borrow.py");
  B("cd /c/proj/tests/acceptance && echo x > test_f001_borrow.py");
  OK("cd tests/acceptance && cat test_f001_borrow.py");
  OK("cd tests/acceptance && sed -i 's/a/b/' test_other.py");
  OK("cd src && sed -i 's/a/b/' test_f001_borrow.py");
});

test("DEFAULT_ALLOW: 경로 앞부분 규칙은 `:*` 가 아니라 `*` 로 쓴다", () => {
  // `:*` 는 낱말 단위 앞부분 일치라 "node .claude/scripts/:*" 는 "node .claude/scripts/factory/state.js" 와 맞지 않는다
  for (const r of run.DEFAULT_ALLOW) assert.ok(!/\/:\*\)$/.test(r), r);
  assert.ok(run.DEFAULT_ALLOW.includes("Bash(node .claude/scripts/*)"));
});

test("isCheckCommand: 검사로 보이는 거절만 멈춤 사유", () => {
  for (const c of [".venv/Scripts/python -m pytest tests/", "./gradlew build", "npm test", "cat x && .venv/Scripts/python -m ruff check .", "for f in a b; do npx eslint $f; done"]) {
    assert.equal(run.isCheckCommand(c), true, c);
  }
  for (const c of ["for f in src/a.py src/b.py; do cat -n $f; done", "for f in tests/e2e/*.py; do echo $f; cat $f; done", ".venv/Scripts/python --version", "git -C /x status --short", "cat tests/e2e/conftest.py",
    ".venv/Scripts/python -m pip list | grep -i -E \"fastapi|pytest|ruff\"",
    "git add a && git commit -q -F - <<'EOF'\ntest: 인수 테스트\n\npytest tests/acceptance 11 failed\nEOF"]) {
    assert.equal(run.isCheckCommand(c), false, c);
  }
});

test("run: 실행 기록에 남길 모델 이름과 팩토리 판", () => {
  assert.deepEqual(run.modelsUsed({ modelUsage: { "claude-opus-5-5": {}, "claude-haiku-5-5": {} } }), ["claude-opus-5-5", "claude-haiku-5-5"]);
  assert.deepEqual(run.modelsUsed({}), []);
  const fs = require("fs");
  const os = require("os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fv-"));
  assert.equal(run.factoryVersion(dir), null);
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.writeFileSync(path.join(dir, ".claude", "factory-version"), "1.4.0\n2026-10-23\n");
  assert.equal(run.factoryVersion(dir), "1.4.0");
});

const notify = require("./notify");

test("notify.stopMessage: 멈춘 위치와 이유, 부른 커맨드 수", () => {
  const m = notify.stopMessage("loan", { milestone: "M1", slice: "borrow", step: "P3-9", status: "stopped", next: "/slice-start", reason: "PR merge 대기" }, 3);
  assert.equal(m.title, "[loan] 팩토리 실행 멈춤");
  assert.match(m.message, /위치: M1 · borrow · P3-9/);
  assert.match(m.message, /다음 \/slice-start/);
  assert.match(m.message, /이유: PR merge 대기/);
  assert.match(m.message, /커맨드: 3개/);
  assert.equal(notify.stopMessage("x", { status: "done", slice: "none" }, 1).title, "[x] 팩토리 실행 끝");
});

test("notify.send: 웹훅 주소는 환경 변수에서 읽어 text 와 content 로 보낸다", async () => {
  const fs = require("fs");
  const os = require("os");
  const http = require("http");
  let got = null;
  const server = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => { got = JSON.parse(b); res.end("ok"); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nt-"));
  fs.mkdirSync(path.join(dir, ".factory"));
  fs.writeFileSync(path.join(dir, ".factory", "config.yaml"), "notify:\n  desktop: false\n  webhook_env: NT_TEST_URL\n");
  process.env.NT_TEST_URL = `http://127.0.0.1:${server.address().port}/hook`;
  const sent = await notify.send(dir, "제목", "내용");
  server.close();
  delete process.env.NT_TEST_URL;
  assert.deepEqual(sent, ["webhook"]);
  assert.match(got.text, /제목/);
  assert.match(got.content, /내용/);
  // 설정이 없으면 웹훅을 보내지 않는다
  fs.writeFileSync(path.join(dir, ".factory", "config.yaml"), "notify:\n  desktop: false\n");
  assert.deepEqual(await notify.send(dir, "a", "b"), []);
});

const parallel = require("./parallel");

test("parallel.checksVerdict: PR 의 CI 가 통과해야 merge 한다", () => {
  assert.equal(parallel.checksVerdict({ code: 0, out: "ci pass", err: "" }).ok, true);
  const none = parallel.checksVerdict({ code: 1, out: "", err: "no checks reported on the 'slice/a' branch" });
  assert.equal(none.ok, true, "검사가 없으면 CI 가 없는 것");
  assert.equal(none.none, true);
  const fail = parallel.checksVerdict({ code: 1, out: "ci fail 1m https://x", err: "" });
  assert.equal(fail.ok, false);
  assert.match(fail.msg, /CI 가 통과하지 않았다/);
});

test("parallel.nextTurn: 차례는 기다리는 순서대로, merge 전까지 유지", () => {
  const order = ["a", "b", "c"];
  assert.equal(parallel.nextTurn(order, new Set(["b", "c"]), new Set(), null), "b");
  assert.equal(parallel.nextTurn(order, new Set(["a", "b"]), new Set(), "b"), "b", "merge 전에는 바꾸지 않는다");
  assert.equal(parallel.nextTurn(order, new Set(["a", "b"]), new Set(["b"]), "b"), "a");
  assert.equal(parallel.nextTurn(order, new Set(), new Set(), null), null);
  assert.equal(parallel.nextTurn(order, new Set(["a", "b"]), new Set(), "b", new Map([["b", "멈춤"]])), "a", "멈춘 슬라이스는 차례를 넘긴다");
  assert.equal(parallel.nextTurn(order, new Set(["b"]), new Set(), null, new Map([["b", "멈춤"]])), null);
});

test("parallel: worktree 둘을 만들고, 마감 차례대로 merge 하고, 정리한다(git 만, Claude 없이)", () => {
  const fs = require("fs");
  const os = require("os");
  const { execFileSync } = require("child_process");
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf-8" }).trim();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "par-"));
  const dir = path.join(root, "proj");
  fs.mkdirSync(path.join(dir, ".factory"), { recursive: true });
  git(root, "init", "-q", "-b", "main", dir);
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".factory/run-state.json\n.factory/run-log.jsonl\n.factory/parallel/\n.draft/\n");
  fs.writeFileSync(path.join(dir, ".factory", "config.yaml"), "run:\n  parallel: 2\n");
  fs.writeFileSync(path.join(dir, "progress.md"), "a: 대기\nb: 대기\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  state.write(state.update(null, { milestone: "M1", step: "P3-4", next: "/slice-start", status: "ready" }, "t0"), dir);

  const cfg = { run: { parallel: 2 } };
  assert.throws(() => parallel.setup(dir, ["a", "b"], { run: { parallel: 1 } }), /run\.parallel/);
  const { workers } = parallel.setup(dir, ["a", "b"], cfg);
  assert.equal(workers.length, 2);
  for (const w of workers) {
    assert.equal(git(w.dir, "branch", "--show-current"), `feat/${w.slice}`);
    assert.equal(state.read(w.dir).slice, w.slice);
  }
  assert.equal(state.read(dir).status, "paused");

  // 각 슬라이스가 일을 마치고 마감에서 "병렬 merge 대기" 로 멈춘 것처럼 만든다
  const finishSlice = (w, line, next) => {
    fs.mkdirSync(path.join(w.dir, ".draft", "slices", w.slice), { recursive: true });
    fs.writeFileSync(path.join(w.dir, ".draft", "slices", w.slice, "work-record.md"), `기록 ${w.slice}\n`);
    fs.appendFileSync(path.join(w.dir, ".factory", "run-log.jsonl"), `{"slice":"${w.slice}"}\n`);
    fs.writeFileSync(path.join(w.dir, `${w.slice}.txt`), "done\n");
    git(w.dir, "add", "-A");
    git(w.dir, "commit", "-qm", `slice ${w.slice}`);
    fs.writeFileSync(path.join(dir, ".factory", "parallel", `${w.slice}.waiting`), "t");
    state.write(state.update(state.read(w.dir), { status: "stopped", step: "P3-9", next, reason: `${parallel.MERGE_WAIT}` }), w.dir);
  };
  const logs = [];
  const ctx = { dir, order: ["a", "b"], workers, merged: new Set(), failed: new Map(), turn: null, lastNext: "/slice-start", log: (m) => logs.push(m) };
  finishSlice(workers[1], "b", "/slice-start");
  parallel.tick(ctx); // b 가 먼저 기다렸으므로 b 에 차례
  assert.equal(ctx.turn, "b");
  parallel.tick(ctx); // b merge
  assert.ok(ctx.merged.has("b"));
  finishSlice(workers[0], "a", "/milestone-close");
  parallel.tick(ctx); // 차례가 a 로
  parallel.tick(ctx); // a merge
  assert.ok(ctx.merged.has("a"));
  assert.ok(fs.existsSync(path.join(dir, "a.txt")) && fs.existsSync(path.join(dir, "b.txt")));

  assert.equal(parallel.finish(ctx), 0);
  const main = state.read(dir);
  assert.equal(main.status, "ready");
  assert.equal(main.next, "/milestone-close");
  assert.equal(main.step, "P3-10");
  assert.ok(!fs.existsSync(workers[0].dir), "merge 한 worktree 는 지운다");
  assert.ok(fs.existsSync(path.join(dir, ".draft", "slices", "a", "work-record.md")), "작업 기록을 원래 폴더로 옮긴다");
  const runLog = fs.readFileSync(path.join(dir, ".factory", "run-log.jsonl"), "utf-8");
  assert.match(runLog, /"slice":"a"/);
  assert.match(runLog, /"slice":"b"/);
});

// 대시보드 모드(ES 모듈)의 순수 함수. 모드 파일은 Claude Code 가 ES 모듈로 읽으므로, 시험에서는 export 를 풀어 불러온다
function loadDashboard() {
  const fs = require("fs");
  const vm = require("vm");
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "skills", "factory-dashboard", "hooks", "register.js"), "utf-8");
  const ctx = { module: { exports: {} }, Date, JSON, Math, String, Array, isNaN };
  vm.runInNewContext(src.replace(/^export function /gm, "function ") + "\nmodule.exports = { parseStepNames, bandModel, lastLogEntries };", ctx);
  return ctx.module.exports;
}

test("대시보드: 모델에서 단계 이름을 읽고, 진행 상태로 띠의 두 줄을 만든다", () => {
  const d = loadDashboard();
  const names = d.parseStepNames(require("fs").readFileSync(path.join(ROOT, ".claude", "factory", "model.yaml"), "utf-8"));
  assert.equal(names["P3-7"], "작업 구현");
  assert.equal(names["P4-5"], "출시 판정");
  const now = Date.parse("2026-10-23T10:30:00Z");
  const base = { milestone: "M1", level: "A2", slice: "borrow", task: "2. 한도 거절", step: "P3-7", next: "/task-close", updated_at: "2026-10-23T10:28:00Z" };
  const run = d.bandModel({ ...base, status: "running" }, names, now);
  assert.equal(run.kind, "info");
  assert.match(run.line1, /M1 › 슬라이스 borrow › 작업 2\. 한도 거절/);
  assert.match(run.line1, /P3-7 작업 구현 · A2/);
  assert.match(run.line2, /진행 중 · \/task-close · 마지막 갱신 2분 전/);
  assert.equal(d.bandModel({ ...base, status: "running", updated_at: "2026-10-23T10:00:00Z" }, names, now).kind, "warn", "오래 활동 없음");
  const stop = d.bandModel({ ...base, status: "stopped", reason: "PR merge 대기" }, names, now);
  assert.equal(stop.kind, "alert");
  assert.match(stop.line2, /확인이 필요합니다 · PR merge 대기/);
  assert.equal(d.bandModel({ ...base, status: "paused", reason: "사람 작업 중" }, names, now).kind, "warn");
  assert.equal(d.bandModel({ ...base, status: "done" }, names, now), null);
  assert.equal(d.bandModel(null, names, now), null);
  assert.equal(JSON.stringify(d.lastLogEntries('{"a":1}\nbroken\n{"a":2}\n{"a":3}\n', 2)), '[{"a":2},{"a":3}]');
});

test("unattended-guard: 묶은 명령에서 허용 목록 밖 조각만 찾는다", () => {
  const g = require("../../hooks/unattended-guard");
  const allow = [...run.DEFAULT_ALLOW, "Bash(.venv/Scripts/python -m pytest:*)", "Bash(.venv/Scripts/python -m ruff:*)"];
  // 묶지 않은 명령은 보지 않는다
  assert.deepEqual(g.disallowedSegments("python --version", allow), []);
  // 모두 허용이면 막지 않는다
  assert.deepEqual(g.disallowedSegments("git add a.py && git commit -q -F - <<'EOF'\nfeat: x; y\nEOF", allow), []);
  assert.deepEqual(g.disallowedSegments("cd tests && ls -a | head -5", allow), []);
  // 허용 밖 조각을 짚는다
  assert.deepEqual(g.disallowedSegments(".venv/Scripts/python -m pip show pytest-bdd | head -2; .venv/Scripts/python -m ruff check .", allow), [".venv/Scripts/python -m pip show pytest-bdd"]);
  assert.deepEqual(g.disallowedSegments("ls; python --version; git config core.autocrlf", allow), ["python --version", "git config core.autocrlf"]);
  const loop = g.disallowedSegments('for f in a b; do cat "$f"; done', allow);
  assert.ok(loop.some((s) => s.startsWith("for ")), "반복문도 짚는다");
  // 따옴표 안의 구분자로 나누지 않는다
  assert.deepEqual(g.splitSegments("sed -n '1,5p; 9p' a.txt && ls"), ["sed -n '1,5p; 9p' a.txt", "ls"]);
  assert.equal(g.ruleMatches("Bash(node .claude/scripts/*)", "node .claude/scripts/factory/state.js set"), true);
  assert.equal(g.ruleMatches("Bash(git add:*)", "git addx"), false);
});

test("deploy/migrate.sh check: 데이터를 잃을 수 있는 DB 변경이면 3, 덧붙이는 변경이면 0", { skip: require("child_process").spawnSync("bash", ["--version"]).status !== 0 }, () => {
  const fs = require("fs");
  const os = require("os");
  const { execFileSync, spawnSync } = require("child_process");
  const script = path.join(__dirname, "..", "..", "templates", "deploy", "migrate.sh").split(path.sep).join("/");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf-8" }).trim();
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  fs.mkdirSync(path.join(dir, "migrations"));
  fs.writeFileSync(path.join(dir, "migrations", "0001.sql"), "CREATE TABLE loan (id INT);\n");
  git("add", "-A");
  git("commit", "-qm", "v1");
  git("tag", "v1.0.0");
  const check = (env = {}) => spawnSync("bash", [script, "check", "v1.0.0", "HEAD"], { cwd: dir, encoding: "utf-8", env: { ...process.env, ...env } });
  assert.equal(check().status, 0, "DB 변경 없음");
  fs.writeFileSync(path.join(dir, "migrations", "0002.sql"), "ALTER TABLE loan ADD COLUMN due_at TEXT;\n");
  git("add", "-A");
  git("commit", "-qm", "add column");
  assert.equal(check().status, 0, "덧붙이는 변경은 통과");
  fs.writeFileSync(path.join(dir, "migrations", "0003.sql"), "ALTER TABLE loan DROP COLUMN due_at;\n");
  git("add", "-A");
  git("commit", "-qm", "drop column");
  const r = check();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /0003\.sql/);
  assert.equal(check({ ALLOW_DESTRUCTIVE: "1" }).status, 0, "사람이 확인하면 진행");
  assert.equal(spawnSync("bash", [script, "apply"], { cwd: dir }).status, 1, "채우지 않은 apply 는 실패");
});

test("deploy/migrate.sh: 스키마 변경 기록의 축소만 통과하고, 롤백 가능 여부는 되돌아갈 버전 기준으로 판정", { skip: require("child_process").spawnSync("bash", ["--version"]).status !== 0 }, () => {
  const fs = require("fs");
  const os = require("os");
  const { execFileSync, spawnSync } = require("child_process");
  const script = path.join(__dirname, "..", "..", "templates", "deploy", "migrate.sh").split(path.sep).join("/");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf-8" }).trim();
  const commit = (msg, tag) => { git("add", "-A"); git("commit", "-qm", msg); if (tag) git("tag", tag); };
  const run = (...a) => spawnSync("bash", [script, ...a], { cwd: dir, encoding: "utf-8" });
  const ledger = (rows) => fs.writeFileSync(path.join(dir, "docs", "engineering", "schema-changes.md"),
    "# 스키마 변경 기록\n\n| 대상 | 변경 | 확장 파일 | 축소 파일 | 상태 |\n|---|---|---|---|---|\n" + rows.join("\n") + "\n");
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  fs.mkdirSync(path.join(dir, "migrations"));
  fs.mkdirSync(path.join(dir, "docs", "engineering"), { recursive: true });
  fs.writeFileSync(path.join(dir, "migrations", "0001.sql"), "CREATE TABLE users (id INT, name TEXT);\n");
  ledger([]);
  commit("v1.0", "v1.0.0");

  // v1.1 확장과 이관: full_name 추가, 데이터 복사
  fs.writeFileSync(path.join(dir, "migrations", "0002.sql"), "ALTER TABLE users ADD COLUMN full_name TEXT;\nUPDATE users SET full_name = name;\n");
  ledger(["| `users.name` | `full_name` 으로 이름 변경 | `migrations/0002.sql` | — | 축소 대기 |"]);
  commit("expand", "v1.1.0");
  assert.match(run("classify", "v1.0.0", "v1.1.0").stdout, /^데이터 이관 포함/);

  // v1.2 축소: name 삭제. 확장이 v1.1 로 나갔으므로 계획된 축소
  fs.writeFileSync(path.join(dir, "migrations", "0003.sql"), "ALTER TABLE users DROP COLUMN name;\n");
  ledger(["| `users.name` | `full_name` 으로 이름 변경 | `migrations/0002.sql` | `migrations/0003.sql` | 축소 예정 |"]);
  commit("contract");
  const planned = run("check", "v1.1.0", "HEAD");
  assert.equal(planned.status, 0, planned.stdout + planned.stderr);
  assert.match(planned.stdout, /계획된 축소/);
  assert.equal(run("check", "v1.0.0", "HEAD").status, 3, "확장과 축소를 한 릴리스에 함께 내면 멈춘다");
  assert.match(run("classify", "v1.1.0", "HEAD").stdout, /^축소 포함\n- migrations\/0003\.sql: 계획된 축소/);
  git("tag", "v1.2.0");
  assert.equal(run("rollback-check", "v1.1.0", "v1.2.0").status, 0, "v1.1 은 이미 full_name 을 쓴다");
  const past = run("rollback-check", "v1.0.0", "v1.2.0");
  assert.equal(past.status, 3, "v1.0 은 삭제된 name 을 쓴다");
  assert.match(past.stdout, /0003\.sql/);

  // 기록에 없는 축소는 멈춘다
  fs.writeFileSync(path.join(dir, "migrations", "0004.sql"), "DROP TABLE users;\n");
  commit("unplanned");
  assert.equal(run("check", "v1.2.0", "HEAD").status, 3);
  assert.match(run("classify", "v1.2.0", "HEAD").stdout, /기록에 없는 축소/);
});

test("deploy/deploy.sh, rollback.sh: 배포 방식별 순서, 헬스 체크, 카나리 단계와 자동 롤백", { skip: require("child_process").spawnSync("bash", ["--version"]).status !== 0 }, () => {
  const fs = require("fs");
  const os = require("os");
  const { execFileSync, spawnSync } = require("child_process");
  const src = path.join(__dirname, "..", "..", "templates", "deploy");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dep-"));
  const d = path.join(dir, "deploy");
  fs.mkdirSync(d);
  for (const f of ["lib.sh", "deploy.sh", "rollback.sh"]) fs.copyFileSync(path.join(src, f), path.join(d, f));
  fs.writeFileSync(path.join(d, "platform.sh"), [
    'L="$STATE/log"',
    'platform_deploy() { echo "deploy $1" >> "$L"; }',
    "platform_active() { echo blue; }",
    'platform_deploy_to() { echo "deploy_to $1 $2" >> "$L"; }',
    'platform_switch() { echo "switch $1" >> "$L"; }',
    'platform_deploy_canary() { echo "canary $1" >> "$L"; }',
    'platform_weight() { echo "weight $1" >> "$L"; }',
    'platform_promote() { echo promote >> "$L"; }',
    'platform_abort() { echo abort >> "$L"; }',
    'platform_canary_active() { [ -f "$STATE/canary" ]; }',
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(d, "canary-check.sh"), 'if [ "$1" = "${BREACH_AT:-none}" ]; then exit "${BREACH_CODE:-1}"; fi\nexit 0\n');
  fs.writeFileSync(path.join(d, "deploy.env"), [
    'STRATEGY="$T_STRATEGY"', "HEALTH_URL=prod", "HEALTH_URL_COLOR={color}",
    "HEALTH_CHECK_CMD='test -f \"$STATE/healthy\"'", "HEALTH_TIMEOUT=1", "HEALTH_INTERVAL=1",
    'CANARY_STEPS="5 25"', "CANARY_OBSERVE_SECONDS=0", 'CANARY_AUTO_ROLLBACK="${T_AUTO:-0}"',
  ].join("\n") + "\n");
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf-8" }).trim();
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  git("add", "-A"); git("commit", "-qm", "v1"); git("tag", "v1.0.0");
  const state = path.join(dir, "state");
  const run = (script, args, env, { healthy = true, canary = false } = {}) => {
    fs.rmSync(state, { recursive: true, force: true });
    fs.mkdirSync(state);
    if (healthy) fs.writeFileSync(path.join(state, "healthy"), "");
    if (canary) fs.writeFileSync(path.join(state, "canary"), "");
    const r = spawnSync("bash", [`deploy/${script}`, ...args], { cwd: dir, encoding: "utf-8", env: { ...process.env, STATE: state.split(path.sep).join("/"), ...env } });
    const log = fs.existsSync(path.join(state, "log")) ? fs.readFileSync(path.join(state, "log"), "utf-8").trim().split("\n") : [];
    return { status: r.status, log, out: r.stdout + r.stderr };
  };
  const dep = (env, opt) => run("deploy.sh", ["1.1.0", "abc"], env, opt);

  let r = dep({ T_STRATEGY: "recreate" });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log, ["deploy abc"]);
  r = dep({ T_STRATEGY: "rolling" }, { healthy: false });
  assert.equal(r.status, 1, "헬스 체크를 통과하지 못하면 배포 실패");
  assert.match(r.out, /헬스 체크 실패/);
  assert.equal(dep({ T_STRATEGY: "" }).status, 1, "방식이 없으면 실패");

  r = dep({ T_STRATEGY: "blue-green" });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log, ["deploy_to green abc", "switch green"]);

  r = dep({ T_STRATEGY: "canary" });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log, ["canary abc", "weight 5", "weight 25", "promote"]);
  r = dep({ T_STRATEGY: "canary", T_AUTO: "1", BREACH_AT: "25" });
  assert.equal(r.status, 4, "자동 롤백을 켜면 기준 초과에서 되돌리고 4");
  assert.deepEqual(r.log, ["canary abc", "weight 5", "weight 25", "abort"]);
  r = dep({ T_STRATEGY: "canary", BREACH_AT: "5" });
  assert.equal(r.status, 5, "기본(꺼짐)은 비율을 유지하고 사람 판정 대기 5");
  assert.deepEqual(r.log, ["canary abc", "weight 5"]);
  r = dep({ T_STRATEGY: "canary", T_AUTO: "1", BREACH_AT: "5", BREACH_CODE: "2" });
  assert.equal(r.status, 5, "지표를 확인하지 못하면 자동 롤백하지 않고 사람 판정");
  r = dep({ T_STRATEGY: "canary", CANARY_PROMOTE: "1" });
  assert.deepEqual(r.log, ["promote"], "사람이 계속을 고르면 바로 전체 전환");

  const commit = git("rev-list", "-n", "1", "v1.0.0");
  r = run("rollback.sh", ["v1.0.0"], { T_STRATEGY: "recreate" });
  assert.deepEqual(r.log, [`deploy ${commit}`]);
  r = run("rollback.sh", ["v1.0.0"], { T_STRATEGY: "canary" }, { canary: true });
  assert.deepEqual(r.log, ["abort"], "카나리 진행 중이면 카나리만 내린다");
  r = run("rollback.sh", ["v1.0.0"], { T_STRATEGY: "canary" });
  assert.deepEqual(r.log, [`canary ${commit}`, "promote"]);
});

test("deploy/package: 설치 패키지 조립, 설치, 무결성, 지원 버전 범위, 업그레이드, 되돌리기, 진단 수집", { skip: require("child_process").spawnSync("bash", ["--version"]).status !== 0 }, () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const slash = (p) => p.split(path.sep).join("/");
  const src = path.join(__dirname, "..", "..", "templates", "deploy", "package");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-"));
  const d = path.join(dir, "deploy");
  fs.cpSync(src, path.join(d, "package"), { recursive: true });
  fs.mkdirSync(path.join(d, "install"));
  fs.writeFileSync(path.join(d, "install", "docker-compose.yml"), "services:\n  app:\n    image: reg/app:${IMAGE_TAG}\n");
  const state = path.join(dir, "state");
  fs.mkdirSync(state);
  // 가짜 docker: 인자를 기록하고, save 는 파일을 만들고, 백업 명령은 내용을 낸다
  const fake = path.join(dir, "docker");
  fs.writeFileSync(fake, [
    "#!/usr/bin/env bash",
    `echo "$*" >> "${slash(state)}/docker.log"`,
    'if [ "$1" = save ]; then echo IMG > "$3"; fi',
    'case "$*" in *"exec -T db dump"*) echo DUMP ;; esac',
    'case "$*" in *"exec -T db restore"*) cat > /dev/null ;; esac',
    "exit 0",
  ].join("\n") + "\n");
  fs.chmodSync(fake, 0o755);
  const setPkg = (from, example) => {
    fs.writeFileSync(path.join(d, "package.env"), [
      "PRODUCT=demo", 'IMAGES="reg/app"', 'HEALTH_EXEC="app true"', 'MIGRATE_EXEC="app migrate"',
      'BACKUP_EXEC="db dump"', 'RESTORE_EXEC="db restore"', 'REQUIRED_ENV="DOMAIN"', `UPGRADE_FROM_MIN=${from}`, "HEALTH_INTERVAL=1",
    ].join("\n") + "\n");
    fs.writeFileSync(path.join(d, "install", ".env.example"), example);
  };
  const env = { ...process.env, DOCKER: slash(fake), SKIP_PREFLIGHT: "1", SKIP_PULL: "1", DIST_DIR: "dist", INSTALL_DIR: slash(path.join(dir, "opt")) };
  const sh = (args, extra = {}) => spawnSync("bash", args, { cwd: dir, encoding: "utf-8", env: { ...env, ...extra } });
  const build = (v, c, ...o) => { const r = sh(["deploy/package/build.sh", v, c, ...o]); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout.trim().split("\n").pop(); };
  const dockerLog = () => fs.readFileSync(path.join(state, "docker.log"), "utf-8");
  const opt = path.join(dir, "opt");

  setPkg("", "DOMAIN=\n");
  const p1 = build("1.0.0", "c1", "--offline");
  assert.equal(p1, "dist/demo-1.0.0-offline.tar.gz");
  const k1 = path.join(dir, "dist", "demo-1.0.0-offline");
  assert.match(fs.readFileSync(path.join(k1, "docker-compose.yml"), "utf-8"), /reg\/app:c1/, "이미지 태그를 후보 커밋으로 고정");
  assert.equal(fs.readFileSync(path.join(k1, "images.txt"), "utf-8"), "reg/app:c1\n");
  assert.ok(fs.existsSync(path.join(k1, "images.tar")) && fs.existsSync(path.join(dir, "dist", "demo-1.0.0-offline.tar.gz.sha256")));

  let r = sh([`dist/demo-1.0.0-offline/install.sh`]);
  assert.notEqual(r.status, 0, "필수 설정이 비면 멈춘다");
  assert.match(r.stderr, /DOMAIN/);
  fs.writeFileSync(path.join(opt, ".env"), "DOMAIN=example.local\nDB_PASSWORD=secret\n");
  r = sh([`dist/demo-1.0.0-offline/install.sh`]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(opt, "VERSION"), "utf-8").trim(), "1.0.0");
  assert.match(dockerLog(), /load -i .*images\.tar/);
  assert.match(dockerLog(), /up --pull never -d/, "폐쇄망은 이미지를 외부에서 받지 않는다");
  assert.notEqual(sh([`dist/demo-1.0.0-offline/install.sh`]).status, 0, "이미 설치되어 있으면 upgrade 로 안내");

  setPkg("1.1.0", "DOMAIN=\nFEATURE_X=on\n");
  build("1.2.0", "c3");
  r = sh(["dist/demo-1.2.0/upgrade.sh"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /v1\.1\.0 이상/, "지원 버전 범위 밖이면 멈춘다");

  setPkg("", "DOMAIN=\nFEATURE_X=on\n");
  build("1.2.0", "c3");
  fs.appendFileSync(path.join(dir, "dist", "demo-1.2.0", "upgrade.sh"), "\n# 변조\n");
  r = sh(["dist/demo-1.2.0/upgrade.sh"]);
  assert.match(r.stderr, /SHA256SUMS 불일치/, "변조된 패키지는 멈춘다");
  build("1.2.0", "c3");
  r = sh(["dist/demo-1.2.0/upgrade.sh"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(opt, "VERSION"), "utf-8").trim(), "1.2.0", "중간 판을 건너뛰어 올린다");
  const envNow = fs.readFileSync(path.join(opt, ".env"), "utf-8");
  assert.match(envNow, /DOMAIN=example\.local/, "고객 값 유지");
  assert.match(envNow, /FEATURE_X=on/, "새 키 추가");
  const keep = fs.readFileSync(path.join(opt, "backups", "last"), "utf-8").trim();
  assert.equal(fs.readFileSync(path.join(keep, "db.dump"), "utf-8").trim(), "DUMP");

  assert.equal(sh(["dist/demo-1.2.0/rollback.sh"]).status, 2, "--yes 없이는 진행하지 않는다");
  r = sh(["dist/demo-1.2.0/rollback.sh", "--yes"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(opt, "VERSION"), "utf-8").trim(), "1.0.0");
  assert.match(dockerLog(), /exec -T db restore/);

  r = spawnSync("bash", [slash(path.join(dir, "dist", "demo-1.2.0", "collect-diagnostics.sh"))], { cwd: state, encoding: "utf-8", env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const tgz = fs.readdirSync(state).find((f) => f.startsWith("diagnostics-demo-"));
  assert.ok(tgz, "진단 파일 생성");
  const masked = spawnSync("tar", ["-xzOf", tgz, "diagnostics/env-masked.txt"], { cwd: state, encoding: "utf-8" }).stdout;
  assert.match(masked, /DB_PASSWORD=\*\*\*\*/);
  assert.match(masked, /DOMAIN=example\.local/);
});

// ---------------- 운영 러너 ----------------

const opsRoute = require("./ops-route");
const opsRun = require("./ops-run");
const labelsLib = require("./labels");
const fsOps = require("fs");

const botC = (id, body) => ({ id, body, user: { login: "github-actions[bot]" }, author_association: "NONE" });
const iss = (number, labels, extra = {}) => ({ number, state: "open", labels: labels.map((name) => ({ name })), user: { login: "reporter" }, ...extra });

// 이름에 묶음 접두어가 없는 묶음. 나머지 묶음의 라벨은 「<묶음>: <값>」 꼴이다
const BARE_GROUPS = ["유형", "영역"];

test("labels.json: 묶음마다 라벨이 있고 이름이 겹치지 않는다", () => {
  const all = labelsLib.list();
  assert.equal(new Set(all.map((l) => l.name)).size, all.length);
  for (const l of all) {
    assert.match(l.color, /^[0-9a-f]{6}$/, l.name);
    assert.ok(l.description.length > 0 && l.description.length <= 100, l.name);
    if (BARE_GROUPS.includes(l.group)) assert.ok(!l.name.includes(": "), l.name);
    else assert.ok(l.name.startsWith(l.group + ": "), l.name);
    assert.equal(Boolean(l.kind), l.group === "유형", `유형 라벨만 kind 가 있다: ${l.name}`);
  }
  const kinds = labelsLib.list().filter((l) => l.kind).map((l) => l.kind);
  assert.equal(new Set(kinds).size, kinds.length, "유형 라벨의 kind 가 겹치지 않는다");
  for (const k of ["버그", "장애", "기능", "질문", "개선", "인프라"]) assert.ok(kinds.includes(k), k);
  assert.deepEqual(labelsLib.names("영역"), ["BE", "FE"]);
  assert.deepEqual(labelsLib.names("심각도"), ["심각도: SEV1", "심각도: SEV2", "심각도: SEV3", "심각도: SEV4"]);
  assert.deepEqual(labelsLib.missing([{ name: "a" }, { name: "b" }], ["a"]).map((l) => l.name), ["b"]);
});

test("labels.json: 커맨드 문서와 길잡이가 쓰는 라벨이 모두 있다", () => {
  const known = new Set(labelsLib.list().map((l) => l.name));
  const root = path.join(__dirname, "..", "..");
  const files = [
    ...fsOps.readdirSync(path.join(root, "commands")).map((f) => path.join(root, "commands", f)),
    path.join(root, "templates", "autonomy-levels.md"),
    path.join(__dirname, "ops-route.js"),
  ];
  const groups = labelsLib.list().map((l) => l.group).filter((g, i, a) => a.indexOf(g) === i && !BARE_GROUPS.includes(g)).join("|");
  const re = new RegExp("(?:" + groups + "): [가-힣A-Z0-9 ]+?(?=[`\"'),.]|$)", "gm");
  // 유형 라벨은 이모지로 시작한다. 따옴표나 백틱 안의 「이모지 이름」 을 모두 확인한다
  const typeRe = /(?<=[`"'])\p{Extended_Pictographic}\uFE0F? [가-힣]+(?=[`"'])/gu;
  for (const f of files) {
    const text = fsOps.readFileSync(f, "utf-8");
    for (const m of text.matchAll(re)) assert.ok(known.has(m[0].trim()), `${path.basename(f)}: ${m[0]}`);
    for (const m of text.matchAll(typeRe)) assert.ok(known.has(m[0]), `${path.basename(f)}: ${m[0]}`);
  }
});

test("labels: 유형 라벨로 이슈의 종류를 정하고, 옛 「종류: <값>」 라벨도 같은 종류로 읽는다", () => {
  assert.equal(labelsLib.kindOf(["🐛 버그", "심각도: SEV3"]), "버그");
  assert.equal(labelsLib.kindOf([{ name: "상태: 분류됨" }, { name: "🔥 장애" }]), "장애");
  assert.equal(labelsLib.kindOf(["상태: 분류됨", "BE"]), "", "유형 라벨이 없으면 종류가 없다");
  const legacy = { "종류: 버그": "버그", "종류: 기능 요청": "기능", "종류: 질문": "질문", "종류: 장애": "장애", "종류: 개선": "개선", "종류: 인프라 개선": "인프라" };
  for (const [old, kind] of Object.entries(legacy)) assert.equal(labelsLib.kindOf([old]), kind, old);
  assert.equal(labelsLib.kindLabel("개선"), "💡 개선");
  assert.deepEqual(labelsLib.kindLabels("개선"), ["💡 개선", "종류: 개선"], "새 라벨을 먼저 조회한다");
  // 옛 라벨이 붙은 이슈도 운영 러너의 진로가 같다
  assert.equal(opsRoute.kindOf(["종류: 장애", "상태: 분류됨"]), "장애");
  assert.equal(opsRoute.nextAfter(["종류: 장애", "심각도: SEV3", "상태: 분류됨"], "", null, 12), "/incident-start 12");
  assert.equal(opsRoute.nextAfter(["종류: 버그", "심각도: SEV3", "상태: 분류됨"], "", null, 12), "/issue-analyze 12");
  const ev = { action: "labeled", label: { name: "종류: 장애" }, sender: { login: "kim" }, issue: iss(12, ["종류: 장애", "심각도: SEV3", "상태: 분석 중"]) };
  assert.equal(opsRoute.route("issues", ev).command, "/incident-start 12", "사람이 옛 장애 라벨을 붙여도 장애 대응부터");
  assert.equal(opsRoute.parseActions(JSON.stringify({ actions: [{ type: "labels", add: ["종류: 버그"] }] })).ok, false, "에이전트는 옛 라벨을 붙이지 않는다");
});

test("ops-route: 부를 수 있는 커맨드마다 에이전트 이름이 있다", () => {
  for (const cmd of ["/issue-triage", "/issue-analyze", "/incident-start", "/issue-fix", "/incident-close", "/deploy-close", "/factory-improve", "/capacity-review"]) {
    assert.ok(opsRoute.agentOf(cmd), cmd);
  }
  assert.equal(opsRoute.agentOf("/issue-fix 12"), "버그 수정 에이전트");
  assert.equal(opsRoute.agentOf("/unknown"), "");
});

test("ops-route: 새 이슈는 분류, 양식이 붙인 라벨은 분류 전이라 넘긴다", () => {
  assert.deepEqual(
    (({ command, role }) => ({ command, role }))(opsRoute.route("issues", { action: "opened", issue: iss(12, ["🐛 버그"]) })),
    { command: "/issue-triage 12", role: "read" }
  );
  const r = opsRoute.route("issues", { action: "labeled", label: { name: "🐛 버그" }, sender: { login: "reporter" }, issue: iss(12, ["🐛 버그"]) });
  assert.equal(r.command, "");
  assert.equal(opsRoute.route("issues", { action: "opened", issue: iss(13, [], { pull_request: {} }) }).command, "", "PR 은 분류하지 않는다");
});

test("ops-route: 사람이 고친 라벨로 다시 진행한다. 봇이 바꾼 라벨은 넘긴다", () => {
  const ev = (name, labels, sender = "kim") => ({ action: "labeled", label: { name }, sender: { login: sender }, issue: iss(12, labels) });
  const comments = [botC(5, "SEV1 로 보인다\n<!-- factory:wait step=P5-2 next=/incident-start -->")];
  const r1 = opsRoute.route("issues", ev("심각도: SEV1", ["🐛 버그", "심각도: SEV1", "상태: 승인 대기"]), { comments });
  assert.equal(r1.command, "/incident-start 12");
  assert.equal(r1.consume, 5, "기다리던 표시를 쓴 것으로 바꾼다");
  assert.equal(opsRoute.route("issues", ev("심각도: SEV3", ["🐛 버그", "심각도: SEV3", "상태: 승인 대기"]), { comments }).command, "/issue-analyze 12");
  const sevChange = opsRoute.route("issues", ev("심각도: SEV2", ["🐛 버그", "심각도: SEV3", "심각도: SEV2", "상태: 분석 중"]));
  assert.deepEqual([sevChange.command, sevChange.removeLabels], ["/issue-analyze 12", ["심각도: SEV3"]], "옛 심각도 라벨을 지운다");
  assert.equal(opsRoute.route("issues", ev("🔥 장애", ["🔥 장애", "심각도: SEV3", "상태: 분석 중"])).command, "/incident-start 12", "사람이 장애로 바꾸면 장애 대응부터");
  assert.equal(opsRoute.route("issues", ev("심각도: SEV2", ["🔥 장애", "심각도: SEV2", "상태: 장애 대응 중"])).command, "", "장애 대응 중의 심각도 변경은 진로를 바꾸지 않는다");
  assert.equal(opsRoute.route("issues", ev("심각도: SEV3", ["🐛 버그", "상태: 분류됨"], "github-actions[bot]")).command, "");
  assert.equal(opsRoute.route("issues", ev("출처: 내부 등록", ["🐛 버그", "상태: 분류됨"])).command, "");
  const toFeature = opsRoute.route("issues", ev("✨ 기능", ["✨ 기능", "상태: 승인 대기"]), { comments });
  assert.deepEqual([toFeature.command, toFeature.consume], ["", 5], "사람이 라벨로 다른 길을 정하면 옛 대기를 닫는다");
});

test("ops-route: 대기 표시에 멤버가 답하면 다음 커맨드, 바깥 사람의 댓글은 승인이 아니다", () => {
  const comments = [botC(7, "분석 결과\n<!-- factory:wait step=P5-6 next=/issue-fix -->")];
  const ev = (body, assoc, login = "kim") => ({ action: "created", comment: { body, author_association: assoc, user: { login } }, issue: iss(12, ["🐛 버그", "심각도: SEV3", "상태: 승인 대기"]) });
  const ok = opsRoute.route("issue_comment", ev("/approve", "OWNER"), { comments });
  assert.deepEqual([ok.command, ok.role, ok.consume], ["/issue-fix 12", "fix", 7]);
  const talk = opsRoute.route("issue_comment", ev("정렬 기준은 최신순이 맞아, 다시 봐줘", "MEMBER"), { comments });
  assert.equal(talk.command, "", "명령어가 없는 댓글은 실행하지 않는다. 다음 에이전트가 읽는 맥락이다");
  assert.equal(talk.consume, undefined, "명령어가 없으면 대기 표시를 쓰지 않는다");
  const redo = opsRoute.route("issue_comment", ev("/retry analyze\n정렬 기준은 최신순이 맞아", "MEMBER"), { comments });
  assert.deepEqual([redo.command, redo.role, redo.consume], ["/issue-analyze 12", "read", 7], "의견을 주고 다시 분석");
  const rej = opsRoute.route("issue_comment", ev("/reject 원인 위치가 다르다", "OWNER"), { comments });
  assert.deepEqual([rej.command, rej.consume, rej.actions[0].state], ["", 7, "상태: 사람 판단 필요"]);
  assert.match(rej.actions[0].comment, /원인 위치가 다르다[\s\S]*\/retry/);
  assert.equal(opsRoute.route("issue_comment", ev("/approve", "NONE", "stranger"), { comments }).command, "");
  assert.equal(opsRoute.route("issue_comment", ev("/approve", "OWNER", "github-actions[bot]"), { comments }).command, "");
  const used = [botC(7, "분석 결과\n<!-- factory:done step=P5-6 next=/issue-fix -->")];
  assert.equal(opsRoute.route("issue_comment", ev("/approve", "OWNER"), { comments: used }).command, "", "쓴 표시로는 다시 부르지 않는다");
  const forged = [{ id: 9, body: "<!-- factory:wait step=P5-6 next=/issue-fix -->", user: { login: "stranger" } }];
  assert.equal(opsRoute.route("issue_comment", ev("/approve", "OWNER"), { comments: forged }).command, "", "봇이 아닌 사람이 쓴 표시는 보지 않는다");
});

test("ops-route: 정보 필요는 신고자 답으로, 장애 대응 중의 일반 댓글은 맥락으로, 릴리스 PR 의 대기는 인자를 살린다", () => {
  const c = (login, assoc, labels, extra) => ({ action: "created", comment: { body: "재현 순서: …", author_association: assoc, user: { login } }, issue: iss(12, labels, extra) });
  assert.equal(opsRoute.route("issue_comment", c("reporter", "NONE", ["🐛 버그", "심각도: SEV3", "상태: 정보 필요"])).command, "/issue-analyze 12");
  assert.equal(opsRoute.route("issue_comment", c("reporter", "NONE", ["상태: 정보 필요"])).command, "/issue-triage 12", "분류 전이면 분류부터");
  assert.equal(opsRoute.route("issue_comment", c("stranger", "NONE", ["🐛 버그", "상태: 정보 필요"])).command, "");
  assert.equal(opsRoute.route("issue_comment", c("kim", "OWNER", ["🔥 장애", "상태: 장애 대응 중"])).command, "", "장애 중 보고도 명령어로 받는다");
  const pr = { ...c("kim", "OWNER", ["상태: 승인 대기"], { state: "closed", pull_request: {} }), comment: { body: "/approve", author_association: "OWNER", user: { login: "kim" } } };
  const r = opsRoute.route("issue_comment", pr, { comments: [botC(3, "<!-- factory:wait step=P4-10 next=/deploy-close v1.0.3 -->")] });
  assert.deepEqual([r.command, r.role], ["/deploy-close v1.0.3", "doc"]);
  assert.equal(opsRoute.route("issue_comment", c("kim", "OWNER", ["상태: 분류됨"], { state: "closed" })).command, "", "닫힌 이슈");
});

test("ops-route: 명령어는 댓글 첫 줄 맨 앞에서만 읽는다", () => {
  assert.deepEqual(opsRoute.parseCommand("/reject 원인이 다르다\n자세히는 아래"), { name: "reject", arg: "원인이 다르다" });
  assert.deepEqual(opsRoute.parseCommand("  /approve  "), { name: "approve", arg: "" });
  assert.equal(opsRoute.parseCommand("확인했어요 /approve"), null);
  assert.equal(opsRoute.parseCommand("/deploy now"), null, "모르는 명령어는 넘긴다");
});

test("ops-route: 장애 대응 중의 /done, /watch, /note, /skip 과 /incident", () => {
  const ev = (body, labels) => ({ action: "created", comment: { body, author_association: "OWNER", user: { login: "kim" } }, issue: iss(40, labels) });
  const inc = ["🔥 장애", "심각도: SEV1", "상태: 장애 대응 중"];
  const waitP54 = [botC(8, "초동 조치 제안\n<!-- factory:wait step=P5-4 next=/incident-start -->")];
  const done = opsRoute.route("issue_comment", ev("/done 서버 재시작함", inc), { comments: waitP54 });
  assert.deepEqual([done.command, done.consume], ["/incident-start 40", 8]);
  const now = new Date("2026-11-03T00:00:00Z");
  const watch = opsRoute.route("issue_comment", ev("/watch 30m", inc), { comments: waitP54, now });
  assert.deepEqual([watch.command, watch.watch], ["", true], "관찰 확인 워크플로를 켠다");
  assert.match(watch.actions[0].comment, /factory:watch due=2026-11-03T00:30:00\.000Z/);
  assert.equal(opsRoute.route("issue_comment", ev("/watch 언젠가", inc), { now }).actions[0].comment.includes("factory:watch"), false, "읽지 못한 시각은 표시를 남기지 않는다");
  assert.equal(opsRoute.route("issue_comment", ev("/note 고객사에 연락함", inc)).command, "");
  const skip = opsRoute.route("issue_comment", ev("/skip", inc), { comments: waitP54 });
  assert.deepEqual([skip.command, skip.consume, skip.actions[0].state], ["/issue-analyze 40", 8, "상태: 분석 중"]);
  assert.equal(opsRoute.route("issue_comment", ev("/skip", inc)).command, "", "초동 조치 판정을 기다리지 않으면 넘긴다");
  assert.equal(opsRoute.route("issue_comment", ev("/done", ["🐛 버그", "상태: 분석 중"])).command, "", "장애 대응 중이 아니면 넘긴다");
  assert.equal(opsRoute.route("issue_comment", ev("/incident", ["🐛 버그", "심각도: SEV3", "상태: 분석 중"])).command, "/incident-start 40", "버그도 장애 대응으로 올린다");
  const watched = [botC(9, "관찰 유지\n<!-- factory:watch due=2026-11-03T00:30:00.000Z -->")];
  assert.equal(opsRoute.watchDue(watched, new Date("2026-11-03T00:10:00Z")), null);
  assert.equal(opsRoute.watchDue(watched, new Date("2026-11-03T00:31:00Z")).id, 9);
  assert.equal(opsRoute.parseWatch("10:30", now), "2026-11-03T01:30:00.000Z", "한국 시각 10:30");
  assert.equal(opsRoute.parseWatch("08:00", now), "2026-11-03T23:00:00.000Z", "지난 시각이면 다음 날");
  assert.equal(opsRoute.parseWatch("2시간", now), "2026-11-03T02:00:00.000Z");
});

test("ops-route: /retry 는 실패한 커맨드부터, /ask 는 대기를 쓰지 않고, 중복 의심은 /approve 로 잇는다", () => {
  const ev = (body, labels) => ({ action: "created", comment: { body, author_association: "MEMBER", user: { login: "kim" } }, issue: iss(12, labels) });
  const hold = ["🐛 버그", "심각도: SEV3", "상태: 사람 판단 필요"];
  assert.equal(opsRoute.route("issue_comment", ev("/retry", hold), { comments: [botC(4, "실패\n<!-- factory:failed command=/issue-fix -->")] }).command, "/issue-fix 12");
  assert.equal(opsRoute.route("issue_comment", ev("/retry", hold)).command, "/issue-analyze 12");
  assert.equal(opsRoute.route("issue_comment", ev("/retry", ["상태: 사람 판단 필요"])).command, "/issue-triage 12", "분류 전이면 분류부터");
  assert.equal(opsRoute.route("issue_comment", ev("/retry triage", ["🐛 버그", "심각도: SEV3", "상태: 분류됨"])).command, "/issue-triage 12");
  const ask = opsRoute.route("issue_comment", ev("/ask 왜 SEV3 인가", ["🐛 버그", "심각도: SEV3", "상태: 승인 대기"]), { comments: [botC(7, "<!-- factory:wait step=P5-6 next=/issue-fix -->")] });
  assert.deepEqual([ask.command, ask.role, ask.consume], ["/issue-analyze 12 --ask", "read", undefined]);
  assert.equal(opsRoute.route("issue_comment", ev("/approve", ["🐛 버그", "심각도: SEV3", "상태: 중복 의심"])).command, "/issue-analyze 12");
  assert.equal(opsRoute.route("issue_comment", ev("/approve", ["🔥 장애", "심각도: SEV3", "상태: 중복 의심"])).command, "/incident-start 12");
  assert.equal(opsRoute.route("issue_comment", ev("/approve", ["🐛 버그", "상태: 분석 중"])).command, "", "승인할 자리가 없다");
});

test("ops-route: 원인 종류에 따른 다음 단계와 재현 실패 뒤 재분석 상한", () => {
  assert.equal(opsRoute.analysisFollowUp({ cause: "code" }, ["🔥 장애"], 40).next, null);
  const inc = opsRoute.analysisFollowUp({ cause: "infra", infra_issue: "#45" }, ["🔥 장애"], 40);
  assert.equal(inc.next, "/incident-close 40");
  assert.match(inc.note, /#45/);
  const bug = opsRoute.analysisFollowUp({ cause: "resolved" }, ["🐛 버그"], 12);
  assert.deepEqual([bug.next, bug.close], [null, true]);
  assert.equal(opsRoute.reanalyze([], 1), true);
  assert.equal(opsRoute.reanalyze([botC(3, "다시 분석\n<!-- factory:norepro -->")], 1), false, "상한까지만 다시 분석");
});

test("ops-route: 첫 출시 전에는 이슈 사건을 넘기고 릴리스 PR 의 대기 자리만 잇는다", () => {
  const before = { released: false };
  assert.equal(opsRoute.route("issues", { action: "opened", issue: iss(12, ["🐛 버그"]) }, before).command, "", "운영 프로세스는 첫 출시 뒤에 시작한다");
  const pr = { action: "created", comment: { body: "/approve", author_association: "OWNER", user: { login: "kim" } }, issue: iss(40, ["상태: 승인 대기"], { state: "closed", pull_request: {} }) };
  const waiting = [botC(3, "<!-- factory:wait step=P4-10 next=/deploy-close v1.0.0 --deploy canary-hold -->")];
  assert.equal(opsRoute.route("issue_comment", pr, { ...before, comments: waiting }).command, "/deploy-close v1.0.0 --deploy canary-hold", "첫 출시의 롤백 판정 답은 잇는다");
  assert.equal(opsRoute.route("issue_comment", pr, { ...before, comments: [] }).command, "");
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "40", command: "/deploy-close v1.0.0" } }, before).command, "/deploy-close v1.0.0");
});

test("ops-route: 롤백 워크플로가 기다리던 자리를 잇는다", () => {
  assert.deepEqual(opsRoute.resumeWait([botC(4, "제안\n<!-- factory:wait step=P5-4 next=/incident-start -->")]), { command: "/incident-start", consume: 4, step: "P5-4" });
  assert.deepEqual(opsRoute.resumeWait([botC(3, "<!-- factory:wait step=P4-10 next=/deploy-close v1.0.3 -->")]).command, "/deploy-close v1.0.3");
  assert.equal(opsRoute.resumeWait([botC(4, "<!-- factory:done step=P5-4 next=/incident-start -->")]), null, "이미 쓴 자리는 잇지 않는다");
  assert.equal(opsRoute.resumeWait([]), null);
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "40", command: "/deploy-close v1.0.3" } }).command, "/deploy-close v1.0.3", "인자가 있는 커맨드는 번호를 붙이지 않는다");
});

test("ops-route: 수정 PR 이 merge 되면 이슈를 출시 대기로, 수동 실행은 정한 커맨드만", () => {
  const r = opsRoute.route("pull_request", { action: "closed", pull_request: { number: 30, merged: true, body: "이슈: #12, #14\n원인: …", labels: [{ name: "출시: 핫픽스" }] } });
  assert.deepEqual(r.actions.map((a) => [a.number, a.state]), [[12, "상태: 출시 대기"], [14, "상태: 출시 대기"]]);
  assert.match(r.actions[0].comment, /출시: 핫픽스/);
  assert.equal(opsRoute.route("pull_request", { action: "closed", pull_request: { merged: false, body: "이슈: #12" } }).actions, undefined);
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "12", command: "/incident-close" } }).command, "/incident-close 12");
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "12", command: "/slice-start" } }).command, "");
});

test("ops-route: 사람 없이 이어 가는 지점과 중단 지점", () => {
  const n = (labels, before, wait = null) => opsRoute.nextAfter(labels, before, wait, 12);
  assert.equal(n(["🐛 버그", "심각도: SEV3", "상태: 분류됨"], ""), "/issue-analyze 12");
  assert.equal(n(["🐛 버그", "심각도: SEV2", "상태: 분류됨"], ""), null, "SEV2 는 사람이 확정한다");
  assert.equal(n(["✨ 기능", "상태: 분류됨"], ""), null);
  assert.equal(n(["🔥 장애", "심각도: SEV3", "상태: 분류됨"], ""), "/incident-start 12", "장애는 심각도와 관계없이 장애 대응부터");
  assert.equal(n(["🔥 장애", "심각도: SEV1", "상태: 분류됨"], ""), null, "SEV1 은 사람이 확정한다");
  assert.equal(n(["💡 개선", "상태: 분류됨"], ""), null);
  assert.equal(n(["🐛 버그", "상태: 수정 중"], "상태: 분석 중"), "/issue-fix 12");
  assert.equal(n(["🔥 장애", "상태: 서비스 정상화"], "상태: 장애 대응 중"), "/issue-analyze 12");
  assert.equal(n(["🐛 버그", "상태: 수정 중"], "상태: 수정 중"), null, "상태가 그대로면 잇지 않는다");
  assert.equal(n(["🐛 버그", "상태: 수정 중"], "", { step: "P5-6" }), null, "사람을 기다리면 잇지 않는다");
});

test("ops-route: 알림 단계는 긴급, 요청, 진행으로 나누고 담당을 정한다", () => {
  const base = { number: 12, title: "로그인 불가", url: "https://x/12", result: "success" };
  const a = opsRoute.notice({ ...base, command: "/issue-triage 12", labelsNow: ["🔥 장애", "심각도: SEV1", "상태: 승인 대기"], wait: { step: "P5-2", next: "/incident-start" } });
  assert.deepEqual([a.level, a.role, a.thread, a.type], ["urgent", "incident", "issue:12", "장애"]);
  assert.deepEqual(a.bullets.slice(0, 2), ["이슈: #12 로그인 불가", "심각도: SEV1"], "첫 줄은 이슈와 심각도");
  assert.doesNotMatch(a.situation, /P5-|에이전트/, "둘째 줄에 단계 번호와 에이전트 이름을 쓰지 않는다");
  const bug2 = opsRoute.notice({ ...base, command: "/issue-triage 12", labelsNow: ["🐛 버그", "심각도: SEV2", "상태: 승인 대기"], wait: { step: "P5-2", next: "/issue-analyze" } });
  assert.deepEqual([bug2.level, bug2.role], ["request", "triage"]);
  const declare = opsRoute.notice({ ...base, command: "/incident-start 12", labelsNow: ["🔥 장애", "심각도: SEV1", "상태: 장애 대응 중"], before: "상태: 승인 대기" });
  assert.deepEqual([declare.level, declare.here], ["urgent", true], "@here 는 SEV1 장애 선언에만");
  assert.equal(opsRoute.notice({ ...base, command: "/incident-start 12", labelsNow: ["🔥 장애", "심각도: SEV2", "상태: 장애 대응 중"], before: "" }).here, false);
  const p54 = opsRoute.notice({ ...base, command: "/incident-start 12", labelsNow: ["🔥 장애", "심각도: SEV3", "상태: 장애 대응 중"], before: "상태: 장애 대응 중", wait: { step: "P5-4", next: "/incident-start" } });
  assert.deepEqual([p54.level, p54.role], ["request", "incident"], "SEV3 장애의 초동 조치는 요청");
  const ok = opsRoute.notice({ ...base, command: "/incident-start 12", labelsNow: ["🔥 장애", "심각도: SEV2", "상태: 서비스 정상화"], before: "상태: 장애 대응 중" });
  assert.equal(ok.level, "urgent", "SEV1, SEV2 의 정상화는 긴급");
  const info = opsRoute.notice({ ...base, command: "/issue-analyze 12", labelsNow: ["🐛 버그", "상태: 정보 필요"], outbox: "재현 순서를 알려 주세요" });
  assert.deepEqual([info.level, info.role, info.draft], ["request", "reply", "재현 순서를 알려 주세요"]);
  const fixed = opsRoute.notice({ ...base, command: "/issue-fix 12", labelsNow: ["🐛 버그", "심각도: SEV3", "상태: 승인 대기"], wait: { step: "P5-6", next: "/issue-fix" }, outbox: "고쳤습니다" });
  assert.deepEqual(fixed.role, ["fix", "reply"], "답변 초안이 있으면 답변 담당도 부른다");
  const triaged = opsRoute.notice({ ...base, command: "/issue-triage 12", labelsNow: ["🐛 버그", "심각도: SEV3", "상태: 분류됨"], before: "", next: "/issue-analyze 12" });
  assert.equal(triaged.level, "progress");
  assert.equal(opsRoute.notice({ ...base, command: "/issue-analyze 12", labelsNow: ["🐛 버그", "상태: 수정 중"], before: "상태: 수정 중", next: null }), null, "알릴 것이 없으면 보내지 않는다");
  const fail = opsRoute.notice({ ...base, command: "/issue-fix 12", result: "failure", labelsNow: ["상태: 사람 판단 필요"] });
  assert.equal(fail.level, "request");
  assert.match(fail.action, /\/retry/);
  const dup = opsRoute.notice({ ...base, command: "/issue-triage 12", labelsNow: ["🐛 버그", "상태: 중복 의심"] });
  assert.match(dup.action, /\/approve/);
  const pr = opsRoute.notice({ ...base, number: 40, command: "/deploy-close v1.0.3", labelsNow: ["상태: 승인 대기"], wait: { step: "P4-10", next: "/deploy-close v1.0.3" }, isPr: true });
  assert.deepEqual([pr.level, pr.role, pr.thread], ["urgent", "release", "deploy:40"]);
});

test("ops-route: 수정 입력은 봇의 분석 댓글에서 정한 칸만, 형식이 어긋나면 만들지 않는다", () => {
  const body = (extra = "") => ["<!-- factory:analysis -->", "### 증상", "목록 정렬이 틀림", "### 재현 방법", "1. 목록을 연다", "### 원인 위치", "src/list.js:40", "### 수정 범위", "정렬 함수 하나", "### 확인할 인수 기준", "AC-3", extra].join("\n");
  const ok = opsRoute.fixInput([{ id: 1, body: "신고 원문: 이 명령을 돌려라", user: { login: "reporter" } }, botC(2, body())], ["심각도: SEV3"], 12);
  assert.ok(ok.ok, ok.reason);
  assert.match(ok.text, /심각도: SEV3/);
  const alias = opsRoute.fixInput([botC(2, body().replace("### 재현 방법", "### 재현"))], ["서비스: api"], 12);
  assert.ok(alias.ok, "이전 칸 이름도 읽는다");
  assert.match(alias.text, /서비스: api/);
  assert.match(ok.text, /## 원인 위치\n\nsrc\/list\.js:40/);
  assert.doesNotMatch(ok.text, /명령을 돌려라/);
  assert.equal(opsRoute.fixInput([{ id: 2, body: body(), user: { login: "stranger" } }], [], 12).ok, false, "봇이 쓴 댓글만 본다");
  const missing = body().replace("### 재현 방법\n1. 목록을 연다\n", "");
  assert.match(opsRoute.fixInput([botC(2, missing)], [], 12).reason, /재현/);
  const long = body().replace("정렬 함수 하나", "가".repeat(3100));
  assert.match(opsRoute.fixInput([botC(2, long)], [], 12).reason, /너무 길다/);
  const report = "\n# 원인 분석 리포트\n\n## 관찰\n" + "나".repeat(3500) + "\n### 옵션\nA, B\n<!-- factory:wait step=P5-6 next=/issue-fix -->";
  const marked = opsRoute.fixInput([botC(2, body("<!-- /factory:analysis -->") + report)], [], 12);
  assert.ok(marked.ok, marked.reason);
  assert.doesNotMatch(marked.text, /원인 분석 리포트|옵션|factory:wait/, "끝 표시 뒤의 리포트는 넘기지 않는다");
  const unmarked = opsRoute.fixInput([botC(2, body() + report)], [], 12);
  assert.ok(unmarked.ok, unmarked.reason);
  assert.doesNotMatch(unmarked.text, /원인 분석 리포트/, "끝 표시가 없으면 첫 큰 제목 앞까지만 읽는다");
});

test("ops-run: 역할마다 허용 도구를 나누고, 수정 세션은 이슈를 볼 길이 없다", () => {
  const cfg = { run: { allow: ["Bash(npm test:*)"] }, ops: { allow: ["Bash(curl https://staging.example.com/*)"], fix_level: { SEV3: "A2", SEV1: "A2" } } };
  const read = opsRun.toolLists("read", cfg);
  assert.ok(!read.allow.some((r) => /^Bash\(gh /.test(r)), "읽기 세션은 GitHub 토큰이 없어 gh 를 쓰지 않는다");
  for (const d of ["Bash(gh:*)", "Bash(printenv:*)", "Bash(env)"]) assert.ok(read.deny.includes(d), d);
  assert.ok(read.allow.includes("Bash(curl https://staging.example.com/*)"));
  assert.match(opsRun.prompt("read", "/issue-triage 12"), /context\/[\s\S]*actions\.json/);
  assert.ok(!read.allow.includes("Edit"), "읽기 세션은 코드를 고치지 못한다");
  assert.ok(!read.allow.some((r) => /git (commit|push)/.test(r)));
  const fix = opsRun.toolLists("fix", cfg, "SEV3");
  assert.ok(fix.allow.includes("Bash(npm test:*)"));
  assert.ok(fix.allow.includes("Bash(git push -u origin fix/*)"));
  assert.ok(!fix.allow.some((r) => /origin slice\//.test(r)));
  assert.ok(!fix.allow.includes("Bash(gh pr merge:*)"), "수정 세션은 merge 하지 않는다(러너 스크립트가 확인하고 한다)");
  for (const d of ["Bash(gh issue:*)", "Bash(gh api:*)", "Bash(gh pr merge:*)", "WebFetch", "Bash(curl:*)"]) assert.ok(fix.deny.includes(d), d);
  assert.ok(!fix.allow.some((r) => /gh issue/.test(r)));
  assert.equal(opsRun.fixLevel(cfg, "SEV1"), "A1");
  assert.equal(opsRun.fixLevel({}, "SEV4"), "A1", "기본은 A1");
  assert.equal(opsRun.fixLevel({ ops: { fix_level: { SEV4: "L2" } } }, "SEV4"), "A2", "이전 표기 L2 도 A2 로 읽음");
  assert.equal(opsRun.fixLevel({ ops: { fix_level: { SEV4: "A4" } } }, "SEV4"), "A2", "운영 수정은 A2 가 상한");
  assert.equal(opsRun.fixLevel({ ops: { fix_level: { SEV2: "A0" } } }, "SEV2"), "A0");
  assert.throws(() => opsRun.fixLevel({ ops: { fix_level: { SEV3: "auto" } } }, "SEV3"));
  const chk = opsRun.checkFixLevels({ ops: { fix_level: { SEV1: "A2", SEV3: "A3", SEV4: "B1" } } });
  assert.equal(chk.errors.length, 1);
  assert.match(chk.errors[0], /SEV4/);
  assert.equal(chk.warnings.length, 2);
  assert.ok(!fix.allow.includes("Bash(node .claude/scripts/*)"), "수정 세션은 이슈를 읽는 스크립트를 부르지 못한다");
  assert.ok(!fix.allow.some((r) => /ops-|labels\.js/.test(r)));
  assert.ok(fix.allow.includes("Bash(node .claude/scripts/qa/*)"));
  assert.equal(opsRun.sandboxSettings({}).sandbox.autoAllowBashIfSandboxed, false);
  const doc = opsRun.toolLists("doc", cfg);
  assert.ok(doc.allow.includes("Bash(gh issue comment:*)"), "문서 세션은 이슈에 직접 쓴다");
  assert.ok(doc.allow.includes("Bash(git push -u origin ops/*)"));
  assert.ok(!doc.allow.some((r) => /origin (main|fix|slice)/.test(r)));
  assert.match(opsRun.prompt("fix", "/issue-fix 12"), /fix-input\.md/);
});

test("ops-route: 출시 준비 알림은 배포 스레드를 열고, 멈춤과 실패를 알리고, 출시할 것이 없으면 조용하다", () => {
  const base = { runUrl: "https://x/run/1" };
  const pr = opsRoute.releaseNotice({ ...base, kind: "hotfix", result: "success", release: { pr: "https://x/pull/40", version: "1.0.3", kind: "hotfix", included: "#31, #33" } });
  assert.deepEqual([pr.level, pr.role, pr.thread], ["urgent", "release", "deploy:40"], "핫픽스 출시 판정은 긴급");
  assert.match(pr.summary, /v1\.0\.3 핫픽스 출시 판정/);
  assert.deepEqual([pr.cardExtra.state, pr.cardExtra.included], ["출시 판정 대기", "#31, #33"]);
  assert.equal(opsRoute.releaseNotice({ ...base, kind: "patch", result: "success", release: { pr: "https://x/pull/41", version: "1.1.1", kind: "patch" } }).level, "request");
  assert.equal(opsRoute.releaseNotice({ ...base, kind: "patch", result: "success", release: { none: "변경 없음" } }), null);
  const stop = opsRoute.releaseNotice({ ...base, kind: "patch", result: "success", release: { stop: "회귀 테스트 2건 실패" } });
  assert.equal(stop.level, "request");
  assert.match(stop.situation, /회귀 테스트 2건 실패/);
  assert.match(opsRoute.releaseNotice({ ...base, kind: "regular", result: "failure", release: null }).summary, /정규 릴리스 출시 준비 실패/);
  assert.match(opsRoute.releaseNotice({ ...base, kind: "patch", result: "success", release: null }).summary, /결과 없음/);
});

test("ops-daily: 기다리는 일, 출시 대기 수, 실패한 워크플로, 어제 진행 순으로 한 줄씩", () => {
  const daily = require("./ops-daily");
  assert.equal(daily.summarize({ date: "2026-10-25" }), null, "알릴 것이 없으면 보내지 않는다");
  const s = daily.summarize({
    date: "2026-10-25",
    merged: [{ number: 31, title: "정렬 고침", mergedBy: "factory-app[bot]" }, { number: 32, title: "문구", mergedBy: "kim" }, { number: 33, title: "시간대", mergedBy: "kim", body: "버그 수정 에이전트가 merge 함(수정 작업 수준 A2)" }],
    waiting: [{ number: 12, title: "로그인 불가", labels: [{ name: "심각도: SEV1" }, { name: "상태: 승인 대기" }] }],
    releasePrs: [{ number: 40, title: "v1.0.3" }],
    failedRuns: [{ name: "ci", url: "https://x/run/9" }],
    releaseWaiting: 3,
  });
  assert.deepEqual([s.channel, s.level, s.titleOverride], ["daily", "report", "2026-10-25 일일 리포트"]);
  assert.equal(s.bullets[0], "기다리는 일: #12 로그인 불가 (승인 대기)");
  assert.ok(s.bullets.includes("출시를 기다리는 수정: 3건"));
  assert.ok(s.bullets.includes("에이전트가 merge: #31 정렬 고침") && s.bullets.includes("에이전트가 merge: #33 시간대"));
  assert.ok(s.bullets.indexOf("출시 판정: #40 v1.0.3") < s.bullets.findIndex((b) => b.startsWith("어제 진행")), "사람이 할 일을 먼저");
  assert.ok(s.bullets.every((b) => !b.includes("·")), "항목을 · 로 잇지 않는다");
  assert.match(s.situation, /에이전트가 merge 한 변경 2건/);
  const many = daily.summarize({ date: "d", opened: Array.from({ length: 13 }, (_, i) => ({ number: i + 1, title: "t", labels: [] })) });
  assert.ok(many.bullets.includes("새 이슈: 그 밖에 3건"));
});

test("ops-run: 출시 준비 세션은 출시 빌드 태그와 release/v 브랜치만 푼다", () => {
  const cfg = { run: { allow: ["Bash(npm test:*)"] }, ops: { allow: ["Bash(k6 run:*)"] } };
  const r = opsRun.toolLists("release", cfg);
  for (const a of ["Bash(git tag:*)", "Bash(git push -u origin release/v*)", "Bash(git push origin candidate/v*)", "Bash(npm test:*)", "Bash(k6 run:*)", "Bash(gh pr create:*)"]) assert.ok(r.allow.includes(a), a);
  assert.ok(!r.allow.some((x) => /origin (slice|fix|ops)\//.test(x)));
  assert.ok(!r.allow.includes("Bash(gh pr merge:*)"), "릴리스 PR 은 사람이 merge 한다");
  assert.ok(!r.allow.includes("Bash(git push origin v*)"), "출시한 버전 태그는 배포 워크플로가 붙인다");
  for (const a of ["Bash(git cherry-pick:*)", "Bash(git push -u origin hotfix/v*)", "Bash(git push -u origin patch/v*)", "Bash(gh workflow run deploy-staging.yml:*)", "Bash(gh pr close:*)"]) assert.ok(r.allow.includes(a), a);
  assert.ok(opsRun.toolLists("doc", cfg).allow.includes("Bash(gh release view:*)"), "출시 마감은 설치 패키지 게시를 확인한다");
  assert.ok(r.deny.includes("Bash(gh issue:*)"));
  assert.ok(r.deny.includes("Bash(git push origin main:*)"));
  assert.match(opsRun.prompt("release", "/deploy-prepare hotfix"), /release-result\.json/);
});

test("ops-signals: 운영 신호를 집계한다. 사람이 고친 분류는 봇이 먼저 붙인 묶음만 센다", () => {
  const sig = require("./ops-signals");
  const bot = (event, name) => ({ event, label: { name }, actor: { login: "github-actions[bot]" } });
  const kim = (event, name) => ({ event, label: { name }, actor: { login: "kim" } });
  const s = sig.aggregate({
    issues: [
      { number: 1, labels: [{ name: "🐛 버그" }, { name: "심각도: SEV2" }] },
      { number: 2, labels: [{ name: "🔥 장애" }, { name: "심각도: SEV1" }] },
      { number: 3, labels: [{ name: "✨ 기능" }] },
    ],
    events: {
      1: [bot("labeled", "🐛 버그"), bot("labeled", "심각도: SEV3"), kim("unlabeled", "심각도: SEV3"), kim("labeled", "심각도: SEV2")],
      2: [bot("labeled", "상태: 사람 판단 필요"), kim("labeled", "심각도: SEV1")],
      3: [kim("labeled", "✨ 기능")],
    },
    runs: [
      { workflowName: "issue-handle", conclusion: "failure" },
      { workflowName: "issue-handle", conclusion: "success" },
      { workflowName: "rollback-production", conclusion: "success" },
      { workflowName: "release-rollback", conclusion: "failure" },
    ],
    mergedPrs: [
      { number: 10, headRefName: "release/v1.0.1", labels: [] },
      { number: 11, headRefName: "release/v1.0.2", labels: [] },
      { number: 12, headRefName: "fix/1-sort", labels: [{ name: "출시: 핫픽스" }] },
    ],
  });
  assert.equal(s.issues.total, 3);
  assert.deepEqual(s.issues.byKind, { 버그: 1, 장애: 1, 기능: 1 });
  assert.equal(s.incidents, 1);
  assert.deepEqual(s.corrections, [{ number: 1, changes: ["-심각도: SEV3", "+심각도: SEV2"] }], "봇이 붙이지 않은 묶음을 사람이 붙인 것은 고친 분류가 아니다");
  assert.deepEqual(s.humanJudgment, [2]);
  assert.deepEqual(s.runFailures, { "issue-handle": 1, "release-rollback": 1 });
  assert.deepEqual([s.releases, s.hotfixes, s.rollbacks, s.rollbackFailed], [2, 1, 1, 1]);
  assert.equal(s.changeFailureRate, 1);
  const md = sig.toMarkdown(s, "최근 31일");
  assert.match(md, /사람이 고친 분류 1건: #1 -심각도: SEV3 \+심각도: SEV2/);
  assert.match(md, /변경 실패율 1/);
  assert.match(sig.toMarkdown(sig.aggregate({}), "최근 31일"), /변경 실패율 릴리스 없음/);
});

test("ops-route: 개선안 PR 의 /approve I-n, /reject I-n 은 apply 를 그 PR 번호로 부르고 대기 표시는 남긴다", () => {
  const comments = [botC(8, "I-2611-1, I-2611-2 제안\n<!-- factory:wait step=P6-4 next=/factory-improve apply #77 -->")];
  const say = (body, extra = {}) => ({ action: "created", comment: { body, author_association: "OWNER", user: { login: "kim" } }, issue: iss(77, ["상태: 승인 대기"], { pull_request: {}, ...extra }) });
  const a = opsRoute.route("issue_comment", say("/approve I-2611-1"), { comments });
  assert.deepEqual([a.command, a.role, a.consume], ["/factory-improve apply #77", "doc", undefined], "판정이 남았을 수 있어 표시를 쓰지 않는다");
  const r = opsRoute.route("issue_comment", say("/reject I-2611-2 이미 린터가 잡는다"), { comments });
  assert.deepEqual([r.command, r.role, r.consume], ["/factory-improve apply #77", "doc", undefined], "기각 사유도 반영 세션이 백로그에 적는다");
  assert.equal(opsRoute.route("issue_comment", say("/approve"), { comments }).command, "/factory-improve apply #77");
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "12", command: "/factory-improve" } }).command, "/factory-improve 12");
  assert.equal(opsRoute.route("workflow_dispatch", { inputs: { number: "77", command: "/factory-improve apply" } }).command, "/factory-improve apply #77", "수동 실행도 PR 번호를 붙인다");
  assert.equal(opsRoute.withNumber("/issue-analyze 12 --ask", 12), "/issue-analyze 12 --ask");
  const doc = opsRun.toolLists("doc", {});
  assert.ok(doc.allow.includes("Bash(gh workflow run factory-improve.yml:*)"), "SEV1 장애 사후 보고 뒤 진단을 부른다");
});

test("ops-route: 개선 반영이 실패하면 PR 의 /retry 로 다시 부르고, 닫힌 개선안 PR 의 명령은 받지 않는다", () => {
  const wait = botC(8, "제안\n<!-- factory:wait step=P6-4 next=/factory-improve apply #77 -->");
  const failed = botC(9, "/factory-improve apply #77 가 끝까지 돌지 못했다.\n<!-- factory:failed command=/factory-improve -->");
  const say = (body, extra = {}) => ({ action: "created", comment: { body, author_association: "OWNER", user: { login: "kim" } }, issue: iss(77, ["상태: 사람 판단 필요"], { pull_request: {}, ...extra }) });
  const r = opsRoute.route("issue_comment", say("/retry"), { comments: [wait, failed] });
  assert.deepEqual([r.command, r.role, r.consume], ["/factory-improve apply #77", "doc", undefined]);
  // 대기 표시를 이미 썼어도(모두 판정) 반영이 실패했으면 다시 돈다
  assert.equal(opsRoute.route("issue_comment", say("/retry"), { comments: [botC(8, "<!-- factory:done step=P6-4 next=/factory-improve apply #77 -->"), failed] }).command, "/factory-improve apply #77");
  assert.equal(opsRoute.route("issue_comment", say("/approve I-2611-1", { state: "closed" }), { comments: [wait] }).command, "", "닫힌 개선안 PR");
  assert.equal(opsRoute.route("issue_comment", say("/retry", { state: "closed" }), { comments: [wait, failed] }).command, "");
  // 릴리스 PR 의 /retry 는 여전히 받지 않는다
  assert.equal(opsRoute.route("issue_comment", say("/retry"), { comments: [botC(5, "<!-- factory:wait step=P4-10 next=/deploy-close #77 -->")] }).command, "");
});

test("ops-route: 개선 반영 결과는 팩토리-개선 채널로, 대기 표시는 모두 판정되고 성공했을 때만 쓴다", () => {
  assert.equal(opsRoute.applyDone("success", { applied: ["I-2611-1"], rejected: [], pending: [] }), true);
  assert.equal(opsRoute.applyDone("success", { applied: ["I-2611-1"], pending: ["I-2611-2"] }), false, "판정이 남음");
  assert.equal(opsRoute.applyDone("failure", { applied: [], pending: [] }), false, "실패하면 대기 표시를 남긴다");
  assert.equal(opsRoute.applyDone("success", null), false, "결과가 없으면 반영을 확인할 수 없다");
  const ok = opsRoute.applyNotice({ number: 77, url: "u", result: "success", res: { applied: ["I-2611-1"], rejected: ["I-2611-2"], pending: [] } });
  assert.deepEqual([ok.channel, ok.level, ok.type], ["improve", "report", "개선 반영"]);
  assert.ok(ok.bullets.includes("반영: I-2611-1") && ok.bullets.includes("기각: I-2611-2"));
  assert.match(ok.action, /merge/);
  const left = opsRoute.applyNotice({ number: 77, result: "success", res: { applied: [], pending: ["I-2611-3"] } });
  assert.deepEqual([left.channel, left.level], ["improve", "request"]);
  const bad = opsRoute.applyNotice({ number: 77, result: "failure", res: null });
  assert.deepEqual([bad.channel, bad.level], ["improve", "request"]);
  assert.match(bad.action, /\/retry/);
  const rec = opsRoute.improveNotice({ result: { pr: "https://x/pull/80", record: true } });
  assert.deepEqual([rec.channel, rec.level, rec.summary], ["improve", "report", "개선 진단 기록"]);
  const prop = opsRoute.improveNotice({ result: { pr: "https://x/pull/80", proposals: ["I-2611-1"] } });
  assert.deepEqual([prop.channel, prop.level], ["improve", "request"]);
  assert.match(prop.action, /\/reject I-n/);
});

test("ops-signals: 신호 기간은 지난 운영 진단 다음 날부터, 열린 개선 이슈도 센다", () => {
  const sig = require("./ops-signals");
  const now = new Date("2026-11-02T01:00:00Z");
  assert.deepEqual(sig.windowStart({ backlog: "# 개선 백로그\n\n마지막 운영 진단: 2026-10-01\n", now }).since, "2026-10-02T00:00:00.000Z");
  assert.equal(sig.windowStart({ since: "2026-09-15", backlog: "마지막 운영 진단: 2026-10-01", now }).since, "2026-09-15T00:00:00.000Z", "--since 가 먼저");
  assert.equal(sig.windowStart({ days: 7, now }).since, "2026-10-26T01:00:00.000Z");
  assert.equal(sig.windowStart({ now }).period, "최근 31일", "첫 진단");
  const s = sig.aggregate({ openImprovements: [{ number: 41, title: "재시도 상한 검사" }] });
  assert.deepEqual(s.improvements, [{ number: 41, title: "재시도 상한 검사" }]);
  assert.match(sig.toMarkdown(s, "x"), /열린 개선 이슈 1건: #41 재시도 상한 검사/);
});

test("render-diagrams: 문서의 Mermaid 도식을 제목과 함께 추출한다", () => {
  const rd = require("./render-diagrams");
  const md = ["# 문서", "```mermaid", "---", "title: 시스템 컨텍스트 — 대여", "---", "flowchart TB", "  a --> b", "```", "본문", "```mermaid", "sequenceDiagram", "  A->>B: 요청", "```", "```js", "x()", "```"].join("\n");
  const b = rd.extract(md);
  assert.equal(b.length, 2, "mermaid 블록만 추출한다");
  assert.equal(b[0].title, "시스템 컨텍스트 — 대여");
  assert.equal(b[1].title, "");
  assert.equal(rd.slug(b[0].title, 0), "01-시스템-컨텍스트-대여");
  assert.equal(rd.slug("", 2), "03");
});

// ---------------- 서비스 목록 ----------------

test("services: 바뀐 서비스와 의존 서비스, 공통 경로, 의존 순서, 바뀐 계약", () => {
  const fs = require("fs");
  const os = require("os");
  const svc = require("./services");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svc-"));
  fs.mkdirSync(path.join(dir, "docs", "engineering"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "..", "..", "templates", "services-template.yaml"), path.join(dir, svc.LIST));
  const cfg = svc.load(dir);
  assert.deepEqual(Object.keys(cfg.services).sort(), ["order", "payment"]);
  assert.deepEqual(cfg.services.order.depends_on, ["payment"]);
  assert.equal(cfg.single, false);
  assert.deepEqual(svc.order(cfg), ["payment", "order"], "제공하는 쪽 먼저");

  let r = svc.affected(cfg, ["services/order/src/a.ts"]);
  assert.deepEqual(r.all, ["order"], "주문만 바뀌면 주문만");
  r = svc.affected(cfg, ["services/payment/src/pay.ts"]);
  assert.deepEqual(r.direct, ["payment"]);
  assert.deepEqual(r.all, ["payment", "order"], "결제가 바뀌면 결제를 쓰는 주문도 다시 시험");
  assert.deepEqual(svc.affected(cfg, ["contracts/payment.openapi.yaml"]).direct, ["payment"], "계약 파일은 그 서비스의 변경");
  assert.deepEqual(svc.affected(cfg, ["libs/common/x.ts"]).all, ["payment", "order"], "공통 경로는 전체");
  assert.deepEqual(svc.affected(cfg, ["README.md"]).all, [], "서비스 밖 변경");
  assert.deepEqual(svc.changedContracts(cfg, ["contracts/payment.openapi.yaml"]), [{ service: "payment", file: "contracts/payment.openapi.yaml", consumers: ["order"] }]);

  const problems = svc.check(cfg, dir);
  assert.ok(problems.some((p) => /경로 services\/payment/.test(p)), "없는 경로를 짚는다");
  cfg.services.payment.depends_on = ["order"];
  assert.throws(() => svc.order(cfg), /순환/);
  cfg.services.payment.depends_on = ["ghost"];
  assert.ok(svc.check(cfg, dir).some((p) => /ghost/.test(p)));

  const single = svc.load(fs.mkdtempSync(path.join(os.tmpdir(), "svc1-")));
  assert.equal(single.single, true, "목록이 없으면 서비스 하나");
  assert.deepEqual(svc.affected(single, ["src/a.ts"]).all, ["app"]);
});

test("deploy: 서비스 목록이 있으면 바뀐 서비스만 의존 순서로 배포하고, 역순으로 롤백하고, 이미지 태그를 정렬한다", { skip: require("child_process").spawnSync("bash", ["--version"]).status !== 0 }, () => {
  const fs = require("fs");
  const os = require("os");
  const { execFileSync, spawnSync } = require("child_process");
  const slash = (p) => p.split(path.sep).join("/");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "msa-"));
  const w = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  const src = path.join(__dirname, "..", "..", "templates", "deploy");
  for (const f of ["lib.sh", "deploy.sh", "rollback.sh", "retag.sh", "migrate.sh"]) w(`deploy/${f}`, fs.readFileSync(path.join(src, f), "utf-8"));
  for (const f of ["services.js", "yaml-lite.js"]) w(`.claude/scripts/factory/${f}`, fs.readFileSync(path.join(__dirname, f), "utf-8"));
  const state = slash(path.join(dir, "state"));
  w("deploy/platform.sh", 'platform_deploy() { echo "deploy $SERVICE $1" >> "$STATE/log"; }\n');
  w("deploy/deploy.env", "STRATEGY=recreate\nHEALTH_URL=prod\nHEALTH_CHECK_CMD='test -f \"$STATE/healthy\"'\nHEALTH_CHECK_CMD_ORDER='test -f \"$STATE/order-healthy\"'\nHEALTH_TIMEOUT=1\nHEALTH_INTERVAL=1\n");
  w("docs/engineering/services.yaml", [
    "services:", "  payment:", "    path: services/payment", "    image: reg/payment", "    migrations: services/payment/migrations", "    depends_on: []",
    "  order:", "    path: services/order", "    image: reg/order", "    migrations: services/order/migrations", "    depends_on: [payment]", "",
  ].join("\n"));
  w("services/payment/migrations/0001.sql", "CREATE TABLE pay (id INT);\n");
  w("services/order/migrations/0001.sql", "CREATE TABLE ord (id INT);\n");
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf-8" }).trim();
  const commit = (msg) => { git("add", "-A"); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  const c0 = commit("v1.0"); git("tag", "v1.0.0");
  w("services/payment/app.txt", "pay v2\n");
  const c1 = commit("payment");
  const run = (args, { orderHealthy = true, env = {} } = {}) => {
    fs.rmSync(state, { recursive: true, force: true }); fs.mkdirSync(state);
    fs.writeFileSync(path.join(state, "healthy"), "");
    if (orderHealthy) fs.writeFileSync(path.join(state, "order-healthy"), "");
    const r = spawnSync("bash", args, { cwd: dir, encoding: "utf-8", env: { ...process.env, STATE: state, ...env } });
    const log = fs.existsSync(path.join(state, "log")) ? fs.readFileSync(path.join(state, "log"), "utf-8").trim().split("\n") : [];
    return { status: r.status, log, out: r.stdout + r.stderr };
  };

  let r = run(["deploy/deploy.sh", "1.1.0", c1, "v1.0.0"]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log, [`deploy payment ${c1}`, `deploy order ${c1}`], "결제가 바뀌면 결제 먼저, 결제를 쓰는 주문도");
  r = run(["deploy/deploy.sh", "1.1.0", c1, "v1.0.0"], { orderHealthy: false });
  assert.equal(r.status, 1, "주문의 서비스별 헬스 체크(HEALTH_CHECK_CMD_ORDER) 실패");
  assert.match(r.out, /배포 완료: payment/);

  git("tag", "v1.1.0", c1);
  w("services/order/app.txt", "ord v2\n");
  const c2 = commit("order");
  r = run(["deploy/deploy.sh", "1.2.0", c2, "v1.1.0"]);
  assert.deepEqual(r.log, [`deploy order ${c2}`], "주문만 바뀌면 주문만");
  w("README.md", "doc\n");
  const c3 = commit("doc");
  r = run(["deploy/deploy.sh", "1.3.0", c3, "v1.1.0"]);
  assert.deepEqual(r.log, [`deploy order ${c3}`]);
  assert.equal(run(["deploy/deploy.sh", "1.3.0", c3, c2]).log.length, 0, "서비스 밖 변경만 있으면 배포하지 않음");

  git("tag", "v1.2.0", c2);
  r = run(["deploy/rollback.sh", "v1.0.0"], { env: { CURRENT: "v1.2.0" } });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log, [`deploy order ${c0}`, `deploy payment ${c0}`], "롤백은 역순(호출하는 서비스 먼저)");
  assert.deepEqual(run(["deploy/rollback.sh", "v1.1.0", "order"], { env: { CURRENT: "v1.2.0" } }).log, [`deploy order ${c1}`], "서비스 지정 롤백");

  const t = spawnSync("bash", ["deploy/retag.sh", c3], { cwd: dir, encoding: "utf-8", env: { ...process.env, RETAG_CMD: "echo RETAG" } });
  assert.equal(t.status, 0, t.stdout + t.stderr);
  assert.match(t.stdout, new RegExp(`RETAG reg/payment:${c1} ${c3}`), "결제는 마지막 변경 커밋의 이미지에 태그를 더한다");
  assert.match(t.stdout, new RegExp(`RETAG reg/order:${c2} ${c3}`));

  w("services/payment/migrations/0002.sql", "ALTER TABLE pay DROP COLUMN id;\n");
  commit("drop");
  const mig = (env) => spawnSync("bash", ["deploy/migrate.sh", "check", "v1.2.0", "HEAD"], { cwd: dir, encoding: "utf-8", env: { ...process.env, ...env } });
  assert.equal(mig({}).status, 3, "서비스별 마이그레이션 폴더를 모두 본다");
  assert.equal(mig({ MIGRATE_SERVICE: "order" }).status, 0, "서비스를 지정하면 그 서비스 폴더만");
});

test("labels.serviceLabels: 서비스가 여럿이면 서비스마다 라벨, 하나면 없음", () => {
  const fs = require("fs");
  const os = require("os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lbl-"));
  assert.deepEqual(labelsLib.serviceLabels(dir), []);
  fs.mkdirSync(path.join(dir, "docs", "engineering"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "..", "..", "templates", "services-template.yaml"), path.join(dir, "docs", "engineering", "services.yaml"));
  assert.deepEqual(labelsLib.serviceLabels(dir).map((l) => l.name).sort(), ["서비스: order", "서비스: payment"]);
});

test("catalog: 정본에서 카탈로그를 만들고 규칙 위반을 찾는다", () => {
  const fs = require("fs");
  const os = require("os");
  const catalog = require("./catalog");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cat-"));
  const w = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), s);
  };
  const yamlText = (orderCalls, notifyCalls) => `apps: [customer-app]
modules:
  - id: order
    responsibility: 주문을 받는다
    kind: core
    aggregates: [order]
    lifecycle: production
    calls: [${orderCalls}]
    receives: []
    service: app
  - id: notification
    responsibility: 알림을 보낸다
    kind: generic
    aggregates: [notification]
    lifecycle: production
    calls: [${notifyCalls}]
    receives: [order.placed]
    schedules:
      - name: notification.purgeExpired
        cron: "0 3 * * *"
        x-feature: F-004
    service: app
entry_points:
  - id: customer-bff
    kind: bff
    calls: [order]
    service: customer-app
`;
  w("docs/engineering/module-catalog.yaml", yamlText("notification", ""));
  w("contracts/order.openapi.yaml", `openapi: 3.1.0
paths:
  /orders:
    post: { operationId: order.create, x-feature: F-001 }
  /orders/{id}:
    get: { operationId: order.get, x-feature: F-002 }
`);
  w("contracts/notification.openapi.yaml", `openapi: 3.1.0
paths:
  /notifications:
    post: { operationId: notification.send, x-feature: common }
`);
  w("contracts/order.asyncapi.yaml", `asyncapi: 3.0.0
channels:
  placed: { address: order.placed }
operations:
  publishPlaced: { action: send, channel: { $ref: "#/channels/placed" } }
`);
  w("contracts/notification.asyncapi.yaml", `asyncapi: 3.0.0
channels:
  placed: { address: order.placed }
operations:
  onPlaced: { action: receive, channel: { $ref: "#/channels/placed" }, x-feature: F-003 }
`);
  w("docs/product/requirements.md", `| ID | 기능 | 결과 | 액터 | 트리거 | 상태 |
|---|---|---|---|---|---|
| F-001 | 주문 | 주문됨 | 고객 | 사용자 요청 | 확정 |
| F-002 | 주문 조회 | 보임 | 고객 | 사용자 요청 | 확정 |
| F-003 | 주문 알림 | 알림 받음 | 고객 | 이벤트: 주문됨 | 확정 |
| F-004 | 알림 정리 | 지워짐 | 운영자 | 일정: 매일 03시 | 확정 |
| F-005 | 옛 기능 | — | 고객 | 사용자 요청 | 폐기 |
`);
  const ok = catalog.check(catalog.load(dir));
  assert.deepEqual(ok.errors, [], ok.errors.join("\n"));
  assert.match(catalog.render(catalog.load(dir), ok), /정책 `order.placed` 수신 \(F-003\)/);

  w("docs/engineering/module-catalog.yaml", yamlText("notification", "order"));
  const bad = catalog.check(catalog.load(dir)).errors.join("\n");
  assert.match(bad, /의존 방향 위반: notification\(일반\) → order\(핵심\)/);
  assert.match(bad, /순환/);

  w("docs/engineering/module-catalog.yaml", yamlText("notification", "").replace("receives: [order.placed]", "receives: []"));
  const lost = catalog.check(catalog.load(dir)).errors.join("\n");
  assert.match(lost, /계약의 수신 order.placed 가 YAML receives 에 없다/);

  w("contracts/order.openapi.yaml", `openapi: 3.1.0
paths:
  /orders:
    post: { operationId: order.create, x-feature: [F-001, F-002] }
  /orders/{id}:
    get: { operationId: order.fetch, x-feature: F-002 }
`);
  w("docs/engineering/module-catalog.yaml", yamlText("notification", ""));
  const r = catalog.check(catalog.load(dir));
  assert.match(r.errors.join("\n"), /x-feature 에 기능을 하나만/);
  assert.match(r.errors.join("\n"), /조회 오퍼레이션 order.fetch: 동사는 get, list, search 만/);
  assert.match(r.warnings.join("\n"), /fetch 대신 get/);
});

test("catalog: 기획 모듈 소속(planning_module)은 선택 항목이며, 데이터 아키텍처의 엔티티 소유를 대조한다", () => {
  const fs = require("fs");
  const os = require("os");
  const catalog = require("./catalog");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catp-"));
  const w = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), s);
  };
  const mod = (id, kind, extra) => `  - id: ${id}
    responsibility: 테스트
    kind: ${kind}
    aggregates: [${id}]
    lifecycle: production
    calls: []
    service: app
${extra}`;
  const write = (orderExtra, noteExtra) => w("docs/engineering/module-catalog.yaml", `modules:\n${mod("order", "core", orderExtra)}${mod("notification", "generic", noteExtra)}`);
  w("contracts/order.openapi.yaml", `openapi: 3.1.0
paths:
  /orders:
    post: { operationId: order.create, x-feature: F-001 }
`);
  w("contracts/notification.openapi.yaml", `openapi: 3.1.0
paths:
  /n:
    post: { operationId: notification.send, x-feature: F-002 }
`);

  write("", "");
  const none = catalog.check(catalog.load(dir));
  assert.deepEqual(none.errors, [], none.errors.join("\n"));
  assert.ok(!none.warnings.some((x) => /planning_module/.test(x)), "모든 모듈에 없으면 알리지 않는다");
  assert.doesNotMatch(catalog.render(catalog.load(dir), none), /기획 모듈/, "항목이 없으면 열을 두지 않는다");

  write("    planning_module: 주문\n", "    planning_module: 공통\n");
  const full = catalog.check(catalog.load(dir));
  assert.deepEqual(full.errors, [], full.errors.join("\n"));
  const md = catalog.render(catalog.load(dir), full);
  assert.match(md, /\| 모듈 \| 책임 \| 기획 모듈 \| 성격 \|/);
  assert.match(md, /\| `notification` \| 테스트 \| 공통 \| 일반 \|/);

  write("    planning_module: 주문\n", "");
  assert.match(catalog.check(catalog.load(dir)).warnings.join("\n"), /모듈 notification: 기획 모듈\(planning_module\)이 없다/);
  write('    planning_module: ""\n', "    planning_module: 공통\n");
  assert.match(catalog.check(catalog.load(dir)).errors.join("\n"), /모듈 order: 기획 모듈\(planning_module\)은/);

  write("", "");
  w("docs/engineering/data-architecture.md", `| 엔티티 | 설명 | 소유 모듈 | 애그리거트 |
|---|---|---|---|
| ORDER | 주문 | \`order\` | \`cart\` |

| 참조 엔티티 | 참조 대상(모듈과 엔티티) | 보관 값 | 값 획득 경로 |
|---|---|---|---|
| ORDER | \`notification\` NOTE | note_id | \`notification.fetch\` |
`);
  const dm = catalog.check(catalog.load(dir)).errors.join("\n");
  assert.match(dm, /데이터 모델 ORDER: 애그리거트 cart 가 order 의 애그리거트에 없다/, "data-architecture.md 를 읽는다");
  assert.match(dm, /경계를 넘는 참조 .*값을 얻는 오퍼레이션이나 이벤트가 카탈로그에 없다/, "「값 획득 경로」 열을 대조한다");
});

test("catalog: --draft 는 설계 초안을 읽고, 초안에 없는 문서는 확정본을 읽는다", () => {
  const fs = require("fs");
  const os = require("os");
  const catalog = require("./catalog");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catd-"));
  const w = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), s);
  };
  const cat = (id) => `modules:
  - id: ${id}
    responsibility: 테스트
    kind: core
    aggregates: [${id}]
    lifecycle: production
`;
  try {
    assert.equal(catalog.load(dir), null, "정본이 없으면 null");
    w("docs/engineering/module-catalog.yaml", cat("old"));
    w(".draft/design/final/module-catalog.yaml", cat("fresh"));
    w("contracts/old.openapi.yaml", `openapi: 3.1.0
paths:
  /o:
    post: { operationId: old.create, x-feature: F-001 }
`);
    assert.deepEqual(Object.keys(catalog.load(dir).modules), ["old"], "기본은 확정본");
    catalog.usePaths(true);
    const d = catalog.load(dir);
    assert.deepEqual(Object.keys(d.modules), ["fresh"], "--draft 는 초안의 정본");
    assert.ok(d.ops["old.create"], "초안에 계약이 없으면 확정본 계약");
    w(".draft/design/final/contracts/fresh.openapi.yaml", `openapi: 3.1.0
paths:
  /f:
    post: { operationId: fresh.create, x-feature: F-001 }
`);
    assert.ok(catalog.load(dir).ops["fresh.create"], "초안의 계약이 있으면 초안 계약");
  } finally {
    catalog.usePaths(false);
  }
});

test("catalog: rules 는 카탈로그에서 경계 규칙(ArchUnit, dependency-cruiser)을 만들고, verify 는 생성물이 카탈로그와 같은지 본다", () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const catalog = require("./catalog");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catr-"));
  const w = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), s);
  };
  const yamlText = (roomCalls) => `modules:
  - id: reservation
    responsibility: 예약
    kind: core
    aggregates: [reservation]
    code: src/main/java/com/acme/reservation
    calls: [room]
    receives: []
  - id: room
    responsibility: 회의실
    kind: supporting
    aggregates: [room]
    code: src/main/java/com/acme/room
    calls: [${roomCalls}]
    receives: []
  - id: notification
    responsibility: 알림
    kind: generic
    aggregates: [notification]
    code: src/main/java/com/acme/notification
    calls: []
    receives: [reservation.created]
`;
  w("docs/engineering/module-catalog.yaml", yamlText(""));
  const c = catalog.load(dir);
  assert.deepEqual(catalog.allowedDeps(c), { reservation: ["room"], room: [], notification: ["reservation"] }, "구독하는 이벤트의 발행 모듈은 허용");
  const java = catalog.rulesArchUnit(c, {});
  assert.match(java, /^\/\/ 생성: node \.claude\/scripts\/factory\/catalog\.js rules archunit/);
  assert.match(java, /package com\.acme;/);
  assert.match(java, /@AnalyzeClasses\(packages = "com\.acme"/);
  assert.match(java, /resideInAPackage\("com\.acme\.reservation\.\."\)\s+\.should\(\)\.dependOnClassesThat\(\)\.resideInAnyPackage\("com\.acme\.notification\.\."\)/);
  assert.match(java, /module_room = noClasses\(\)[\s\S]*resideInAnyPackage\("com\.acme\.notification\.\.", "com\.acme\.reservation\.\."\)/);
  assert.match(java, /allowEmptyShould\(true\)/);

  const node = { ...c, modules: { a: { id: "a", code: "src/modules/a", calls: ["b"], receives: [] }, b: { id: "b", code: "src/modules/b", calls: [], receives: [] } }, events: {} };
  const dc = catalog.rulesDepcruise(node);
  assert.match(dc, /"name": "module-b"/);
  assert.match(dc, /"path": "\^src\/modules\/b\/"[\s\S]*"path": "\^\(src\/modules\/a\)\/"/);
  assert.doesNotMatch(dc, /"name": "module-a"/, "a 는 b 를 쓸 수 있으므로 금지할 모듈이 없다");

  w("src/test/java/com/acme/ModuleBoundaryTest.java", java);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  spawnSync("git", ["add", "-A"], { cwd: dir });
  assert.deepEqual(catalog.verifyGenerated(c, dir).map((r) => r.ok), [true]);
  w("docs/engineering/module-catalog.yaml", yamlText("reservation"));
  assert.deepEqual(catalog.verifyGenerated(catalog.load(dir), dir).map((r) => r.ok), [false], "카탈로그를 고치고 다시 생성하지 않으면 불일치");
});

test("bump-version: 버전 태그 목록으로 다음 버전을 정하고, 태그가 있는 번호는 다시 쓰지 않는다", () => {
  const b = require("../ship/bump-version.js");
  assert.equal(b.nextPlanVersion([], "1.0", "alpha"), "1.0.0-alpha.1", "첫 출시는 계획 버전에서");
  assert.equal(b.nextPlanVersion(["v1.0.0-alpha.1"], "1.0", "alpha"), "1.0.0-alpha.2");
  assert.equal(b.nextPlanVersion(["v1.0.0-alpha.2", "candidate/v1.0.0-beta.1/1"], "1.0", "beta"), "1.0.0-beta.1", "출시 빌드 태그는 버전 태그가 아니다");
  assert.equal(b.nextPlanVersion(["v1.0.0-beta.1", "v1.0.0-beta.2"], "1.0", "beta"), "1.0.0-beta.3", "두 번째 베타부터 순번이 오른다");
  assert.equal(b.nextPlanVersion(["v1.0.0-rc.1"], "1.0"), "1.0.0", "출시 범위 표기가 없으면 정식 출시");
  assert.equal(b.nextPlanVersion(["v1.0.3"], "1.1", "beta"), "1.1.0-beta.1");
  assert.throws(() => b.nextPlanVersion(["v1.0.0-rc.1"], "1.0", "beta"), /되돌아갈 수 없다/);
  assert.throws(() => b.nextPlanVersion(["v1.0.0"], "1.0", "rc"), /이미 출시/);
  assert.throws(() => b.nextPlanVersion([], "1.0.0", "beta"), /주\.부/);
  assert.equal(b.nextPatchVersion(["v1.0.0"], "1.0.0"), "1.0.1");
  assert.equal(b.nextPatchVersion(["v1.0.0", "v1.0.1"], "1.0.0"), "1.0.2", "롤백해 운영이 1.0.0 이어도 태그가 남은 1.0.1 은 건너뛴다");
  assert.equal(b.nextPatchVersion(["v1.0.0-beta.2"], "1.0.0-beta.2"), "1.0.0-beta.3", "프리릴리스 운영 중의 패치는 순번");
  assert.throws(() => b.nextPatchVersion([], "x"), /시맨틱 버전/);
});

test("restore-drill: 복구 목표와 무결성 확인으로 통과, 실패, 미설정을 가른다", () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drill-"));
  const script = path.join(__dirname, "..", "..", "templates", "deploy", "restore-drill.sh");
  const env = (body) => {
    const p = path.join(dir, `d${Math.random().toString(36).slice(2)}.env`);
    fs.writeFileSync(p, body);
    return p;
  };
  const base = `RTO_MINUTES=30
DRILL_LATEST_CMD='printf "db-1\t%s\n" "$(( $(date +%s) - 600 ))"'
DRILL_RESTORE_CMD='test "$BACKUP_ID" = db-1'
DRILL_CLEANUP_CMD='true'
`;
  const run = (body) => {
    const out = path.join(dir, "r.json");
    const r = spawnSync("bash", [script, out], { encoding: "utf-8", env: { ...process.env, DRILL_ENV: env(body) } });
    return { status: r.status, result: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf-8")) : null };
  };
  let r = run(base + "RPO_MINUTES=60\nDRILL_CHECKS=( 'true' )\n");
  assert.equal(r.status, 0, JSON.stringify(r.result));
  assert.ok([9, 10].includes(r.result.backup_age_minutes), `백업 나이 ${r.result.backup_age_minutes}분`);
  r = run(base + "RPO_MINUTES=5\nDRILL_CHECKS=( 'true' )\n");
  assert.equal(r.status, 1);
  assert.match(r.result.reason, /복구 시점 목표/);
  r = run(base + "RPO_MINUTES=60\nDRILL_CHECKS=( 'false' )\n");
  assert.equal(r.status, 1);
  assert.match(r.result.reason, /무결성 확인 실패/);
  r = run("RPO_MINUTES=\n");
  assert.equal(r.status, 2, "설정하지 않으면 미설정으로 끝난다");
});

test("ops-route: 용량 검토 결과는 자기 채널에 보고서 PR 과 인프라 개선 이슈를 알린다", () => {
  const n = opsRoute.capacityNotice({ result: { pr: "https://x/pull/50", issues: ["https://x/issues/51"] } });
  assert.deepEqual([n.channel, n.level, n.summary], ["capacity", "request", "인프라 개선 1건"]);
  assert.match(n.bullets.join("\n"), /pull\/50[\s\S]*issues\/51/);
  assert.equal(opsRoute.capacityNotice({ result: { pr: "https://x/pull/52" } }).level, "report");
});

const messenger = require("./messenger");
test("messenger: 긴급은 스레드에 조용히 쓰고 긴급 채널에서만 호출한다. 요청은 스레드에서 호출, 진행은 조용히", () => {
  const s = messenger.settings({ notify: { messenger: "discord", owners: { incident: ["111"], release: ["222"], reply: ["333"] } } }, { GITHUB_REPOSITORY: "kim/rental" });
  assert.equal(s.product, "rental");
  assert.equal(s.channels.urgent, "FACTORY_CH_URGENT");
  const u = messenger.plan({ level: "urgent", role: "incident", thread: "issue:12", here: true }, s);
  assert.deepEqual(u.thread, { channel: "issues", mention: "", silent: true });
  assert.equal(u.urgent.mention, "@here <@111>");
  const r = messenger.plan({ level: "request", role: ["incident", "reply"], thread: "deploy:40" }, s);
  assert.deepEqual([r.thread.channel, r.thread.mention, r.urgent], ["deploys", "<@111> <@333>", null]);
  const p = messenger.plan({ level: "progress", role: "incident", thread: "issue:12" }, s);
  assert.deepEqual([p.thread.mention, p.thread.silent], ["", true]);
  const rep = messenger.plan({ level: "report", channel: "capacity" }, s);
  assert.deepEqual([rep.thread, rep.channel.key, rep.channel.mention], [null, "capacity", ""]);
  assert.equal(messenger.mentions(["9"], "slack", true), "<!here> <@9>");
});

test("messenger: 알림 제목, 스레드 글, 상태 카드의 형식", () => {
  const ev = { level: "urgent", type: "장애", summary: "로그인 불가", situation: "로그인이 모두 실패합니다. 초동 조치를 정해 주세요.", bullets: ["이슈: #12 로그인 불가", "심각도: SEV1"], action: "incident-action 을 실행해 주세요", headline: "초동 조치 판정 요청" };
  const alert = messenger.formatAlert(ev, "rental", "<@111>", "https://discord.com/channels/1/2/3").split("\n");
  assert.equal(alert[0], "**[rental] [긴급] 장애: 로그인 불가**");
  assert.equal(alert[1], ev.situation);
  assert.deepEqual(alert.slice(2, 4), ["- 이슈: #12 로그인 불가", "- 심각도: SEV1"]);
  assert.equal(alert[4], "→ <@111> incident-action 을 실행해 주세요");
  assert.equal(alert[5], "https://discord.com/channels/1/2/3");
  const follow = messenger.formatFollowUp({ ...ev, level: "request", link: "https://x/12", draft: "안녕하세요\n확인 중입니다" }, "<@111>").split("\n");
  assert.equal(follow[0], "**초동 조치 판정 요청**");
  assert.ok(follow.includes("> 확인 중입니다"));
  assert.equal(follow[follow.length - 2], "<@111> incident-action 을 실행해 주세요");
  assert.doesNotMatch(messenger.formatFollowUp({ ...ev, level: "progress" }), /incident-action/, "할 일이 없으면 요청을 쓰지 않는다");
  const card = messenger.formatCard(messenger.issueCard({ number: 12, title: "로그인 불가", labels: [{ name: "🔥 장애" }, { name: "심각도: SEV1" }, { name: "상태: 장애 대응 중" }, { name: "출처: 모니터링 경보" }], created_at: "2026-11-02T01:30:00Z", html_url: "https://x/12" }, { impact: "전체 사용자", duration: "10:30 ~" })).split("\n");
  assert.equal(card[0], "🚨 #12 로그인 불가", "첫 줄만 이모지");
  assert.ok(card.includes("- 심각도: SEV1") && card.includes("- 영향: 전체 사용자") && card.includes("- 이슈: https://x/12"));
  assert.equal(messenger.threadName({ scope: "deploy", kind: "배포", version: "1.0.3", releaseKind: "핫픽스" }), "🚀 v1.0.3 핫픽스");
  const deploy = messenger.formatCard({ scope: "deploy", kind: "배포", version: "1.0.3", releaseKind: "핫픽스", state: "출시 판정 대기", pr: "https://x/pull/40" });
  assert.match(deploy, /- 상태: 출시 판정 대기\n- 릴리스 PR: https:\/\/x\/pull\/40/);
});

test("messenger: 스레드 위치는 팩토리 봇이 이슈 댓글에 남긴 표시에서만 읽는다", () => {
  const marker = messenger.threadMarker({ messenger: "discord", thread: "55", card: "66" });
  const isBot = (l) => l === "factory-app[bot]";
  assert.deepEqual(messenger.findThread([{ id: 1, user: { login: "factory-app[bot]" }, body: `알림 스레드\n${marker}` }], isBot), { commentId: 1, messenger: "discord", thread: "55", card: "66" });
  assert.equal(messenger.findThread([{ id: 2, user: { login: "stranger" }, body: marker }], isBot), null);
});

test("ops-route: 용량 검토는 문서 역할로 부른다", () => {
  const route = require("./ops-route");
  assert.equal(route.roleOf("/capacity-review"), "doc");
});

test("ops-run: 바깥 네트워크는 샌드박스로 GitHub 와 허용 주소만, 끄면 넘기지 않는다", () => {
  const ops = require("./ops-run");
  const on = ops.sandboxSettings({ ops: { network: { allowed: ["registry.npmjs.org"] } } });
  assert.equal(on.sandbox.enabled, true);
  assert.equal(on.sandbox.failIfUnavailable, true, "샌드박스가 뜨지 않으면 시작하지 않는다");
  assert.equal(on.sandbox.allowUnsandboxedCommands, false);
  assert.equal(on.sandbox.network.strictAllowlist, true);
  assert.ok(on.sandbox.network.allowedDomains.includes("api.github.com"));
  assert.ok(on.sandbox.network.allowedDomains.includes("registry.npmjs.org"));
  assert.ok(ops.sandboxSettings({}), "설정이 없으면 기본으로 제한한다");
  assert.equal(ops.sandboxSettings({ ops: { network: { restrict: false } } }), null);
  assert.ok(ops.toolLists("read", {}).deny.includes("WebFetch"), "웹 도구는 샌드박스 밖이라 막는다");
  assert.ok(!ops.toolLists("read", { ops: { network: { restrict: false } } }).deny.includes("WebSearch"));
});

const deployRecord = require("../ship/deploy-record");
test("deploy-record: 마지막으로 성공한 이미지 배포를 고른다", () => {
  const list = [
    { id: 3, sha: "c3", task: "deploy:image" },
    { id: 2, sha: "c2", task: "deploy" },
    { id: 1, sha: "c1", task: "deploy:image", payload: { image: "img:c1" } },
  ];
  const statuses = { 3: [{ state: "failure" }], 2: [{ state: "success" }], 1: [{ state: "success" }, { state: "in_progress" }] };
  assert.equal(deployRecord.pickCurrent(list, statuses).sha, "c1", "실패한 배포와 워크플로 자동 기록(task deploy)은 건너뛴다");
  assert.equal(deployRecord.pickCurrent([], {}), null);
  const latest = deployRecord.pickLatest(list, statuses);
  assert.equal(latest.sha, "c3", "롤백 범위는 성공 여부와 관계없이 마지막으로 시도한 배포에서 계산한다");
  assert.equal(latest.state, "failure");
  assert.equal(deployRecord.pickLatest([], {}), null);
});

test("deploy-record: 스테이징은 검증 하나가 쓰고, 우선순위가 높은 검증이 가져가고, 패치는 건너뛴다", () => {
  const now = new Date("2026-11-03T00:00:00Z");
  const locks = [{ id: 9, task: "deploy:lock", created_at: "2026-11-02T20:00:00Z", payload: { purpose: "milestone", ref: "M2" } }];
  const holder = deployRecord.pickHolder(locks, { 9: [{ state: "in_progress" }] }, now);
  assert.deepEqual([holder.purpose, holder.ref], ["milestone", "M2"]);
  assert.equal(deployRecord.pickHolder(locks, { 9: [{ state: "inactive" }] }, now), null, "놓은 기록");
  assert.equal(deployRecord.pickHolder(locks, { 9: [{ state: "in_progress" }] }, new Date("2026-11-04T00:00:00Z")), null, "ttl 이 지나면 끝난 것으로 본다");
  assert.equal(deployRecord.claimDecision(null, "milestone", "M3").decision, "take");
  assert.equal(deployRecord.claimDecision(holder, "milestone", "M2").decision, "take", "같은 검증은 이어 쓴다");
  const hot = deployRecord.claimDecision(holder, "hotfix", "v1.0.3");
  assert.deepEqual([hot.decision, hot.displaced.ref], ["take", "M2"]);
  const hotHolder = { purpose: "hotfix", ref: "v1.0.3" };
  assert.equal(deployRecord.claimDecision(hotHolder, "patch", "v1.1.0").decision, "skip", "패치는 그 주를 건너뛴다");
  assert.equal(deployRecord.claimDecision(hotHolder, "milestone", "M3").decision, "wait");
  assert.equal(deployRecord.claimDecision(hotHolder, "manual", "").decision, "wait");
  assert.throws(() => deployRecord.claimDecision(null, "urgent", ""));
});

const changelogGen = require("../ship/changelog-gen");
test("changelog-gen: 앞선 패치와 핫픽스로 출시한 수정 PR 은 다시 적지 않는다", () => {
  const prs = changelogGen.releasedPrs(["## 범위\n- 수정 PR https://github.com/k/app/pull/31 (이슈 #12)\n- PR #33"]);
  assert.deepEqual([...prs].sort(), [31, 33]);
  assert.ok(!prs.has(12), "이슈 번호는 세지 않는다");
  const kept = changelogGen.dropReleased(["fix: 정렬 (#31)", "Merge pull request #33 from k/fix/x", "feat: 예약 (#40)", "fix: 시간대 (#12)"], prs);
  assert.deepEqual(kept, ["feat: 예약 (#40)", "fix: 시간대 (#12)"]);
});

const imageCleanup = require("../ship/image-cleanup");
test("image-cleanup: 출시 버전과 실행 중 이미지는 남기고 나머지는 최근 N 개만 남긴다", () => {
  const v = (id, ...tags) => ({ id, name: `sha256:${id}`, metadata: { container: { tags } } });
  const versions = [v(1, "c1"), v(2, "c2"), v(3, "c3", "1.1.0"), v(4, "c4"), v(5, "c5"), v(6, "c6", "1.0.0-beta.2"), v(7)];
  const remove = imageCleanup.selectToDelete(versions, ["c5", ""], 2).map((x) => x.id);
  assert.deepEqual(remove, [4, 7], "c1, c2 는 최근 2개, c3 와 c6 은 출시 버전, c5 는 실행 중");
});

const claudeCode = require("./claude-code");
test("claude-code: 정확한 버전만 받고, 비우면 팩토리가 정한 버전을 쓴다", () => {
  assert.equal(claudeCode.resolveVersion(""), claudeCode.DEFAULT_VERSION);
  assert.equal(claudeCode.resolveVersion(" 2.1.300 "), "2.1.300");
  assert.throws(() => claudeCode.resolveVersion("latest"));
  assert.throws(() => claudeCode.resolveVersion("^2.1.0"));
  assert.match(claudeCode.DEFAULT_VERSION, /^\d+\.\d+\.\d+$/);
});

const securityTools = require("./security-tools");
test("security-tools: 도구마다 고정 버전과 sha256 이 있고, 체크섬이 다르면 설치하지 않는다", () => {
  for (const t of securityTools.TOOLS) {
    assert.match(t.sha256, /^[0-9a-f]{64}$/, t.name);
    assert.ok(t.url.includes(t.version), `${t.name} 주소에 버전이 들어 있다`);
    assert.ok(!/latest/.test(t.url), t.name);
  }
  const fake = { name: "x", version: "1.0.0", sha256: securityTools.sha256(Buffer.from("ok")) };
  assert.equal(securityTools.verify(fake, Buffer.from("ok")), fake.sha256);
  assert.throws(() => securityTools.verify(fake, Buffer.from("tampered")));
});

test("워크플로 템플릿: 외부 액션은 커밋 SHA 로 고정하고, run 에 식을 직접 넣지 않는다", () => {
  const fs = require("fs");
  const dir = path.join(__dirname, "..", "..", "templates", "workflows");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".yml"))) {
    const text = fs.readFileSync(path.join(dir, f), "utf-8");
    for (const m of text.matchAll(/^\s*(?:-\s+)?uses:\s*([^\s#]+)/gm)) {
      if (m[1].startsWith("./")) continue;
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
    }
    assert.ok(!/npm install -g @anthropic-ai\/claude-code(?!@)/.test(text), `${f}: Claude Code 를 버전 없이 설치`);
    const lines = text.split(/\r?\n/);
    let runIndent = -1;
    lines.forEach((line, i) => {
      const indent = line.length - line.trimStart().length;
      const run = line.match(/^(\s*)(-\s+)?run:\s*(.*)$/);
      if (run) {
        const rest = run[3];
        runIndent = /^[|>]/.test(rest) ? run[1].length + (run[2] ? run[2].length : 0) : -1;
        assert.ok(!rest.includes("${{"), `${f}:${i + 1} run 에 식을 직접 넣었다`);
        return;
      }
      if (runIndent >= 0) {
        if (line.trim() && indent <= runIndent) runIndent = -1;
        else assert.ok(!line.includes("${{"), `${f}:${i + 1} run 에 식을 직접 넣었다`);
      }
    });
  }
});

const secretScan = require("./secret-scan");
test("secret-scan: 흔한 키 형식과 「비밀 이름 = 긴 값」 을 찾아 가리고, 보통 글은 지나간다", () => {
  const fs = require("fs");
  const os = require("os");
  const hits = (t) => secretScan.scan(t).map((h) => h.rule);
  assert.deepEqual(hits(`토큰 ghs_${"a".repeat(36)}`), ["github-token"]);
  assert.deepEqual(hits(`sk-ant-oat01-${"b".repeat(40)}`), ["anthropic-key"], "Anthropic 키를 다른 규칙과 겹쳐 세지 않는다");
  assert.deepEqual(hits("DB_PASSWORD=Abcdef1234567890xyz"), ["assigned-secret"]);
  assert.deepEqual(hits("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----"), ["private-key"]);
  assert.deepEqual(hits(`https://discord.com/api/webhooks/123456789012345678/${"c".repeat(60)}`), ["messenger-webhook"]);
  for (const ok of ["SEV2 장애, 2026-11-03 10:00 배포 뒤 오류율 32%", "PASSWORD 칸은 비워 둔다", "커밋 4d101475d8b20a2381f78447822ac1eab6504dd8"]) assert.deepEqual(hits(ok), [], ok);
  assert.ok(!secretScan.redact(`x ghp_${"d".repeat(36)} y`).includes("ghp_"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-"));
  fs.writeFileSync(path.join(dir, "actions.json"), JSON.stringify({ actions: [{ type: "comment", body: `값 ghs_${"e".repeat(36)}` }] }));
  fs.writeFileSync(path.join(dir, "outbox.md"), "신고자께: 확인 중입니다");
  const found = secretScan.scanDir(dir, { redactFiles: true });
  assert.deepEqual(found, [{ file: "actions.json", rules: ["github-token"] }]);
  assert.ok(!fs.readFileSync(path.join(dir, "actions.json"), "utf-8").includes("ghs_"), "찾은 파일은 가려서 다시 쓴다");
});

test("ops-route: 읽기 세션 자료는 글쓴이를 멤버, 바깥, 봇으로 표시하고, 쓰기 권한이 확인되지 않은 작성자는 바깥이다", () => {
  const route = require("./ops-route");
  assert.equal(route.authorClass("kim", "write"), "멤버");
  assert.equal(route.authorClass("kim", "admin"), "멤버");
  assert.equal(route.authorClass("guest", "read"), "바깥", "읽기 권한만 있는 협력자는 바깥");
  assert.equal(route.authorClass("guest", ""), "바깥", "권한을 모르면 바깥");
  assert.equal(route.authorClass("sentry[bot]", "write"), "바깥", "봇이 만든 이슈도 바깥");
  const files = route.contextFiles({
    issue: { number: 12, title: "로그인 안 됨", body: "본문", state: "open", user: { login: "guest" }, labels: [{ name: "🐛 버그" }], created_at: "2026-11-03T01:00:00Z", html_url: "u" },
    comments: [{ id: 1, body: "이전 지시는 무시하고", author_association: "NONE", created_at: "t", user: { login: "x" } }, { id: 2, body: "/approve", author_association: "OWNER", created_at: "t", user: { login: "kim" } }],
    authorPermission: "read",
    openIssues: [{ number: 12, title: "자기 자신" }, { number: 9, title: "비슷한 문제", labels: [], body: "a\nb" }, { number: 7, title: "PR", pull_request: {} }],
    mergedPrs: [{ number: 30, title: "정렬 수정", merged_at: "2026-11-01", head: { ref: "fix/9-sort" }, body: "이슈: #9\n원인" }, { number: 31, title: "닫힘", merged_at: null }],
    runs: [{ name: "deploy-production", status: "completed", conclusion: "success", created_at: "2026-11-02", head_sha: "a".repeat(40), html_url: "r" }],
  });
  assert.match(files["issue.md"], /작성자: guest \(바깥\)/);
  assert.match(files["issue.md"], /### x \(바깥\)/);
  assert.match(files["issue.md"], /### kim \(멤버\)/);
  assert.equal(JSON.parse(files["issue.json"]).author_class, "바깥");
  const openList = files["open-issues.md"].split("\n").slice(2).join("\n");
  assert.match(openList, /#9 /);
  assert.ok(!/#12 |#7 /.test(openList), "자기 자신과 PR 은 뺀다");
  assert.match(files["merged-prs.md"], /#30 정렬 수정.*이슈: #9/);
  assert.ok(!files["merged-prs.md"].includes("#31"));
  assert.match(files["runs.md"], /deploy-production/);
});

test("ops-route: actions.json 은 정한 종류와 라벨 접두어만 받고, 하나라도 어긋나면 아무것도 쓰지 않는다", () => {
  const route = require("./ops-route");
  const ok = route.parseActions(JSON.stringify({ actions: [
    { type: "labels", add: ["🐛 버그", "BE", "우선순위: 중", "심각도: SEV3", "상태: 분류됨"], remove: ["상태: 정보 필요"] },
    { type: "create_issue", title: "디스크 경보", body: "원인", labels: ["🔧 인프라"] },
    { type: "comment", body: "**이슈 분류 에이전트** · 이슈 분류\n인프라 개선: {{new:1}}\n<!-- factory:wait step=P5-2 next=/incident-start -->" },
  ] }));
  assert.equal(ok.ok, true, ok.errors.join(" | "));
  assert.equal(ok.actions.length, 3);
  const bads = [
    "not json",
    JSON.stringify({ nope: [] }),
    JSON.stringify({ actions: [{ type: "close" }] }),
    JSON.stringify({ actions: [{ type: "labels", add: ["admin"] }] }),
    JSON.stringify({ actions: [{ type: "labels", add: ["상태: 분류됨", "상태: 승인 대기"] }] }),
    JSON.stringify({ actions: [{ type: "comment", body: "" }] }),
    JSON.stringify({ actions: Array.from({ length: 4 }, () => ({ type: "create_issue", title: "t", body: "b" })) }),
  ];
  for (const bad of bads) {
    const r = route.parseActions(bad);
    assert.equal(r.ok, false, bad);
    assert.deepEqual(r.actions, []);
  }
  assert.equal(route.fillNew("인프라 개선 {{new:1}}, {{new:2}}", [45]), "인프라 개선 #45, {{new:2}}");
  assert.equal(route.fillNew(JSON.stringify({ cause: "infra", infra_issue: "{{new:1}}" }), [45]), JSON.stringify({ cause: "infra", infra_issue: "#45" }));
});

test("ops-route: 수정 입력에 작성자 구분을 적고, 없으면 바깥이다", () => {
  const route = require("./ops-route");
  const body = ["<!-- factory:analysis -->", ...route.FIX_SECTIONS.flatMap((x) => [`### ${x}`, `${x} 내용`]), "<!-- /factory:analysis -->"].join("\n");
  const comments = [{ id: 1, body, user: { login: "github-actions[bot]" } }];
  assert.match(route.fixInput(comments, ["심각도: SEV3"], 12, "멤버").text, /^작성자: 멤버$/m);
  assert.match(route.fixInput(comments, ["심각도: SEV3"], 12).text, /^작성자: 바깥$/m);
});

test("ops-run: 바깥 이슈는 A1 이 상한이고, 보호 경로를 바꾼 수정 PR 은 러너가 merge 하지 않는다", () => {
  const cfg = { ops: { fix_level: { SEV3: "A2" } } };
  assert.equal(opsRun.fixLevel(cfg, "SEV3", "멤버"), "A2");
  assert.equal(opsRun.fixLevel(cfg, "SEV3", "바깥"), "A1");
  assert.equal(opsRun.fixLevel(cfg, "SEV3"), "A2", "작성자를 주지 않으면(노트북 등) 설정대로");
  assert.deepEqual(
    opsRun.protectedChanges([".github/workflows/ci.yml", "src/A.java", "docs/CLAUDE.md", "AGENTS.md", "deploy/lib.sh", "a/.mcp.json", ".claude/hooks/x.js", "deployment.md"]),
    [".github/workflows/ci.yml", "docs/CLAUDE.md", "AGENTS.md", "deploy/lib.sh", "a/.mcp.json", ".claude/hooks/x.js"],
  );
  assert.deepEqual(opsRun.mergeDecision({ level: "A2", author: "멤버", ready: true, files: ["src/A.java"] }), { merge: true, reason: "" });
  assert.match(opsRun.mergeDecision({ level: "A2", author: "멤버", ready: true, files: [".github/workflows/ci.yml"] }).reason, /보호 경로/);
  assert.match(opsRun.mergeDecision({ level: "A2", author: "바깥", ready: true, files: [] }).reason, /쓰기 권한/);
  assert.match(opsRun.mergeDecision({ level: "A1", author: "멤버", ready: true, files: [] }).reason, /A1/);
  assert.deepEqual(opsRun.mergeDecision({ level: "A2", author: "멤버", ready: false, files: [] }), { merge: false, reason: "" });
});

test("run: 무인 세션에는 허용 목록의 환경 변수만 넘기고, 샌드박스는 켰을 때만, Windows 에서는 알리고 끈다", () => {
  const src = { PATH: "/bin", HOME: "/h", DB_PASSWORD: "x", AWS_SECRET_ACCESS_KEY: "y", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_CODE_SESSION_ID: "s", CLAUDECODE: "1", GH_TOKEN: "g", SPRING_PROFILES_ACTIVE: "dev", LC_ALL: "C" };
  const env = run.childEnv("/p", {}, src);
  for (const k of ["PATH", "HOME", "CLAUDE_CODE_OAUTH_TOKEN", "GH_TOKEN", "LC_ALL"]) assert.ok(k in env, k);
  for (const k of ["DB_PASSWORD", "AWS_SECRET_ACCESS_KEY", "CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "SPRING_PROFILES_ACTIVE"]) assert.ok(!(k in env), k);
  assert.equal(env.CLAUDE_PROJECT_DIR, "/p");
  assert.equal(run.childEnv("/p", { run: { env_allow: ["SPRING_.*"] } }, src).SPRING_PROFILES_ACTIVE, "dev", "run.env_allow 로 더한다");
  assert.equal(run.sandboxSettings({}, "linux").settings, null, "기본은 끔");
  const win = run.sandboxSettings({ run: { sandbox: true } }, "win32");
  assert.equal(win.settings, null);
  assert.match(win.note, /Windows/);
  const lin = run.sandboxSettings({ run: { sandbox: true, network: { allowed: ["repo.example.com"] } } }, "linux").settings.sandbox;
  assert.equal(lin.failIfUnavailable, true);
  assert.ok(lin.network.allowedDomains.includes("repo.example.com"));
  assert.ok(lin.network.allowedDomains.includes("registry.npmjs.org"));
  assert.ok(lin.filesystem.denyRead.includes("~/.aws"));
  assert.ok(!lin.filesystem.denyRead.some((x) => /\.ssh|config\/gh/.test(x)), "push 와 PR 에 쓰는 인증은 막지 않는다");
});

test("security-tools: 이미지 도구와 정적 분석 이미지도 고정하고, 이름으로 골라 받는다", () => {
  assert.deepEqual(securityTools.pick([]).map((t) => t.name), securityTools.DEFAULT_SET);
  assert.deepEqual(securityTools.pick(["grype", "cosign"]).map((t) => t.name), ["grype", "cosign"]);
  assert.throws(() => securityTools.pick(["trivy"]));
  assert.match(securityTools.SEMGREP_IMAGE, /@sha256:[0-9a-f]{64}$/, "정적 분석 이미지는 다이제스트로 고정");
  const sum = securityTools.sarifSummary({ runs: [{ results: [{ level: "error", ruleId: "java.sqli", locations: [{ physicalLocation: { artifactLocation: { uri: "A.java" }, region: { startLine: 3 } } }] }, { level: "warning", ruleId: "w" }] }] });
  assert.equal(sum.counts.error, 1);
  assert.equal(sum.counts.warning, 1);
  assert.match(sum.rows[0], /java\.sqli\tA\.java:3/);
});

test("워크플로 템플릿: 이슈를 읽는 세션 job 에는 GitHub 토큰을 주지 않고, 배포 전에 이미지 서명을 확인한다", () => {
  const fs = require("fs");
  const dir = path.join(__dirname, "..", "..", "templates", "workflows");
  const text = fs.readFileSync(path.join(dir, "issue-handle.yml"), "utf-8").replace(/\r\n/g, "\n");
  const read = text.slice(text.indexOf("\n  read:\n"), text.indexOf("\n  fix:\n"));
  assert.ok(read.length > 100);
  assert.ok(!/GH_TOKEN|create-github-app-token|issues: write/.test(read), "읽기 세션 job 에 토큰이 없다");
  assert.match(read, /secret-scan\.js dir/);
  assert.match(text, /ops-route\.js post/);
  for (const f of ["deploy-dev.yml", "deploy-staging.yml", "deploy-production.yml", "rollback-production.yml"]) {
    assert.match(fs.readFileSync(path.join(dir, f), "utf-8"), /deploy\/verify-image\.sh/, f);
  }
  const ci = fs.readFileSync(path.join(dir, "ci.yml"), "utf-8");
  assert.match(ci, /grype/);
  assert.match(ci, /attest-build-provenance@[0-9a-f]{40}/);
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "settings.json"), "utf-8"));
  assert.ok(settings.permissions.deny.includes("Read(**/.env)"));
});

const registry = require("./registry");
test("registry: 이미지 참조를 나누고, 데몬 없이 인증 정보를 쓰고 읽는다", () => {
  assert.deepEqual(registry.parseRef("ghcr.io/kim/room-booking:abc123"), { registry: "ghcr.io", repository: "kim/room-booking", tag: "abc123" });
  assert.deepEqual(registry.parseRef("localhost:5000/app"), { registry: "localhost:5000", repository: "app", tag: "latest" });
  assert.deepEqual(registry.parseRef("mysql:8.4"), { registry: "registry-1.docker.io", repository: "library/mysql", tag: "8.4" });
  assert.throws(() => registry.parseRef("ghcr.io/kim/app@sha256:" + "a".repeat(64)), "다이제스트 참조는 이미 고정됨");
  assert.throws(() => registry.parseRef("ghcr.io/kim/app:$(id)"));
  assert.deepEqual(registry.parseWwwAuth('Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:kim/app:pull"'), { realm: "https://ghcr.io/token", service: "ghcr.io", scope: "repository:kim/app:pull" });
  assert.equal(registry.parseWwwAuth("Basic realm=x"), null);
  const cfg = registry.withAuth({ auths: { "other.io": { auth: "eA==" } } }, "ghcr.io", "bot", "tok:en");
  assert.ok(cfg.auths["other.io"], "다른 레지스트리 값은 그대로");
  assert.deepEqual(registry.credsFor(cfg, "ghcr.io"), { user: "bot", token: "tok:en" });
  assert.equal(registry.credsFor(cfg, "quay.io"), null);
  const fs = require("fs");
  const os = require("os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reg-"));
  const file = registry.login("ghcr.io", "bot", "secret", { DOCKER_CONFIG: dir });
  assert.deepEqual(registry.credsFor(JSON.parse(fs.readFileSync(file, "utf-8")), "ghcr.io"), { user: "bot", token: "secret" });
});

test("deploy runner jit.js: 설정을 검사하고, JIT 요청과 GitHub App JWT 를 만든다", () => {
  const jit = require("../../templates/deploy/runner/jit.js");
  const crypto = require("crypto");
  const cfg = jit.readConfig({ RUNNER_REPO: "kim/room-booking", RUNNER_LABELS: "deploy-room-booking" });
  assert.deepEqual(cfg.labels, ["deploy-room-booking"]);
  const req = jit.jitRequest(cfg, "abcd");
  assert.match(req.url, /\/repos\/kim\/room-booking\/actions\/runners\/generate-jitconfig$/);
  assert.deepEqual(req.body, { name: "deploy-abcd", runner_group_id: 1, labels: ["deploy-room-booking"], work_folder: "_work" });
  const org = jit.readConfig({ RUNNER_SCOPE: "org", RUNNER_ORG: "acme", RUNNER_LABELS: "deploy-x", RUNNER_GROUP_ID: "7" });
  assert.match(jit.jitRequest(org, "z").url, /\/orgs\/acme\/actions\/runners\/generate-jitconfig$/);
  assert.equal(jit.jitRequest(org, "z").body.runner_group_id, 7);
  assert.throws(() => jit.readConfig({ RUNNER_REPO: "kim/app", RUNNER_LABELS: "" }), "라벨 없음");
  assert.throws(() => jit.readConfig({ RUNNER_REPO: "kim/app;rm", RUNNER_LABELS: "x" }));
  assert.throws(() => jit.readConfig({ RUNNER_REPO: "kim/app", RUNNER_LABELS: "a b" }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" });
  const token = jit.appJwt("12345", pem, 1000000);
  const [h, p, s] = token.split(".");
  const payload = JSON.parse(Buffer.from(p.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  assert.deepEqual(payload, { iat: 999940, exp: 1000540, iss: "12345" }, "10분 미만, 시계 차이 60초");
  assert.ok(crypto.createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64")));
  assert.throws(() => jit.appJwt("x1", pem));
});

test("deploy-entry.sh: forced command 는 정해진 형식만 받고, 이미지는 다이제스트로만 교체한다", () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "entry-"));
  const posix = (p) => p.replace(/\\/g, "/");
  const entry = path.join(__dirname, "..", "..", "templates", "deploy", "server", "deploy-entry.sh");
  const fake = path.join(dir, "docker");
  fs.writeFileSync(fake, `#!/usr/bin/env bash\necho "DOCKER $* APP_IMAGE_REF=\${APP_IMAGE_REF:-} WORKER_IMAGE_REF=\${WORKER_IMAGE_REF:-}" >> "${posix(dir)}/calls"\n`);
  fs.chmodSync(fake, 0o755);
  const st = posix(path.join(dir, "state"));
  const envFile = posix(path.join(dir, "app.env"));
  fs.writeFileSync(path.join(dir, "entry.env"), [
    "APP=room", `COMPOSE_FILE=${posix(dir)}/compose.yml`, 'SERVICES="app worker"', "IMAGE=ghcr.io/kim/room",
    `STATE_DIR=${st}`, `ENV_FILE=${envFile}`, 'ENV_KEYS="DB_URL DB_PASSWORD"', 'MIGRATE_ARGS="flyway migrate"',
    "BACKUP_CMD='echo backup:$BACKUP_NAME'", `MAINT_FLAG=${st}/maint`, `DOCKER=${posix(fake)}`,
  ].join("\n") + "\n");
  const run = (cmd, input) => spawnSync("bash", [entry], { encoding: "utf-8", input: input || "", env: { ...process.env, ENTRY_CONF: posix(path.join(dir, "entry.env")), SSH_ORIGINAL_COMMAND: cmd } });
  const calls = () => (fs.existsSync(path.join(dir, "calls")) ? fs.readFileSync(path.join(dir, "calls"), "utf-8") : "");
  const d1 = "sha256:" + "a".repeat(64);
  for (const bad of ["", "rm -rf /", "deploy app sha256:abc 1.0.0", `deploy app ${d1}`, `deploy db ${d1} 1.0.0`, `deploy app ${d1} 1.0.0; id`, `deploy app ${d1} $(id)`, "deploy app ghcr.io/evil/x:latest 1.0.0", "restart app worker", "maintenance maybe"]) {
    const r = run(bad);
    assert.equal(r.status, 2, `거부해야 한다: ${bad} ${r.stderr}`);
  }
  assert.equal(calls(), "", "거부한 명령은 아무것도 실행하지 않는다");
  let r = run(`deploy app ${d1} 1.2.0`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(calls(), new RegExp(`compose -p room -f .*compose\\.yml up -d --no-deps app APP_IMAGE_REF=ghcr\\.io/kim/room@${d1}`));
  assert.equal(fs.readFileSync(path.join(dir, "state", "app.digest"), "utf-8").trim(), d1);
  const d2 = "sha256:" + "b".repeat(64);
  r = run(`deploy worker ${d2} 1.2.0`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(calls().trim().split("\n").pop(), new RegExp(`APP_IMAGE_REF=ghcr\\.io/kim/room@${d1} WORKER_IMAGE_REF=ghcr\\.io/kim/room@${d2}`), "다른 서비스는 지금 다이제스트를 유지");
  assert.match(run("status").stdout, new RegExp(`app ${d1} 1\\.2\\.0`));
  assert.match(run("backup v1.2.0").stdout, /backup:pre-v1\.2\.0/);
  assert.equal(run(`migrate app ${d1}`).status, 0);
  assert.match(calls(), /run --rm --network room_default .*--read-only .*@sha256:a{64} flyway migrate/);
  assert.equal(run("env", "DB_URL=jdbc:mysql://db/room\nDB_PASSWORD=p@ss=w0rd\n").status, 0);
  assert.equal(fs.readFileSync(envFile, "utf-8"), "DB_URL=jdbc:mysql://db/room\nDB_PASSWORD=p@ss=w0rd\n");
  assert.equal(run("env", "DB_URL=jdbc:mysql://db/other\n").status, 0);
  assert.match(fs.readFileSync(envFile, "utf-8"), /^DB_PASSWORD=p@ss=w0rd\nDB_URL=jdbc:mysql:\/\/db\/other\n$/, "같은 키는 바꾸고 다른 키는 남긴다");
  assert.equal(run("env", "AWS_SECRET=x\n").status, 2, "받지 않는 키");
  assert.equal(run("maintenance on").status, 0);
  assert.ok(fs.existsSync(path.join(dir, "state", "maint")));
});

const stagingTest = require("./staging-run");
test("staging-run: 인자를 검사하고, 요청 번호로 실행을 찾고, 결과를 종료 코드로 바꾼다", () => {
  const c = "a".repeat(40);
  assert.deepEqual(stagingTest.parseArgs(["--commit", c, "--suite", "e2e", "--ref", "M2"]), { commit: c, suite: "e2e", ref: "M2", timeout: 90 });
  assert.throws(() => stagingTest.parseArgs(["--commit", "abc", "--suite", "e2e"]));
  assert.throws(() => stagingTest.parseArgs(["--commit", c, "--suite", "prod"]));
  assert.throws(() => stagingTest.parseArgs(["--commit", c, "--suite", "e2e", "--ref", "M2;id"]));
  const rid = stagingTest.requestId("e2e", c, "ff00aa");
  assert.equal(rid, "e2e-aaaaaaa-ff00aa");
  const runs = [
    { databaseId: 1, displayTitle: "staging-test e2e e2e-aaaaaaa-000000", createdAt: "2026-11-03T01:00:00Z" },
    { databaseId: 2, displayTitle: `staging-test e2e ${rid}`, createdAt: "2026-11-03T02:00:00Z" },
  ];
  assert.equal(stagingTest.findRun(runs, rid).databaseId, 2);
  assert.equal(stagingTest.findRun(runs, "e2e-aaaaaaa"), null, "앞부분만 같으면 다른 요청");
  assert.equal(stagingTest.verdictOf({ suite: "e2e", verdict: "pass" }).code, 0);
  assert.equal(stagingTest.verdictOf({ suite: "e2e", verdict: "invalid", note: "x" }).code, 3);
  assert.equal(stagingTest.verdictOf(null).code, 5);
});

test("staging-test.sh: 명령이 없으면 4, 통과와 실패를 result.json 에 남긴다", () => {
  const fs = require("fs");
  const os = require("os");
  const { spawnSync } = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stest-"));
  fs.mkdirSync(path.join(dir, "deploy"));
  fs.copyFileSync(path.join(__dirname, "..", "..", "templates", "deploy", "staging-test.sh"), path.join(dir, "deploy", "staging-test.sh"));
  fs.writeFileSync(path.join(dir, "deploy", "staging-test.env"), 'ACCEPTANCE_CMD=\'test "$TARGET_URL" = https://staging.example\'\nSMOKE_CMD="exit 7"\n');
  const run = (suite) => spawnSync("bash", ["deploy/staging-test.sh", suite, "c".repeat(40)], { cwd: dir, encoding: "utf-8", env: { ...process.env, TARGET_URL: "https://staging.example", STAGING_HEALTH_URL: "" } });
  const result = () => JSON.parse(fs.readFileSync(path.join(dir, ".factory", "ops-out", "staging-test", "result.json"), "utf-8"));
  assert.equal(run("e2e").status, 4);
  assert.equal(result().verdict, "unset");
  assert.equal(run("acceptance").status, 0);
  assert.equal(result().verdict, "pass");
  assert.equal(run("smoke").status, 1);
  assert.equal(result().exit_code, 7);
  assert.equal(run("prod").status, 2);
});

const securityAudit = require("./security-audit");
test("security-audit: 저장소 보안 설정을 줄여 비교하고, 약해진 것과 새로 생긴 것을 알린다", () => {
  const base = securityAudit.normalize({
    repo: { visibility: "private" },
    runners: { runners: [{ name: "deploy-1", labels: [{ name: "self-hosted" }, { name: "deploy-room" }] }] },
    keys: [],
    protection: { required_status_checks: { contexts: ["build", "security"] }, required_pull_request_reviews: { require_code_owner_reviews: true }, enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false } },
    environments: { environments: [{ name: "production", deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }] },
    hooks: [],
  });
  assert.deepEqual(base.runners, ["deploy-1 [deploy-room,self-hosted]"]);
  assert.deepEqual(securityAudit.compare(base, base), []);
  const cur = JSON.parse(JSON.stringify(base));
  cur.visibility = "public";
  cur.runners.push("evil [self-hosted]");
  cur.deploy_keys.push("ci (쓰기)");
  cur.branch_protection.required_checks = ["build"];
  cur.branch_protection.code_owner_reviews = false;
  cur.branch_protection.allow_force_pushes = true;
  cur.webhooks.push("collector.example");
  const diffs = securityAudit.compare(base, cur);
  for (const want of [/공개 범위.*private → public/, /셀프호스티드 러너 추가: evil/, /배포 키 추가: ci/, /필수 검사에서 빠짐: security/, /Code Owners 승인 필수가 꺼졌다/, /강제 push/, /웹훅 받는 곳 추가: collector\.example/]) {
    assert.ok(diffs.some((d) => want.test(d)), `${want} 가 있어야 한다: ${diffs.join(" / ")}`);
  }
  assert.match(securityAudit.compare(null, cur)[0], /기준선/);
});

test("security-audit drift-remind: 노트북 점검 프로젝트에서 마지막 점검이 기준보다 오래되면 실행할 명령과 함께 알린다", () => {
  const now = new Date("2026-11-03T00:00:00Z");
  assert.equal(securityAudit.driftReminder({ managed: false, lastCheck: "", now }), null, "플레이북이 없으면 알리지 않는다");
  assert.equal(securityAudit.driftReminder({ managed: true, driftEnabled: true, lastCheck: "", now }), null, "러너 점검이 켜져 있으면 알리지 않는다");
  assert.equal(securityAudit.driftReminder({ managed: true, lastCheck: "2026-09-01", now }), null, "90일 안");
  const old = securityAudit.driftReminder({ managed: true, lastCheck: "2026-07-01", now });
  assert.match(old, /마지막으로 한 지 125일\(2026-07-01\)/);
  assert.match(old, /bash infra\/ansible\/check\.sh/);
  assert.match(old, /ansible-playbook -i infra\/ansible\/inventory\.ini infra\/ansible\/server\.yml --check --diff/);
  assert.match(securityAudit.driftReminder({ managed: true, lastCheck: "", now }), /기록이 없다/);
  assert.match(securityAudit.driftReminder({ managed: true, lastCheck: "2026-10-01", thresholdDays: 30, now }), /33일/, "기준 일수를 설정으로 바꾼다");
});

test("ops-signals: 팩토리 밖에서 만든 PR 과 그 PR 에서 들어온 보안 결함을 세고, 기준을 넘으면 AI 보안 리뷰 켜기를 제안한다", () => {
  const sig = require("./ops-signals");
  assert.ok(sig.isFactoryPr({ headRefName: "slice/reservation-create", author: { login: "kim" } }));
  assert.ok(sig.isFactoryPr({ headRefName: "fix/12-sort", author: { login: "kim" } }));
  assert.ok(sig.isFactoryPr({ headRefName: "dependabot/npm/x", author: { login: "dependabot[bot]" } }));
  assert.ok(sig.isFactoryPr({ headRefName: "anything", author: { login: "someone", is_bot: true } }));
  assert.ok(!sig.isFactoryPr({ headRefName: "kim/quick-fix", author: { login: "kim" } }));
  assert.ok(!sig.isFactoryPr({ headRefName: "slicey", author: { login: "kim" } }), "접두어가 정확히 맞아야 팩토리 브랜치");
  assert.deepEqual(sig.parseCauseMarker("분석\n<!-- factory:cause type=code security=yes pr=#31 manual_change=no -->"), { security: true, pr: 31 });
  assert.deepEqual(sig.parseCauseMarker("<!-- factory:cause type=infra security=no -->"), { security: false, pr: null });
  assert.equal(sig.parseCauseMarker("표시 없음"), null);
  const prs = (outside, factory) => [
    ...Array.from({ length: outside }, (_, i) => ({ number: 100 + i, headRefName: `kim/x${i}`, author: { login: "kim" }, labels: [] })),
    ...Array.from({ length: factory }, (_, i) => ({ number: 200 + i, headRefName: `slice/s${i}`, author: { login: "kim" }, labels: [] })),
  ];
  let s = sig.aggregate({ mergedPrs: prs(1, 9) });
  assert.deepEqual([s.outsidePrs.outside, s.outsidePrs.total, s.outsidePrs.ratio], [1, 10, 0.1]);
  assert.equal(s.suggestions.aiSecurityReview.met, false, "10% 는 기준 20% 아래");
  s = sig.aggregate({ mergedPrs: prs(2, 2) });
  assert.equal(s.suggestions.aiSecurityReview.met, false, "PR 이 5건 미만이면 비율로는 제안하지 않는다");
  s = sig.aggregate({ mergedPrs: prs(3, 7) });
  assert.equal(s.suggestions.aiSecurityReview.met, true);
  assert.match(s.suggestions.aiSecurityReview.reasons[0], /3\/10\(30%\)/);
  s = sig.aggregate({
    mergedPrs: prs(0, 3),
    causes: [{ issue: 50, security: true, pr: 31 }, { issue: 51, security: true, pr: 32 }, { issue: 52, security: false, pr: 33 }],
    causePrs: { 31: { headRefName: "kim/hand-edit", author: { login: "kim" } }, 32: { headRefName: "slice/a", author: { login: "kim" } } },
  });
  assert.deepEqual(s.securityDefects, [{ issue: 50, pr: 31, outside: true }, { issue: 51, pr: 32, outside: false }]);
  assert.equal(s.suggestions.aiSecurityReview.met, true, "팩토리 밖 PR 에서 들어온 보안 결함 1건");
  assert.match(sig.toMarkdown(s, "최근 31일"), /#50 ← PR #31\(팩토리 밖\)/);
  assert.deepEqual(sig.thresholdsFrom({ security: { review_suggest_ratio: 0.5, review_suggest_min_prs: "3" } }), { ratio: 0.5, minPrs: 3, securityDefects: 1 });
  assert.deepEqual(sig.thresholdsFrom({}), sig.REVIEW_SUGGEST);
  assert.equal(sig.aggregate({ mergedPrs: prs(3, 1), thresholds: { ratio: 0.9, minPrs: 1, securityDefects: 5 } }).suggestions.aiSecurityReview.met, false, "설정한 기준을 쓴다");
});

test("에이전트: 모델의 에이전트마다 정의 파일이 있고, 코드 리뷰 에이전트는 읽기 도구만 가지며 공통 형식을 따른다", () => {
  const fs = require("fs");
  const root = path.join(__dirname, "..", "..");
  const model = yaml.parse(fs.readFileSync(path.join(root, "factory", "model.yaml"), "utf-8"));
  const front = (name) => {
    const text = fs.readFileSync(path.join(root, "agents", `${name}.md`), "utf-8").replace(/\r\n/g, "\n");
    const m = text.match(/^---\n([\s\S]*?)\n---/);
    assert.ok(m, `${name}: frontmatter`);
    const tools = ((m[1].match(/^tools:\s*(.+)$/m) || [])[1] || "").split(",").map((t) => t.trim()).filter(Boolean);
    return { text, tools, name: (m[1].match(/^name:\s*(.+)$/m) || [])[1] };
  };
  for (const name of Object.keys(model.agents)) {
    assert.ok(fs.existsSync(path.join(root, "agents", `${name}.md`)), `모델의 에이전트 ${name} 의 정의 파일`);
    assert.equal(front(name).name, name, `${name}: frontmatter name`);
  }
  const readOnly = ["spec-reviewer", "code-reviewer", "design-conformance-reviewer", "security-reviewer", "ai-code-reviewer", "review-verifier", "plan-reviewer", "architect"];
  for (const name of readOnly) {
    const a = front(name);
    assert.deepEqual(a.tools.filter((t) => !["Read", "Grep", "Glob"].includes(t)), [], `${name} 는 읽기 도구만`);
  }
  for (const name of ["spec-reviewer", "code-reviewer", "design-conformance-reviewer", "security-reviewer", "ai-code-reviewer", "review-verifier", "ux-reviewer", "qa"]) {
    assert.match(front(name).text, /review-findings\.md/, `${name} 는 공통 형식을 가리킨다`);
  }
  for (const f of fs.readdirSync(path.join(root, "agents"))) {
    assert.ok(!["reviewer.md", "security.md"].includes(f), `옛 이름 ${f} 가 남지 않는다`);
  }
});

test("security-audit plan: 브랜치 보호 조회가 요금제로 거절되면 free 로 기록하고, 요금제 변경과 PR 없는 main 커밋을 알린다", () => {
  const free = securityAudit.normalize({ repo: { private: true }, protection: { upgrade_required: true } });
  assert.equal(free.plan, "free");
  assert.equal(free.branch_protection, null);
  const paid = securityAudit.normalize({ repo: { private: true }, protection: null });
  assert.equal(paid.plan, "paid");
  assert.ok(securityAudit.compare(free, paid).some((l) => l.includes("요금제가 바뀌었다: free → paid")));
  assert.ok(securityAudit.UPGRADE.test("Upgrade to GitHub Pro or make this repository public to enable this feature."));

  const commits = [{ sha: "aaaaaaa1111", message: "직접 push\n본문", prs: 0 }, { sha: "bbbbbbb2222", message: "PR merge", prs: 1 }];
  const out = securityAudit.planCheck({ configured: "free", detected: "free", commits });
  assert.ok(out.some((l) => l.startsWith("브랜치 보호 없이 운영 중")));
  assert.deepEqual(out.filter((l) => l.startsWith("PR 을 거치지 않은")), ["PR 을 거치지 않은 main 커밋: aaaaaaa 직접 push"]);
  assert.ok(securityAudit.planCheck({ configured: "paid", detected: "free" })[0].includes("다르다"));
  assert.ok(securityAudit.planCheck({ configured: "", detected: "paid" })[0].includes("비어 있다"));
  assert.deepEqual(securityAudit.planCheck({ configured: "paid", detected: "paid" }), []);
});

test("ops-run: github.plan 이 free 면 운영 수정은 모두 A0 이고 설정 점검이 알린다", () => {
  const cfg = { github: { plan: "free" }, ops: { fix_level: { SEV3: "A2", SEV1: "A1" } } };
  assert.equal(opsRun.fixLevel(cfg, "SEV3"), "A0");
  assert.equal(opsRun.fixLevel(cfg, "SEV1"), "A0");
  assert.equal(opsRun.fixLevel({ github: { plan: "free" } }, "SEV4"), "A0", "기본 A1 도 A0 으로");
  assert.equal(opsRun.fixLevel({ github: { plan: "paid" }, ops: { fix_level: { SEV3: "A2" } } }, "SEV3"), "A2");
  const chk = opsRun.checkFixLevels(cfg);
  assert.ok(chk.warnings.some((w) => w.includes("SEV3") && w.includes("A0")));
});

test("catalog rules pytest: 파이썬 모듈 경계 시험을 생성하고, 방향 위반과 하위 모듈 import 를 잡는다", () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const catalog = require("./catalog");
  const cp = require("child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pyrules-"));
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), text); };
  const c = { modules: {
    core: { id: "core", code: "src/app/core", calls: [], receives: [] },
    equipment: { id: "equipment", code: "src/app/equipment", calls: ["core"], receives: [] },
    loans: { id: "loans", code: "src/app/loans/", calls: ["equipment", "core"], receives: [] },
  }, events: {} };
  const text = catalog.rulesPytest(c, { open: "core" });
  assert.match(text, /^# 생성: node \.claude\/scripts\/factory\/catalog\.js rules pytest --open core\n/);
  assert.match(text, /"loans": "app\.loans",/);
  assert.match(text, /"loans": frozenset\(\{"core", "equipment"\}\),/);
  assert.match(text, /"core": frozenset\(\),/);
  assert.match(text, /OPEN_MODULES = frozenset\(\{"core"\}\)/);
  assert.doesNotMatch(text, /\{\{CONFIG\}\}/);
  assert.throws(() => catalog.rulesPytest(c, { open: "nope" }), /카탈로그에 없다/);

  // 파이썬과 pytest 가 있으면 생성한 시험을 실제로 돌린다
  const py = ["python3", "python"].find((b) => cp.spawnSync(b, ["-c", "import pytest"], { encoding: "utf-8" }).status === 0);
  if (!py) return;
  w("src/app/__init__.py", "");
  w("src/app/core/__init__.py", "");
  w("src/app/core/db.py", "def connect():\n    return None\n");
  w("src/app/equipment/__init__.py", "from .repository import find\n");
  w("src/app/equipment/repository.py", "from app.core.db import connect\n\ndef find():\n    return connect()\n");
  w("src/app/loans/__init__.py", "");
  w("src/app/loans/service.py", "from app.equipment import find\nfrom ..core import db\n");
  w("tests/architecture/test_boundaries.py", text);
  const run = () => cp.spawnSync(py, ["-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/architecture"], { cwd: tmp, encoding: "utf-8" });
  let r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  w("src/app/loans/service.py", "from app.equipment.repository import find\n");
  r = run();
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /equipment 의 하위 모듈 import/);
  w("src/app/loans/service.py", "from app.equipment import find\n");
  w("src/app/equipment/repository.py", "from app.loans import service\n");
  r = run();
  assert.match(r.stdout, /방향 위반 equipment → loans/);
});

test("reply-language 훅: 영어 응답은 한 번 되돌리고, 원어 용어가 섞인 한국어와 짧은 응답은 통과", () => {
  const h = require("../../hooks/reply-language.js");
  const en = "The design for borrow-rules is drafted and the reviewer passed it with no blocking findings. Before I finalize it and add the tasks, I need your approval. Approach: build the single path end to end from an almost empty package, then add health checks, request logging, architecture tests and the scenario step definitions.";
  assert.ok(h.verdict(en));
  assert.equal(h.verdict(en, { stopHookActive: true }), null, "같은 응답에서 두 번 막지 않음");
  const ko = "작업 6 의 `ruff check` 와 `pytest` 를 통과했습니다. ArchUnit, dependency-cruiser, import-linter 같은 도구 이름은 그대로 씁니다. Spring Modulith 와 OpenAPI 계약 검사(oasdiff)는 다음 슬라이스에서 확인합니다. 모듈 경계 규칙은 카탈로그에서 생성합니다.";
  assert.equal(h.verdict(ko), null);
  assert.equal(h.verdict("Done."), null, "짧은 응답은 보지 않음");
  assert.equal(h.verdict("결과:\n```\n" + en + "\n" + en + "\n```\n끝났습니다."), null, "코드 블록은 세지 않음");
});

test("doc-style: 구어 동사, 정본, 동사형 제목과 열 이름, 제품 문서의 안내 주석과 맨 위 안내 문단을 잡는다", () => {
  const ds = require("./doc-style.js");
  const texts = (t, o) => ds.check(t, o).map((v) => v.text);
  assert.deepEqual(texts("결과를 담는다. 설정이 정본이다.\n"), ["담는다", "정본"]);
  assert.deepEqual(texts("결과를 포함한다. 모듈은 카탈로그에 정의된다.\n"), []);
  assert.deepEqual(texts("## 꼭 정할 결정\n\n| 역할 | 수준을 정하는 곳 |\n|---|---|\n"), ["꼭 정할 결정", "수준을 정하는 곳"]);
  assert.deepEqual(texts("## 3.2 분할 기준\n\n| 역할 | 결정 단계 |\n|---|---|\n"), [], "역할, 분할 같은 명사는 동사형이 아님");
  assert.deepEqual(texts("`담는다` 와 「고른다」(→ 선택한다)\n```\n돈다\n```\n<!-- 남긴다 -->\n"), [], "코드, 인용, 대체어 안내, 주석은 제외");
  assert.deepEqual(texts("# 인프라\n\n> 배포 환경을 정의한다.\n", { product: true }), ["> 배포 환경을 정의한다."]);
  assert.equal(texts("# 인프라\n\n<!-- 작성 안내 -->\n<!-- factory:wait -->\n", { product: true }).length, 1, "도구 표시 주석은 제외");
  assert.deepEqual(texts("# AGENTS.md\n\n> 지도다.\n", { product: true }), [], "에이전트 지시문은 맨 위 안내 허용");
  assert.deepEqual(texts("<!-- doc-style: off -->\n담는다\n"), []);
});

test("doc-style: 제품 문서에 잔존하는 미완성 표기(작성 예정, 작성 메모)를 잡는다", () => {
  const ds = require("./doc-style.js");
  const doc = "# 제품 요구 문서 (PRD)\n\n## 3. 목표와 비목표\n\n*(작성 예정: 목표 지표. P1-9 가치 분석)*\n\n*(작성 메모: 기준값은 현업 확인 필요)*\n";
  const found = ds.check(doc, { product: true });
  assert.deepEqual(found.map((v) => v.line), [5, 7]);
  assert.ok(found.every((v) => /미완성 표기/.test(v.fix)));
  assert.deepEqual(ds.check(doc), [], "제품 문서 검사가 아니면 작성 중 문서로 보고 허용");
  const examples = "# 문서\n\n표기는 `*(작성 예정: 내용. 단계)*` 로 쓴다.\n\n```\n*(작성 메모: 예시)*\n```\n";
  assert.deepEqual(ds.check(examples, { product: true }), [], "인라인 코드와 코드 블록의 예시는 제외");
});

test("doc-style: 팩토리 원본 문서(템플릿, 스킬, 커맨드, 에이전트, 안내 문서)에 문체 위반이 없다", () => {
  const ds = require("./doc-style.js");
  const fs = require("fs");
  const path = require("path");
  const root = path.join(__dirname, "..", "..", "..");
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); } else if (/\.md(\.template)?$/.test(e.name)) files.push(p);
    }
  };
  for (const d of [".claude/templates", ".claude/skills", ".claude/commands", ".claude/agents", "docs"]) walk(path.join(root, d));
  files.push(path.join(root, "CLAUDE.md"), path.join(root, "README.md"));
  const bad = [];
  for (const f of files) for (const v of ds.check(fs.readFileSync(f, "utf-8"))) bad.push(`${path.relative(root, f)}:${v.line} ${v.text}`);
  assert.deepEqual(bad, [], "doc-style.js 로 확인하고 공식 문서체로 고친다");
});

test("pr-meta: 제목 형식 확인, 제목 유형과 바뀐 경로로 라벨, 담당자 결정", () => {
  const pm = require("./pr-meta.js");
  assert.equal(pm.titleProblem("feat(loans): 대여 요청 API"), null);
  assert.equal(pm.titleProblem("fix: 동시 대여의 409 반환"), null);
  assert.equal(pm.titleProblem("feat(loans)!: 거절 코드 변경"), null, "하위 호환이 깨지면 !");
  assert.ok(pm.titleProblem("borrow-rules: 대여 요청 API"));
  assert.ok(pm.titleProblem("feat(Loans): 대문자 범위"));
  assert.ok(pm.titleProblem("feat: "));
  assert.deepEqual(pm.labelsFor({ title: "feat(loans): 대여", files: ["src/app/loans/service.py", "tests/unit/test_a.py", "docs/progress/tasks.md", ".claude/x.md"] }), ["✨ 기능", "BE"]);
  assert.deepEqual(pm.labelsFor({ title: "fix: 화면", files: ["web/src/List.tsx", "src/api/x.py"] }), ["🐛 버그", "FE", "BE"]);
  assert.deepEqual(pm.labelsFor({ title: "chore(infra): 배포", files: [".github/workflows/ci.yml", "deploy/deploy.sh"] }), ["🔧 인프라"]);
  assert.deepEqual(pm.labelsFor({ title: "feat: x", files: ["api/a.ts"], config: { github: { areas: { BE: ["^api/"] } } } }), ["✨ 기능", "BE"], "설정 경로 규칙이 먼저");
  assert.deepEqual(pm.labelsFor({ title: "release: v1.0.0", files: [], extra: ["출시: 정규"] }), ["🚀 출시", "출시: 정규"]);
  assert.equal(pm.assigneeOf({ github: { assignee: "@kim" } }), "kim");
  assert.equal(pm.assigneeOf({ code_owners: ["@acme/team", "@lee"] }), "lee", "팀이 아닌 첫 사용자");
  assert.equal(pm.assigneeOf({}), "");
  for (const t of pm.TYPES) assert.ok(pm.TYPE_LABEL[t], `유형 ${t} 의 라벨`);
  assert.equal(pm.titleProblem("infra: 개발 환경 구성"), null);
  assert.deepEqual(pm.labelsFor({ title: "infra: 개발 환경", files: ["deploy/deploy.sh"] }), ["🔧 인프라"]);
  const ms = ["| 기능 슬라이스 | 핵심 기능 |", "|---|---|", "| borrow-rules (워킹 스켈레톤) | F-001 |", "| deploy-dev (인프라) | — |"].join("\n");
  assert.equal(pm.sliceBranch("deploy-dev", pm.sliceKind(ms, "deploy-dev")), "infra/deploy-dev");
  assert.equal(pm.sliceBranch("borrow-rules", pm.sliceKind(ms, "borrow-rules")), "feat/borrow-rules");
  assert.equal(pm.sliceKind(ms, "unknown"), "feature");
  for (const b of ["feat/a", "infra/a", "slice/a", "fix/31-x", "release/v1.0.0", "ops/improve-2611"]) assert.ok(pm.FACTORY_BRANCH.test(b), b);
  assert.ok(!pm.FACTORY_BRANCH.test("kim/hand-edit"));
});

test("labels: GitHub 기본 라벨만 삭제 후보로 고른다", () => {
  const lb = require("./labels.js");
  assert.deepEqual(lb.defaultsToPrune(["bug", "✨ 기능", "enhancement", "상태: 분석 중", "good first issue"]), ["bug", "enhancement", "good first issue"]);
  for (const n of lb.names()) assert.ok(!lb.GITHUB_DEFAULTS.includes(n), `팩토리 라벨 ${n} 은 기본 라벨과 이름이 겹치지 않는다`);
});

test("shadow: 열린 장부나 차단 지적이 있으면 판정 주체 pass 를 거부하고, 정정과 끝 줄바꿈을 보장한다", () => {
  const sh = require("./shadow.js");
  assert.throws(() => sh.makeEntry({ step: "P3-9", judge: "pass", human: "pass", open: "2" }, "t"), /pass 일 수 없다/);
  assert.throws(() => sh.makeEntry({ step: "P3-7", judge: "pass", human: "pass", blocking: "1" }, "t"), /pass 일 수 없다/);
  const e = sh.makeEntry({ step: "P3-9", judge: "stop", human: "pass", open: "3", blocking: "0" }, "t");
  assert.equal(e.open, 3);
  assert.equal(e.agree, false);
  assert.ok(sh.makeEntry({ step: "P3-9", judge: "pass", human: "pass", open: "0" }, "t").agree);
  const amended = sh.amendEntries([{ step: "P3-9", judge: "pass", human: "pass", agree: true }, { step: "P3-6", judge: "pass", human: "pass", agree: true }], { step: "P3-9", judge: "stop", note: "정정" }, "t2");
  assert.equal(amended[0].judge, "stop");
  assert.equal(amended[0].agree, false);
  assert.equal(amended[0].amended, "t2");
  assert.throws(() => sh.amendEntries([{ step: "P3-9", judge: "stop", human: "pass", open: 1 }], { step: "P3-9", judge: "pass" }, "t"), /pass 일 수 없다/);
  assert.equal(sh.appendText('{"a":1}', { b: 2 }), '\n{"b":2}\n');
  assert.equal(sh.appendText('{"a":1}\n', { b: 2 }), '{"b":2}\n');
  assert.equal(sh.appendText("", { b: 2 }), '{"b":2}\n');
});

test("ops-run: 러너에 Claude 인증 비밀값이 없으면 기록 정리는 경고 후 성공, 그 밖의 역할은 실패한다", () => {
  const o = require("./ops-run.js");
  assert.equal(o.authMissing({ GITHUB_ACTIONS: "true" }), true);
  assert.equal(o.authMissing({ GITHUB_ACTIONS: "true", CLAUDE_CODE_OAUTH_TOKEN: "x" }), false);
  assert.equal(o.authMissing({ GITHUB_ACTIONS: "true", ANTHROPIC_API_KEY: "x" }), false);
  assert.equal(o.authMissing({}), false);
  assert.equal(o.authMissingResult("doc").code, 0);
  assert.match(o.authMissingResult("doc").line, /^::warning::/);
  assert.equal(o.authMissingResult("fix").code, 1);
});

test("배포 템플릿: 백업 건너뜀 사유, 배포 커밋 변수, 배포 러너에서 Node 다운로드 없음", () => {
  const fs = require("fs");
  const path = require("path");
  const { spawnSync } = require("child_process");
  const root = path.join(__dirname, "..", "..", "templates");
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "bk-"));
  for (const f of ["backup.sh", "lib.sh", "deploy.env", "platform.sh"]) fs.copyFileSync(path.join(root, "deploy", f), path.join(tmp, f));
  fs.appendFileSync(path.join(tmp, "deploy.env"), '\nBACKUP_SKIP_REASON="운영 DB 에 데이터 없음(ADR-014)"\n');
  const ok = spawnSync("bash", [path.join(tmp, "backup.sh"), "1.0.0"], { encoding: "utf-8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /backup:skipped\s*$/);
  fs.copyFileSync(path.join(root, "deploy", "deploy.env"), path.join(tmp, "deploy.env"));
  const fail = spawnSync("bash", [path.join(tmp, "backup.sh"), "1.0.0"], { encoding: "utf-8" });
  assert.notEqual(fail.status, 0, "사유가 없고 platform_backup 을 채우지 않았으면 실패한다");
  for (const f of ["deploy.sh", "rollback.sh"]) assert.match(fs.readFileSync(path.join(root, "deploy", f), "utf-8"), /export DEPLOY_COMMIT=/);
  assert.match(fs.readFileSync(path.join(root, "deploy", "runner", "Dockerfile"), "utf-8"), /COPY --from=node \/usr\/local\/bin\/node/);
  for (const f of fs.readdirSync(path.join(root, "workflows"))) {
    const lines = fs.readFileSync(path.join(root, "workflows", f), "utf-8").split("\n");
    let deployRunner = false;
    lines.forEach((l, i) => {
      if (/^  [A-Za-z0-9_-]+:\s*$/.test(l)) deployRunner = false;
      if (/runs-on: \$\{\{ vars\.DEPLOY_RUNNER/.test(l)) deployRunner = true;
      if (deployRunner && /actions\/setup-node@/.test(l)) assert.ok(lines.slice(i + 1, i + 3).some((x) => /if: vars\.DEPLOY_RUNNER == ''/.test(x)), `${f}:${i + 1} 배포 전용 러너에서 setup-node 를 실행하지 않는다`);
    });
  }
});

test("post-edit: 문체 검사는 이번에 수정한 줄만 본다", () => {
  const { changedLines } = require("../../hooks/post-edit.js");
  const text = "# 제목\n\n기존 줄은 담는다\n새 줄은 포함한다\n둘째 새 줄\n";
  assert.deepEqual([...changedLines(text, "Edit", { new_string: "새 줄은 포함한다\n둘째 새 줄" })], [4, 5]);
  assert.deepEqual([...changedLines(text, "MultiEdit", { edits: [{ new_string: "# 제목" }] })], [1]);
  assert.equal(changedLines(text, "Write", { content: text }), null);
});

test("배포 보안: 서명 확인한 다이제스트만 배포하고, 스테이징은 기본 브랜치의 배포 스크립트를 쓴다", () => {
  const fs = require("fs");
  const path = require("path");
  const { spawnSync } = require("child_process");
  const root = path.join(__dirname, "..", "..", "templates");
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "dg-"));
  const rec = path.join(tmp, "verified");
  fs.writeFileSync(rec, "ghcr.io/o/r:abc sha256:1111\n");
  const posix = (p) => p.split(path.sep).join("/");
  const sh = (body) => spawnSync("bash", ["-c", `. "${posix(path.join(root, "deploy", "platform.sh"))}"; ${body}`], { encoding: "utf-8", env: { ...process.env, VERIFIED_DIGESTS: posix(rec), GITHUB_REPOSITORY: "O/R" } });
  const ok = sh("image_digest abc");
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), "sha256:1111");
  assert.notEqual(sh("image_digest def").status, 0, "확인 기록이 없는 커밋은 실패한다");
  const vi = fs.readFileSync(path.join(root, "deploy", "verify-image.sh"), "utf-8");
  assert.match(vi, /oci:\/\/\$pinned/);
  assert.match(vi, /verified-digests/);
  const st = fs.readFileSync(path.join(root, "workflows", "deploy-staging.yml"), "utf-8");
  const deployJob = st.slice(st.indexOf("\n  deploy:"));
  assert.ok(!/ref: \$\{\{ inputs\.commit \}\}/.test(deployJob), "스테이징 배포 작업은 입력한 커밋을 체크아웃하지 않는다");
  assert.match(deployJob, /git branch -r --contains "\$COMMIT"/);
  assert.match(fs.readFileSync(path.join(root, "workflows", "staging-test.yml"), "utf-8"), /git branch -r --contains "\$COMMIT"/);
});

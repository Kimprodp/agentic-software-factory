// node --test .claude/scripts/factory/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const run = require("./run");
const route = require("./ops-route");
const opsRun = require("./ops-run");
const yaml = require("./yaml-lite");

const LOG = [
  { at: "2026-11-01T01:00:00Z", command: "/slice-start s1", milestone: "M1", cost_usd: 1.2 },
  { at: "2026-11-01T02:00:00Z", command: "/task-close", milestone: "M1", cost_usd: 3.5 },
  { at: "2026-11-02T02:00:00Z", command: "/task-close", milestone: "M1", cost_usd: 2.25 },
  { at: "2026-11-20T02:00:00Z", command: "/task-start", milestone: "M2", cost_usd: 0.8 },
  { at: "2026-11-21T02:00:00Z", command: "/slice-close", milestone: "M2", cost_usd: null },
  { at: "2026-10-01T00:00:00Z", command: "/task-start", cost_usd: 0.5 },
];

test("run cost: 기간과 마일스톤으로 총액, 비싼 커맨드, 비싼 실행을 집계한다", () => {
  const all = run.costSummary(LOG);
  assert.equal(all.total, 8.25);
  assert.equal(all.runs, 6);
  assert.equal(all.unknown, 1, "비용이 없는 줄");
  assert.deepEqual(all.byMilestone.map((g) => [g.milestone, g.total]), [["M1", 6.95], ["M2", 0.8], ["미기재", 0.5]]);
  assert.deepEqual(all.byCommand[0], { command: "/task-close", total: 5.75, runs: 2 });
  assert.equal(all.topRuns[0].cost_usd, 3.5);
  const m1 = run.costSummary(LOG, { milestone: "M1", top: 2 });
  assert.equal(m1.total, 6.95);
  assert.equal(m1.byCommand.length, 2);
  const nov = run.costSummary(LOG, { since: "2026-11-02", until: "2026-11-20" });
  assert.equal(nov.total, 3.05);
  const text = run.costText(m1);
  assert.match(text, /실행 비용: \$6\.95 \(커맨드 3회\)/);
  assert.match(text, /비싼 커맨드: \/task-close \$5\.75\(2회\)/);
});

test("run 비용 상한: 마일스톤마다 누적하고, 마일스톤이 없으면 이번 실행만, 상한이 없으면 보지 않는다", () => {
  assert.equal(run.budgetCheck({}, LOG, { milestone: "M1" }).over, false);
  assert.equal(run.budgetCheck({ run: { budget_usd: 0 } }, LOG, { milestone: "M1" }).over, false, "0 은 상한 없음");
  const over = run.budgetCheck({ run: { budget_usd: 6 } }, LOG, { milestone: "M1" });
  assert.deepEqual(over, { over: true, spent: 6.95, budget: 6, scope: "마일스톤 M1" });
  assert.equal(run.budgetCheck({ run: { budget_usd: 6 } }, LOG, { milestone: "M2" }).over, false);
  const noMs = run.budgetCheck({ run: { budget_usd: 1 } }, LOG, {}, "2026-11-20T00:00:00Z");
  assert.equal(noMs.spent, 0.8);
  assert.equal(noMs.scope, "이번 실행");
  assert.equal(yaml.parse(fs.readFileSync(path.join(__dirname, "..", "..", "templates", "factory-config.yaml"), "utf-8")).run.budget_usd, 0, "템플릿 기본은 상한 없음");
});

test("run 비용 상한: 상한에 이르면 커맨드를 부르지 않고 멈춘 이유를 진행 상태에 남긴다", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "budget-"));
  fs.mkdirSync(path.join(dir, ".factory"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".factory", "config.yaml"), "run:\n  budget_usd: 5\n");
  fs.writeFileSync(path.join(dir, ".factory", "run-log.jsonl"), LOG.map((l) => JSON.stringify(l)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, ".factory", "run-state.json"), JSON.stringify({ status: "ready", step: "P3-6", next: "/task-start", milestone: "M1", history: [] }));
  const r = spawnSync(process.execPath, [path.join(__dirname, "run.js")], { cwd: dir, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir, PATH: "" } });
  assert.match(r.stdout, /실행 비용 상한/);
  const st = JSON.parse(fs.readFileSync(path.join(dir, ".factory", "run-state.json"), "utf-8"));
  assert.equal(st.status, "stopped");
  assert.match(st.reason, /\$6\.95 \/ 상한 \$5\.00/);
  const cost = spawnSync(process.execPath, [path.join(__dirname, "run.js"), "cost", "--milestone", "M1", "--json"], { cwd: dir, encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(JSON.parse(cost.stdout).total, 6.95);
});

test("운영 러너 비용 상한: 이슈의 비용 댓글에서 누계를 읽고, 남은 금액을 세션 상한으로 넘긴다", () => {
  const bot = { login: "github-actions[bot]" };
  const comments = [
    { id: 1, user: { login: "someone" }, body: "<!-- factory:cost usd=99 runs=1 -->" },
    { id: 2, user: bot, body: route.costBody(1.5, 2) },
  ];
  assert.deepEqual(route.costLedger(comments), { id: 2, usd: 1.5, runs: 2 }, "팩토리 봇의 댓글만 읽는다");
  assert.deepEqual(route.costLedger([]), { id: null, usd: 0, runs: 0 });
  assert.deepEqual(route.budgetGate({}, { usd: 100 }), { budget: 0, over: false, left: null });
  assert.deepEqual(route.budgetGate({ ops: { budget_usd: 5 } }, { usd: 1.5 }), { budget: 5, over: false, left: 3.5 });
  assert.equal(route.budgetGate({ ops: { budget_usd: 5 } }, { usd: 5.2 }).over, true);
  assert.equal(route.sessionCost('{"total_cost_usd":0.42}'), 0.42);
  assert.equal(route.sessionCost("깨진 출력"), 0);
  assert.equal(opsRun.budgetLeft({ FACTORY_BUDGET_USD: "3.50" }), 3.5);
  assert.equal(opsRun.budgetLeft({ FACTORY_BUDGET_USD: "" }), 0);
  const args = run.sessionArgs({ allow: [], deny: [], sandbox: null, maxBudgetUsd: 3.5 });
  assert.deepEqual(args.slice(args.indexOf("--max-budget-usd"), args.indexOf("--max-budget-usd") + 2), ["--max-budget-usd", "3.5"]);
  assert.ok(!run.sessionArgs({ allow: [], deny: [], sandbox: null }).includes("--max-budget-usd"), "상한이 없으면 넘기지 않는다");
  const wf = fs.readFileSync(path.join(__dirname, "..", "..", "templates", "workflows", "issue-handle.yml"), "utf-8");
  assert.equal((wf.match(/FACTORY_BUDGET_USD: \$\{\{ needs\.dispatcher\.outputs\.budget_left \}\}/g) || []).length, 3, "읽기, 수정, 문서 세션");
});

test("마일스톤 보고서: 측정 절에 실행 비용을 두고 마일스톤 마감이 집계 명령으로 채운다", () => {
  const tpl = fs.readFileSync(path.join(__dirname, "..", "..", "templates", "milestone-report-template.md"), "utf-8");
  assert.match(tpl.slice(tpl.indexOf("## 측정")), /- 실행 비용:/);
  const close = fs.readFileSync(path.join(__dirname, "..", "..", "commands", "milestone-close.md"), "utf-8");
  assert.match(close, /run\.js cost --milestone M<번호>/);
});

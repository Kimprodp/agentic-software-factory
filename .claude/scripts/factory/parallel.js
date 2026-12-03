#!/usr/bin/env node
/**
 * parallel.js — 슬라이스 병렬 실행 조정자. /factory-run parallel 이 부른다
 *
 *   node .claude/scripts/factory/parallel.js <슬라이스> <슬라이스> [...]
 *
 * 사람이 고른, 서로 의존이 없는 슬라이스를 동시에 진행한다. .factory/config.yaml 의 run.parallel 이
 * 슬라이스 수 이상일 때만 돈다(기본 1, 끔).
 *
 * 하는 일
 *   1. 슬라이스마다 프로젝트 옆 <프로젝트>-wt/<슬라이스>/ 에 git worktree 를 만든다(브랜치 feat/<슬라이스>, 인프라 슬라이스는 infra/<슬라이스>)
 *      .draft/ 를 복사하고, 진행 상태를 그 슬라이스로 열어 둔다(다음 /slice-start)
 *   2. worktree 마다 실행기(run.js)를 띄운다. 환경 변수로 병렬 실행임을 알린다
 *      FACTORY_PARALLEL_MAIN(원래 작업 폴더), FACTORY_SLICE, FACTORY_SLOT(1부터)
 *   3. 슬라이스 마감(/slice-close)은 한 번에 하나만 돈다. 실행기는 마감 전에 차례를 기다리고,
 *      조정자가 기다리는 순서대로 차례를 준다(.factory/parallel/turn)
 *   4. 병렬일 때 슬라이스 마감은 merge 하지 않고 "병렬 merge 대기" 로 멈춘다. 조정자가 원래 작업 폴더에서
 *      merge 하고(원격과 gh 가 있으면 PR 의 CI 가 끝나기를 기다려 통과했을 때 gh pr merge, 없으면 git merge --no-ff)
 *      다음 슬라이스에 차례를 준다. CI 가 실패하면 그 슬라이스는 멈춘 것으로 보고 차례에서 뺀다
 *   5. 모두 merge 되면 원래 작업 폴더의 진행 상태를 이어 갈 수 있게 적고 worktree 를 지운다.
 *      지우기 전에 worktree 의 작업 기록(.draft/slices/<슬라이스>/)과 실행 기록(.factory/run-log.jsonl)을 원래 폴더로 옮긴다(둘 다 git 제외).
 *      다른 이유로 멈춘 슬라이스가 있으면 그 worktree 는 남기고 알린다. 멈춘 슬라이스는 마감 차례에서 빠진다
 *   worktree 에는 원래 폴더의 .claude/node_modules 를 연결해 둔다(git 제외라 worktree 에 없다)
 *
 * 규칙: 외부 의존성 없음. 조정자는 커맨드를 부르지 않는다. 판단과 작업은 각 실행기의 커맨드가 한다.
 */

const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const yaml = require("./yaml-lite");
const state = require("./state");

const MERGE_WAIT = "병렬 merge 대기";
const POLL_MS = 5000;

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf-8", shell: false });
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function worktreePath(dir, slice) {
  return path.join(path.dirname(dir), `${path.basename(dir)}-wt`, slice);
}

function parallelDir(dir) {
  return path.join(dir, ".factory", "parallel");
}

/** 마감 차례를 누구에게 줄지. merge 했거나 멈춘(failed) 슬라이스는 건너뛴다. 순수 함수라 시험한다 */
function nextTurn(order, waiting, merged, current, failed = new Map()) {
  if (current && !merged.has(current) && !failed.has(current)) return current;
  return order.find((s) => waiting.has(s) && !merged.has(s) && !failed.has(s)) || null;
}

/** worktree 에 원래 폴더의 .claude/node_modules 를 연결한다. 연결은 git 이 보지 않게 공용 exclude 에 적는다 */
function linkModules(dir, wt) {
  const src = path.join(dir, ".claude", "node_modules");
  const dst = path.join(wt, ".claude", "node_modules");
  if (!fs.existsSync(src) || fs.existsSync(dst)) return;
  fs.symlinkSync(src, dst, "junction");
  const common = sh("git", ["rev-parse", "--git-common-dir"], dir).out;
  if (!common) return;
  const exclude = path.join(path.resolve(dir, common), "info", "exclude");
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, "utf-8") : "";
  if (!/^\.claude\/node_modules$/m.test(cur)) fs.appendFileSync(exclude, `${cur && !cur.endsWith("\n") ? "\n" : ""}.claude/node_modules\n`);
}

/** worktree 를 지우기 전에 연결을 끊는다. 연결을 따라 원래 폴더의 패키지가 지워지지 않게 한다 */
function unlinkModules(wt) {
  const dst = path.join(wt, ".claude", "node_modules");
  try {
    if (fs.lstatSync(dst).isSymbolicLink()) fs.unlinkSync(dst);
  } catch {}
}

/** merge 한 슬라이스의 작업 기록과 실행 기록을 원래 폴더로 옮긴다(git 제외 파일이라 merge 로는 오지 않는다) */
function collectRecords(dir, w) {
  const from = path.join(w.dir, ".draft", "slices", w.slice);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, ".draft", "slices", w.slice), { recursive: true });
  for (const f of ["run-log.jsonl"]) {
    const src = path.join(w.dir, ".factory", f);
    if (!fs.existsSync(src)) continue;
    const text = fs.readFileSync(src, "utf-8");
    if (!text.trim()) continue;
    fs.mkdirSync(path.join(dir, ".factory"), { recursive: true });
    fs.appendFileSync(path.join(dir, ".factory", f), text.endsWith("\n") ? text : text + "\n");
  }
}

/** 실행기 쪽: 마감 차례를 기다린다. 차례를 받으면 true, 일시정지·멈춤이면 false */
async function waitTurn(mainDir, slice, ownDir, log = console.log) {
  const pdir = parallelDir(mainDir);
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, `${slice}.waiting`), new Date().toISOString());
  log(`(병렬) ${slice}: 슬라이스 마감 차례를 기다린다`);
  for (;;) {
    const turnFile = path.join(pdir, "turn");
    if (fs.existsSync(turnFile) && fs.readFileSync(turnFile, "utf-8").trim() === slice) return true;
    const st = state.read(ownDir);
    if (st && (st.status === "paused" || st.status === "stopped")) return false;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** 슬라이스 브랜치. milestones.md 의 슬라이스 종류로 feat/ 또는 infra/ */
function branchOf(dir, slice) {
  const pm = require("./pr-meta");
  let text = "";
  try { text = fs.readFileSync(path.join(dir, "docs", "progress", "milestones.md"), "utf-8"); } catch { /* 없으면 기능 슬라이스 */ }
  return pm.sliceBranch(slice, pm.sliceKind(text, slice));
}

function setup(dir, slices, config) {
  const max = Number((config.run && config.run.parallel) || 1);
  if (slices.length < 2) throw new Error("병렬로 돌릴 슬라이스를 둘 이상 적는다");
  if (max < slices.length) throw new Error(`run.parallel 이 ${max} 이다. 슬라이스 ${slices.length}개를 돌리려면 /factory-config 로 run.parallel 을 올린다`);
  const st = state.read(dir);
  if (!st || st.next !== "/slice-start" || st.status !== "ready") throw new Error("진행 상태가 다음 /slice-start, ready 일 때 시작한다(마일스톤 착수나 슬라이스 마무리 뒤)");
  if (sh("git", ["status", "--porcelain"], dir).out) throw new Error("작업 트리에 커밋하지 않은 변경이 있다");
  const base = sh("git", ["branch", "--show-current"], dir).out;
  if (!base || /^(feat|infra|slice)\//.test(base)) throw new Error(`base 브랜치에서 시작한다(지금 ${base || "알 수 없음"})`);

  fs.rmSync(parallelDir(dir), { recursive: true, force: true });
  fs.mkdirSync(parallelDir(dir), { recursive: true });
  const made = [];
  slices.forEach((slice, i) => {
    const wt = worktreePath(dir, slice);
    if (fs.existsSync(wt)) throw new Error(`worktree 자리가 이미 있다: ${wt}`);
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    const r = sh("git", ["worktree", "add", "-b", branchOf(dir, slice), wt, base], dir);
    if (r.code !== 0) throw new Error(`worktree 를 만들지 못했다(${slice}): ${r.err}`);
    const draft = path.join(dir, ".draft");
    if (fs.existsSync(draft)) fs.cpSync(draft, path.join(wt, ".draft"), { recursive: true });
    fs.mkdirSync(path.join(wt, ".factory"), { recursive: true });
    linkModules(dir, wt);
    state.write(state.update(st, { slice, task: "none", status: "ready", next: `/slice-start ${slice}` }, new Date().toISOString()), wt);
    made.push({ slice, dir: wt, slot: i + 1 });
  });
  state.write(state.update(st, { status: "paused", reason: `병렬 실행 중: ${slices.join(", ")}` }), dir);
  return { base, workers: made };
}

/** PR 검사 결과(gh pr checks --watch)의 판정. 검사가 하나도 없으면 CI 가 없는 것으로 본다. 순수 함수라 시험한다 */
function checksVerdict(r) {
  const text = `${r.out} ${r.err}`;
  if (r.code === 0) return { ok: true };
  if (/no checks reported/i.test(text)) return { ok: true, none: true };
  const tail = (r.err || r.out).split(/\r?\n/).slice(-5).join(" / ");
  return { ok: false, msg: `PR 의 CI 가 통과하지 않았다: ${tail}` };
}

function mergeSlice(dir, slice) {
  const hasRemote = !!sh("git", ["remote"], dir).out;
  if (hasRemote && sh("gh", ["--version"], dir).code === 0) {
    const checks = checksVerdict(sh("gh", ["pr", "checks", branchOf(dir, slice), "--watch"], dir));
    if (!checks.ok) return checks;
    const r = sh("gh", ["pr", "merge", branchOf(dir, slice), "--merge"], dir);
    if (r.code !== 0) return { ok: false, msg: r.err || r.out };
    sh("git", ["pull", "--ff-only"], dir);
    return { ok: true };
  }
  const r = sh("git", ["merge", "--no-ff", "--no-edit", branchOf(dir, slice)], dir);
  if (r.code !== 0) {
    sh("git", ["merge", "--abort"], dir);
    return { ok: false, msg: r.err || r.out };
  }
  return { ok: true };
}

function startRunner(dir, w) {
  const env = { ...process.env, FACTORY_PARALLEL_MAIN: dir, FACTORY_SLICE: w.slice, FACTORY_SLOT: String(w.slot), CLAUDE_PROJECT_DIR: w.dir, MSYS_NO_PATHCONV: "1" };
  const out = fs.openSync(path.join(parallelDir(dir), `${w.slice}.log`), "a");
  const child = spawn(process.execPath, [path.join(w.dir, ".claude", "scripts", "factory", "run.js")], { cwd: w.dir, env, stdio: ["ignore", out, out] });
  return new Promise((resolve) => child.on("close", (code) => resolve(code)));
}

/** 조정 한 번. 순서대로 차례를 주고, merge 대기인 슬라이스를 merge 한다 */
function tick(ctx) {
  const pdir = parallelDir(ctx.dir);
  const waiting = new Set(ctx.order.filter((s) => fs.existsSync(path.join(pdir, `${s}.waiting`))));
  for (const w of ctx.workers) {
    if (ctx.merged.has(w.slice) || ctx.failed.has(w.slice)) continue;
    const st = state.read(w.dir);
    if (!st || st.status !== "stopped") continue;
    if (String(st.reason || "").startsWith(MERGE_WAIT) && ctx.turn === w.slice) {
      const r = mergeSlice(ctx.dir, w.slice);
      if (!r.ok) {
        ctx.failed.set(w.slice, `merge 실패: ${r.msg}`);
        continue;
      }
      ctx.merged.add(w.slice);
      ctx.lastNext = st.next || ctx.lastNext;
      state.write(state.update(st, { status: "done", reason: "병렬: merge 됨" }), w.dir);
      ctx.log(`(병렬) ${w.slice}: merge 했다`);
    } else if (!String(st.reason || "").startsWith(MERGE_WAIT)) {
      ctx.failed.set(w.slice, st.reason || "멈춤");
    }
  }
  const turn = nextTurn(ctx.order, waiting, ctx.merged, ctx.turn, ctx.failed);
  if (turn !== ctx.turn) {
    ctx.turn = turn;
    if (turn) {
      fs.writeFileSync(path.join(pdir, "turn"), turn);
      ctx.log(`(병렬) 마감 차례: ${turn}`);
    }
  }
}

async function run(dir, slices, log = console.log) {
  const config = fs.existsSync(path.join(dir, ".factory", "config.yaml")) ? yaml.parse(fs.readFileSync(path.join(dir, ".factory", "config.yaml"), "utf-8")) : {};
  const { workers } = setup(dir, slices, config);
  const ctx = { dir, order: slices, workers, merged: new Set(), failed: new Map(), turn: null, lastNext: "/slice-start", log };
  const exits = workers.map((w) => startRunner(dir, w));
  let done = false;
  Promise.all(exits).then(() => (done = true));
  while (!done) {
    tick(ctx);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  tick(ctx);
  return finish(ctx);
}

function finish(ctx) {
  const { dir } = ctx;
  const main = state.read(dir);
  const left = ctx.workers.filter((w) => !ctx.merged.has(w.slice));
  for (const w of ctx.workers.filter((x) => ctx.merged.has(x.slice))) {
    collectRecords(dir, w);
    unlinkModules(w.dir);
    sh("git", ["worktree", "remove", "--force", w.dir], dir);
  }
  fs.rmSync(parallelDir(dir), { recursive: true, force: true });
  if (!left.length) {
    state.write(state.update(main, { step: "P3-10", slice: "none", task: "none", next: ctx.lastNext, status: "ready", resume: true }), dir);
    ctx.log(`(병렬) 모두 merge 했다. 다음 ${ctx.lastNext}`);
    return 0;
  }
  const why = left.map((w) => `${w.slice}(${ctx.failed.get(w.slice) || "끝나지 않음"}, ${w.dir})`).join("; ");
  state.write(state.update(main, { status: "stopped", reason: `병렬 실행에서 남은 슬라이스: ${why}` }), dir);
  ctx.log(`(병렬) 남은 슬라이스: ${why}`);
  return 1;
}

if (require.main === module) {
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  run(dir, process.argv.slice(2))
    .then((c) => process.exit(c))
    .catch((e) => {
      console.error(`parallel.js: ${e.message}`);
      process.exit(2);
    });
}

module.exports = { nextTurn, waitTurn, setup, tick, finish, mergeSlice, checksVerdict, worktreePath, collectRecords, MERGE_WAIT };

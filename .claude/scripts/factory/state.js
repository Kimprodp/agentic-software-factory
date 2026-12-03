#!/usr/bin/env node
/**
 * state.js — 팩토리 진행 상태(.factory/run-state.json)를 읽고 쓴다
 *
 * 커맨드는 이 파일을 손으로 고치지 않고 이 스크립트로 고친다. 형식이 늘 같게 남는다.
 *
 *   node .claude/scripts/factory/state.js show
 *   node .claude/scripts/factory/state.js set --step P3-7 --next /task-close --status running \
 *        [--milestone M1] [--slice <이름>] [--task "<작업>"] [--reason "<이유>"] [--level A2]
 *   node .claude/scripts/factory/state.js stop --reason "<사람이 정할 것>" [--step P3-16]
 *   node .claude/scripts/factory/state.js pause [--reason "<이유>"]
 *   node .claude/scripts/factory/state.js resume
 *
 * status
 *   ready    다음 커맨드를 부를 수 있다
 *   running  커맨드가 도는 중
 *   stopped  사람이 정할 것이 있어 멈췄다(reason 에 무엇을)
 *   paused   사람이 일시정지했다. resume 전에는 자동 진행을 다시 시작하지 않는다
 *   done     이번 실행 범위가 끝났다(예: 마일스톤 확정만 남음)
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");

const STATUSES = ["ready", "running", "stopped", "paused", "done"];
const HISTORY_MAX = 30;

function root() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function file(dir = root()) {
  return path.join(dir, ".factory", "run-state.json");
}

function read(dir = root()) {
  try {
    return JSON.parse(fs.readFileSync(file(dir), "utf-8"));
  } catch {
    return null;
  }
}

function write(state, dir = root()) {
  fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
  fs.writeFileSync(file(dir), JSON.stringify(state, null, 2) + "\n", "utf-8");
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      out[key] = val;
    }
  }
  return out;
}

/**
 * 커맨드 이름을 "/slice-start" 꼴로 맞춘다.
 * Windows 의 Git Bash 는 "/slice-start" 같은 인자를 "C:/Program Files/Git/slice-start" 로 바꿔 넘기므로 되돌린다.
 * 슬래시 없이 "slice-start" 로 넘겨도 된다.
 */
function normalizeCommand(v) {
  if (v === undefined || v === true || v === "none") return v;
  let s = String(v).trim().replace(/\\/g, "/");
  // 드라이브 문자로 시작하면 Git Bash 가 바꾼 경로다. 마지막 조각이 커맨드 이름이다
  if (/^[A-Za-z]:\//.test(s)) s = s.slice(s.lastIndexOf("/") + 1);
  if (!s.startsWith("/")) s = "/" + s;
  if (!/^\/[a-z][a-z0-9-]*(\s.*)?$/.test(s)) throw new Error(`next 는 커맨드 이름이다(예: /slice-start): ${v}`);
  return s;
}

function update(prev, patch, now = new Date().toISOString()) {
  const base = prev || { history: [] };
  if (patch.status && !STATUSES.includes(patch.status)) {
    throw new Error(`status 는 ${STATUSES.join(", ")} 가운데 하나다: ${patch.status}`);
  }
  if (patch.next !== undefined) patch = { ...patch, next: normalizeCommand(patch.next) };
  const next = { ...base };
  for (const k of ["milestone", "slice", "task", "level", "step", "next", "status", "reason"]) {
    if (patch[k] !== undefined) next[k] = patch[k] === "none" ? null : patch[k];
  }
  if (patch.status && patch.status !== "stopped" && patch.status !== "paused" && patch.reason === undefined) {
    next.reason = null;
  }
  // 일시정지 중에 끝난 커맨드가 ready·running 을 적어도 일시정지를 지킨다. 푸는 것은 resume 만 한다
  if (base.status === "paused" && (patch.status === "ready" || patch.status === "running") && !patch.resume) {
    next.status = "paused";
    next.reason = base.reason;
  }
  next.updated_at = now;
  const entry = { at: now, step: next.step || null, status: next.status || null, next: next.next || null };
  if (next.reason) entry.reason = next.reason;
  next.history = [...(base.history || []), entry].slice(-HISTORY_MAX);
  return next;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  const prev = read();

  switch (cmd) {
    case "show":
    case undefined:
      process.stdout.write(JSON.stringify(prev, null, 2) + "\n");
      return 0;
    case "set":
      write(update(prev, args));
      return 0;
    case "stop":
      if (!args.reason) throw new Error("stop 에는 --reason 이 필요하다");
      write(update(prev, { ...args, status: "stopped" }));
      return 0;
    case "pause":
      write(update(prev, { status: "paused", reason: args.reason || "사람 작업 중" }));
      return 0;
    case "resume":
      if (!prev || prev.status !== "paused") throw new Error("일시정지 상태가 아니다");
      write(update(prev, { status: "ready", reason: "none", resume: true }));
      return 0;
    default:
      throw new Error(`알 수 없는 명령: ${cmd}`);
  }
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`state.js: ${err.message}\n`);
    process.exit(2);
  }
}

module.exports = { read, write, update, file, STATUSES };

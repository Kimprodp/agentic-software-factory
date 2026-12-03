#!/usr/bin/env node
/**
 * shadow.js — 섀도 기록. A1 에서 사람이 판정하는 자리에 A2 판정 주체의 판정을 함께 남기고 일치율을 본다
 *
 *   node .claude/scripts/factory/shadow.js record --step P3-6 --judge pass|fix|stop --human pass|fix|stop \
 *        [--open <열린 장부 수>] [--blocking <차단 지적 수>] [--milestone M1] [--slice <이름>] [--task "<작업>"] [--note "<다른 이유>"]
 *   node .claude/scripts/factory/shadow.js amend --step P3-9 [--judge ...] [--human ...] [--note "<정정 이유>"]   그 단계의 마지막 기록을 정정
 *   node .claude/scripts/factory/shadow.js summary [--json]
 *   node .claude/scripts/factory/shadow.js ready --step P3-6
 *
 * 판정 값: pass 그대로 진행, fix 수정 후 재시도(앞 단계로 돌아감 포함), stop 사람에게 넘김
 * 판정 주체의 판정은 사실에서 정한다. 열린 장부(열림, 확인 못 함)나 차단 지적이 있으면 pass 가 될 수 없으므로,
 * --open 이나 --blocking 이 0 보다 크면 pass 기록을 거부한다. 사람이 「열린 채 merge」로 진행해도 판정 주체의 판정은 stop 이다
 * 기록: .factory/shadow.jsonl 에 한 줄씩. 저장소에 커밋한다
 *
 * A2 로 올릴 조건(ready)
 *   - 최근 RECENT 번의 기록이 있고 그중 MIN_AGREE 번 이상 일치한다
 *   - 모델에서 그 단계의 A2 판정(judge.A2)이 있다
 *   - 기계 검사(checks)나 진행 조건(condition)이 없고 에이전트 판정뿐이면 그 사실을 함께 알린다
 */

const fs = require("fs");
const path = require("path");
const factoryModel = require("./model");

const VERDICTS = ["pass", "fix", "stop"];
const RECENT = 10;
const MIN_AGREE = 9;
const FILE = path.join(".factory", "shadow.jsonl");

function projectRoot() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function readAll(dir) {
  const p = path.join(dir, FILE);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf-8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function makeEntry(args, at) {
  for (const k of ["step", "judge", "human"]) if (!args[k]) throw new Error(`--${k} 가 필요하다`);
  for (const k of ["judge", "human"]) {
    if (!VERDICTS.includes(args[k])) throw new Error(`--${k} 는 ${VERDICTS.join(", ")} 중 하나다(${args[k]})`);
  }
  const open = Number(args.open || 0);
  const blocking = Number(args.blocking || 0);
  if (args.judge === "pass" && (open > 0 || blocking > 0)) {
    throw new Error(`판정 주체의 판정은 pass 일 수 없다(열린 장부 ${open}, 차단 지적 ${blocking}). 원인 작업이 분명하면 fix, 그 밖에는 stop 으로 기록한다`);
  }
  const e = { at, step: args.step, judge: args.judge, human: args.human, agree: args.judge === args.human };
  if (args.open !== undefined) e.open = open;
  if (args.blocking !== undefined) e.blocking = blocking;
  for (const k of ["milestone", "slice", "task", "note"]) if (args[k]) e[k] = args[k];
  return e;
}

/** 그 단계의 마지막 기록을 정정한다. 정정 시각을 남긴다. 순수 함수 */
function amendEntries(entries, args, at) {
  const i = entries.map((e) => e.step).lastIndexOf(args.step);
  if (i < 0) throw new Error(`${args.step} 기록이 없다`);
  const e = { ...entries[i] };
  for (const k of ["judge", "human"]) {
    if (!args[k]) continue;
    if (!VERDICTS.includes(args[k])) throw new Error(`--${k} 는 ${VERDICTS.join(", ")} 중 하나다(${args[k]})`);
    e[k] = args[k];
  }
  if (e.judge === "pass" && ((e.open || 0) > 0 || (e.blocking || 0) > 0)) throw new Error("열린 장부나 차단 지적이 있는 기록의 판정 주체 판정은 pass 일 수 없다");
  e.agree = e.judge === e.human;
  e.amended = at;
  if (args.note) e.note = args.note;
  const out = entries.slice();
  out[i] = e;
  return out;
}

/** 기록 파일 내용 뒤에 붙일 문자열. 끝 줄바꿈이 빠진 파일이어도 새 기록이 같은 줄에 붙지 않게 한다. 순수 함수 */
function appendText(prev, e) {
  return (prev && !prev.endsWith("\n") ? "\n" : "") + JSON.stringify(e) + "\n";
}

/** 단계별 일치율. 최근 RECENT 번 기준과 전체 기준 */
function summarize(entries) {
  const by = {};
  for (const e of entries) (by[e.step] = by[e.step] || []).push(e);
  const out = {};
  for (const [step, list] of Object.entries(by)) {
    const recent = list.slice(-RECENT);
    out[step] = {
      total: list.length,
      agree: list.filter((e) => e.agree).length,
      recent: recent.length,
      recent_agree: recent.filter((e) => e.agree).length,
    };
  }
  return out;
}

/** 단계를 A2 로 올릴 근거가 갖춰졌는지 */
function readiness(entries, model, step) {
  const s = summarize(entries)[step] || { recent: 0, recent_agree: 0, total: 0, agree: 0 };
  const reasons = [];
  let ok = true;
  if (s.recent < RECENT) {
    ok = false;
    reasons.push(`섀도 기록이 ${s.recent}번이다. ${RECENT}번이 쌓여야 판단한다`);
  } else if (s.recent_agree < MIN_AGREE) {
    ok = false;
    reasons.push(`최근 ${RECENT}번 중 ${s.recent_agree}번 일치했다. ${MIN_AGREE}번 이상이어야 한다`);
  } else {
    reasons.push(`최근 ${RECENT}번 중 ${s.recent_agree}번 일치했다`);
  }
  const judge = model && model.steps && model.steps[step] && model.steps[step].judge;
  const l2 = judge && judge.A2;
  if (!model) {
    ok = false;
    reasons.push(`팩토리 모델(${factoryModel.MODEL_PATH})을 찾지 못했다`);
  } else if (!l2) {
    ok = false;
    reasons.push("팩토리 모델에 이 단계의 A2 판정이 없다");
  } else if (!(l2.checks && l2.checks.length) && !l2.condition) {
    reasons.push("기계 검사 없이 에이전트 판정뿐이다. 섀도 일치율이 유일한 근거다");
  }
  return { step, ok, ...s, reasons };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  const dir = projectRoot();
  if (cmd === "record") {
    const e = makeEntry(args, new Date().toISOString());
    const p = path.join(dir, FILE);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, appendText(fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : "", e));
    console.log(`섀도 기록: ${e.step} 판정 주체 ${e.judge}, 사람 ${e.human}${e.agree ? "" : " (불일치)"}`);
    return 0;
  }
  if (cmd === "amend") {
    if (!args.step) throw new Error("--step 이 필요하다");
    const all = amendEntries(readAll(dir), args, new Date().toISOString());
    fs.writeFileSync(path.join(dir, FILE), all.map((x) => JSON.stringify(x)).join("\n") + "\n");
    const e = all.filter((x) => x.step === args.step).pop();
    console.log(`섀도 기록 정정: ${e.step} 판정 주체 ${e.judge}, 사람 ${e.human}${e.agree ? "" : " (불일치)"}`);
    return 0;
  }
  if (cmd === "summary") {
    const sum = summarize(readAll(dir));
    if (args.json) {
      console.log(JSON.stringify(sum, null, 2));
      return 0;
    }
    const steps = Object.keys(sum).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!steps.length) {
      console.log("섀도 기록 없음");
      return 0;
    }
    console.log(`| 단계 | 최근 ${RECENT}번 중 일치 | 전체 일치 |`);
    console.log("|---|---|---|");
    for (const st of steps) {
      const s = sum[st];
      console.log(`| ${st} | ${s.recent_agree}/${s.recent} | ${s.agree}/${s.total} |`);
    }
    return 0;
  }
  if (cmd === "ready") {
    if (!args.step) throw new Error("--step 이 필요하다");
    const r = readiness(readAll(dir), factoryModel.load(dir), args.step);
    console.log(`${r.step}: ${r.ok ? "A2 로 올릴 근거가 있다" : "A2 로 올릴 근거가 모자란다"}`);
    r.reasons.forEach((x) => console.log(`- ${x}`));
    return r.ok ? 0 : 1;
  }
  console.error("사용법: shadow.js record|amend|summary|ready");
  return 2;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`shadow.js: ${e.message}`);
    process.exit(2);
  }
}

module.exports = { makeEntry, amendEntries, appendText, summarize, readiness, VERDICTS, RECENT, MIN_AGREE };

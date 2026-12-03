/**
 * model.js — 팩토리 모델(.claude/factory/model.yaml)을 읽고 묻는다
 *
 *   load(dir)                   모델을 읽는다. 없으면 null
 *   validate(model)             참조가 맞는지 본다. 문제 목록을 돌려준다
 *   allowedCommands(model, id)  단계 id 를 마친 뒤 부를 수 있는 커맨드
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const yaml = require("./yaml-lite");

const SPECIAL_TARGETS = ["stop", "back", "end"];
const MODEL_PATH = path.join(".claude", "factory", "model.yaml");

function load(dir) {
  const p = path.join(dir, MODEL_PATH);
  if (!fs.existsSync(p)) return null;
  return yaml.parse(fs.readFileSync(p, "utf-8"));
}

function processOf(stepId) {
  return stepId.split("-")[0];
}

/** 프로세스의 첫 단계 */
function firstStep(model, processId) {
  return Object.keys(model.steps || {}).find((id) => processOf(id) === processId) || null;
}

/** 전이 대상을 단계 ID 로 푼다. 단계가 아닌 대상(stop, back, end, 단계가 없는 프로세스)은 null */
function resolveTarget(model, to) {
  if ((model.steps || {})[to]) return to;
  if ((model.processes || {})[to]) return firstStep(model, to);
  return null;
}

function validate(model) {
  const problems = [];
  const steps = model.steps || {};
  const processes = model.processes || {};
  const agents = model.agents || {};
  const artifacts = model.artifacts || {};
  for (const [id, s] of Object.entries(steps)) {
    if (!/^P[1-6]-\d+[ab]?$/.test(id)) problems.push(`${id}: 단계 ID 형식이 아니다`);
    if (!processes[processOf(id)]) problems.push(`${id}: 프로세스 ${processOf(id)} 가 없다`);
    if (!s.name) problems.push(`${id}: name 이 없다`);
    if (s.by !== undefined) {
      if (s.by !== "workflow") problems.push(`${id}: by 는 workflow 다(${s.by})`);
      if (s.commands) problems.push(`${id}: by 가 있으면 commands 를 두지 않는다`);
    } else if (!Array.isArray(s.commands) || !s.commands.length) problems.push(`${id}: commands 가 없다`);
    if (s.decision && !["human", "by_level"].includes(s.decision)) problems.push(`${id}: decision 은 human 이나 by_level 이다`);
    if (s.with && !steps[s.with]) problems.push(`${id}: with 의 ${s.with} 가 없다`);
    for (const a of [...(s.reads || []), ...(s.writes || [])]) {
      if (!artifacts[a]) problems.push(`${id}: 산출물 ${a} 가 artifacts 에 없다`);
    }
    for (const [lv, j] of Object.entries(s.judge || {})) {
      if (!["all", "A2"].includes(lv)) problems.push(`${id}: judge 의 키는 all 이나 A2 다(${lv})`);
      for (const k of Object.keys(j || {})) {
        if (!["human", "agents", "checks", "condition"].includes(k)) problems.push(`${id}: judge 의 종류가 아니다(${k})`);
      }
      for (const a of (j && j.agents) || []) if (!agents[a]) problems.push(`${id}: 에이전트 ${a} 가 agents 에 없다`);
    }
    if (!Array.isArray(s.next) || !s.next.length) problems.push(`${id}: next 가 없다`);
    for (const n of s.next || []) {
      if (!n || !n.to) problems.push(`${id}: next 항목에 to 가 없다`);
      else if (!steps[n.to] && !processes[n.to] && !SPECIAL_TARGETS.includes(n.to)) problems.push(`${id}: 전이 대상 ${n.to} 가 없다`);
      if (n && s.next.length > 1 && !n.when) problems.push(`${id}: 갈래가 여럿인데 ${n.to} 로 가는 조건(when)이 없다`);
    }
  }
  // 단계 묶음을 정의한 프로세스는 단계와 산출물의 메타 정보를 갖춘다
  const META_STEP = ["definition", "question", "done"];
  const META_ARTIFACT = ["title", "definition", "purpose", "readers", "contents"];
  for (const [pid, p] of Object.entries(processes)) {
    if (!p || !p.groups) continue;
    for (const [g, gv] of Object.entries(p.groups)) {
      if (!gv || !gv.question || !gv.done) problems.push(`${pid}: 묶음 ${g} 에 question 과 done 이 필요하다`);
    }
    for (const [id, s] of Object.entries(steps)) {
      if (processOf(id) !== pid) continue;
      if (!p.groups[s.group]) problems.push(`${id}: 묶음 ${s.group} 이 ${pid} 의 groups 에 없다`);
      for (const k of META_STEP) if (typeof s[k] !== "string" || !s[k].trim()) problems.push(`${id}: ${k} 가 없다`);
      for (const a of s.writes || []) {
        const art = artifacts[a];
        if (!art || !art.template) continue;
        for (const k of META_ARTIFACT) if (typeof art[k] !== "string" || !art[k].trim()) problems.push(`산출물 ${a}: ${k} 가 없다(${id} 가 작성)`);
      }
    }
  }
  return [...new Set(problems)];
}

/**
 * 단계 id 를 마친 뒤 부를 수 있는 커맨드.
 * 그 단계의 커맨드와 다음 단계들의 커맨드다. 커맨드 하나가 여러 단계를 맡으면
 * (예: /slice-close 가 P3-8~P3-10) 같은 커맨드가 맡은 뒤 단계를 지나 그 다음까지 본다.
 */
function allowedCommands(model, id) {
  const steps = model.steps || {};
  const start = steps[id];
  if (!start) return null;
  const own = new Set(start.commands || []);
  const out = new Set(own);
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const cur = steps[queue.shift()];
    for (const n of cur.next || []) {
      const t = resolveTarget(model, n.to);
      if (!t || seen.has(t)) continue;
      seen.add(t);
      const cmds = steps[t].commands || [];
      cmds.forEach((c) => out.add(c));
      if (cmds.some((c) => own.has(c))) queue.push(t);
    }
  }
  return [...out];
}

module.exports = { load, validate, allowedCommands, resolveTarget, firstStep, SPECIAL_TARGETS, MODEL_PATH };

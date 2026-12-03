#!/usr/bin/env node
/**
 * tech-radar.js — 기술 레이더(.claude/factory/tech-radar.yaml) 조회와 검사
 *
 *   node .claude/scripts/factory/tech-radar.js list [--area <영역 앞부분>] [--ring Adopt|Trial|Assess|Hold]   항목 표
 *   node .claude/scripts/factory/tech-radar.js get <id>                       항목 하나의 전체 내용
 *   node .claude/scripts/factory/tech-radar.js stale [--today YYYY-MM-DD]     재확인 기한(recheck_by)이 지난 항목
 *   node .claude/scripts/factory/tech-radar.js check                          형식 검사(필수 칸, 배치 값, 대안 id, 날짜, 시각화 항목의 데모 주소)
 *   node .claude/scripts/factory/tech-radar.js touch <id> [--checked YYYY-MM-DD] [--months 6]
 *        재확인한 항목의 확인일과 재확인 기한을 갱신(기본: 오늘, 6개월)
 *
 * 레이더는 설계 P2-11 기술 스택 선정이 읽는다(tech-stack-decision 스킬). 항목 형식은 tech-radar.yaml 머리 주석을 따른다.
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const yaml = require("./yaml-lite");

const FILE = path.join(__dirname, "..", "..", "factory", "tech-radar.yaml");
const RINGS = ["Adopt", "Trial", "Assess", "Hold"];
const REQUIRED = ["name", "area", "ring", "use_when", "license", "ai_familiarity", "checked", "recheck_by"];

function load(file = FILE) {
  return yaml.parse(fs.readFileSync(file, "utf-8")) || {};
}

function items(radar) {
  return Object.entries(radar.items || {}).map(([id, v]) => ({ id, ...v }));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 형식 위반 목록. 순수 함수 */
function check(radar) {
  const out = [];
  const all = items(radar);
  const ids = new Set(all.map((i) => i.id));
  for (const i of all) {
    for (const k of REQUIRED) if (i[k] === undefined || i[k] === null) out.push(`${i.id}: ${k} 가 없다`);
    if (i.ring && !RINGS.includes(i.ring)) out.push(`${i.id}: ring 은 ${RINGS.join(", ")} 중 하나다(${i.ring})`);
    for (const a of [].concat(i.alternatives || [])) if (!ids.has(a)) out.push(`${i.id}: 대안 ${a} 가 레이더에 없다`);
    for (const k of ["checked", "recheck_by"]) if (i[k] && !DATE.test(String(i[k]))) out.push(`${i.id}: ${k} 는 YYYY-MM-DD 형식이다(${i[k]})`);
    if (DATE.test(String(i.checked)) && DATE.test(String(i.recheck_by)) && String(i.recheck_by) <= String(i.checked)) out.push(`${i.id}: recheck_by 는 checked 보다 뒤여야 한다`);
    const af = i.ai_familiarity || {};
    if (i.ai_familiarity && !af.grade) out.push(`${i.id}: ai_familiarity.grade 가 없다`);
    if (String(i.area || "").startsWith("시각화/")) {
      if (!/^https:\/\//.test(i.demo || "")) out.push(`${i.id}: 시각화 항목은 demo(공식 데모 주소)가 있어야 한다`);
      if (!i.design_decides) out.push(`${i.id}: 시각화 항목은 design_decides(디자인이 정할 것)가 있어야 한다`);
    }
  }
  return out;
}

/** 재확인 기한이 지난 항목. 순수 함수 */
function stale(radar, today) {
  return items(radar).filter((i) => DATE.test(String(i.recheck_by)) && String(i.recheck_by) < today);
}

function addMonths(date, months) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** 항목 블록의 checked, recheck_by 줄을 바꾼 텍스트. 순수 함수 */
function touchText(text, id, checked, months = 6) {
  const lines = String(text).split("\n");
  const start = lines.findIndex((l) => l === `  ${id}:`);
  if (start < 0) throw new Error(`${id} 항목이 없다`);
  let end = start + 1;
  while (end < lines.length && (lines[end].startsWith("    ") || !lines[end].trim())) end++;
  for (let k = start + 1; k < end; k++) {
    if (/^ {4}checked:/.test(lines[k])) lines[k] = `    checked: ${checked}`;
    if (/^ {4}recheck_by:/.test(lines[k])) lines[k] = `    recheck_by: ${addMonths(checked, months)}`;
  }
  return lines.join("\n");
}

function opt(argv, k) {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const radar = load();
  if (cmd === "list") {
    const area = opt(rest, "--area");
    const ring = opt(rest, "--ring");
    const rows = items(radar).filter((i) => (!area || String(i.area).startsWith(area)) && (!ring || i.ring === ring));
    console.log(`기술 레이더 ${radar.version} — ${rows.length}개`);
    for (const i of rows) console.log(`${i.ring.padEnd(6)} ${String(i.area).padEnd(12)} ${i.id.padEnd(24)} ${i.name} · AI 친숙도 ${(i.ai_familiarity || {}).grade || "-"} · 확인 ${i.checked}`);
    return 0;
  }
  if (cmd === "get") {
    const i = (radar.items || {})[rest[0]];
    if (!i) { console.error(`${rest[0]} 항목이 없다`); return 1; }
    console.log(JSON.stringify({ id: rest[0], ...i }, null, 2));
    return 0;
  }
  if (cmd === "stale") {
    const today = opt(rest, "--today") || new Date().toISOString().slice(0, 10);
    const s = stale(radar, today);
    s.forEach((i) => console.log(`${i.id}\t재확인 기한 ${i.recheck_by}\t${i.name}`));
    if (!s.length) console.log("재확인 기한이 지난 항목 없음");
    return 0;
  }
  if (cmd === "check") {
    const v = check(radar);
    v.forEach((x) => console.log(x));
    console.log(v.length ? `레이더 형식 위반 ${v.length}건` : `레이더 형식 정상(${items(radar).length}개)`);
    return v.length ? 1 : 0;
  }
  if (cmd === "touch") {
    const checked = opt(rest, "--checked") || new Date().toISOString().slice(0, 10);
    const months = Number(opt(rest, "--months") || 6);
    fs.writeFileSync(FILE, touchText(fs.readFileSync(FILE, "utf-8"), rest[0], checked, months));
    console.log(`${rest[0]}: 확인일 ${checked}, 재확인 기한 ${addMonths(checked, months)}`);
    return 0;
  }
  console.error("사용법: tech-radar.js list | get | stale | check | touch (머리 주석 참조)");
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { load, items, check, stale, touchText, addMonths, RINGS, FILE };

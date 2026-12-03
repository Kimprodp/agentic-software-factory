#!/usr/bin/env node
/**
 * check-model.js — 팩토리 모델과 문서가 맞는지 본다
 *
 *   node .claude/scripts/factory/check-model.js [팩토리 루트]
 *
 * 보는 것
 *   - 모델 안의 참조(산출물, 에이전트, 전이 대상)
 *   - 모델의 커맨드마다 .claude/commands/<이름>.md 가 있다
 *   - 이름 규칙(naming-convention.md 4절)의 단계 목록이 모델의 단계, 이름, (사람)/(수준별) 표시와 같다
 *   - 문서에 쓴 위치 코드가 모델에 있고, 코드 뒤에 이름을 붙였으면 모델의 이름과 같다
 *
 * 문제가 있으면 목록을 보이고 1 로 끝난다.
 */

const fs = require("fs");
const path = require("path");
const factoryModel = require("./model");

const CODE_RE = /P[1-6]-\d+[ab]?(?![\w-])/g;
const HANGUL_RE = /[가-힣]/;
const PARTICLES = ["에서", "부터", "까지", "으로", "뒤에", "에서는"];
const DOC_DIRS = [".claude/commands", ".claude/skills", ".claude/agents", ".claude/templates", "docs"];
const DOC_FILES = ["README.md", "CLAUDE.md"];

function listDocs(root) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = path.posix.join(rel, e.name);
      if (e.isDirectory()) walk(r);
      else if (/\.(md|yaml|template)$/.test(e.name)) out.push(r);
    }
  };
  DOC_DIRS.forEach(walk);
  DOC_FILES.filter((f) => fs.existsSync(path.join(root, f))).forEach((f) => out.push(f));
  return out;
}

/** naming-convention.md 4절의 단계 목록을 읽는다: { id: { name, mark } } */
function namingSteps(text) {
  const sec = text.split(/^## /m).find((s) => s.startsWith("4."));
  if (!sec) return null;
  const out = {};
  const re = /(P[1-6]-\d+[ab]?) ([^·/\n[\]⇄]+)/g;
  for (const block of sec.match(/```[\s\S]*?```/g) || []) {
    let m;
    while ((m = re.exec(block))) {
      const raw = m[2].trim();
      const mark = /\((사람|수준별)\)\s*$/.exec(raw);
      out[m[1]] = { name: raw.replace(/\s*\((사람|수준별)\)\s*$/, ""), mark: mark ? mark[1] : null };
    }
  }
  return out;
}

function check(root) {
  const problems = [];
  const model = factoryModel.load(root);
  if (!model) return [`${factoryModel.MODEL_PATH} 가 없다`];
  problems.push(...factoryModel.validate(model));
  const steps = model.steps || {};

  const commands = new Set();
  for (const s of Object.values(steps)) (s.commands || []).forEach((c) => commands.add(c));
  for (const p of Object.values(model.processes || {})) (p.commands || []).forEach((c) => commands.add(c));
  for (const c of commands) {
    if (!fs.existsSync(path.join(root, ".claude", "commands", `${c.slice(1)}.md`))) problems.push(`커맨드 ${c} 의 문서가 없다`);
  }

  // 판정 에이전트를 그 단계의 커맨드가 부르는지(@이름 이나 subagent_type: "이름")
  for (const [id, s] of Object.entries(steps)) {
    const docs = (s.commands || [])
      .map((c) => path.join(root, ".claude", "commands", `${c.slice(1)}.md`))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, "utf-8"))
      .join("\n");
    for (const j of Object.values(s.judge || {})) {
      for (const a of (j && j.agents) || []) {
        if (!docs.includes(`@${a}`) && !docs.includes(`"${a}"`)) problems.push(`${id}: 판정 에이전트 ${a} 를 커맨드(${(s.commands || []).join(", ")})가 부르지 않는다`);
      }
    }
  }

  const namingPath =path.join(root, ".claude", "templates", "naming-convention.md");
  if (fs.existsSync(namingPath)) {
    const listed = namingSteps(fs.readFileSync(namingPath, "utf-8")) || {};
    for (const [id, s] of Object.entries(steps)) {
      const n = listed[id];
      if (!n) { problems.push(`naming-convention.md 4절에 ${id} ${s.name} 이 없다`); continue; }
      if (n.name !== s.name) problems.push(`naming-convention.md 4절의 ${id} 이름이 다르다: "${n.name}" ↔ 모델 "${s.name}"`);
      const want = s.decision === "human" ? "사람" : s.decision === "by_level" ? "수준별" : null;
      if (n.mark !== want) problems.push(`naming-convention.md 4절의 ${id} 표시가 다르다: ${n.mark || "없음"} ↔ 모델 ${want || "없음"}`);
    }
    for (const id of Object.keys(listed)) if (!steps[id]) problems.push(`naming-convention.md 4절의 ${id} 가 모델에 없다`);
  }

  for (const rel of listDocs(root)) {
    const lines = fs.readFileSync(path.join(root, rel), "utf-8").split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const m of line.matchAll(CODE_RE)) {
        const id = m[0];
        const where = `${rel}:${i + 1}`;
        if (!steps[id]) { problems.push(`${where}: ${id} 가 모델에 없다`); continue; }
        // 코드 뒤 첫 낱말이 조사("P2-3 에서")면 넘어가고, 이름이면 모델 이름의 첫 낱말과 대조한다
        const after = line.slice(m.index + id.length).replace(/^ +/, "");
        const word = (after.match(/^[가-힣A-Za-z0-9]+/) || [""])[0];
        if (!HANGUL_RE.test(word[0] || "") || word.length <= 2 || PARTICLES.includes(word)) continue;
        const head = steps[id].name.split(" ")[0];
        if (!word.startsWith(head) && !head.startsWith(word)) {
          problems.push(`${where}: ${id} 뒤의 이름이 모델의 "${steps[id].name}" 과 다르다: "${after.slice(0, 20)}"`);
        }
      }
    });
  }
  return problems;
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || process.cwd());
  const problems = check(root);
  if (problems.length) {
    console.log(`팩토리 모델과 맞지 않는 곳 ${problems.length}건`);
    problems.forEach((p) => console.log(`- ${p}`));
    process.exit(1);
  }
  console.log("팩토리 모델과 문서가 맞다");
}

module.exports = { check, namingSteps };

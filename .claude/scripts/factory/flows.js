#!/usr/bin/env node
/**
 * flows.js — 팩토리 모델로 프로세스마다 흐름도(Mermaid)를 만든다
 *
 *   node .claude/scripts/factory/flows.js [--out docs/flows] [--check]
 *
 * 단계가 있는 프로세스마다 <out>/<프로세스 ID>.md 를 쓴다.
 * --check 는 쓰지 않고, 지금 파일이 모델과 같은지만 본다. 다르면 1 로 끝난다.
 */

const fs = require("fs");
const path = require("path");
const factoryModel = require("./model");

const nodeId = (id) => id.replace(/-/g, "_");
const label = (s) => String(s).replace(/"/g, "#quot;");

function stepLabel(id, s) {
  const mark = s.decision === "human" ? " (사람)" : s.decision === "by_level" ? " (수준별)" : "";
  const by = s.by === "workflow" ? " · 배포 워크플로" : "";
  return `${id} ${s.name}${mark}${by}`;
}

function flow(model, processId) {
  const steps = Object.entries(model.steps || {}).filter(([id]) => id.split("-")[0] === processId);
  if (!steps.length) return null;
  const proc = model.processes[processId];
  const lines = ["flowchart TD"];
  const extra = new Map();
  const edges = [];

  const groups = [];
  for (const [id, s] of steps) {
    let g = groups.find((x) => x.name === s.group);
    if (!g) groups.push((g = { name: s.group, ids: [] }));
    g.ids.push(id);
  }
  groups.forEach((g, i) => {
    lines.push(`  subgraph G${i}["${label(g.name || processId)}"]`);
    for (const id of g.ids) {
      const s = model.steps[id];
      const text = label(stepLabel(id, s));
      lines.push(s.decision ? `    ${nodeId(id)}{"${text}"}` : `    ${nodeId(id)}["${text}"]`);
    }
    lines.push("  end");
  });

  const done = new Set();
  for (const [id, s] of steps) {
    if (s.with && !done.has(`${s.with}|${id}`)) {
      edges.push(`  ${nodeId(id)} <-. 번갈아 .-> ${nodeId(s.with)}`);
      done.add(`${id}|${s.with}`);
    }
    for (const n of s.next || []) {
      let target;
      if (model.steps[n.to] && n.to.split("-")[0] === processId) target = nodeId(n.to);
      else if (model.steps[n.to]) {
        target = `X_${nodeId(n.to)}`;
        extra.set(target, `  ${target}(["${label(stepLabel(n.to, model.steps[n.to]))}"])`);
      } else if (model.processes[n.to]) {
        target = `X_${n.to}`;
        extra.set(target, `  ${target}(["${n.to} ${label(model.processes[n.to].name)} 프로세스"])`);
      } else {
        target = `${n.to.toUpperCase()}_${nodeId(id)}`;
        const text = { stop: "멈추고 사람에게", back: "지정된 단계로", end: "마침" }[n.to];
        extra.set(target, `  ${target}(["${text}"])`);
      }
      edges.push(n.when ? `  ${nodeId(id)} -- "${label(n.when)}" --> ${target}` : `  ${nodeId(id)} --> ${target}`);
    }
  }
  lines.push(...extra.values(), ...edges);

  return [
    `# ${processId} ${proc.name} 프로세스 흐름`,
    "",
    `> \`.claude/factory/model.yaml\` 에서 생성한 문서다. 직접 수정하지 않으며, 모델을 수정한 뒤 \`node .claude/scripts/factory/flows.js\` 로 다시 생성한다.`,
    "> 마름모는 다음 단계가 둘 이상으로 나뉘는 판정 단계를 나타낸다. 「(사람)」 단계는 사람이 판정하고, 「(수준별)」 단계는 자율 수준에 따라 사람이나 판정 주체가 판정한다.",
    "",
    "```mermaid",
    ...lines,
    "```",
    "",
  ].join("\n");
}

function render(model) {
  const out = {};
  for (const pid of Object.keys(model.processes || {})) {
    const md = flow(model, pid);
    if (md) out[`${pid}.md`] = md;
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const outIdx = argv.indexOf("--out");
  const outDir = path.resolve(root, outIdx >= 0 ? argv[outIdx + 1] : path.join("docs", "flows"));
  const model = factoryModel.load(root);
  if (!model) {
    console.error(`${factoryModel.MODEL_PATH} 가 없다`);
    process.exit(2);
  }
  const files = render(model);
  if (argv.includes("--check")) {
    const stale = Object.entries(files).filter(([f, md]) => {
      const p = path.join(outDir, f);
      return !fs.existsSync(p) || fs.readFileSync(p, "utf-8").replace(/\r\n/g, "\n") !== md;
    });
    if (stale.length) {
      console.log(`모델과 다른 흐름도: ${stale.map(([f]) => f).join(", ")}. flows.js 로 다시 생성한다`);
      process.exit(1);
    }
    console.log("흐름도가 모델과 같다");
  } else {
    fs.mkdirSync(outDir, { recursive: true });
    for (const [f, md] of Object.entries(files)) fs.writeFileSync(path.join(outDir, f), md);
    console.log(`흐름도 ${Object.keys(files).length}개: ${Object.keys(files).join(", ")}`);
  }
}

module.exports = { render, flow };

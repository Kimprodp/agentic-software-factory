#!/usr/bin/env node
/**
 * ops-daily.js — 일일 리포트. 사람을 기다리는 것과 지난 하루 동안 바뀐 것을 모아 일일-리포트 채널에 보낸다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/factory/ops-daily.js [--hours 24] [--dry-run]
 *
 * 순서: 기다리는 일(승인 대기, 사람 판단 필요, 정보 필요, 장애 대응 중, 중복 의심인 이슈와 판정을 기다리는 PR, 출시 판정을 기다리는 릴리스 PR),
 * 출시를 기다리는 수정 수, 실패한 워크플로, 어제 진행(merge 된 PR, 새 이슈, 닫힌 이슈). 알릴 것이 없는 날은 보내지 않는다.
 * 자율 수준이 A2 이상이면 에이전트가 merge 한 변경을 사람이 이 리포트로 검토한다.
 *
 * 보내는 곳: messenger.js 의 일일-리포트 채널(메신저 설정이 없으면 FACTORY_WEBHOOK_URL). --dry-run 이면 보내지 않고 찍기만 한다.
 *
 * 규칙: 외부 의존성 없음.
 */

const { spawnSync } = require("child_process");

const WAITING = ["상태: 승인 대기", "상태: 사람 판단 필요", "상태: 정보 필요", "상태: 장애 대응 중", "상태: 중복 의심"];
const MAX_ITEMS = 10;

const names = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l.name));
const line = (x) => `#${x.number} ${String(x.title || "").slice(0, 80)}`;
const byAgent = (p) => (p.mergedBy && /\[bot\]$/.test(p.mergedBy)) || /버그 수정 에이전트가 merge 함/.test(p.body || "");

function items(prefix, list, fmt = line) {
  if (!list || !list.length) return [];
  const shown = list.slice(0, MAX_ITEMS).map((x) => `${prefix}: ${fmt(x)}`);
  if (list.length > MAX_ITEMS) shown.push(`${prefix}: 그 밖에 ${list.length - MAX_ITEMS}건`);
  return shown;
}

/** 모은 것을 일일 리포트(messenger.js 의 이벤트) 하나로 만든다. 알릴 것이 없으면 null. 순수 함수라 시험한다 */
function summarize({ date, merged = [], opened = [], closed = [], waiting = [], releasePrs = [], failedRuns = [], releaseWaiting = 0 }) {
  const agentMerged = merged.filter(byAgent);
  const bullets = [
    ...items("기다리는 일", waiting, (x) => `${line(x)} (${names(x.labels).filter((l) => WAITING.includes(l)).map((l) => l.replace("상태: ", "")).join(", ")})`),
    ...items("출시 판정", releasePrs),
    releaseWaiting ? `출시를 기다리는 수정: ${releaseWaiting}건` : "",
    ...items("실패한 워크플로", failedRuns, (r) => `${r.name || r.workflowName || "실행"} ${r.url || ""}`.trim()),
    ...items("에이전트가 merge", agentMerged),
    merged.length || opened.length || closed.length ? `어제 진행: merge ${merged.length}건, 새 이슈 ${opened.length}건, 닫힌 이슈 ${closed.length}건` : "",
    ...items("새 이슈", opened, (x) => `${line(x)} ${names(x.labels).filter((l) => /^(종류|심각도): /.test(l)).map((l) => l.replace(/^(종류|심각도): /, "")).join(", ")}`.trim()),
  ].filter(Boolean);
  if (!bullets.length) return null;
  const asks = [
    waiting.length + releasePrs.length ? `사람을 기다리는 일이 ${waiting.length + releasePrs.length}건 있습니다` : "",
    agentMerged.length ? `에이전트가 merge 한 변경 ${agentMerged.length}건을 검토해 주세요` : "",
    failedRuns.length ? `실패한 워크플로가 ${failedRuns.length}건 있습니다` : "",
  ].filter(Boolean);
  return {
    level: "report",
    channel: "daily",
    agent: "일일 리포트",
    type: "일일 리포트",
    summary: date,
    titleOverride: `${date} 일일 리포트`,
    situation: asks.length ? `${asks.join(". ")}.` : "어제 진행 내용입니다. 사람이 할 일은 없습니다.",
    bullets,
  };
}

function ghJson(args) {
  const r = spawnSync("gh", args, { encoding: "utf-8", timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} 실패: ${(r.stderr || "").trim()}`);
  return JSON.parse(r.stdout || "[]");
}

function collect(hours) {
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString().slice(0, 19) + "Z";
  const merged = ghJson(["pr", "list", "--state", "merged", "--search", `merged:>=${since}`, "--json", "number,title,mergedBy,body", "--limit", "100"])
    .map((p) => ({ ...p, mergedBy: p.mergedBy && p.mergedBy.login }));
  const opened = ghJson(["issue", "list", "--state", "all", "--search", `created:>=${since}`, "--json", "number,title,labels", "--limit", "100"]);
  const closed = ghJson(["issue", "list", "--state", "closed", "--search", `closed:>=${since}`, "--json", "number,title", "--limit", "100"]);
  const seen = new Set();
  const waiting = [];
  for (const label of WAITING) {
    for (const x of ghJson(["issue", "list", "--state", "open", "--label", label, "--json", "number,title,labels", "--limit", "100"])) {
      if (!seen.has(x.number)) {
        seen.add(x.number);
        waiting.push(x);
      }
    }
  }
  for (const x of ghJson(["pr", "list", "--state", "open", "--label", "상태: 승인 대기", "--json", "number,title,labels", "--limit", "100"])) {
    waiting.push({ ...x, title: `(PR) ${x.title}` });
  }
  const releasePrs = ghJson(["pr", "list", "--state", "open", "--json", "number,title,headRefName", "--limit", "100"]).filter((p) => /^release\/v/.test(p.headRefName));
  const failedRuns = ghJson(["run", "list", "--status", "failure", "--created", `>=${since}`, "--json", "name,workflowName,url", "--limit", "50"]);
  const releaseWaiting = ghJson(["issue", "list", "--state", "open", "--label", "상태: 출시 대기", "--json", "number", "--limit", "200"]).length;
  return { merged, opened, closed, waiting, releasePrs, failedRuns, releaseWaiting };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--hours");
  const hours = i >= 0 ? Number(argv[i + 1]) : 24;
  const dry = argv.includes("--dry-run");
  (async () => {
    const messenger = require("./messenger");
    const date = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const ev = summarize({ date, ...collect(hours) });
    if (!ev) {
      console.log("알릴 것이 없다");
      return 0;
    }
    if (dry) {
      console.log(messenger.formatAlert(ev, ""));
      return 0;
    }
    await messenger.deliver(ev);
    return 0;
  })().then((c) => process.exit(c)).catch((e) => {
    console.error(`ops-daily.js: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { summarize, WAITING };

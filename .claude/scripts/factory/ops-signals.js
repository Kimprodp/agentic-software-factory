#!/usr/bin/env node
/**
 * ops-signals.js — 운영 중 개선 진단(P6-2)에 쓸 신호를 GitHub 에서 모아 집계한다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/factory/ops-signals.js [--since YYYY-MM-DD | --days 31] [--issue <장애 이슈 번호>] [--out .factory/ops-out/signals.json]
 *
 * 기간: --since 를 주면 그날부터, --days 를 주면 그 일수만큼. 둘 다 없으면 개선 백로그(.factory/improvement-backlog.md)의
 * 「마지막 운영 진단: YYYY-MM-DD」 다음 날부터 본다. 그 줄도 없으면 최근 31일이다. 늦게 돌거나 다시 돌려도 기간이 겹치거나 비지 않는다.
 *
 * 운영 러너는 매번 새로 켜지므로 운영 중 신호는 노트북의 기록이 아니라 GitHub 에 남는다. 그것을 모은다.
 *   - 이슈: 종류와 심각도별 건수, 장애 건수
 *   - 사람이 고친 분류: 봇이 붙인 유형, 심각도 라벨을 사람이 바꾼 것
 *   - 사람 판단 필요로 멈춘 이슈
 *   - 실패한 워크플로 실행(워크플로별)
 *   - 출시: merge 된 릴리스 PR, 핫픽스 수정 PR, 롤백 실행. 변경 실패율 = (롤백 + 핫픽스) / 릴리스
 *   - 열린 개선 이슈(유형 라벨 「💡 개선」). 기간과 관계없이 지금 열려 있는 것
 * 이슈의 종류는 labels.json 유형 라벨의 kind 로 정한다(labels.js kindOf). 옛 「종류: <값>」 라벨이 붙은 이슈도 같은 종류로 센다.
 *   - 팩토리 밖에서 만든 PR: merge 된 PR 가운데 사람이 팩토리 커맨드 없이 만든 것(작성자가 봇이 아니고 브랜치가 팩토리 브랜치가 아님)의 비율
 *   - 출시 뒤 찾은 보안 결함: 원인 분석이 봇 댓글에 남긴 표시 <!-- factory:cause security=yes pr=#<번호> --> 로 결함을 들인 PR 을 찾고,
 *     그 PR 이 팩토리 밖에서 만든 것인지 센다
 *   위 둘이 기준(.factory/config.yaml 의 security.review_suggest_*)을 넘으면 suggestions.aiSecurityReview.met 이 true 다.
 *   개선 진단은 그때 「AI 보안 리뷰 액션(security-review.yml) 켜기」 개선안을 낸다
 * --issue 를 주면 그 장애 이슈와 같은 기간에 생긴 이슈만 본다(SEV1 장애 사후 보고 직후의 진단).
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const labelsLib = require("./labels");

const BOT = process.env.FACTORY_BOT_LOGIN || "github-actions[bot]";
const isBot = (login) => login === BOT || /\[bot\]$/.test(String(login || ""));
const names = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l.name));
// 라벨의 묶음. 유형 라벨(옛 종류 라벨 포함)은 「유형」
const group = (label) => (labelsLib.kindOf([label]) ? "유형" : String(label).split(": ")[0]);

// 팩토리 커맨드가 만드는 브랜치. 슬라이스, 수정, 릴리스, 핫픽스, 패치, 운영 기록, 착수 문서
const { FACTORY_BRANCH } = require("./pr-meta");
// AI 보안 리뷰 켜기를 제안하는 기본 기준. .factory/config.yaml 의 security.review_suggest_ratio, _min_prs, _security_defects 로 바꾼다
const REVIEW_SUGGEST = { ratio: 0.2, minPrs: 5, securityDefects: 1 };

/** 팩토리 커맨드나 봇이 만든 PR 인가. 순수 함수 */
function isFactoryPr(pr) {
  const author = (pr && pr.author) || {};
  return isBot(author.login) || author.is_bot === true || FACTORY_BRANCH.test(String((pr && pr.headRefName) || ""));
}

/** 원인 분석 댓글의 표시에서 보안 결함 여부와 결함을 들인 PR 번호를 읽는다. 표시가 없으면 null */
function parseCauseMarker(body) {
  const m = /<!--\s*factory:cause\b([^>]*)-->/.exec(String(body || ""));
  if (!m) return null;
  const attrs = {};
  for (const a of m[1].matchAll(/(\w+)=(\S+)/g)) attrs[a[1]] = a[2];
  const pr = Number(String(attrs.pr || "").replace("#", ""));
  return { security: attrs.security === "yes", pr: Number.isInteger(pr) && pr > 0 ? pr : null };
}

/** AI 보안 리뷰 켜기를 제안할지. 순수 함수 */
function suggestAiReview({ total, outside, outsideSecurity }, t = REVIEW_SUGGEST) {
  const ratio = total ? outside / total : 0;
  const reasons = [];
  if (total >= t.minPrs && ratio >= t.ratio) reasons.push(`팩토리 밖에서 만든 PR ${outside}/${total}(${Math.round(ratio * 100)}%)이 기준 ${Math.round(t.ratio * 100)}% 이상`);
  if (outsideSecurity >= t.securityDefects) reasons.push(`출시 뒤 찾은 보안 결함 가운데 팩토리 밖 PR 에서 들어온 것 ${outsideSecurity}건`);
  return { met: reasons.length > 0, reasons };
}

/** 모은 원자료를 집계한다. 순수 함수라 시험한다 */
function aggregate({ issues = [], events = {}, runs = [], mergedPrs = [], openImprovements = [], causes = [], causePrs = {}, thresholds = REVIEW_SUGGEST }) {
  const byKind = {};
  const bySeverity = {};
  for (const i of issues) {
    const kind = labelsLib.kindOf(names(i.labels));
    if (kind) byKind[kind] = (byKind[kind] || 0) + 1;
    for (const l of names(i.labels)) {
      if (l.startsWith("심각도: ")) bySeverity[l.slice(5)] = (bySeverity[l.slice(5)] || 0) + 1;
    }
  }

  const corrections = [];
  const humanJudgment = [];
  for (const i of issues) {
    const ev = (events[i.number] || []).filter((e) => e.label && (e.event === "labeled" || e.event === "unlabeled"));
    const botGroups = new Set();
    const changed = [];
    for (const e of ev) {
      const g = group(e.label.name);
      if (isBot(e.actor && e.actor.login)) {
        if (e.event === "labeled" && (g === "유형" || g === "심각도")) botGroups.add(g);
        if (e.event === "labeled" && e.label.name === "상태: 사람 판단 필요") humanJudgment.push(i.number);
      } else if ((g === "유형" || g === "심각도") && botGroups.has(g)) {
        changed.push(`${e.event === "labeled" ? "+" : "-"}${e.label.name}`);
      }
    }
    if (changed.length) corrections.push({ number: i.number, changes: changed });
  }

  const runFailures = {};
  for (const r of runs) {
    if (r.conclusion === "failure") runFailures[r.workflowName] = (runFailures[r.workflowName] || 0) + 1;
  }
  // 롤백 워크플로 이름. release-rollback 은 이름을 바꾸기 전에 설치한 프로젝트의 이름이다
  const rollbackRuns = runs.filter((r) => r.workflowName === "rollback-production" || r.workflowName === "release-rollback");
  const rollbacks = rollbackRuns.filter((r) => r.conclusion === "success").length;
  const releases = mergedPrs.filter((p) => /^release\/v/.test(p.headRefName || "")).length;
  const hotfixes = mergedPrs.filter((p) => names(p.labels).includes("출시: 핫픽스")).length;

  const outsideList = mergedPrs.filter((p) => !isFactoryPr(p)).map((p) => p.number);
  const securityDefects = causes.filter((c) => c.security).map((c) => {
    const pr = c.pr && causePrs[c.pr];
    return { issue: c.issue, pr: c.pr, outside: pr ? !isFactoryPr(pr) : null };
  });
  const outsideSecurity = securityDefects.filter((d) => d.outside === true).length;

  return {
    issues: { total: issues.length, byKind, bySeverity },
    incidents: byKind["장애"] || 0,
    corrections,
    humanJudgment: [...new Set(humanJudgment)],
    runFailures,
    releases,
    hotfixes,
    rollbacks,
    rollbackFailed: rollbackRuns.length - rollbacks,
    changeFailureRate: releases ? Math.round(((rollbacks + hotfixes) / releases) * 100) / 100 : null,
    improvements: openImprovements.map((i) => ({ number: i.number, title: i.title })),
    outsidePrs: { total: mergedPrs.length, outside: outsideList.length, ratio: mergedPrs.length ? Math.round((outsideList.length / mergedPrs.length) * 100) / 100 : null, list: outsideList },
    securityDefects,
    suggestions: { aiSecurityReview: suggestAiReview({ total: mergedPrs.length, outside: outsideList.length, outsideSecurity }, thresholds) },
  };
}

/** 집계를 사람이 읽을 몇 줄로. 순수 함수라 시험한다 */
function toMarkdown(s, period) {
  const kv = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "없음";
  return [
    `## 운영 신호 (${period})`,
    `- 이슈 ${s.issues.total}건: 종류 ${kv(s.issues.byKind)} / 심각도 ${kv(s.issues.bySeverity)}`,
    `- 장애 ${s.incidents}건`,
    `- 사람이 고친 분류 ${s.corrections.length}건${s.corrections.length ? `: ${s.corrections.map((c) => `#${c.number} ${c.changes.join(" ")}`).join("; ")}` : ""}`,
    `- 사람 판단 필요로 멈춤 ${s.humanJudgment.length}건${s.humanJudgment.length ? `: ${s.humanJudgment.map((n) => `#${n}`).join(", ")}` : ""}`,
    `- 실패한 워크플로: ${kv(s.runFailures)}`,
    `- 출시: 릴리스 ${s.releases}, 핫픽스 ${s.hotfixes}, 롤백 ${s.rollbacks}${s.rollbackFailed ? `(실패 ${s.rollbackFailed})` : ""}, 변경 실패율 ${s.changeFailureRate == null ? "릴리스 없음" : s.changeFailureRate}`,
    `- 열린 개선 이슈 ${(s.improvements || []).length}건${(s.improvements || []).length ? `: ${s.improvements.map((i) => `#${i.number} ${i.title}`).join("; ")}` : ""}`,
    `- 팩토리 밖에서 만든 PR ${s.outsidePrs ? `${s.outsidePrs.outside}/${s.outsidePrs.total}` : "0/0"}${s.outsidePrs && s.outsidePrs.list.length ? `: ${s.outsidePrs.list.map((n) => `#${n}`).join(", ")}` : ""}`,
    `- 출시 뒤 찾은 보안 결함 ${(s.securityDefects || []).length}건${(s.securityDefects || []).length ? `: ${s.securityDefects.map((d) => `#${d.issue}${d.pr ? ` ← PR #${d.pr}${d.outside ? "(팩토리 밖)" : ""}` : ""}`).join("; ")}` : ""}`,
    `- AI 보안 리뷰 켜기 제안: ${s.suggestions && s.suggestions.aiSecurityReview.met ? `기준 넘음(${s.suggestions.aiSecurityReview.reasons.join("; ")})` : "기준 안"}`,
  ].join("\n");
}

/** 신호를 볼 시작 시각(ISO)과 기간 표시. since(YYYY-MM-DD) > days > 백로그의 「마지막 운영 진단」 다음 날 > 최근 31일. 순수 함수라 시험한다 */
function windowStart({ since, days, backlog, now = new Date() }) {
  if (since && /^\d{4}-\d{2}-\d{2}$/.test(since)) return { since: `${since}T00:00:00.000Z`, period: `${since} 이후` };
  const ago = (d) => new Date(now.getTime() - d * 86400000).toISOString();
  if (days) return { since: ago(Number(days)), period: `최근 ${Number(days)}일` };
  const m = /^마지막 운영 진단:\s*(\d{4}-\d{2}-\d{2})/m.exec(String(backlog || ""));
  if (m) {
    const next = new Date(Date.parse(`${m[1]}T00:00:00.000Z`) + 86400000).toISOString();
    return { since: next, period: `${next.slice(0, 10)} 이후(지난 운영 진단 ${m[1]} 다음 날부터)` };
  }
  return { since: ago(31), period: "최근 31일" };
}

function readConfig() {
  try { return require("./yaml-lite").parse(fs.readFileSync(path.join(".factory", "config.yaml"), "utf-8")) || {}; } catch { return {}; }
}

/** 설정의 security.review_suggest_* 로 기준을 정한다. 없거나 숫자가 아니면 기본값. 순수 함수 */
function thresholdsFrom(config) {
  const sec = (config && config.security) || {};
  const num = (v, d) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
  return {
    ratio: num(sec.review_suggest_ratio, REVIEW_SUGGEST.ratio),
    minPrs: num(sec.review_suggest_min_prs, REVIEW_SUGGEST.minPrs),
    securityDefects: num(sec.review_suggest_security_defects, REVIEW_SUGGEST.securityDefects),
  };
}

function ghJson(args) {
  const r = spawnSync("gh", args, { encoding: "utf-8", timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} 실패: ${(r.stderr || "").trim()}`);
  return JSON.parse(r.stdout || "[]");
}

function repoPath() {
  return process.env.GITHUB_REPOSITORY ? `repos/${process.env.GITHUB_REPOSITORY}` : "repos/{owner}/{repo}";
}

function collect(since, onlyIssue) {
  const day = since.slice(0, 10);
  let issues = ghJson(["issue", "list", "--state", "all", "--search", `created:>=${day}`, "--json", "number,title,labels,createdAt,closedAt", "--limit", "200"]);
  if (onlyIssue) issues = issues.filter((i) => i.number === onlyIssue || i.createdAt >= since);
  const events = {};
  for (const i of issues.slice(0, 100)) {
    events[i.number] = ghJson(["api", `${repoPath()}/issues/${i.number}/events?per_page=100`, "--jq", "[.[] | {event, label, actor: {login: .actor.login}, created_at}]"]);
  }
  const runs = ghJson(["run", "list", "--created", `>=${day}`, "--json", "workflowName,conclusion,createdAt", "--limit", "500"]);
  const mergedPrs = ghJson(["pr", "list", "--state", "merged", "--search", `merged:>=${day}`, "--json", "number,headRefName,labels,author", "--limit", "200"]);
  // 개선으로 읽는 라벨(유형 라벨과 옛 종류 라벨)마다 조회해 합친다. 옛 라벨이 저장소에 없어 조회가 실패하면 건너뛴다
  const openImprovements = [];
  for (const label of labelsLib.kindLabels("개선")) {
    let found = [];
    try {
      found = ghJson(["issue", "list", "--state", "open", "--label", label, "--json", "number,title", "--limit", "100"]) || [];
    } catch (e) {
      if (!(label in labelsLib.LEGACY_KINDS)) throw e;
    }
    for (const i of found) {
      if (!openImprovements.some((x) => x.number === i.number)) openImprovements.push(i);
    }
  }
  // 출시 뒤 찾은 결함: 버그와 장애 이슈의 봇 댓글에서 원인 분석 표시를 읽는다
  const causes = [];
  for (const i of issues.filter((x) => ["버그", "장애"].includes(labelsLib.kindOf(names(x.labels)))).slice(0, 100)) {
    const comments = ghJson(["api", `${repoPath()}/issues/${i.number}/comments?per_page=100`, "--jq", "[.[] | {body, login: .user.login}]"]);
    const hit = comments.filter((c) => isBot(c.login)).map((c) => parseCauseMarker(c.body)).filter(Boolean).pop();
    if (hit) causes.push({ issue: i.number, ...hit });
  }
  const causePrs = {};
  for (const n of [...new Set(causes.filter((c) => c.security && c.pr).map((c) => c.pr))].slice(0, 50)) {
    causePrs[n] = ghJson(["api", `${repoPath()}/pulls/${n}`, "--jq", "{headRefName: .head.ref, author: {login: .user.login}}"]);
  }
  return { issues, events, runs, mergedPrs, openImprovements, causes, causePrs };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const get = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  try {
    const onlyIssue = get("--issue") ? Number(String(get("--issue")).replace("#", "")) : 0;
    let backlog = "";
    try { backlog = fs.readFileSync(path.join(".factory", "improvement-backlog.md"), "utf-8"); } catch { /* 첫 진단 */ }
    let { since, period } = windowStart({ since: get("--since"), days: get("--days"), backlog });
    if (onlyIssue) {
      const iss = ghJson(["api", `${repoPath()}/issues/${onlyIssue}`]);
      since = iss.created_at || since;
      period = `장애 #${onlyIssue} 이후`;
    }
    const s = aggregate({ ...collect(since, onlyIssue), thresholds: thresholdsFrom(readConfig()) });
    const out = get("--out") || ".factory/ops-out/signals.json";
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ period, since, ...s }, null, 2), "utf-8");
    console.log(toMarkdown(s, period));
  } catch (e) {
    console.error(`ops-signals.js: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { aggregate, toMarkdown, windowStart, isFactoryPr, parseCauseMarker, suggestAiReview, thresholdsFrom, REVIEW_SUGGEST };

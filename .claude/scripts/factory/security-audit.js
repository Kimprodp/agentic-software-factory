#!/usr/bin/env node
/**
 * security-audit.js — 저장소 보안 설정을 기준선과 비교한다. 주간 보안 점검(security-weekly.yml)이 부른다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/factory/security-audit.js snapshot > current.json      # 지금 설정을 읽는다(GH_TOKEN: 관리 설정 읽기 권한)
 *   node .claude/scripts/factory/security-audit.js compare <기준선> <현재>        # 달라진 점을 한 줄씩 출력한다. 없으면 아무것도 출력하지 않는다
 *   node .claude/scripts/factory/security-audit.js baseline                     # 지금 설정을 .factory/security-baseline.json 에 쓴다(사람이 확인하고 커밋)
 *   node .claude/scripts/factory/security-audit.js plan                         # 저장소 요금제를 출력한다: free(브랜치 보호를 쓸 수 없는 비공개 저장소) 또는 paid
 *   node .claude/scripts/factory/security-audit.js plan-check                   # 설정 github.plan 과 실제 요금제가 다르면 알리고, free 면 지난 7일 동안 PR 을 거치지 않은 main 커밋을 출력
 *   node .claude/scripts/factory/security-audit.js drift-remind                 # 노트북에서 서버 설정을 점검하는 프로젝트에서 점검이 오래됐으면 알릴 문장을 출력
 *                                                                                (환경 변수 INFRA_DRIFT, INFRA_LAST_CHECK, 설정 security.drift_remind_days 기본 90)
 *
 * 보는 것: 셀프호스티드 러너(이름, 라벨), 배포 키, 저장소 공개 범위, main 브랜치 보호(필수 검사, Code Owners 승인, 관리자 적용,
 *   강제 push 와 삭제 금지), 환경(이름, 배포 브랜치 제한), 웹훅(받는 주소의 호스트).
 * 처음 보는 러너나 배포 키, 공개 범위 변경, 보호 규칙 약화는 침해의 흔적일 수 있다(러너를 등록해 발판으로 삼은 공급망 공격 등).
 * 설정을 일부러 바꿨으면 baseline 으로 기준선을 새로 쓰고 커밋한다.
 *
 * 규칙: 외부 의존성 없음. GitHub 호출은 gh CLI.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const BASELINE = path.join(".factory", "security-baseline.json");

// 개인 계정 Free 의 비공개 저장소에서 브랜치 보호를 조회하면 GitHub 가 403 과 이 문장으로 거절한다
const UPGRADE = /Upgrade to GitHub Pro or make this repository public/;

function gh(pathname, { allow404 = false, allowUpgrade = false } = {}) {
  const r = spawnSync("gh", ["api", "-H", "Accept: application/vnd.github+json", pathname], { encoding: "utf-8" });
  if (r.status !== 0) {
    if (allow404 && /HTTP 404/.test(r.stderr || "")) return null;
    if (allowUpgrade && UPGRADE.test(`${r.stderr || ""}${r.stdout || ""}`)) return { upgrade_required: true };
    throw new Error(`gh api ${pathname}: ${(r.stderr || "").trim()}`);
  }
  return r.stdout ? JSON.parse(r.stdout) : null;
}

/** GitHub 응답들을 비교할 수 있는 모양으로 줄인다. 순서와 무관하게 정렬한다 */
function normalize({ repo, runners, keys, protection, environments, hooks }) {
  const sort = (a) => [...a].sort();
  const free = Boolean(protection && protection.upgrade_required);
  if (free) protection = null;
  const p = protection || {};
  return {
    visibility: repo ? (repo.visibility || (repo.private ? "private" : "public")) : "unknown",
    plan: free ? "free" : "paid",
    runners: sort(((runners && runners.runners) || []).map((r) => `${r.name} [${sort((r.labels || []).map((l) => l.name)).join(",")}]`)),
    deploy_keys: sort((keys || []).map((k) => `${k.title} (${k.read_only ? "읽기" : "쓰기"})`)),
    branch_protection: protection ? {
      required_checks: sort(((p.required_status_checks || {}).contexts) || []),
      code_owner_reviews: Boolean((p.required_pull_request_reviews || {}).require_code_owner_reviews),
      enforce_admins: Boolean((p.enforce_admins || {}).enabled),
      allow_force_pushes: Boolean((p.allow_force_pushes || {}).enabled),
      allow_deletions: Boolean((p.allow_deletions || {}).enabled),
    } : null,
    environments: sort(((environments && environments.environments) || []).map((e) => {
      const pol = e.deployment_branch_policy;
      const rule = !pol ? "제한 없음" : pol.protected_branches ? "보호 브랜치" : "지정 브랜치";
      return `${e.name}: ${rule}`;
    })),
    webhooks: sort((hooks || []).map((h) => {
      try { return new URL(h.config.url).host; } catch { return "알 수 없음"; }
    })),
  };
}

function snapshot(repoName = process.env.GITHUB_REPOSITORY) {
  if (!repoName) throw new Error("GITHUB_REPOSITORY 가 없다");
  const r = `repos/${repoName}`;
  return normalize({
    repo: gh(r),
    runners: gh(`${r}/actions/runners`),
    keys: gh(`${r}/keys`),
    protection: gh(`${r}/branches/main/protection`, { allow404: true, allowUpgrade: true }),
    environments: gh(`${r}/environments`, { allow404: true }),
    hooks: gh(`${r}/hooks`),
  });
}

/** 기준선과 현재를 비교해 사람이 읽을 문장 목록을 돌려준다 */
function compare(base, cur) {
  const out = [];
  if (!base) return ["기준선(.factory/security-baseline.json)이 없다. security-audit.js baseline 으로 만들고 커밋한다"];
  if (base.visibility !== cur.visibility) out.push(`저장소 공개 범위가 바뀌었다: ${base.visibility} → ${cur.visibility}`);
  if (base.plan && cur.plan && base.plan !== cur.plan) out.push(`저장소 요금제가 바뀌었다: ${base.plan} → ${cur.plan}. /factory-config 로 github.plan 을 맞춘다`);
  for (const [key, label] of [["runners", "셀프호스티드 러너"], ["deploy_keys", "배포 키"], ["environments", "환경 설정"], ["webhooks", "웹훅 받는 곳"]]) {
    const b = new Set(base[key] || []);
    const c = new Set(cur[key] || []);
    for (const x of c) if (!b.has(x)) out.push(`${label} 추가: ${x}`);
    for (const x of b) if (!c.has(x)) out.push(`${label} 없어짐: ${x}`);
  }
  const bp = base.branch_protection;
  const cp = cur.branch_protection;
  if (bp && !cp) out.push("main 브랜치 보호가 없어졌다");
  if (bp && cp) {
    for (const x of bp.required_checks) if (!cp.required_checks.includes(x)) out.push(`필수 검사에서 빠짐: ${x}`);
    if (bp.code_owner_reviews && !cp.code_owner_reviews) out.push("Code Owners 승인 필수가 꺼졌다");
    if (bp.enforce_admins && !cp.enforce_admins) out.push("관리자에게도 보호 규칙 적용이 꺼졌다");
    if (!bp.allow_force_pushes && cp.allow_force_pushes) out.push("main 에 강제 push 가 허용됐다");
    if (!bp.allow_deletions && cp.allow_deletions) out.push("main 삭제가 허용됐다");
  }
  return out;
}

/** 저장소 요금제. 브랜치 보호 조회의 응답으로 판정한다 */
function detectPlan(repoName = process.env.GITHUB_REPOSITORY || currentRepo()) {
  const res = gh(`repos/${repoName}/branches/main/protection`, { allow404: true, allowUpgrade: true });
  return res && res.upgrade_required ? "free" : "paid";
}

function currentRepo() {
  const r = spawnSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], { encoding: "utf-8" });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error("저장소를 알 수 없다. GITHUB_REPOSITORY 를 지정한다");
  return r.stdout.trim();
}

/**
 * 설정의 요금제와 실제 요금제를 대조하고, free 면 PR 을 거치지 않은 main 커밋을 알린다. 알릴 문장 목록을 돌려준다. 순수 함수
 * commits: [{ sha, message, prs }] (prs 는 그 커밋이 속한 PR 수)
 */
function planCheck({ configured, detected, commits = [] }) {
  const out = [];
  const conf = String(configured || "").toLowerCase();
  if (!conf) out.push(`설정 github.plan 이 비어 있다. 실제 요금제는 ${detected}. /factory-config 로 기록한다`);
  else if (conf !== detected) out.push(`설정 github.plan(${conf})과 실제 요금제(${detected})가 다르다. /factory-config 로 맞춘다`);
  if (detected === "free") {
    out.push("브랜치 보호 없이 운영 중이다(비공개 Free). 자율 수준 상한: 개발 A1, 운영 수정 A0. 유료로 바꾸면 브랜치 보호를 켤 수 있다");
    for (const c of commits) if (!c.prs) out.push(`PR 을 거치지 않은 main 커밋: ${String(c.sha).slice(0, 7)} ${String(c.message || "").split(/\r?\n/)[0].slice(0, 80)}`);
  }
  return out;
}

function recentMainCommits(repoName, days = 7, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const list = gh(`repos/${repoName}/commits?sha=main&since=${since}&per_page=30`) || [];
  return list.map((c) => ({ sha: c.sha, message: (c.commit || {}).message, prs: (gh(`repos/${repoName}/commits/${c.sha}/pulls`) || []).length }));
}

const DRIFT_CMD = "bash infra/ansible/check.sh";
const DRIFT_RAW = "ansible-playbook -i infra/ansible/inventory.ini infra/ansible/server.yml --check --diff";

/**
 * 서버 설정 점검을 노트북에서 하는 프로젝트(INFRA_DRIFT 가 꺼져 있고 infra/ansible/server.yml 이 있음)에서,
 * 마지막 점검 날짜(저장소 변수 INFRA_LAST_CHECK, infra/ansible/check.sh 가 점검 뒤 기록)가 기준 일수보다 오래되면 알릴 문장을 돌려준다.
 * 알릴 것이 없으면 null. 순수 함수
 */
function driftReminder({ managed, driftEnabled, lastCheck, thresholdDays = 90, now = new Date() }) {
  if (!managed || driftEnabled) return null;
  const days = Number.isFinite(Number(thresholdDays)) && Number(thresholdDays) > 0 ? Number(thresholdDays) : 90;
  const how = `노트북에서 \`${DRIFT_CMD}\` 를 실행하세요(\`${DRIFT_RAW}\` 를 돌리고 점검 날짜를 저장소 변수 INFRA_LAST_CHECK 에 기록)`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(lastCheck || ""))) return `서버 설정 점검 기록이 없다. ${how}`;
  const age = Math.floor((now.getTime() - Date.parse(`${lastCheck}T00:00:00Z`)) / 86400000);
  if (age < days) return null;
  return `서버 설정 점검을 마지막으로 한 지 ${age}일(${lastCheck}). ${how}`;
}

function main(argv) {
  const [cmd, a, b] = argv;
  if (cmd === "drift-remind") {
    const fs2 = require("fs");
    let days = 90;
    try {
      const cfg = require("./yaml-lite").parse(fs2.readFileSync(path.join(".factory", "config.yaml"), "utf-8")) || {};
      if (cfg.security && cfg.security.drift_remind_days !== undefined) days = cfg.security.drift_remind_days;
    } catch { /* 설정이 없으면 기본 90일 */ }
    const msg = driftReminder({
      managed: fs2.existsSync(path.join("infra", "ansible", "server.yml")),
      driftEnabled: process.env.INFRA_DRIFT === "true",
      lastCheck: process.env.INFRA_LAST_CHECK,
      thresholdDays: days,
    });
    if (msg) console.log(msg);
    return 0;
  }
  if (cmd === "plan") {
    console.log(detectPlan());
    return 0;
  }
  if (cmd === "plan-check") {
    let configured = "";
    try {
      const cfg = require("./yaml-lite").parse(fs.readFileSync(path.join(".factory", "config.yaml"), "utf-8")) || {};
      configured = (cfg.github || {}).plan || "";
    } catch { /* 설정이 없으면 빈 값 */ }
    const repoName = process.env.GITHUB_REPOSITORY || currentRepo();
    const detected = detectPlan(repoName);
    const commits = detected === "free" ? recentMainCommits(repoName) : [];
    planCheck({ configured, detected, commits }).forEach((l) => console.log(l));
    return 0;
  }
  if (cmd === "snapshot") {
    process.stdout.write(JSON.stringify(snapshot(), null, 2) + "\n");
    return 0;
  }
  if (cmd === "compare") {
    const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf-8")); } catch { return null; } };
    const diffs = compare(read(a), read(b));
    diffs.forEach((d) => console.log(d));
    return 0;
  }
  if (cmd === "baseline") {
    fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
    fs.writeFileSync(BASELINE, JSON.stringify(snapshot(), null, 2) + "\n");
    console.log(`${BASELINE} 를 썼다. 내용을 확인하고 커밋한다`);
    return 0;
  }
  console.error("사용법: security-audit.js snapshot | compare <기준선> <현재> | baseline | plan | plan-check | drift-remind");
  return 2;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { normalize, compare, driftReminder, planCheck, UPGRADE };

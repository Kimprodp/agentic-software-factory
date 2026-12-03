#!/usr/bin/env node
/**
 * deploy-record.js — 환경에 어느 커밋의 이미지를 배포했는지 GitHub 배포 기록(Deployments)에 남기고 읽는다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/ship/deploy-record.js start   --env <환경> --commit <커밋> --image <이미지> [--version <버전>] [--purpose <용도>]   기록을 만들고 번호를 출력
 *   node .claude/scripts/ship/deploy-record.js finish  --id <번호> --state success|failure [--url <주소>]                 결과를 남김
 *   node .claude/scripts/ship/deploy-record.js current --env <환경> [--json]                                              마지막으로 성공한 배포의 커밋을 출력
 *   node .claude/scripts/ship/deploy-record.js latest  --env <환경> [--json]                                              성공 여부와 관계없이 마지막으로 시도한 배포의 커밋을 출력
 *       --json 이면 { sha, version, image, state } 를 출력한다. 기록이 없으면 아무것도 출력하지 않는다
 *   node .claude/scripts/ship/deploy-record.js claim   --env staging --purpose <용도> --ref <검증 대상> [--ttl-hours 24]      환경을 쓰겠다고 기록
 *   node .claude/scripts/ship/deploy-record.js release --env staging --ref <검증 대상>                                      검증이 끝나 환경을 놓음
 *   node .claude/scripts/ship/deploy-record.js holder  --env staging                                                         지금 쓰는 쪽을 { purpose, ref, since } 로 출력
 *       용도(우선순위 높은 순): hotfix, patch, regular, milestone, manual. regular 는 정규 출시의 릴리스 검증이다
 *       claim 은 판정을 한 줄로 출력한다: take(씀), take <밀어낸 용도> <밀어낸 대상>(우선순위가 높아 가져옴), wait <쓰는 용도> <쓰는 대상>, skip <쓰는 용도> <쓰는 대상>
 *       종료 코드: take 0, wait 3, skip 4. skip 은 패치다. 이번 주 패치를 건너뛴다
 *
 * current 는 그 환경에서 확실히 도는 커밋이다. 출시 준비의 직전 운영 커밋, 다음 패치와 핫픽스의 기준 버전이 이것이다.
 * latest 는 그 환경에 마지막으로 반영을 시도한 커밋이다. 카나리 판정 대기나 배포 실패 뒤에는 운영 일부에 이 커밋이
 * 올라가 있을 수 있으므로, 롤백은 이 커밋에서 되돌아갈 범위를 계산한다.
 *
 * 워크플로의 job 에 environment 를 지정하면 GitHub 이 실행한 워크플로의 커밋으로 배포 기록을 자동으로 만든다.
 * 스테이징과 운영은 실행한 워크플로의 커밋과 배포한 이미지의 커밋이 다르므로(입력한 커밋, 릴리스 PR merge 전의 출시 빌드 커밋),
 * 배포한 커밋은 이 스크립트가 task 「deploy:image」 로 따로 남긴다. 「지금 그 환경에서 도는 커밋」은 이 기록으로 계산한다.
 * 환경 이름은 GitHub 의 environment 이름과 같다(development, staging, production).
 *
 * 스테이징은 검증 하나가 끝날 때까지 한 쪽이 쓴다. 검증 도중 다른 커밋이 올라오면 결과가 섞이기 때문이다.
 * 쓰는 쪽은 task 「deploy:lock」 배포 기록으로 남긴다. 상태가 in_progress 면 쓰는 중, inactive 면 놓았다.
 * 놓지 않고 ttl 시간(기본 24)이 지난 기록은 끝난 것으로 본다(검증이 중간에 끊긴 경우).
 *
 * 규칙: 외부 의존성 없음. gh CLI 와 GH_TOKEN(deployments 쓰기 권한), GITHUB_REPOSITORY 가 필요하다.
 */

const { spawnSync } = require("child_process");

const TASK = "deploy:image";
const LOCK_TASK = "deploy:lock";
const PRIORITY = { hotfix: 4, patch: 3, regular: 2, milestone: 1, manual: 0 };

function arg(name, args = process.argv.slice(3)) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf8", input });
  if (r.status !== 0) throw new Error(`gh ${args.join(" ")} 실패: ${(r.stderr || "").trim()}`);
  return r.stdout;
}

/**
 * 배포 기록과 기록별 상태 목록에서 마지막으로 성공한 배포를 고른다. 순수 함수라 시험한다
 * deployments: GitHub 응답 순서(최근 것이 앞). statuses: { <배포 번호>: [상태, 최근 것이 앞] }
 */
function pickCurrent(deployments = [], statuses = {}) {
  for (const d of deployments) {
    if (d.task && d.task !== TASK) continue;
    const latest = (statuses[d.id] || [])[0];
    if (latest && latest.state === "success") return { id: d.id, sha: d.sha, payload: d.payload || {}, state: "success" };
  }
  return null;
}

/** 성공 여부와 관계없이 마지막으로 시도한 이미지 배포를 고른다. 순수 함수라 시험한다 */
function pickLatest(deployments = [], statuses = {}) {
  for (const d of deployments) {
    if (d.task && d.task !== TASK) continue;
    const latest = (statuses[d.id] || [])[0];
    return { id: d.id, sha: d.sha, payload: d.payload || {}, state: latest ? latest.state : "pending" };
  }
  return null;
}

/** 지금 환경을 쓰는 쪽. 가장 최근 잠금 기록이 놓이지 않았고 ttl 안이면 그 기록. 순수 함수라 시험한다 */
function pickHolder(locks = [], statuses = {}, now = new Date(), ttlHours = 24) {
  const d = locks.find((x) => x.task === LOCK_TASK);
  if (!d) return null;
  const latest = (statuses[d.id] || [])[0];
  if (!latest || latest.state !== "in_progress") return null;
  const since = new Date(d.created_at || 0);
  if (now - since > ttlHours * 3600 * 1000) return null;
  return { id: d.id, purpose: (d.payload || {}).purpose || "manual", ref: (d.payload || {}).ref || "", since: d.created_at || "" };
}

/** 스테이징을 쓰려는 쪽의 판정. 같은 대상이면 이어 쓰고, 우선순위가 높으면 가져오고, 낮으면 기다리고, 패치는 건너뛴다. 순수 함수라 시험한다 */
function claimDecision(holder, purpose, ref) {
  if (!(purpose in PRIORITY)) throw new Error(`모르는 용도: ${purpose} (${Object.keys(PRIORITY).join(", ")})`);
  if (!holder || (holder.purpose === purpose && holder.ref === ref)) return { decision: "take" };
  if (PRIORITY[purpose] > PRIORITY[holder.purpose]) return { decision: "take", displaced: holder };
  return { decision: purpose === "patch" ? "skip" : "wait", holder };
}

function readLocks(env) {
  const list = JSON.parse(gh(["api", `repos/${repo()}/deployments?environment=${encodeURIComponent(env)}&task=${encodeURIComponent(LOCK_TASK)}&per_page=5`]));
  const statuses = {};
  for (const d of list) statuses[d.id] = JSON.parse(gh(["api", `repos/${repo()}/deployments/${d.id}/statuses?per_page=1`]));
  return { list, statuses };
}

function holderNow(env) {
  const { list, statuses } = readLocks(env);
  return pickHolder(list, statuses, new Date(), Number(arg("ttl-hours")) || 24);
}

function claim() {
  const env = arg("env");
  const purpose = arg("purpose");
  const ref = arg("ref") || "";
  if (!env || !purpose) throw new Error("--env 와 --purpose 가 필요하다");
  const holder = holderNow(env);
  const r = claimDecision(holder, purpose, ref);
  if (r.decision !== "take") {
    process.stdout.write(`${r.decision} ${r.holder.purpose} ${r.holder.ref}\n`);
    return r.decision === "skip" ? 4 : 3;
  }
  if (r.displaced) gh(["api", `repos/${repo()}/deployments/${r.displaced.id}/statuses`, "-f", "state=inactive", "-f", `description=${purpose} ${ref} 가 가져감`]);
  // 사람이 손으로 올리는 배포(manual)는 잠그지 않는다. 쓰는 쪽이 있으면 기다리기만 한다
  if (purpose !== "manual" && (!holder || r.displaced)) {
    const sha = process.env.GITHUB_SHA || "HEAD";
    const body = { ref: sha, environment: env, task: LOCK_TASK, auto_merge: false, required_contexts: [], description: `in-use:${purpose} ${ref}`.trim(), payload: { purpose, ref } };
    const created = JSON.parse(gh(["api", `repos/${repo()}/deployments`, "--input", "-"], JSON.stringify(body)));
    gh(["api", `repos/${repo()}/deployments/${created.id}/statuses`, "-f", "state=in_progress"]);
  }
  process.stdout.write(r.displaced ? `take ${r.displaced.purpose} ${r.displaced.ref}\n` : "take\n");
  return 0;
}

function release() {
  const env = arg("env");
  const ref = arg("ref") || "";
  if (!env) throw new Error("--env 가 필요하다");
  const holder = holderNow(env);
  if (!holder) return 0;
  if (ref && holder.ref !== ref) {
    console.error(`${env} 는 ${holder.purpose} ${holder.ref} 가 쓰고 있다. 놓지 않는다`);
    return 0;
  }
  gh(["api", `repos/${repo()}/deployments/${holder.id}/statuses`, "-f", "state=inactive", "-f", "description=released"]);
  return 0;
}

function repo() {
  const r = process.env.GITHUB_REPOSITORY;
  if (!r) throw new Error("GITHUB_REPOSITORY 가 없다");
  return r;
}

function start() {
  const env = arg("env");
  const commit = arg("commit");
  const image = arg("image");
  if (!env || !commit || !image) throw new Error("--env, --commit, --image 가 필요하다");
  const body = {
    ref: commit,
    environment: env,
    task: TASK,
    auto_merge: false,
    required_contexts: [],
    description: `${image}${arg("version") ? ` (${arg("version")})` : ""}`,
    payload: { image, version: arg("version") || "", purpose: arg("purpose") || "" },
    production_environment: env === "production",
  };
  const created = JSON.parse(gh(["api", `repos/${repo()}/deployments`, "--input", "-"], JSON.stringify(body)));
  gh(["api", `repos/${repo()}/deployments/${created.id}/statuses`, "-f", "state=in_progress"]);
  process.stdout.write(`${created.id}\n`);
}

function finish() {
  const id = arg("id");
  const state = arg("state");
  if (!id || !["success", "failure"].includes(state)) throw new Error("--id 와 --state success|failure 가 필요하다");
  const extra = arg("url") ? ["-f", `environment_url=${arg("url")}`] : [];
  gh(["api", `repos/${repo()}/deployments/${id}/statuses`, "-f", `state=${state}`, ...extra]);
}

function read(pick) {
  const env = arg("env");
  if (!env) throw new Error("--env 가 필요하다");
  const list = JSON.parse(gh(["api", `repos/${repo()}/deployments?environment=${encodeURIComponent(env)}&task=${encodeURIComponent(TASK)}&per_page=30`]));
  const statuses = {};
  for (const d of list) statuses[d.id] = JSON.parse(gh(["api", `repos/${repo()}/deployments/${d.id}/statuses?per_page=5`]));
  const c = pick(list, statuses);
  if (!c) return;
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ sha: c.sha, version: c.payload.version || "", image: c.payload.image || "", state: c.state })}\n`);
  } else process.stdout.write(`${c.sha}\n`);
}

if (require.main === module) {
  const cmd = process.argv[2];
  try {
    if (cmd === "start") start();
    else if (cmd === "finish") finish();
    else if (cmd === "current") read(pickCurrent);
    else if (cmd === "latest") read(pickLatest);
    else if (cmd === "claim") process.exitCode = claim();
    else if (cmd === "release") process.exitCode = release();
    else if (cmd === "holder") {
      const h = holderNow(arg("env") || "staging");
      if (h) process.stdout.write(`${JSON.stringify({ purpose: h.purpose, ref: h.ref, since: h.since })}\n`);
    } else {
      console.error("사용법: deploy-record.js start|finish|current|latest|claim|release|holder ...");
      process.exit(2);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { pickCurrent, pickLatest, pickHolder, claimDecision, PRIORITY, TASK, LOCK_TASK };

#!/usr/bin/env node
/**
 * staging-run.js — 스테이징 대상 시험(staging-test.yml)을 실행하고 끝날 때까지 기다려 결과를 받는다
 *
 *   node .claude/scripts/factory/staging-run.js run --commit <커밋 40자> --suite <acceptance|e2e|load|smoke|probe> [--ref <M2|v1.0.3>] [--timeout <분>]
 *
 * 마일스톤 마감의 스테이징 검증(P3-12)과 릴리스 검증(P4-3)이 쓴다. 시험은 AI 가 없는 워크플로가 스테이징에 닿는 러너에서 돌리고,
 * 이 스크립트는 결과 아티팩트를 .factory/ops-out/staging-test/<요청 번호>/ 에 받아 result.json 의 판정을 출력한다.
 * AI 세션은 스테이징 주소나 시험 계정 없이 판정만 읽는다.
 *
 * 종료 코드: 0 통과, 1 실패, 3 무효(스테이징 커밋 불일치. 스테이징이 비면 다시), 4 명령 없음, 5 실행을 찾지 못하거나 시간 초과
 *
 * 규칙: 외부 의존성 없음. GitHub 호출은 gh CLI(GH_TOKEN 이나 gh 로그인).
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const SUITES = ["acceptance", "e2e", "load", "smoke", "probe"];
const WORKFLOW = "staging-test.yml";

function arg(argv, name, def) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : def;
}

/** 인자를 검사한다. 잘못되면 던진다 */
function parseArgs(argv) {
  const commit = arg(argv, "--commit", "");
  const suite = arg(argv, "--suite", "");
  const ref = arg(argv, "--ref", "");
  const timeout = Number(arg(argv, "--timeout", "90"));
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`--commit 은 40자 커밋이어야 한다: ${commit}`);
  if (!SUITES.includes(suite)) throw new Error(`--suite 는 ${SUITES.join(", ")} 중 하나: ${suite}`);
  if (ref && !/^[0-9A-Za-z._-]{1,40}$/.test(ref)) throw new Error(`--ref 형식이 아니다: ${ref}`);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error(`--timeout 이 올바르지 않다: ${timeout}`);
  return { commit, suite, ref, timeout };
}

/** 요청 번호. 실행 이름(run-name)과 아티팩트 이름에 들어가 실행을 찾는 열쇠가 된다 */
function requestId(suite, commit, rand = crypto.randomBytes(3).toString("hex")) {
  return `${suite}-${commit.slice(0, 7)}-${rand}`;
}

/** 실행 목록에서 이 요청의 실행을 찾는다. 실행 이름은 「staging-test <묶음> <요청 번호>」 */
function findRun(runs, rid) {
  const hit = (runs || []).filter((r) => String(r.displayTitle || "").split(/\s+/).includes(rid));
  hit.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return hit[0] || null;
}

/** result.json 을 읽어 종료 코드와 한 줄 요약으로 바꾼다 */
function verdictOf(result) {
  const codes = { pass: 0, fail: 1, invalid: 3, unset: 4 };
  const v = result && result.verdict;
  if (!(v in codes)) return { code: 5, line: "결과 파일을 읽지 못했다" };
  const label = { pass: "통과", fail: "실패", invalid: "무효(스테이징 커밋 불일치)", unset: "명령 없음" }[v];
  return { code: codes[v], line: `${result.suite} ${label}${result.note ? `: ${result.note}` : ""}` };
}

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")}: ${(r.stderr || "").trim()}`);
  return r.stdout;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(opts) {
  const rid = requestId(opts.suite, opts.commit);
  const fields = ["-f", `commit=${opts.commit}`, "-f", `suite=${opts.suite}`, "-f", `request_id=${rid}`];
  if (opts.ref) fields.push("-f", `ref=${opts.ref}`);
  gh(["workflow", "run", WORKFLOW, ...fields]);
  console.log(`[staging-test] ${opts.suite} 시험을 요청했다(요청 ${rid})`);

  let found = null;
  for (let i = 0; i < 30 && !found; i++) {
    await sleep(5000);
    found = findRun(JSON.parse(gh(["run", "list", "--workflow", WORKFLOW, "--limit", "30", "--json", "databaseId,displayTitle,status,conclusion,createdAt"])), rid);
  }
  if (!found) {
    console.error("[staging-test] 실행을 찾지 못했다");
    return 5;
  }
  const deadline = Date.now() + opts.timeout * 60000;
  let state = found;
  while (state.status !== "completed") {
    if (Date.now() > deadline) {
      console.error(`[staging-test] ${opts.timeout}분 안에 끝나지 않았다: 실행 ${found.databaseId}`);
      return 5;
    }
    await sleep(20000);
    state = JSON.parse(gh(["run", "view", String(found.databaseId), "--json", "status,conclusion"]));
  }
  const dir = path.join(".factory", "ops-out", "staging-test", rid);
  fs.mkdirSync(dir, { recursive: true });
  try {
    gh(["run", "download", String(found.databaseId), "-n", `staging-test-${rid}`, "-D", dir]);
  } catch (e) {
    console.error(`[staging-test] 결과 아티팩트를 받지 못했다: ${e.message}`);
    return 5;
  }
  let result = null;
  try { result = JSON.parse(fs.readFileSync(path.join(dir, "result.json"), "utf-8")); } catch { /* 아래에서 판정 */ }
  const v = verdictOf(result);
  console.log(`[staging-test] ${v.line}. 결과: ${dir} (실행 ${found.databaseId})`);
  return v.code;
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd !== "run") {
    console.error("사용법: staging-run.js run --commit <커밋> --suite <acceptance|e2e|load|smoke|probe> [--ref <대상>] [--timeout <분>]");
    process.exit(2);
  }
  let opts;
  try { opts = parseArgs(rest); } catch (e) { console.error(e.message); process.exit(2); }
  run(opts).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(5); });
}

module.exports = { parseArgs, requestId, findRun, verdictOf, SUITES };

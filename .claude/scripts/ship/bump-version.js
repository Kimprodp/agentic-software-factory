#!/usr/bin/env node
/**
 * bump-version.js — 다음 출시 버전 계산
 *
 * 버전의 정본은 git 의 버전 태그(v*)다. 버전 파일(package.json 등)은 읽지도 고치지도 않는다.
 * 앱이 응답하는 버전은 배포할 때 환경 변수 APP_VERSION 으로 넣는다.
 * 운영 교체를 시작한 버전은 성공, 실패, 롤백과 관계없이 태그가 남으므로, 태그가 있는 번호는 다시 쓰지 않는다.
 *
 * 사용:
 *   node .claude/scripts/ship/bump-version.js --plan 1.0 --pre beta
 *       정규 릴리스. 로드맵의 계획 버전과 출시 범위로 정한다. 출시 범위 표기: alpha(알파), beta(베타), rc(출시 후보), 생략(정식 출시)
 *       같은 계획 버전과 같은 표기의 태그가 있으면 가장 큰 순번 다음(1.0.0-beta.2 → 1.0.0-beta.3), 없으면 1 부터
 *   node .claude/scripts/ship/bump-version.js --type patch --from 1.0.1
 *       패치와 핫픽스. --from 은 지금 운영 중인 버전(배포 기록). 정식 출시 버전이면 수정 번호를,
 *       프리릴리스(1.0.0-beta.2)면 순번을 올린다. 그 번호의 태그가 이미 있으면 다음 번호로 넘어간다
 *
 * 버전 규칙은 .claude/rules/product-decomposition.md 6.3 절이다. 첫 정식 출시가 1.0.0 이다.
 *
 * 출력: JSON { kind, from, next, tags }
 */

const { execSync } = require("child_process");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "../../..");
const PRE = ["alpha", "beta", "rc"];

function parse(version) {
  const m = String(version).replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.(\d+))?$/);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null, n: m[5] ? +m[5] : 0 };
}

const base = (v) => `${v.major}.${v.minor}.${v.patch}`;
const show = (v) => (v.pre ? `${base(v)}-${v.pre}.${v.n}` : base(v));

/** git 태그 목록에서 버전 태그만 고른다(v 를 뗀 문자열) */
function versionTags(tags = []) {
  return tags.map((t) => String(t).trim()).filter((t) => /^v\d/.test(t) && parse(t)).map((t) => t.slice(1));
}

/** 정규 릴리스: 계획 버전(주.부)과 출시 범위 표기로 다음 버전을 정한다. 순수 함수 */
function nextPlanVersion(tags, plan, pre) {
  const p = String(plan).match(/^(\d+)\.(\d+)$/);
  if (!p) throw new Error(`계획 버전은 주.부 형식이다: ${plan}`);
  if (pre && !PRE.includes(pre)) throw new Error(`출시 범위 표기는 ${PRE.join(", ")} 가운데 하나다: ${pre}`);
  const b = `${p[1]}.${p[2]}.0`;
  const same = versionTags(tags).map(parse).filter((v) => base(v) === b);
  if (same.some((v) => !v.pre)) throw new Error(`${b} 는 이미 출시했다. 다음 계획 버전을 쓴다`);
  if (!pre) return b;
  const later = same.filter((v) => PRE.indexOf(v.pre) > PRE.indexOf(pre));
  if (later.length) throw new Error(`${show(later[0])} 가 이미 있어 ${pre} 로 되돌아갈 수 없다`);
  const n = Math.max(0, ...same.filter((v) => v.pre === pre).map((v) => v.n));
  return `${b}-${pre}.${n + 1}`;
}

/** 패치와 핫픽스: 운영 중인 버전에서 다음 번호. 태그가 이미 있는 번호는 건너뛴다. 순수 함수 */
function nextPatchVersion(tags, from) {
  const v = parse(from);
  if (!v) throw new Error(`운영 버전이 시맨틱 버전이 아니다: ${from}`);
  const taken = new Set(versionTags(tags));
  let next = { ...v };
  do {
    if (next.pre) next = { ...next, n: next.n + 1 };
    else next = { ...next, patch: next.patch + 1 };
  } while (taken.has(show(next)));
  return show(next);
}

function gitTags() {
  try {
    return execSync("git tag --list v*", { cwd: PROJECT_ROOT, stdio: ["pipe", "pipe", "pipe"] }).toString().split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--type") args.type = argv[++i];
    else if (a === "--plan") args.plan = argv[++i];
    else if (a === "--pre") args.pre = argv[++i];
    else if (a === "--from") args.from = argv[++i];
    else if (a === "--dry-run") args.dryRun = true; // 예전 호출과의 호환. 이제 늘 계산만 한다
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const tags = gitTags();
  let out;
  if (args.plan) {
    out = { kind: "regular", next: nextPlanVersion(tags, args.plan, args.pre) };
  } else if (args.type === "patch") {
    if (!args.from) throw new Error("패치와 핫픽스는 --from <운영 중인 버전> 이 필요하다(deploy-record.js current --env production --json)");
    out = { kind: "patch", from: args.from, next: nextPatchVersion(tags, args.from) };
  } else {
    throw new Error("사용: --plan <주.부> [--pre alpha|beta|rc] 또는 --type patch --from <버전>");
  }
  console.log(JSON.stringify({ ...out, tags: versionTags(tags).length }, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(JSON.stringify({ failed: true, error: err.message }));
    process.exit(1);
  }
}

module.exports = { nextPlanVersion, nextPatchVersion, versionTags };

#!/usr/bin/env node
/**
 * image-cleanup.js — 이미지 저장소(GitHub Container Registry)에 쌓인 오래된 이미지를 지운다. 이미지 정리 워크플로가 부른다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/ship/image-cleanup.js --package <이미지 이름> [--keep 30] [--dry-run]
 *
 * 보관하는 이미지
 *   - 출시한 버전 이미지: 태그가 버전 형식(1.2.0, 1.2.0-beta.1)인 이미지. 롤백할 때 다시 실행한다
 *   - 환경에서 실행 중인 이미지: 개발, 스테이징, 운영에 마지막으로 성공한 배포의 커밋(deploy-record.js current)을 태그로 가진 이미지
 *   - 그 밖의 이미지 가운데 최근에 올린 --keep 개
 * 나머지는 지운다. 서비스가 여럿이면 서비스 이미지마다 한 번씩 부른다.
 *
 * 규칙: 외부 의존성 없음. gh CLI 와 GH_TOKEN(packages 쓰기 권한), GITHUB_REPOSITORY 가 필요하다.
 */

const { spawnSync } = require("child_process");

const VERSION_TAG = /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const ENVIRONMENTS = ["development", "staging", "production"];

/**
 * 지울 이미지를 고른다. 순수 함수라 시험한다
 * versions: GitHub 패키지 버전 목록(최근 것이 앞). 태그는 metadata.container.tags
 * running: 환경에서 실행 중인 커밋 목록
 */
function selectToDelete(versions = [], running = [], keep = 30) {
  const runningSet = new Set(running.filter(Boolean));
  const remove = [];
  let kept = 0;
  for (const v of versions) {
    const tags = (v.metadata && v.metadata.container && v.metadata.container.tags) || [];
    if (tags.some((t) => VERSION_TAG.test(t))) continue;
    if (tags.some((t) => runningSet.has(t))) continue;
    if (kept < keep) {
      kept += 1;
      continue;
    }
    remove.push(v);
  }
  return remove;
}

function arg(name, def) {
  const args = process.argv.slice(2);
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
}

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`gh ${args.join(" ")} 실패: ${(r.stderr || "").trim()}`);
  return r.stdout;
}

function main() {
  const pkg = arg("package");
  const keep = Number(arg("keep", "30"));
  const dry = process.argv.includes("--dry-run");
  if (!pkg) throw new Error("--package 가 필요하다(예: room-booking)");
  const owner = (process.env.GITHUB_REPOSITORY || "").split("/")[0];
  if (!owner) throw new Error("GITHUB_REPOSITORY 가 없다");
  const type = JSON.parse(gh(["api", `users/${owner}`])).type === "Organization" ? "orgs" : "users";
  const base = `${type}/${owner}/packages/container/${encodeURIComponent(pkg)}/versions`;
  const versions = JSON.parse(gh(["api", "--paginate", `${base}?per_page=100`]).replace(/\]\s*\[/g, ","));
  const running = ENVIRONMENTS.map((env) => {
    const r = spawnSync("node", [require("path").join(__dirname, "deploy-record.js"), "current", "--env", env], { encoding: "utf8" });
    return (r.stdout || "").trim();
  });
  const remove = selectToDelete(versions, running, keep);
  console.log(`이미지 ${versions.length}개 가운데 ${remove.length}개를 지운다(보관: 출시 버전, 실행 중 ${running.filter(Boolean).length}개 환경, 최근 ${keep}개)`);
  for (const v of remove) {
    const tags = (v.metadata && v.metadata.container && v.metadata.container.tags) || [];
    console.log(`${dry ? "(시험) " : ""}삭제: ${v.name} ${tags.join(",")}`);
    if (!dry) gh(["api", "-X", "DELETE", `${base}/${v.id}`]);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { selectToDelete, VERSION_TAG };

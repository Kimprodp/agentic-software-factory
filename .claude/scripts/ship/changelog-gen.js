#!/usr/bin/env node
/**
 * changelog-gen.js — 커밋 메시지 기반 CHANGELOG 생성
 *
 * --from(기본: 직전 버전 태그) 다음부터 --to(기본: HEAD)까지의 커밋을 그룹핑해서 CHANGELOG.md 에 prepend.
 * 출시 준비(P4-4)는 --from 에 직전 운영 커밋(첫 출시면 첫 커밋), --to 에 출시 빌드 커밋을 준다.
 * --to 를 주면 출시 빌드를 고정한 뒤 main 에 들어온 변경이 섞이지 않는다.
 * 프로젝트 루트에 CHANGELOG.md 없으면 새로 생성.
 *
 * 앞선 패치와 핫픽스로 이미 출시한 수정은 빼고 적는다. 출시 브랜치로 옮겨 담은 커밋과 내용이 같은 커밋(git log --cherry-pick)과,
 * 앞선 릴리스 기록(docs/progress/releases/*.md)의 범위 절에 수정 PR 로 적힌 PR 번호의 커밋이다.
 *
 * 사용:
 *   node .claude/scripts/ship/changelog-gen.js --version 0.3.2 [--from <커밋 또는 태그>] [--to <커밋>] [--dry-run]
 *
 * 그룹 prefix 매핑:
 *   feat, add     -> 추가
 *   fix           -> 수정
 *   docs          -> 문서
 *   refactor      -> 리팩터
 *   chore, build  -> 기타
 *   (기타)        -> 기타
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const PROJECT_ROOT = path.resolve(__dirname, "../../..");
const CHANGELOG = path.join(PROJECT_ROOT, "CHANGELOG.md");

const GROUP_MAP = [
  { regex: /^(feat|add)(\([^)]+\))?:\s*/i, group: "추가" },
  { regex: /^fix(\([^)]+\))?:\s*/i, group: "수정" },
  { regex: /^docs(\([^)]+\))?:\s*/i, group: "문서" },
  { regex: /^refactor(\([^)]+\))?:\s*/i, group: "리팩터" },
  { regex: /^(chore|build|ci)(\([^)]+\))?:\s*/i, group: "기타" },
];

function lastTag() {
  try {
    return execSync('git describe --tags --abbrev=0 --match "v*"', {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

const RELEASES_DIR = path.join(PROJECT_ROOT, "docs", "progress", "releases");

/** 릴리스 기록 본문에서 수정 PR 번호를 모은다(PR 주소 .../pull/<번호> 와 「PR #번호」). 이슈 번호(#번호)는 세지 않는다. 순수 함수라 시험한다 */
function releasedPrs(texts) {
  const prs = new Set();
  for (const t of texts) {
    for (const m of String(t).matchAll(/\/pull\/(\d+)/g)) prs.add(Number(m[1]));
    for (const m of String(t).matchAll(/PR\s*#(\d+)/g)) prs.add(Number(m[1]));
  }
  return prs;
}

/** 커밋 제목에서 PR 번호(squash 의 「(#번호)」, merge 의 「Merge pull request #번호」)를 읽어 이미 출시한 PR 을 뺀다. 순수 함수라 시험한다 */
function dropReleased(commits, prs) {
  return commits.filter((msg) => {
    const m = /\(#(\d+)\)\s*$/.exec(msg) || /^Merge pull request #(\d+)/.exec(msg);
    return !(m && prs.has(Number(m[1])));
  });
}

function releaseRecordTexts(version) {
  if (!fs.existsSync(RELEASES_DIR)) return [];
  return fs.readdirSync(RELEASES_DIR)
    .filter((f) => f.endsWith(".md") && f !== `v${version}.md`)
    .map((f) => fs.readFileSync(path.join(RELEASES_DIR, f), "utf-8"));
}

function listCommits(from, to = "HEAD") {
  // from...to 의 오른쪽만, 왼쪽(직전 운영 커밋 쪽)에 내용이 같은 커밋이 있으면 뺀다
  const range = from ? `--cherry-pick --right-only ${from}...${to}` : to;
  try {
    const out = execSync(`git log ${range} --pretty=format:%s`, {
      cwd: PROJECT_ROOT,
    }).toString();
    return out.split("\n").filter((l) => l.trim());
  } catch (err) {
    return [];
  }
}

function classify(message) {
  for (const { regex, group } of GROUP_MAP) {
    if (regex.test(message)) {
      return { group, text: message.replace(regex, "").trim() };
    }
  }
  return { group: "기타", text: message.trim() };
}

function buildEntry(version, commits) {
  const today = new Date().toISOString().slice(0, 10);
  const groups = {};
  for (const msg of commits) {
    const { group, text } = classify(msg);
    if (!groups[group]) groups[group] = [];
    groups[group].push(text);
  }
  let out = `## [${version}] - ${today}\n\n`;
  const order = ["추가", "수정", "문서", "리팩터", "기타"];
  for (const g of order) {
    if (!groups[g] || groups[g].length === 0) continue;
    out += `### ${g}\n`;
    for (const t of groups[g]) out += `- ${t}\n`;
    out += `\n`;
  }
  return out;
}

function prependToChangelog(entry, { dryRun = false } = {}) {
  let existing = "";
  if (fs.existsSync(CHANGELOG)) {
    existing = fs.readFileSync(CHANGELOG, "utf-8");
  } else {
    existing = "# Changelog\n\n";
  }
  // 기존 내용 중 `# Changelog` 헤더 뒤에 삽입
  let updated;
  if (/^# Changelog\n/.test(existing)) {
    updated = existing.replace(
      /^(# Changelog\n+)/,
      `$1${entry}`
    );
  } else {
    updated = `# Changelog\n\n${entry}${existing}`;
  }
  if (!dryRun) {
    fs.writeFileSync(CHANGELOG, updated, "utf-8");
  }
  return updated;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.version) {
    console.error("사용: node changelog-gen.js --version <x.y.z> [--from <ref>] [--to <ref>] [--dry-run]");
    process.exit(2);
  }
  const from = args.from || lastTag();
  const commits = dropReleased(listCommits(from, args.to || "HEAD"), releasedPrs(releaseRecordTexts(args.version)));

  if (commits.length === 0) {
    console.log(
      JSON.stringify({
        version: args.version,
        from,
        commits: [],
        reason: "no_commits",
      })
    );
    process.exit(0);
  }

  const entry = buildEntry(args.version, commits);
  if (args.dryRun) {
    console.log(JSON.stringify({ version: args.version, from, commits: commits.length, entryPreview: entry }));
  } else {
    prependToChangelog(entry);
    console.log(JSON.stringify({ version: args.version, from, commits: commits.length, written: "CHANGELOG.md" }));
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a.startsWith("--version=")) args.version = a.slice(10);
    else if (a === "--version") args.version = argv[++i];
    else if (a.startsWith("--from=")) args.from = a.slice(7);
    else if (a === "--from") args.from = argv[++i];
    else if (a.startsWith("--to=")) args.to = a.slice(5);
    else if (a === "--to") args.to = argv[++i];
  }
  return args;
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(JSON.stringify({ failed: true, error: err.message }));
    process.exit(1);
  }
}

module.exports = { releasedPrs, dropReleased, classify, buildEntry };

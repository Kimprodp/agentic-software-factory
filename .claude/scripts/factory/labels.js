#!/usr/bin/env node
/**
 * labels.js — 이슈와 PR 의 라벨을 저장소에 맞춘다
 *
 *   node .claude/scripts/factory/labels.js check   # 저장소에 없는 라벨을 보인다. 없으면 종료 코드 1
 *   node .claude/scripts/factory/labels.js sync    # 없는 라벨을 만들고, 쓰인 적 없는 GitHub 기본 라벨(bug, enhancement 등)을 삭제한다. 팩토리 라벨은 바꾸거나 지우지 않는다
 *   node .claude/scripts/factory/labels.js list    # labels.json 의 라벨을 묶음별로 보인다. 저장소에 접근하지 않는다
 *
 * 라벨 목록은 .claude/factory/labels.json 이다. 이슈와 PR 이 같은 목록을 쓴다. 「유형」 묶음의 라벨은 kind 로 이슈의 종류(버그, 장애, 기능 …)를 정한다.
 * 「유형」 라벨로 바꾸기 전의 「종류: <값>」 라벨이 붙은 이슈도 kindOf 가 같은 종류로 읽는다. 서비스 목록(docs/engineering/services.yaml)에 서비스가 여럿이면
 * 서비스마다 「서비스: <이름>」 라벨을 더한다(이슈 분류에서 문제가 난 서비스 표시). GitHub 저장소에 gh 로 접근한다(GH_TOKEN 이나 gh auth).
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const LABELS_PATH = path.join(__dirname, "..", "..", "factory", "labels.json");

/** labels.json 을 라벨 하나씩 펼친다. 묶음의 색을 항목이 물려받는다 */
function list(file = LABELS_PATH) {
  const spec = JSON.parse(fs.readFileSync(file, "utf-8"));
  const out = [];
  for (const g of spec.groups) {
    for (const l of g.labels) out.push({ name: l.name, color: l.color || g.color, description: l.description || "", group: g.name, kind: l.kind || "" });
  }
  return out;
}

/** 묶음 이름으로 고른다. 예: names("상태") → ["상태: 분류됨", ...] */
function names(group, file = LABELS_PATH) {
  return list(file).filter((l) => !group || l.group === group).map((l) => l.name);
}

// 「유형」 묶음 이전의 종류 라벨. 그때 붙은 이슈도 같은 종류로 읽는다
const LEGACY_KINDS = { "종류: 버그": "버그", "종류: 기능 요청": "기능", "종류: 질문": "질문", "종류: 장애": "장애", "종류: 개선": "개선", "종류: 인프라 개선": "인프라" };

/** 라벨 이름 → 종류. 「유형」 묶음의 kind 와 옛 종류 라벨 */
function kindMap(file = LABELS_PATH) {
  const map = { ...LEGACY_KINDS };
  for (const l of list(file)) if (l.kind) map[l.name] = l.kind;
  return map;
}

/** 라벨 목록에서 이슈의 종류(버그, 장애, 기능 …). 종류 라벨이 없으면 "". 순수 함수라 시험한다 */
function kindOf(labels, file = LABELS_PATH) {
  const map = kindMap(file);
  const hit = (labels || []).map((l) => (typeof l === "string" ? l : l.name)).find((n) => map[n]);
  return hit ? map[hit] : "";
}

/** 종류의 유형 라벨 이름. 예: kindLabel("개선") → "💡 개선" */
function kindLabel(kind, file = LABELS_PATH) {
  const l = list(file).find((x) => x.kind === kind);
  return l ? l.name : "";
}

/** 그 종류로 읽는 라벨 전부(유형 라벨과 옛 종류 라벨). 라벨로 이슈를 조회할 때 쓴다 */
function kindLabels(kind, file = LABELS_PATH) {
  return Object.entries(kindMap(file)).filter(([, k]) => k === kind).map(([n]) => n).sort((a, b) => (a.startsWith("종류: ") ? 1 : 0) - (b.startsWith("종류: ") ? 1 : 0));
}

/** 서비스 목록의 서비스 라벨. 서비스가 하나면 없음 */
function serviceLabels(root = ".") {
  const cfg = require("./services").load(root);
  if (cfg.single) return [];
  return Object.keys(cfg.services).map((n) => ({ name: `서비스: ${n}`, color: "5319e7", description: `${n} 서비스(services.yaml)`, group: "서비스" }));
}

// GitHub 가 새 저장소에 넣는 기본 라벨
const GITHUB_DEFAULTS = ["bug", "documentation", "duplicate", "enhancement", "good first issue", "help wanted", "invalid", "question", "wontfix"];

/** 저장소에 있는 라벨 가운데 GitHub 기본 라벨. 순수 함수 */
function defaultsToPrune(existing) {
  return existing.filter((n) => GITHUB_DEFAULTS.includes(n));
}

function missing(wanted, existing) {
  const have = new Set(existing);
  return wanted.filter((l) => !have.has(l.name));
}

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf-8", input, timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.join(" ")} 실패: ${(r.stderr || (r.error && r.error.message) || "").trim()}`);
  return r.stdout;
}

function existingLabels() {
  const out = gh(["api", "--paginate", "repos/{owner}/{repo}/labels?per_page=100", "--jq", ".[].name"]);
  return out.split(/\r?\n/).filter(Boolean);
}

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === "list") {
    let group = null;
    for (const l of list()) {
      if (l.group !== group) console.log(`${group === null ? "" : "\n"}[${(group = l.group)}]`);
      console.log(`  ${l.name}${l.kind ? ` (종류 ${l.kind})` : ""} #${l.color}  ${l.description}`);
    }
    process.exit(0);
  }
  try {
    const lack = missing([...list(), ...serviceLabels()], existingLabels());
    if (cmd === "check") {
      if (!lack.length) {
        console.log("라벨이 모두 있다");
        process.exit(0);
      }
      console.log(`없는 라벨 ${lack.length}개: ${lack.map((l) => l.name).join(", ")}`);
      console.log("만들려면: node .claude/scripts/factory/labels.js sync");
      process.exit(1);
    } else if (cmd === "sync") {
      for (const l of lack) {
        gh(["api", "repos/{owner}/{repo}/labels", "--method", "POST", "--input", "-"], JSON.stringify({ name: l.name, color: l.color, description: l.description.slice(0, 100) }));
        console.log(`만듦: ${l.name}`);
      }
      console.log(lack.length ? `라벨 ${lack.length}개를 만들었다` : "라벨이 모두 있다");
      // GitHub 가 저장소를 만들 때 넣는 기본 라벨은 팩토리 체계와 뜻이 겹친다. 쓰인 적이 없는 것만 삭제하고, 쓰인 것은 알린다
      const prune = defaultsToPrune(existingLabels());
      const repo = prune.length ? (process.env.GITHUB_REPOSITORY || gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim()) : "";
      for (const name of prune) {
        const used = gh(["api", `search/issues?q=${encodeURIComponent(`repo:${repo} label:"${name}"`)}`, "--jq", ".total_count"]).trim();
        if (used !== "0") {
          console.log(`기본 라벨 유지(이슈나 PR ${used}건에 쓰임): ${name}. 팩토리 라벨로 바꾼 뒤 삭제한다`);
          continue;
        }
        gh(["api", "-X", "DELETE", `repos/{owner}/{repo}/labels/${encodeURIComponent(name)}`]);
        console.log(`기본 라벨 삭제: ${name}`);
      }
    } else {
      console.log("사용법: labels.js check | sync | list");
      process.exit(2);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { list, names, missing, defaultsToPrune, GITHUB_DEFAULTS, serviceLabels, kindMap, kindOf, kindLabel, kindLabels, LEGACY_KINDS, LABELS_PATH };

#!/usr/bin/env node
/**
 * workflow-split.js — 분리 저장소 구성의 워크플로 생성. 워크플로 템플릿 하나에서 호출 파일과 재사용 워크플로를 만든다
 *
 *   node .claude/scripts/factory/workflow-split.js <템플릿.yml>... --work-repo <owner/name> [--out <폴더>] [--ref main]
 *   node .claude/scripts/factory/workflow-split.js sync [<원본 파일>]     .factory/workflows/ 의 원본에서 .github/workflows/ 의 두 파일을 다시 생성
 *
 * 분리 저장소 구성에서 프로젝트에 맞게 고친 워크플로의 원본은 .factory/workflows/<이름>.yml(작업 저장소)에 둔다.
 * .github/workflows/ 의 두 파일은 생성물이므로 원본을 고친다. 원본을 편집하면 편집 후 검사 훅이 sync 를 실행한다.
 * 분리 저장소 구성에서 제품 저장소에는 팩토리 파일과 문서가 없다. 그래서 워크플로를 둘로 나눈다.
 *   <이름>.yml       호출 파일. 제품 저장소에 둔다. 원래 트리거(on)와 권한만 두고, 작업 저장소의 재사용 워크플로를 호출한다(비밀값은 inherit)
 *   <이름>-impl.yml  재사용 워크플로. 작업 저장소에 둔다. 원래 작업을 그대로 두고, 제품 저장소를 체크아웃할 때마다 작업 저장소를 같은 폴더에 받는다
 * 호출 파일에는 주석과 팩토리 경로를 두지 않는다. 재사용 워크플로는 호출한 제품 저장소의 맥락(저장소, 이벤트, 변수, 비밀값)으로 실행된다.
 * 작업 저장소는 GitHub App 토큰으로 받는다. App 을 작업 저장소에도 설치해야 한다. 브랜치는 PR 이면 같은 이름의 작업 저장소 브랜치, 없으면 main.
 * 러너가 만드는 App 토큰은 제품 저장소와 작업 저장소에 함께 쓸 수 있게 범위를 넓힌다(작업 저장소에 기록과 PR).
 *
 * 규칙: 외부 의존성 없음. 템플릿을 텍스트로 변환하여 주석과 순서를 유지한다.
 */

const fs = require("fs");
const path = require("path");
const { IMPL_SUFFIX } = require("./repo-layout");

const APP_TOKEN_ACTION = "actions/create-github-app-token@fee1f7d63c2ff003460e3d139729b119787bc349 # v2.2.2";

/** 맨 위 키 블록 위치. { key: [시작 줄, 끝 줄(제외)] }. 순수 함수 */
function topBlocks(lines) {
  const out = {};
  let cur = null;
  lines.forEach((l, i) => {
    const m = l.match(/^([A-Za-z_-]+):/);
    if (m) {
      if (cur) out[cur][1] = i;
      cur = m[1];
      out[cur] = [i, lines.length];
    }
  });
  return out;
}

/** 블록에서 주석 줄과 줄 끝 주석을 지운다(따옴표 안의 # 은 남긴다). 순수 함수 */
function stripComments(blockLines) {
  return blockLines
    .filter((l) => !/^\s*#/.test(l))
    .map((l) => {
      let q = null;
      for (let i = 0; i < l.length; i++) {
        const c = l[i];
        if (q) { if (c === q) q = null; continue; }
        if (c === "'" || c === '"') q = c;
        else if (c === "#" && (i === 0 || /\s/.test(l[i - 1]))) return l.slice(0, i).replace(/\s+$/, "");
      }
      return l;
    })
    .filter((l, i, a) => l.trim() || (i > 0 && a[i - 1].trim()));
}

/** workflow_dispatch 입력 목록. [{ name, type, def, description }]. 순수 함수 */
function dispatchInputs(onLines) {
  const out = [];
  const i = onLines.findIndex((l) => /^  workflow_dispatch:/.test(l));
  if (i < 0) return out;
  const j = onLines.findIndex((l, k) => k > i && /^    inputs:/.test(l));
  if (j < 0) return out;
  let cur = null;
  for (let k = j + 1; k < onLines.length; k++) {
    const l = onLines[k];
    if (/^ {0,4}\S/.test(l) && !/^\s*#/.test(l)) break;
    const name = l.match(/^      ([A-Za-z0-9_-]+):\s*$/);
    if (name) { cur = { name: name[1], type: "string", def: undefined, description: "" }; out.push(cur); continue; }
    if (!cur) continue;
    const kv = l.match(/^        (type|default|description):\s*(.*)$/);
    if (kv) {
      if (kv[1] === "type") cur.type = kv[2].trim() === "boolean" ? "boolean" : kv[2].trim() === "number" ? "number" : "string";
      if (kv[1] === "default") cur.def = kv[2].trim();
      if (kv[1] === "description") cur.description = kv[2].trim();
    }
  }
  return out;
}

const LEVEL = { none: 0, read: 1, write: 2 };

/** 권한 블록들의 합집합(높은 수준). 순수 함수 */
function unionPermissions(lines) {
  const perm = {};
  let inPerm = -1;
  for (const l of lines) {
    const m = l.match(/^(\s*)permissions:\s*(.*)$/);
    if (m) {
      const v = m[2].replace(/#.*$/, "").trim();
      if (v === "write-all" || v === "read-all") perm["*"] = v;
      inPerm = v ? -1 : m[1].length;
      continue;
    }
    if (inPerm >= 0) {
      const kv = l.match(/^(\s*)([a-z-]+):\s*(read|write|none)\b/);
      if (kv && kv[1].length > inPerm) {
        if ((LEVEL[kv[3]] || 0) > (LEVEL[perm[kv[2]]] || 0)) perm[kv[2]] = kv[3];
        continue;
      }
      if (l.trim() && !/^\s*#/.test(l)) inPerm = -1;
    }
  }
  return perm;
}

function quote(s) {
  return JSON.stringify(String(s));
}

/** 호출 파일. 순수 함수 */
function callerFile(lines, blocks, { name, workRepo, ref = "main" }) {
  const out = [];
  for (const key of ["name", "run-name"]) if (blocks[key]) out.push(...lines.slice(...blocks[key]).filter((l) => l.trim() && !/^\s*#/.test(l)));
  out.push("");
  out.push(...stripComments(lines.slice(...blocks.on)));
  out.push("", "permissions: {}", "", "jobs:", "  run:");
  const perm = unionPermissions(lines.slice(blocks.jobs[0]).concat(blocks.permissions ? lines.slice(...blocks.permissions) : []));
  const keys = Object.keys(perm).filter((k) => k !== "*" && perm[k] !== "none").sort();
  if (perm["*"]) out.push(`    permissions: ${perm["*"]}`);
  else if (keys.length) { out.push("    permissions:"); for (const k of keys) out.push(`      ${k}: ${perm[k]}`); }
  else out.push("    permissions: {}");
  out.push(`    uses: ${workRepo}/.github/workflows/${name}${IMPL_SUFFIX}@${ref}`, "    secrets: inherit");
  const inputs = dispatchInputs(lines.slice(...blocks.on));
  if (inputs.length) {
    out.push("    with:");
    for (const p of inputs) {
      const expr = p.type === "boolean" ? `\${{ inputs.${p.name} == true }}` : p.type === "number" ? `\${{ inputs.${p.name} || 0 }}` : `\${{ inputs.${p.name} || '' }}`;
      out.push(`      ${p.name}: ${expr}`);
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

/** 작업 저장소를 받는 단계. indent 는 단계 목록의 들여쓰기(「- 」 앞). 순수 함수 */
function workCheckoutSteps(indent, { workRepo, n, persist }) {
  const [owner, repo] = workRepo.split("/");
  const p = " ".repeat(indent);
  const id = `work-token${n ? `-${n}` : ""}`;
  return [
    `${p}- name: 작업 저장소 토큰`,
    `${p}  id: ${id}`,
    `${p}  uses: ${APP_TOKEN_ACTION}`,
    `${p}  with:`,
    `${p}    app-id: \${{ secrets.FACTORY_APP_ID }}`,
    `${p}    private-key: \${{ secrets.FACTORY_APP_PRIVATE_KEY }}`,
    `${p}    owner: ${owner}`,
    `${p}    repositories: ${repo}`,
    `${p}- name: 작업 저장소 받기`,
    `${p}  env:`,
    `${p}    WORK_TOKEN: \${{ steps.${id}.outputs.token }}`,
    `${p}    HEAD_REF: \${{ github.head_ref }}`,
    `${p}    PERSIST: "${persist ? "true" : "false"}"`,
    `${p}  run: |`,
    `${p}    set -eu`,
    `${p}    url="https://github.com/${workRepo}.git"`,
    `${p}    auth="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$WORK_TOKEN" | base64 -w0)"`,
    `${p}    ref=main`,
    `${p}    if [ -n "$HEAD_REF" ] && git -c http.extraheader="$auth" ls-remote --exit-code --heads "$url" "$HEAD_REF" >/dev/null 2>&1; then ref="$HEAD_REF"; fi`,
    `${p}    d="$PWD/.git/work"`,
    `${p}    git init -q --bare "$d"`,
    `${p}    git --git-dir="$d" config core.bare false`,
    `${p}    git --git-dir="$d" remote add origin "$url"`,
    `${p}    git --git-dir="$d" -c http.extraheader="$auth" fetch -q --depth 1 origin "$ref:refs/remotes/origin/$ref"`,
    `${p}    git --git-dir="$d" symbolic-ref HEAD "refs/heads/$ref"`,
    `${p}    git --git-dir="$d" --work-tree="$PWD" reset -q --hard "origin/$ref"`,
    `${p}    if [ "$PERSIST" = true ]; then git --git-dir="$d" config http.https://github.com/.extraheader "$auth"; fi`,
    `${p}    node .claude/scripts/factory/repo-layout.js excludes`,
  ];
}

/** 재사용 워크플로. 순수 함수 */
function implFile(lines, blocks, { workRepo }) {
  const onBlock = lines.slice(...blocks.on);
  const inputs = dispatchInputs(onBlock);
  const newOn = ["on:", "  workflow_call:"];
  if (inputs.length) {
    newOn.push("    inputs:");
    for (const p of inputs) {
      newOn.push(`      ${p.name}:`, `        type: ${p.type}`, "        required: false");
      if (p.def !== undefined) newOn.push(`        default: ${p.def}`);
      if (p.description) newOn.push(`        description: ${p.description}`);
    }
  }
  const out = [];
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i === blocks.on[0]) { out.push(...newOn, ""); i = blocks.on[1] - 1; continue; }
    const l = lines[i];
    // 러너가 만드는 App 토큰을 작업 저장소에도 쓸 수 있게 범위를 넓힌다
    const appStep = l.match(/^(\s*)uses: actions\/create-github-app-token@/);
    if (appStep) {
      out.push(l);
      let j = i + 1;
      const ind = appStep[1].length;
      while (j < lines.length && (lines[j].match(/^(\s*)/)[1].length > ind - 2 && !/^\s*- /.test(lines[j]) || !lines[j].trim())) {
        out.push(lines[j]);
        if (/^\s*with:\s*$/.test(lines[j])) {
          const sub = " ".repeat(lines[j].match(/^(\s*)/)[1].length + 2);
          const rest = lines.slice(j + 1, j + 8).join("\n");
          if (!/repositories:/.test(rest)) out.push(`${sub}owner: \${{ github.repository_owner }}`, `${sub}repositories: \${{ github.event.repository.name }},${workRepo.split("/")[1]}`);
        }
        j++;
      }
      i = j - 1;
      continue;
    }
    out.push(l);
    const co = l.match(/^(\s*)(- )?(?:uses: )actions\/checkout@/) || (/^\s*- name:/.test(l) && /^\s*uses: actions\/checkout@/.test(lines[i + 1] || "") ? null : null);
    if (co) {
      // 단계 끝까지 복사한 뒤 작업 저장소 받기 단계를 넣는다
      const stepIndent = co[2] ? co[1].length : co[1].length - 2;
      let j = i + 1;
      const body = [];
      while (j < lines.length) {
        const m = lines[j].match(/^(\s*)/)[1].length;
        if (lines[j].trim() && (m <= stepIndent)) break;
        body.push(lines[j]);
        j++;
      }
      while (body.length && !body[body.length - 1].trim()) { body.pop(); j--; }
      out.push(...body);
      const persist = /persist-credentials:\s*true/.test(body.join("\n"));
      out.push(...workCheckoutSteps(stepIndent, { workRepo, n: n++, persist }));
      i = j - 1;
    }
  }
  return out.join("\n").replace(/\n?$/, "\n");
}

/** 템플릿 하나를 호출 파일과 재사용 워크플로로 나눈다. 순수 함수 */
function split(text, { name, workRepo, ref = "main" }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(workRepo || "")) throw new Error("작업 저장소(owner/name)가 필요하다");
  const lines = String(text).replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const blocks = topBlocks(lines);
  if (!blocks.on || !blocks.jobs) throw new Error(`${name}: on 과 jobs 가 필요하다`);
  return { caller: callerFile(lines, blocks, { name, workRepo, ref }), impl: implFile(lines, blocks, { workRepo }) };
}

// 분리 저장소 구성에서 프로젝트에 맞게 고친 워크플로 원본을 두는 곳(작업 저장소). .github/workflows/ 의 두 파일은 여기서 생성한다
const SOURCE_DIR = path.join(".factory", "workflows");

/** 원본 폴더의 워크플로를 모두 다시 생성한다. 바꾼 파일 이름 목록을 반환한다 */
function syncAll(dir = ".", only) {
  const cfg = (() => { try { return require("./yaml-lite").parse(fs.readFileSync(path.join(dir, ".factory", "config.yaml"), "utf-8")) || {}; } catch { return {}; } })();
  const repo = cfg.repo || {};
  // 작업 저장소를 CI 와 연결하지 않는 구성(repo.work_ci: false)은 워크플로를 .github/workflows/ 에 직접 두므로 생성하지 않는다
  if (repo.layout !== "split" || repo.work_ci === false) return [];
  if (!repo.work_repo) throw new Error("repo.work_repo 가 없다(.factory/config.yaml)");
  const src = path.join(dir, SOURCE_DIR);
  if (!fs.existsSync(src)) return [];
  const out = path.join(dir, ".github", "workflows");
  fs.mkdirSync(out, { recursive: true });
  const done = [];
  for (const f of fs.readdirSync(src).filter((x) => /\.ya?ml$/.test(x))) {
    if (only && path.basename(only) !== f) continue;
    const name = f.replace(/\.ya?ml$/, "");
    const r = split(fs.readFileSync(path.join(src, f), "utf-8"), { name, workRepo: repo.work_repo });
    for (const [file, text] of [[`${name}.yml`, r.caller], [`${name}${IMPL_SUFFIX}`, r.impl]]) {
      const p = path.join(out, file);
      if (!fs.existsSync(p) || fs.readFileSync(p, "utf-8") !== text) { fs.writeFileSync(p, text); done.push(file); }
    }
  }
  return done;
}

function main(argv) {
  if (argv[0] === "sync") {
    const done = syncAll(".", argv[1]);
    console.log(done.length ? `생성: ${done.join(", ")}` : "바뀐 워크플로 없음");
    return 0;
  }
  const files = argv.filter((a, i) => !a.startsWith("--") && !["--work-repo", "--out", "--ref"].includes(argv[i - 1]));
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const workRepo = opt("--work-repo");
  const outDir = opt("--out") || path.join(".github", "workflows");
  if (!files.length || !workRepo) {
    console.error("사용법: workflow-split.js <템플릿.yml>... --work-repo <owner/name> [--out <폴더>] [--ref main]");
    return 2;
  }
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of files) {
    const name = path.basename(f).replace(/\.ya?ml$/, "");
    const r = split(fs.readFileSync(f, "utf-8"), { name, workRepo, ref: opt("--ref") || "main" });
    fs.writeFileSync(path.join(outDir, `${name}.yml`), r.caller);
    fs.writeFileSync(path.join(outDir, `${name}${IMPL_SUFFIX}`), r.impl);
    console.log(`${name}: ${name}.yml(제품 저장소), ${name}${IMPL_SUFFIX}(작업 저장소)`);
  }
  return 0;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}

module.exports = { split, syncAll, SOURCE_DIR, dispatchInputs, unionPermissions, topBlocks, stripComments };

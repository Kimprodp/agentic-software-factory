#!/usr/bin/env node
/**
 * security-tools.js — CI 의 보안 검사 도구를 정한 버전과 체크섬으로 받는다(Linux x64 러너)
 *
 *   node .claude/scripts/factory/security-tools.js install <폴더> [도구...]  # 도구를 받아 체크섬을 확인하고 <폴더> 에 실행 파일로 둔다
 *                                                                        도구 이름을 주면 그 도구만, 없으면 변경 검사 묶음(DEFAULT_SET)
 *   node .claude/scripts/factory/security-tools.js list                      # 도구와 버전을 출력한다
 *   node .claude/scripts/factory/security-tools.js semgrep-image             # 정적 분석(Semgrep) 이미지(다이제스트 고정)를 출력한다
 *   node .claude/scripts/factory/security-tools.js sarif-summary <파일>      # 정적 분석 결과(SARIF)의 지적 수와 목록을 출력한다
 *
 * 도구 액션(uses:)을 쓰지 않고 실행 파일을 직접 받는다. 액션 태그가 바뀌어 도구가 비밀값 탈취 도구로 바뀐 사고
 * (2026-03 trivy-action 등)를 피하고, 받은 파일이 정한 체크섬과 다르면 설치하지 않는다.
 * 받지 못하거나 체크섬이 다르면 종료 코드 1 이다. CI 의 보안 검사는 도구가 없으면 실패한다.
 *
 * 버전을 올릴 때: 도구의 새 릴리스가 나오고 일주일 이상 지난 판을 고른다. 릴리스의 체크섬 파일(없으면 직접 받은 파일)에서
 * sha256 을 확인해 아래 TOOLS 를 고치고, 팩토리 저장소의 시험을 돌린다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const TOOLS = [
  {
    name: "gitleaks",
    purpose: "비밀값 검사",
    version: "8.30.1",
    url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
    sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
    archive: "tar.gz",
    bin: "gitleaks",
  },
  {
    name: "osv-scanner",
    purpose: "의존성 취약점 검사",
    version: "2.7.0",
    url: "https://github.com/google/osv-scanner/releases/download/v2.7.0/osv-scanner_linux_amd64",
    sha256: "160c6253e2922e9e0a6a9771c5c4c40a4b3c6090b34a3cdd5e80c96cc2e4218b",
    archive: null,
    bin: "osv-scanner",
  },
  {
    name: "actionlint",
    purpose: "워크플로 문법 검사",
    version: "1.7.12",
    url: "https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz",
    sha256: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    archive: "tar.gz",
    bin: "actionlint",
  },
  {
    name: "grype",
    purpose: "이미지 취약점 검사",
    version: "0.121.0",
    url: "https://github.com/anchore/grype/releases/download/v0.121.0/grype_0.121.0_linux_amd64.tar.gz",
    sha256: "64e07133d3486115de647a66581461dccf5c732748a0a3119077395565f15519",
    archive: "tar.gz",
    bin: "grype",
  },
  {
    name: "syft",
    purpose: "이미지 구성 목록(SBOM)",
    version: "1.55.0",
    url: "https://github.com/anchore/syft/releases/download/v1.55.0/syft_1.55.0_linux_amd64.tar.gz",
    sha256: "bb65249542db5fedeeb4d3f9b018b75e7264dbfbbb10486f044581a92f90490d",
    archive: "tar.gz",
    bin: "syft",
  },
  {
    // v3 은 서명 형식과 옵션이 바뀌었다. 키 서명과 투명성 로그 미기록(--tlog-upload=false) 옵션을 그대로 쓰는 v2 를 쓴다
    name: "cosign",
    purpose: "이미지 서명과 검증(IMAGE_SIGNING=cosign)",
    version: "2.6.5",
    url: "https://github.com/sigstore/cosign/releases/download/v2.6.5/cosign-linux-amd64",
    sha256: "c3b4f5410e608af03a5eb0aaac84a4313d8da131248e08ff1759ac70c79d1644",
    archive: null,
    bin: "cosign",
  },
  {
    name: "oasdiff",
    purpose: "계약(OpenAPI) 하위 호환 검사",
    version: "1.34.1",
    url: "https://github.com/oasdiff/oasdiff/releases/download/v1.34.1/oasdiff_1.34.1_linux_amd64.tar.gz",
    sha256: "75775f65b0adebd26a8e013af51a799342dfdc6262d89efa9e3b7bdf89657d90",
    archive: "tar.gz",
    bin: "oasdiff",
  },
  {
    name: "zizmor",
    purpose: "워크플로 보안 검사",
    version: "1.31.1",
    url: "https://github.com/zizmorcore/zizmor/releases/download/v1.31.1/zizmor-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "d185f726bdaf92df78273217dfdd24ebcd6b0ef48cf3ce776ff5762b6e138c99",
    archive: "tar.gz",
    bin: "zizmor",
  },
];

// 변경 검사(security job)가 받는 묶음. 이미지 검사와 서명 도구는 이미지 job 과 배포 작업이, 계약 검사 도구(oasdiff)는 contracts job 이 이름으로 받는다
const DEFAULT_SET = ["gitleaks", "osv-scanner", "actionlint", "zizmor"];

// 정적 분석 도구. 파이썬 패키지라 실행 파일 하나로 받을 수 없어 공식 이미지를 다이제스트로 고정해 docker 로 돌린다.
// 다이제스트는 내용이 바뀌면 달라지므로 태그를 바꿔치기해도 다른 이미지가 돌지 않는다. 버전을 올릴 때 태그의 다이제스트를 다시 확인한다
const SEMGREP_IMAGE = "semgrep/semgrep:1.182.0@sha256:4a34048c04fef049f71665047f074cffb00cc3d89482f965a5cd151d589237af";

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** 받은 내용이 정한 체크섬과 같은지. 다르면 예외 */
function verify(tool, buf) {
  const got = sha256(buf);
  if (got !== tool.sha256) throw new Error(`${tool.name} ${tool.version} 체크섬이 다르다: 받은 파일 ${got}, 정한 값 ${tool.sha256}`);
  return got;
}

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`받지 못했다(${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/** 설치할 도구. 이름이 없으면 변경 검사 묶음. 모르는 이름은 오류. 순수 함수라 시험한다 */
function pick(names) {
  const want = names && names.length ? names : DEFAULT_SET;
  return want.map((n) => {
    const t = TOOLS.find((x) => x.name === n);
    if (!t) throw new Error(`모르는 도구: ${n} (있는 도구: ${TOOLS.map((x) => x.name).join(", ")})`);
    return t;
  });
}

async function install(dir, names) {
  if (!dir) throw new Error("설치할 폴더를 준다: security-tools.js install <폴더> [도구...]");
  fs.mkdirSync(dir, { recursive: true });
  for (const tool of pick(names)) {
    const buf = await download(tool.url);
    verify(tool, buf);
    const target = path.join(dir, tool.bin);
    if (tool.archive === "tar.gz") {
      const file = path.join(dir, `${tool.name}.tar.gz`);
      fs.writeFileSync(file, buf);
      const r = spawnSync("tar", ["-xzf", file, "-C", dir, tool.bin], { stdio: "inherit" });
      fs.rmSync(file);
      if (r.status !== 0 || !fs.existsSync(target)) throw new Error(`${tool.name} 압축을 풀지 못했다`);
    } else {
      fs.writeFileSync(target, buf);
    }
    fs.chmodSync(target, 0o755);
    console.log(`${tool.name} ${tool.version} (${tool.purpose}) 설치: ${target}`);
  }
}

/** SARIF 결과의 지적 수를 등급별로 센다. 순수 함수라 시험한다 */
function sarifSummary(sarif) {
  const counts = { error: 0, warning: 0, note: 0 };
  const rows = [];
  for (const run of (sarif && sarif.runs) || []) {
    for (const r of run.results || []) {
      const level = r.level || "warning";
      counts[level] = (counts[level] || 0) + 1;
      const loc = ((r.locations || [])[0] || {}).physicalLocation || {};
      rows.push(`${level}\t${r.ruleId || "?"}\t${(loc.artifactLocation || {}).uri || "?"}:${(loc.region || {}).startLine || "?"}`);
    }
  }
  return { counts, rows };
}

module.exports = { TOOLS, DEFAULT_SET, SEMGREP_IMAGE, pick, verify, sha256, sarifSummary };

if (require.main === module) {
  const [cmd, dir, ...names] = process.argv.slice(2);
  if (cmd === "list") {
    for (const t of TOOLS) console.log(`${t.name}\t${t.version}\t${t.purpose}`);
    console.log(`semgrep\t${SEMGREP_IMAGE}\t정적 분석(docker 이미지)`);
  } else if (cmd === "semgrep-image") {
    console.log(SEMGREP_IMAGE);
  } else if (cmd === "sarif-summary") {
    // 정적 분석 결과를 로그와 실행 요약에 남긴다. 파일이 없으면 도구가 돌지 못한 것이라 실패한다
    let sarif;
    try { sarif = JSON.parse(fs.readFileSync(dir, "utf-8")); } catch (e) { console.error(`::error::정적 분석 결과를 읽지 못했다: ${e.message}`); process.exit(1); }
    const { counts, rows } = sarifSummary(sarif);
    const line = `정적 분석 지적: ERROR ${counts.error}, WARNING ${counts.warning}, NOTE ${counts.note}`;
    console.log(line);
    for (const r of rows.slice(0, 200)) console.log(r);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  } else if (cmd === "install") {
    install(dir, names).catch((e) => {
      console.error(`::error::${e.message}`);
      process.exit(1);
    });
  } else {
    console.error("사용법: security-tools.js install <폴더> [도구...] | list | semgrep-image | sarif-summary <파일>");
    process.exit(2);
  }
}

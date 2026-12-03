#!/usr/bin/env node
/**
 * deploy/runner/jit.js — 배포 전용 러너의 일회용 등록 정보(JIT 설정)를 GitHub 에서 받는다. 러너 VM 의 runner-loop.sh 가 작업 하나마다 부른다
 *
 *   node deploy/runner/jit.js            # 표준 출력에 encoded_jit_config 한 줄
 *
 * JIT 설정으로 띄운 러너는 작업 하나만 받고 스스로 등록을 지운다. 러너 컨테이너에는 이 일회용 값만 넘기고,
 * 등록 권한이 있는 자격 증명(아래 둘 중 하나)은 러너 VM 의 이 스크립트만 읽는다. 러너 컨테이너 안에서 실행한 작업 코드는 그 자격 증명을 보지 못한다.
 *
 * 환경 변수(deploy/runner/runner.env 에 둔다. 비밀값 파일은 VM 의 root 나 러너 관리 계정만 읽게 둔다)
 *   RUNNER_SCOPE       repo(기본) 또는 org
 *   RUNNER_REPO        owner/name (scope=repo)
 *   RUNNER_ORG         조직 이름 (scope=org)
 *   RUNNER_LABELS      러너 라벨. 쉼표로 나눈다. 저장소 변수 DEPLOY_RUNNER 와 같은 값. 예: deploy-room-booking
 *   RUNNER_GROUP_ID    러너 그룹 번호(기본 1, 조직이면 이 저장소만 쓰는 그룹의 번호)
 *   RUNNER_NAME_PREFIX 러너 이름 앞부분(기본 deploy)
 *   자격 증명(둘 중 하나)
 *     GITHUB_APP_ID, GITHUB_APP_KEY_FILE  조직: 「Self-hosted runners: write」 조직 권한만 가진 러너 관리용 GitHub App 과 그 비밀 키 파일
 *                                         저장소: 「Administration: write」 가 필요하다(저장소 수준 러너 등록 API 의 요구)
 *     GH_TOKEN                            사람의 토큰(시운전, 개인 저장소). 저장소 관리 권한이 있어야 한다
 *
 * 규칙: 외부 의존성 없음(Node 18 이상의 fetch, crypto).
 */

const fs = require("fs");
const crypto = require("crypto");

const API = process.env.GITHUB_API_URL || "https://api.github.com";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** GitHub App 의 JWT(RS256, 10분 미만). now 는 초 단위 */
function appJwt(appId, privateKeyPem, now = Math.floor(Date.now() / 1000)) {
  if (!/^\d+$/.test(String(appId))) throw new Error(`GITHUB_APP_ID 가 숫자가 아니다: ${appId}`);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) }));
  const sig = crypto.createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKeyPem);
  return `${header}.${payload}.${b64url(sig)}`;
}

/** 설정을 읽어 검사한다. 잘못되면 던진다 */
function readConfig(env = process.env) {
  const scope = env.RUNNER_SCOPE || "repo";
  if (!["repo", "org"].includes(scope)) throw new Error(`RUNNER_SCOPE 는 repo 나 org 다: ${scope}`);
  const repo = env.RUNNER_REPO || "";
  const org = env.RUNNER_ORG || "";
  if (scope === "repo" && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error(`RUNNER_REPO 가 owner/name 이 아니다: ${repo}`);
  if (scope === "org" && !/^[A-Za-z0-9-]+$/.test(org)) throw new Error(`RUNNER_ORG 가 조직 이름이 아니다: ${org}`);
  const labels = String(env.RUNNER_LABELS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!labels.length) throw new Error("RUNNER_LABELS 가 비어 있다. 저장소 변수 DEPLOY_RUNNER 와 같은 라벨을 적는다");
  for (const l of labels) if (!/^[A-Za-z0-9_.-]{1,64}$/.test(l)) throw new Error(`라벨이 올바르지 않다: ${l}`);
  const group = Number(env.RUNNER_GROUP_ID || 1);
  if (!Number.isInteger(group) || group < 1) throw new Error(`RUNNER_GROUP_ID 가 올바르지 않다: ${env.RUNNER_GROUP_ID}`);
  const prefix = env.RUNNER_NAME_PREFIX || "deploy";
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(prefix)) throw new Error(`RUNNER_NAME_PREFIX 가 올바르지 않다: ${prefix}`);
  return { scope, repo, org, labels, group, prefix };
}

/** JIT 설정 요청의 주소와 본문 */
function jitRequest(cfg, suffix = crypto.randomBytes(4).toString("hex")) {
  const url = cfg.scope === "org"
    ? `${API}/orgs/${cfg.org}/actions/runners/generate-jitconfig`
    : `${API}/repos/${cfg.repo}/actions/runners/generate-jitconfig`;
  return { url, body: { name: `${cfg.prefix}-${suffix}`, runner_group_id: cfg.group, labels: cfg.labels, work_folder: "_work" } };
}

async function gh(url, token, init = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", ...(init.headers || {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${init.method || "GET"} ${url}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

/** 등록에 쓸 토큰. App 이면 설치 토큰을 새로 받고, 아니면 GH_TOKEN */
async function token(cfg, env = process.env) {
  if (env.GITHUB_APP_ID && env.GITHUB_APP_KEY_FILE) {
    const jwt = appJwt(env.GITHUB_APP_ID, fs.readFileSync(env.GITHUB_APP_KEY_FILE, "utf-8"));
    const inst = await gh(cfg.scope === "org" ? `${API}/orgs/${cfg.org}/installation` : `${API}/repos/${cfg.repo}/installation`, jwt);
    const t = await gh(`${API}/app/installations/${inst.id}/access_tokens`, jwt, { method: "POST" });
    return t.token;
  }
  if (env.GH_TOKEN) return env.GH_TOKEN;
  throw new Error("등록 자격 증명이 없다(GITHUB_APP_ID 와 GITHUB_APP_KEY_FILE, 또는 GH_TOKEN)");
}

async function main() {
  const cfg = readConfig();
  const t = await token(cfg);
  const req = jitRequest(cfg);
  const res = await gh(req.url, t, { method: "POST", body: JSON.stringify(req.body), headers: { "Content-Type": "application/json" } });
  if (!res.encoded_jit_config) throw new Error("GitHub 가 JIT 설정을 주지 않았다");
  process.stdout.write(res.encoded_jit_config + "\n");
  console.error(`[jit] 러너 ${req.body.name} (라벨 ${cfg.labels.join(",")}) 를 작업 하나만 받도록 등록했다`);
}

if (require.main === module) main().catch((e) => { console.error(`[jit] ${e.message}`); process.exit(1); });

module.exports = { appJwt, readConfig, jitRequest, b64url };

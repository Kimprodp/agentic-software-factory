#!/usr/bin/env node
/**
 * registry.js — 이미지 저장소 로그인과 다이제스트 조회. Docker 데몬 없이 동작한다
 *
 *   echo "$TOKEN" | node .claude/scripts/factory/registry.js login <레지스트리> <사용자>   # 인증 정보를 Docker 설정 파일에 쓴다
 *   node .claude/scripts/factory/registry.js digest <이미지:태그>                          # 그 태그가 지금 가리키는 다이제스트(sha256:...)를 출력한다
 *   node .claude/scripts/factory/registry.js tag <이미지:태그> <새 태그>                   # 같은 이미지에 태그를 더한다(다시 빌드하지 않음)
 *
 * 배포 전용 러너(셀프호스티드 러너 컨테이너)에는 Docker 데몬이 없다. docker login 은 데몬에 묻기 때문에 그 러너에서 실패한다.
 * login 은 데몬 대신 $DOCKER_CONFIG/config.json(없으면 ~/.docker/config.json)에 인증 정보를 직접 쓴다.
 * gh attestation verify 와 cosign 이 이 파일을 읽는다. 파일 권한은 600 이다. tag 도 데몬과 buildx 없이 레지스트리 API 로 태그를 더한다.
 *
 * digest 는 배포 대상에 태그 대신 다이제스트를 넘기기 위해 쓴다. 서명을 확인한 뒤 태그가 바뀌어도(같은 이름으로 다른 이미지를 올림)
 * 배포 대상은 확인한 다이제스트의 이미지만 받는다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(",");

/** 이미지 참조를 레지스트리, 저장소, 태그로 나눈다. 레지스트리를 생략하면 Docker Hub 다 */
function parseRef(ref) {
  if (!ref || /\s/.test(ref)) throw new Error(`이미지 참조가 아니다: ${ref}`);
  if (ref.includes("@")) throw new Error(`이미 다이제스트로 지정한 참조다: ${ref}`);
  let rest = ref;
  let registry = "registry-1.docker.io";
  const first = rest.split("/")[0];
  if (rest.includes("/") && (first.includes(".") || first.includes(":") || first === "localhost")) {
    registry = first;
    rest = rest.slice(first.length + 1);
  }
  const last = rest.lastIndexOf(":");
  let tag = "latest";
  if (last > rest.lastIndexOf("/")) {
    tag = rest.slice(last + 1);
    rest = rest.slice(0, last);
  }
  if (registry === "registry-1.docker.io" && !rest.includes("/")) rest = `library/${rest}`;
  if (!/^[a-z0-9]+([._/-][a-z0-9]+)*$/.test(rest)) throw new Error(`저장소 이름이 올바르지 않다: ${rest}`);
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag)) throw new Error(`태그가 올바르지 않다: ${tag}`);
  return { registry, repository: rest, tag };
}

/** WWW-Authenticate: Bearer realm="...",service="...",scope="..." 를 나눈다 */
function parseWwwAuth(header) {
  const m = /^Bearer\s+(.*)$/i.exec(header || "");
  if (!m) return null;
  const out = {};
  for (const p of m[1].matchAll(/(\w+)="([^"]*)"/g)) out[p[1]] = p[2];
  return out.realm ? out : null;
}

function configPath(env = process.env) {
  const dir = env.DOCKER_CONFIG || path.join(os.homedir(), ".docker");
  return path.join(dir, "config.json");
}

function readConfig(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return {}; }
}

/** 설정에 인증 정보를 더한다. 다른 레지스트리의 값은 그대로 둔다 */
function withAuth(config, registry, user, token) {
  if (!registry || !user || !token) throw new Error("레지스트리, 사용자, 토큰이 모두 있어야 한다");
  const next = { ...config, auths: { ...(config.auths || {}) } };
  next.auths[registry] = { auth: Buffer.from(`${user}:${token}`).toString("base64") };
  return next;
}

/** 설정에서 그 레지스트리의 사용자와 토큰을 찾는다. 없으면 null */
function credsFor(config, registry) {
  const auths = (config && config.auths) || {};
  const hit = auths[registry] || auths[`https://${registry}`] || (registry === "registry-1.docker.io" ? auths["https://index.docker.io/v1/"] : null);
  if (!hit || !hit.auth) return null;
  const text = Buffer.from(hit.auth, "base64").toString("utf-8");
  const i = text.indexOf(":");
  return i < 0 ? null : { user: text.slice(0, i), token: text.slice(i + 1) };
}

function login(registry, user, token, env = process.env) {
  const file = configPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const next = withAuth(readConfig(file), registry, user, token);
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

async function bearer(challenge, creds, repository) {
  const url = new URL(challenge.realm);
  if (challenge.service) url.searchParams.set("service", challenge.service);
  url.searchParams.set("scope", challenge.scope || `repository:${repository}:pull`);
  const headers = {};
  if (creds) headers.Authorization = `Basic ${Buffer.from(`${creds.user}:${creds.token}`).toString("base64")}`;
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`레지스트리 토큰을 받지 못했다: ${r.status}`);
  const j = await r.json();
  return j.token || j.access_token;
}

/** 인증이 필요하면 토큰을 받아 다시 요청한다. scope 를 주면 그 범위(예: pull,push)로 받는다 */
async function request(url, init, creds, repository, scope) {
  let r = await fetch(url, init);
  if (r.status !== 401) return r;
  const challenge = parseWwwAuth(r.headers.get("www-authenticate"));
  if (!challenge) throw new Error("레지스트리가 인증 방식을 알려 주지 않았다");
  if (scope) challenge.scope = `repository:${repository}:${scope}`;
  const token = await bearer(challenge, creds, repository);
  return fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
}

async function digest(ref, env = process.env) {
  const { registry, repository, tag } = parseRef(ref);
  const creds = credsFor(readConfig(configPath(env)), registry);
  const url = `https://${registry}/v2/${repository}/manifests/${encodeURIComponent(tag)}`;
  const r = await request(url, { method: "HEAD", headers: { Accept: MANIFEST_TYPES } }, creds, repository);
  if (!r.ok) throw new Error(`${ref}: 이미지를 찾지 못했다(${r.status})`);
  const d = r.headers.get("docker-content-digest") || "";
  if (!/^sha256:[0-9a-f]{64}$/.test(d)) throw new Error(`${ref}: 레지스트리가 다이제스트를 주지 않았다`);
  return d;
}

/** 이미 있는 이미지(src 태그)에 태그 하나를 더한다. 같은 매니페스트를 새 태그로 올릴 뿐 다시 빌드하지 않는다 */
async function tag(src, newTag, env = process.env) {
  const { registry, repository, tag: from } = parseRef(src);
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(newTag || "")) throw new Error(`태그가 올바르지 않다: ${newTag}`);
  const creds = credsFor(readConfig(configPath(env)), registry);
  const base = `https://${registry}/v2/${repository}/manifests/`;
  const got = await request(base + encodeURIComponent(from), { headers: { Accept: MANIFEST_TYPES } }, creds, repository, "pull,push");
  if (!got.ok) throw new Error(`${src}: 이미지를 찾지 못했다(${got.status})`);
  const type = got.headers.get("content-type");
  const body = Buffer.from(await got.arrayBuffer());
  const put = await request(base + encodeURIComponent(newTag), { method: "PUT", headers: { "Content-Type": type }, body }, creds, repository, "pull,push");
  if (!put.ok) throw new Error(`${registry}/${repository}:${newTag}: 태그를 올리지 못했다(${put.status})`);
  return `${registry}/${repository}:${newTag}`;
}

async function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === "login") {
    const [registry, user] = args;
    const token = fs.readFileSync(0, "utf-8").trim();
    const file = login(registry, user, token);
    console.log(`[registry] ${registry} 인증 정보를 ${file} 에 썼다`);
    return 0;
  }
  if (cmd === "digest") {
    console.log(await digest(args[0]));
    return 0;
  }
  if (cmd === "tag") {
    console.log(`[registry] ${await tag(args[0], args[1])} 태그를 더했다`);
    return 0;
  }
  console.error("사용법: registry.js login <레지스트리> <사용자> (토큰은 표준 입력) | digest <이미지:태그> | tag <이미지:태그> <새 태그>");
  return 2;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
}

module.exports = { parseRef, parseWwwAuth, withAuth, credsFor, login, digest, tag, configPath };

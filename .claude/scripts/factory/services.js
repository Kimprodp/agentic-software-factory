#!/usr/bin/env node
/**
 * services.js — 서비스 목록(docs/engineering/services.yaml)을 읽어 바뀐 서비스, 배포 순서, 바뀐 계약을 판정한다
 *
 *   node .claude/scripts/factory/services.js check                                 목록 검사(의존 대상, 순환, 경로)
 *   node .claude/scripts/factory/services.js changed --base <ref> [--head <ref>] [--format lines|json|matrix]
 *       바뀐 서비스와, 그 서비스에 의존하는 서비스. 공통 경로(shared)가 바뀌면 전체. 결과는 의존 순서(제공하는 쪽 먼저)
 *   node .claude/scripts/factory/services.js order [서비스...]                       의존 순서. 이름을 주면 그 서비스만
 *   node .claude/scripts/factory/services.js contracts --base <ref> [--head <ref>]   계약 파일이 바뀐 서비스와 파일
 *   node .claude/scripts/factory/services.js migrations [서비스...]                    마이그레이션 폴더(이름을 주면 그 서비스만)
 *   node .claude/scripts/factory/services.js images                                  서비스 이미지 이름(의존 순서)
 *   node .claude/scripts/factory/services.js tags --head <커밋>                      서비스마다 그 커밋 기준 마지막 변경 커밋
 *       CI 는 바뀐 서비스의 이미지만 빌드하므로, 출시 때 마지막 변경 커밋의 이미지에 출시 빌드 커밋 태그를 더한다(deploy/retag.sh)
 *
 * 목록 파일이 없으면 저장소 전체를 서비스 하나(app, 경로 .)로 본다. 서비스가 하나인 프로젝트는 지금과 같이 동작한다.
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const yaml = require("./yaml-lite");

const LIST = path.join("docs", "engineering", "services.yaml");

/** 목록을 읽는다. 없으면 서비스 하나 */
function load(root = ".") {
  const p = path.join(root, LIST);
  if (!fs.existsSync(p)) return { services: { app: { path: ".", depends_on: [] } }, shared: [], single: true };
  const raw = yaml.parse(fs.readFileSync(p, "utf-8")) || {};
  const services = {};
  for (const [name, s] of Object.entries(raw.services || {})) {
    services[name] = { ...(s || {}), path: String((s && s.path) || name).replace(/\/+$/, ""), depends_on: (s && s.depends_on) || [] };
  }
  return { services, shared: raw.shared || [], single: Object.keys(services).length <= 1 };
}

const under = (file, dir) => dir === "." || file === dir || file.startsWith(dir + "/");

/** 의존 순서(제공하는 쪽 먼저). 순환이 있으면 오류 */
function order(cfg, names) {
  const out = [];
  const state = {};
  const visit = (n, trail) => {
    if (state[n] === 2) return;
    if (state[n] === 1) throw new Error(`서비스 의존이 순환한다: ${[...trail, n].join(" → ")}`);
    state[n] = 1;
    for (const d of cfg.services[n].depends_on) if (cfg.services[d]) visit(d, [...trail, n]);
    state[n] = 2;
    out.push(n);
  };
  for (const n of Object.keys(cfg.services).sort()) visit(n, []);
  return names ? out.filter((n) => names.includes(n)) : out;
}

/** 목록 검사. 문제 목록을 돌려준다 */
function check(cfg, root = ".") {
  const problems = [];
  for (const [n, s] of Object.entries(cfg.services)) {
    for (const d of s.depends_on) if (!cfg.services[d]) problems.push(`${n}: 의존 대상 ${d} 가 목록에 없다`);
    if (!fs.existsSync(path.join(root, s.path))) problems.push(`${n}: 경로 ${s.path} 가 없다`);
    for (const k of ["migrations", "contract"]) if (s[k] && !fs.existsSync(path.join(root, s[k]))) problems.push(`${n}: ${k} ${s[k]} 가 없다`);
  }
  try {
    order(cfg);
  } catch (e) {
    problems.push(e.message);
  }
  return problems;
}

/** 바뀐 파일 목록으로 바뀐 서비스와 의존 서비스를 판정한다. 순수 함수라 시험한다 */
function affected(cfg, files) {
  const names = Object.keys(cfg.services);
  const direct = new Set();
  if (files.some((f) => cfg.shared.some((s) => under(f, String(s).replace(/\/+$/, ""))))) names.forEach((n) => direct.add(n));
  for (const f of files) {
    for (const n of names) {
      const s = cfg.services[n];
      if (under(f, s.path) || [s.migrations, s.contract].filter(Boolean).some((p) => under(f, p))) direct.add(n);
    }
  }
  const all = new Set(direct);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of names) {
      if (!all.has(n) && cfg.services[n].depends_on.some((d) => all.has(d))) {
        all.add(n);
        grew = true;
      }
    }
  }
  return { direct: order(cfg, [...direct]), all: order(cfg, [...all]) };
}

/** 계약 파일이 바뀐 서비스. 순수 함수라 시험한다 */
function changedContracts(cfg, files) {
  return order(cfg)
    .filter((n) => cfg.services[n].contract && files.includes(cfg.services[n].contract))
    .map((n) => ({ service: n, file: cfg.services[n].contract, consumers: order(cfg).filter((c) => cfg.services[c].depends_on.includes(n)) }));
}

/** 서비스 이미지가 마지막으로 빌드된 커밋: 서비스 경로, 마이그레이션, 계약, 공통 경로를 마지막으로 바꾼 커밋 */
function lastChange(cfg, name, head) {
  const s = cfg.services[name];
  const paths = [s.path, s.migrations, s.contract, ...cfg.shared].filter(Boolean).map(String);
  return execFileSync("git", ["log", "-1", "--format=%H", head, "--", ...paths], { encoding: "utf-8" }).trim();
}

function diffFiles(base, head) {
  return execFileSync("git", ["diff", "--name-only", `${base}...${head}`], { encoding: "utf-8" }).split("\n").map((s) => s.trim()).filter(Boolean);
}

function arg(argv, name, def) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : def;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const cfg = load();
  try {
    if (cmd === "check") {
      const p = check(cfg);
      if (p.length) {
        p.forEach((x) => console.error(x));
        process.exit(1);
      }
      console.log(`서비스 목록 이상 없음: ${order(cfg).join(", ")}`);
    } else if (cmd === "changed") {
      const base = arg(argv, "--base");
      if (!base) throw new Error("--base 가 필요하다");
      const r = affected(cfg, diffFiles(base, arg(argv, "--head", "HEAD")));
      const fmt = arg(argv, "--format", "lines");
      if (fmt === "json") console.log(JSON.stringify(r));
      else if (fmt === "matrix") console.log(JSON.stringify({ include: r.all.map((n) => ({ service: n, path: cfg.services[n].path })) }));
      else r.all.forEach((n) => console.log(n));
    } else if (cmd === "order") {
      order(cfg, argv.length > 1 ? argv.slice(1) : undefined).forEach((n) => console.log(n));
    } else if (cmd === "contracts") {
      const base = arg(argv, "--base");
      if (!base) throw new Error("--base 가 필요하다");
      changedContracts(cfg, diffFiles(base, arg(argv, "--head", "HEAD"))).forEach((c) => console.log(`${c.service}\t${c.file}\t${c.consumers.join(",")}`));
    } else if (cmd === "migrations") {
      const names = argv.length > 1 ? argv.slice(1) : undefined;
      order(cfg, names).forEach((n) => cfg.services[n].migrations && console.log(cfg.services[n].migrations));
    } else if (cmd === "images") {
      order(cfg).forEach((n) => cfg.services[n].image && console.log(cfg.services[n].image));
    } else if (cmd === "tags") {
      const head = arg(argv, "--head");
      if (!head) throw new Error("--head 가 필요하다");
      order(cfg).forEach((n) => console.log(`${n}	${cfg.services[n].image || ""}	${lastChange(cfg, n, head)}`));
    } else {
      console.error("사용법: services.js check | changed --base <ref> [--head <ref>] [--format lines|json|matrix] | order [서비스...] | contracts --base <ref> | migrations [서비스...] | images | tags --head <커밋>");
      process.exit(2);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { load, order, check, affected, changedContracts, lastChange, LIST };

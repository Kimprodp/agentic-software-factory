#!/usr/bin/env node
/**
 * catalog.js — 모듈 카탈로그를 정본에서 생성하고 검사한다
 *
 *   node .claude/scripts/factory/catalog.js           docs/engineering/module-catalog.md 를 생성하고 검사 결과를 출력한다
 *   node .claude/scripts/factory/catalog.js check     생성하지 않고 검사만 한다. 위반이 있으면 종료 코드 1
 *   node .claude/scripts/factory/catalog.js deps      모듈마다 동기 호출을 허용할 모듈(calls)을 JSON 으로 출력한다.
 *                                                     코드 경계 검사(ArchUnit, import-linter, Spring Modulith)의 허용 의존 설정을 만들 때 쓴다
 *   node .claude/scripts/factory/catalog.js rules archunit [--package <기준 패키지>] [--class <시험 클래스 FQCN>] [--out <파일>]
 *                                                     카탈로그에서 ArchUnit 경계 시험(자바, 코틀린 모듈)을 생성한다
 *   node .claude/scripts/factory/catalog.js rules depcruise [--out <파일>]
 *                                                     카탈로그에서 dependency-cruiser 경계 설정(Node 등 자바가 아닌 모듈)을 생성한다
 *   node .claude/scripts/factory/catalog.js rules pytest [--open <모듈 ID,...>] [--out <파일>]
 *                                                     카탈로그에서 pytest 경계 시험(파이썬 모듈)을 생성한다. --open 은 하위 모듈을 직접 import 해도 되는 공통 기반 모듈
 *   node .claude/scripts/factory/catalog.js rules verify
 *                                                     생성 표시가 있는 파일을 다시 생성해 비교한다. 카탈로그와 다르면 종료 코드 1(CI)
 *   --draft  설계 중인 초안을 대상으로 한다. 정본과 설계 문서는 .draft/design/final/, 계약은 .draft/design/final/contracts/,
 *            기능 목록은 .draft/plan/requirements.md 를 읽는다. 초안에 없는 문서는 확정본(docs/, contracts/)을 읽는다
 *   카탈로그 정본이 없으면 종료 코드 1 이다. 설계 전 프로젝트에서 검사가 통과한 것처럼 보이지 않게 한다
 *
 * 정본은 두 곳이다.
 *   - docs/engineering/module-catalog.yaml  사람이 정하는 항목: 모듈, 책임, 기획 모듈 소속, 성격, 애그리거트, 수명주기, 의존, 예약 작업, 배치, 진입점
 *   - contracts/*.openapi.yaml, contracts/*.asyncapi.yaml  오퍼레이션, 이벤트, 정책(수신 오퍼레이션)과 담당 기능(x-feature)
 * 대조에 쓰는 문서(있을 때만): docs/product/requirements.md(기능 목록), docs/engineering/services.yaml(실행 단위),
 *   docs/engineering/data-architecture.md(엔티티 소유, 사본, 경계 넘는 참조. 이전 이름 data-model.md 도 읽는다), docs/engineering/event-storming.md(컨텍스트와 구현),
 *   docs/engineering/system-architecture.md(처리 흐름의 시퀀스 다이어그램), docs/progress/milestones.md(마일스톤의 인수 기준)
 * 규칙의 정의는 .claude/rules/product-decomposition.md 4절과 system-architecture 스킬의 모듈 카탈로그 절에 있다.
 * 계약 파일을 읽으려고 yaml 패키지(.claude/package.json)를 쓴다.
 */

const fs = require("fs");
const path = require("path");
let YAML;
try {
  YAML = require("yaml");
} catch {
  YAML = null;
}

const DOCS = {
  yaml: path.join("docs", "engineering", "module-catalog.yaml"),
  md: path.join("docs", "engineering", "module-catalog.md"),
  contracts: "contracts",
  requirements: path.join("docs", "product", "requirements.md"),
  services: path.join("docs", "engineering", "services.yaml"),
  dataModel: [path.join("docs", "engineering", "data-architecture.md"), path.join("docs", "engineering", "data-model.md")],
  eventStorming: path.join("docs", "engineering", "event-storming.md"),
  systemArchitecture: path.join("docs", "engineering", "system-architecture.md"),
  milestones: path.join("docs", "progress", "milestones.md"),
};
const FINAL = path.join(".draft", "design", "final");
/** 설계 초안 경로. 값이 목록이면 앞에서부터 있는 것을 읽는다. 카탈로그 정본과 생성물은 초안에만 둔다 */
const DRAFT = {
  yaml: path.join(FINAL, "module-catalog.yaml"),
  md: path.join(FINAL, "module-catalog.md"),
  contracts: [path.join(FINAL, "contracts"), DOCS.contracts],
  requirements: [path.join(".draft", "plan", "requirements.md"), DOCS.requirements],
  services: [path.join(FINAL, "services.yaml"), DOCS.services],
  dataModel: [path.join(FINAL, "data-architecture.md"), path.join(FINAL, "data-model.md"), ...DOCS.dataModel],
  eventStorming: [path.join(FINAL, "event-storming.md"), DOCS.eventStorming],
  systemArchitecture: [path.join(FINAL, "system-architecture.md"), DOCS.systemArchitecture],
  milestones: [path.join(FINAL, "milestones.md"), DOCS.milestones],
};
const P = { ...DOCS };

/** 검사 대상을 확정본(docs/)이나 설계 초안(.draft/design/final/)으로 정한다 */
function usePaths(draft) {
  Object.assign(P, draft ? DRAFT : DOCS);
}

const RANK = { core: 0, supporting: 1, generic: 2 };
const KIND_NAME = { core: "핵심", supporting: "지원", generic: "일반" };
const QUERY_VERBS = ["get", "list", "search"];
const SYNONYMS = { set: "update", modify: "update", edit: "update", add: "create", remove: "delete", retrieve: "get", fetch: "get", find: "search" };
const HTTP = ["get", "post", "put", "patch", "delete"];

const firstExisting = (root, p) => [].concat(p).map((x) => path.join(root, x)).find((f) => fs.existsSync(f)) || null;
const read = (root, p) => {
  const f = firstExisting(root, p);
  return f ? fs.readFileSync(f, "utf-8") : null;
};
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const kebab = (s) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const verbOf = (name) => (name.split(".").pop().match(/^[a-z]+/) || [""])[0];

/** 마크다운 표를 머리글 이름으로 찾는다. 머리글에 needles 가 모두 들어 있는 표의 행들을 객체로 돌려준다 */
function tables(md, needles) {
  const out = [];
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].startsWith("|") || !/^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) continue;
    const head = lines[i].split("|").slice(1, -1).map((c) => c.trim());
    if (!needles.every((n) => head.some((h) => h.includes(n)))) continue;
    for (let j = i + 2; j < lines.length && lines[j].startsWith("|"); j++) {
      const cells = lines[j].split("|").slice(1, -1).map((c) => c.trim());
      const row = {};
      head.forEach((h, k) => (row[h] = cells[k] || ""));
      out.push(row);
    }
  }
  return out;
}
const col = (row, needle) => {
  const k = Object.keys(row).find((h) => h.includes(needle));
  return k ? row[k] : "";
};
const ticks = (s) => [...String(s).matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/** 정본을 읽어 카탈로그 모델을 만든다 */
function load(root = ".") {
  if (!YAML) throw new Error("yaml 패키지가 없다. .claude 에서 npm install 을 실행한다");
  const raw = read(root, P.yaml);
  if (raw == null) return null;
  const cat = YAML.parse(raw) || {};
  const modules = {};
  for (const m of cat.modules || []) {
    modules[m.id] = {
      ...m,
      aggregates: asList(m.aggregates),
      calls: asList(m.calls),
      receives: asList(m.receives),
      external: asList(m.external),
      schedules: asList(m.schedules),
      lifecycle: m.lifecycle || "production",
    };
  }
  const entries = {};
  for (const e of cat.entry_points || []) entries[e.id] = { ...e, calls: asList(e.calls) };
  const apps = asList(cat.apps);

  const ops = {}; // 이름 → { owner, kind, features, summary, file, public }
  const events = {}; // 이름 → { owner, summary, public, file }
  const policies = []; // { owner, event, features, summary, file }
  const dir = firstExisting(root, P.contracts) || path.join(root, [].concat(P.contracts)[0]);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(ya?ml|json)$/.test(f)).sort() : [];
  for (const f of files) {
    const doc = YAML.parse(fs.readFileSync(path.join(dir, f), "utf-8")) || {};
    if (doc.openapi) {
      for (const methods of Object.values(doc.paths || {})) {
        for (const [method, o] of Object.entries(methods || {})) {
          if (!HTTP.includes(method) || !o || !o.operationId) continue;
          const kind = o["x-kind"] || (method === "get" ? "query" : "command");
          ops[o.operationId] = { owner: o.operationId.split(".")[0], kind, features: asList(o["x-feature"]), summary: o.summary || "", file: f, deprecated: !!o.deprecated };
        }
      }
    } else if (doc.asyncapi) {
      const owner = f.split(".")[0];
      const channelName = (ref) => String(ref || "").split("/").pop();
      for (const o of Object.values(doc.operations || {})) {
        const ch = channelName(o.channel && o.channel.$ref);
        const channel = (doc.channels || {})[ch] || {};
        const event = channel.address || ch;
        if (o.action === "send") {
          events[event] = { owner, summary: o.summary || channel.description || "", public: !!(o["x-public"] || channel["x-public"]), file: f };
        } else if (o.action === "receive") {
          policies.push({ owner, event, features: asList(o["x-feature"]), summary: o.summary || "", file: f });
        }
      }
    }
  }
  const schedules = [];
  for (const m of Object.values(modules)) {
    for (const s of m.schedules) schedules.push({ owner: m.id, name: s.name, cron: s.cron, features: asList(s["x-feature"]) });
  }
  return { modules, entries, apps, ops, events, policies, schedules, root };
}

/** 기능 목록의 기능(폐기 제외) */
function features(root) {
  const md = read(root, P.requirements);
  if (!md) return null;
  const rows = tables(md, ["ID", "기능", "트리거"]);
  return rows.filter((r) => /^F-\d{3}$/.test(col(r, "ID")) && !/폐기/.test(col(r, "상태"))).map((r) => col(r, "ID"));
}

/** 처리 단위마다 담당 기능. 기능 → 담당 집합 */
function ownership(c) {
  const owners = {};
  const add = (f, who) => f !== "common" && (owners[f] = owners[f] || new Set()).add(who);
  for (const o of Object.values(c.ops)) o.features.forEach((f) => add(f, o.owner));
  for (const p of c.policies) p.features.forEach((f) => add(f, p.owner));
  for (const s of c.schedules) s.features.forEach((f) => add(f, s.owner));
  return owners;
}

/** 모듈 A 의 처리에 함께 걸리는 모듈: A, A 가 호출하는 모듈(재귀), A 의 이벤트를 구독하는 모듈 */
function reach(c, start) {
  const seen = new Set();
  const visit = (m) => {
    if (seen.has(m)) return;
    seen.add(m);
    const u = c.modules[m] || c.entries[m];
    if (!u) return;
    for (const x of u.calls) visit(x);
    for (const [ev, e] of Object.entries(c.events)) if (e.owner === m) for (const p of c.policies) if (p.event === ev) visit(p.owner);
  };
  visit(start);
  return seen;
}

/** 마일스톤마다 인수 기준에서 기능을 모은다 */
function milestoneFeatures(root) {
  const md = read(root, P.milestones);
  if (!md) return [];
  const out = [];
  const parts = md.split(/^#### /m).slice(1);
  for (const part of parts) {
    const title = part.split(/\r?\n/)[0].trim();
    const m = title.match(/^(M\d+)/);
    if (!m) continue;
    const done = (part.match(/\|\s*완료 조건\s*\|([^\n]*)/) || [])[1] || "";
    const feats = new Set([...done.matchAll(/AC-(\d{3})-\d{2}/g)].map((x) => `F-${x[1]}`));
    const related = ticks((part.match(/\|\s*관련 모듈\s*\|([^\n]*)/) || [])[1] || "");
    out.push({ id: m[1], title, features: [...feats].sort(), related });
  }
  return out;
}

/** 검사. { errors, warnings } */
function check(c) {
  const errors = [];
  const warnings = [];
  const units = { ...c.modules, ...c.entries };
  const unitIds = Object.keys(units);

  // 이름 형식
  for (const id of Object.keys(c.modules)) if (!/^[a-z]+$/.test(id)) errors.push(`모듈 ID ${id}: 영문 소문자 명사 한 단어로 쓴다`);
  for (const e of Object.values(c.entries)) {
    if (!/^[a-z]+(-[a-z]+)*-(bff|gateway)$/.test(e.id)) errors.push(`진입점 ID ${e.id}: <클라이언트>-bff 나 <이름>-gateway 형식으로 쓴다`);
    if (!["bff", "gateway"].includes(e.kind)) errors.push(`진입점 ${e.id}: 종류(kind)는 bff 나 gateway 다`);
  }
  for (const m of Object.values(c.modules)) {
    if (!RANK.hasOwnProperty(m.kind)) errors.push(`모듈 ${m.id}: 성격(kind)은 core, supporting, generic 가운데 하나다`);
    for (const a of m.aggregates) if (!/^[a-z]+(-[a-z]+)*$/.test(a)) errors.push(`모듈 ${m.id} 의 애그리거트 ${a}: 영문 소문자, 단어는 하이픈으로 잇는다`);
    if (!["planned", "experimental", "production", "deprecated"].includes(m.lifecycle)) errors.push(`모듈 ${m.id}: 수명주기 ${m.lifecycle} 는 정한 값이 아니다`);
    if (m.planning_module !== undefined && (typeof m.planning_module !== "string" || !m.planning_module.trim()))
      errors.push(`모듈 ${m.id}: 기획 모듈(planning_module)은 기획의 모듈 이름이나 「공통」이다`);
  }
  // 기획 모듈 소속은 선택 항목이다. 일부 모듈에만 있으면 빠진 모듈을 알린다
  const withPlanning = Object.values(c.modules).filter((m) => m.planning_module !== undefined);
  if (withPlanning.length && withPlanning.length < Object.keys(c.modules).length)
    for (const m of Object.values(c.modules)) if (m.planning_module === undefined) warnings.push(`모듈 ${m.id}: 기획 모듈(planning_module)이 없다. 기획의 모듈 이름이나 「공통」을 기재한다`);
  const named = [...Object.keys(c.ops), ...Object.keys(c.events), ...c.schedules.map((s) => s.name)];
  const lower = {};
  for (const n of named) (lower[n.toLowerCase()] = lower[n.toLowerCase()] || []).push(n);
  for (const v of Object.values(lower)) if (v.length > 1) errors.push(`이름이 겹친다(대소문자 무시): ${v.join(", ")}`);

  for (const [n, o] of Object.entries(c.ops)) {
    if (!units[o.owner]) errors.push(`오퍼레이션 ${n}: 카탈로그에 없는 모듈이나 진입점 ${o.owner}`);
    if (!/^[a-z]+(-[a-z]+)*\.[a-z][A-Za-z]*$/.test(n)) errors.push(`오퍼레이션 ${n}: 모듈.동사 또는 모듈.동사명사 형식으로 쓴다`);
    const verb = verbOf(n);
    if (o.kind === "query" && !QUERY_VERBS.includes(verb)) errors.push(`조회 오퍼레이션 ${n}: 동사는 get, list, search 만 쓴다`);
    if (SYNONYMS[verb]) warnings.push(`오퍼레이션 ${n}: ${verb} 대신 ${SYNONYMS[verb]} 를 쓴다`);
    if (o.features.length > 1) errors.push(`오퍼레이션 ${n}: x-feature 에 기능을 하나만 적는다(${o.features.join(", ")})`);
  }
  for (const s of c.schedules) {
    if (!s.name || !s.name.startsWith(s.owner + ".")) errors.push(`예약 작업 ${s.name}: 이름은 ${s.owner}. 으로 시작한다`);
    if (s.features.length !== 1) errors.push(`예약 작업 ${s.name}: x-feature 에 기능을 하나 적는다`);
    if (SYNONYMS[verbOf(s.name || "")]) warnings.push(`예약 작업 ${s.name}: ${verbOf(s.name)} 대신 ${SYNONYMS[verbOf(s.name)]} 를 쓴다`);
  }
  for (const p of c.policies) if (p.features.length > 1) errors.push(`${p.owner} 의 ${p.event} 구독: x-feature 에 기능을 하나만 적는다`);

  // 이벤트 이름과 애그리거트
  for (const [n, e] of Object.entries(c.events)) {
    const parts = n.split(".");
    if (parts[0] !== e.owner) errors.push(`이벤트 ${n}: 발행 모듈(${e.owner})의 이름으로 시작한다`);
    const m = c.modules[e.owner];
    if (!m) continue;
    if (parts.length === 3) {
      if (!m.aggregates.includes(kebab(parts[1]))) errors.push(`이벤트 ${n}: 애그리거트 ${kebab(parts[1])} 가 ${e.owner} 의 애그리거트에 없다`);
    } else if (parts.length === 2) {
      if (!m.aggregates.includes(e.owner)) errors.push(`이벤트 ${n}: 애그리거트를 생략하려면 ${e.owner} 에 같은 이름의 애그리거트가 있어야 한다`);
    } else errors.push(`이벤트 ${n}: 모듈.애그리거트.과거형 형식으로 쓴다`);
  }

  // 의존 방향과 순환
  for (const u of Object.values(units)) {
    for (const b of u.calls) {
      if (!c.modules[b]) errors.push(`${u.id} → ${b}: 카탈로그에 없는 모듈을 호출한다`);
      else if (c.modules[u.id] && RANK[c.modules[u.id].kind] > RANK[c.modules[b].kind])
        errors.push(`의존 방향 위반: ${u.id}(${KIND_NAME[c.modules[u.id].kind]}) → ${b}(${KIND_NAME[c.modules[b].kind]}). 반대 방향은 이벤트 구독으로 한다`);
    }
  }
  const state = {};
  const cycles = [];
  const dfs = (n, stack) => {
    state[n] = 1;
    stack.push(n);
    for (const x of (units[n] || { calls: [] }).calls) {
      if (state[x] === 1) cycles.push([...stack.slice(stack.indexOf(x)), x]);
      else if (!state[x]) dfs(x, stack);
    }
    stack.pop();
    state[n] = 2;
  };
  for (const n of unitIds) if (!state[n]) dfs(n, []);
  for (const cy of cycles) errors.push(`순환: ${cy.join(" → ")}`);

  // 발행과 구독
  for (const m of Object.values(c.modules)) {
    for (const ev of m.receives) {
      if (!c.events[ev]) errors.push(`${m.id} 이 구독하는 ${ev} 를 발행하는 모듈이 없다`);
      if (!c.policies.some((p) => p.owner === m.id && p.event === ev)) errors.push(`${m.id}: receives 의 ${ev} 가 계약 파일의 수신 오퍼레이션에 없다`);
    }
  }
  for (const p of c.policies) if (!(c.modules[p.owner] && c.modules[p.owner].receives.includes(p.event))) errors.push(`${p.owner}: 계약의 수신 ${p.event} 가 YAML receives 에 없다`);
  for (const [n, e] of Object.entries(c.events)) if (!e.public && !c.policies.some((p) => p.event === n)) errors.push(`이벤트 ${n}: 구독자가 없다. 외부에 공개하면 x-public: true 를 단다`);

  // 모듈마다 할 일이 있는가
  const owners = ownership(c);
  for (const m of Object.values(c.modules)) {
    const owns = [...Object.values(owners)].some((s) => s.has(m.id));
    const called = Object.values(units).some((u) => u.calls.includes(m.id));
    const heard = Object.entries(c.events).some(([n, e]) => e.owner === m.id && (e.public || c.policies.some((p) => p.event === n)));
    if (!owns && !called && !heard && m.receives.length === 0) errors.push(`모듈 ${m.id}: 담당 기능도 협력 관계도 없다`);
  }

  // 기능 완전성
  const feats = features(c.root);
  if (feats) {
    for (const f of feats) {
      if (!owners[f]) errors.push(`${f}: 담당 처리 단위(x-feature)가 없다`);
      else if (owners[f].size > 1) errors.push(`${f}: 담당이 여럿이다(${[...owners[f]].join(", ")}). 담당은 모듈이나 BFF 하나다`);
    }
    for (const f of Object.keys(owners)) if (!feats.includes(f)) errors.push(`x-feature 의 ${f} 가 기능 목록에 없거나 폐기됐다`);
  }

  // 실행 단위 배치
  const svcText = read(c.root, P.services);
  const services = svcText ? Object.keys((YAML.parse(svcText) || {}).services || {}) : null;
  const placed = new Set(Object.values(c.modules).map((m) => m.service));
  if (services) {
    for (const m of Object.values(c.modules)) if (!services.includes(m.service)) errors.push(`모듈 ${m.id}: 배치 서비스 ${m.service} 가 실행 단위 목록(services.yaml)에 없다`);
  } else if (placed.size > 1) errors.push(`서비스가 여럿(${[...placed].join(", ")})인데 실행 단위 목록(services.yaml)이 없다`);
  for (const e of Object.values(c.entries)) {
    const ok = e.service === "ingress" || c.apps.includes(e.service) || (services ? services.includes(e.service) : placed.has(e.service));
    if (!ok) errors.push(`진입점 ${e.id}: 배치 ${e.service} 가 앱(apps), 백엔드 실행 단위, ingress 가운데 하나가 아니다`);
  }

  // 데이터 모델 대조
  const dm = read(c.root, P.dataModel);
  if (dm) {
    for (const r of tables(dm, ["엔티티", "소유 모듈", "애그리거트"])) {
      const ent = col(r, "엔티티");
      const owner = ticks(col(r, "소유 모듈"))[0] || col(r, "소유 모듈");
      const agg = ticks(col(r, "애그리거트"))[0] || col(r, "애그리거트");
      if (!c.modules[owner]) errors.push(`데이터 모델 ${ent}: 소유 모듈 ${owner} 가 카탈로그에 없다`);
      else if (agg && !c.modules[owner].aggregates.includes(agg)) errors.push(`데이터 모델 ${ent}: 애그리거트 ${agg} 가 ${owner} 의 애그리거트에 없다`);
      const source = col(r, "사본");
      if (source && source !== "—" && source !== "-") {
        const ev = ticks(source).find((t) => c.events[t]);
        if (!ev) errors.push(`데이터 모델 ${ent}: 사본의 갱신 이벤트가 카탈로그에 없다(${source})`);
        else if (c.modules[owner] && !c.modules[owner].receives.includes(ev)) errors.push(`데이터 모델 ${ent}: 사본을 둔 ${owner} 가 갱신 이벤트 ${ev} 를 구독하지 않는다`);
      }
    }
    for (const r of tables(dm, ["참조", "경로"])) {
      const way = ticks(col(r, "경로"));
      if (!way.some((w) => c.ops[w] || c.events[w])) errors.push(`경계를 넘는 참조 ${Object.values(r).slice(0, 2).join(" → ")}: 값을 얻는 오퍼레이션이나 이벤트가 카탈로그에 없다`);
    }
    for (const r of tables(dm, ["외래 키"])) {
      const v = Object.values(r).join(" ");
      const mods = [...new Set(ticks(v).filter((t) => c.modules[t]))];
      if (mods.length > 1) errors.push(`모듈 경계를 넘는 외래 키: ${v}`);
    }
  }

  // 바운디드 컨텍스트와 모듈
  const es = read(c.root, P.eventStorming);
  if (es) {
    const impl = {};
    for (const r of tables(es, ["바운디드 컨텍스트", "구현"])) {
      const v = col(r, "구현");
      const t = ticks(v)[0];
      if (/외부/.test(v)) {
        const name = (v.split(":")[1] || "").replace(/`/g, "").trim();
        if (name && !Object.values(c.modules).some((m) => m.external.includes(name))) warnings.push(`컨텍스트 ${col(r, "바운디드 컨텍스트")}: 외부 시스템 ${name} 을 쓰는 모듈(external)이 없다`);
        continue;
      }
      if (!t || !c.modules[t]) errors.push(`컨텍스트 ${col(r, "바운디드 컨텍스트")}: 구현 모듈 ${v} 가 카탈로그에 없다`);
      else (impl[t] = impl[t] || []).push(col(r, "바운디드 컨텍스트"));
    }
    for (const [m, list] of Object.entries(impl)) if (list.length > 1) errors.push(`모듈 ${m}: 컨텍스트 둘 이상(${list.join(", ")})을 구현한다`);
    if (Object.keys(impl).length) for (const m of Object.keys(c.modules)) if (!impl[m]) errors.push(`모듈 ${m}: 이벤트 스토밍의 컨텍스트 표에 구현 대상이 없다`);
  }

  // 처리 흐름의 이름
  const sa = read(c.root, P.systemArchitecture);
  if (sa) {
    for (const block of sa.matchAll(/```mermaid\s*\n\s*sequenceDiagram([\s\S]*?)```/g)) {
      for (const m of block[1].matchAll(/\b([a-z]+(?:-[a-z]+)*)\.([a-z][A-Za-z]*(?:\.[a-z][A-Za-z]*)?)\b/g)) {
        const name = `${m[1]}.${m[2]}`;
        if (!units[m[1]]) continue;
        if (!c.ops[name] && !c.events[name] && !c.schedules.some((s) => s.name === name)) errors.push(`처리 흐름의 ${name} 가 카탈로그에 없다`);
      }
    }
  }

  // 수명주기와 마일스톤
  const ms = milestoneFeatures(c.root);
  const current = new Set(ms.flatMap((m) => m.features));
  const ownerOf = (f) => (owners[f] ? [...owners[f]][0] : null);
  for (const f of current) {
    const o = ownerOf(f);
    if (!o) continue;
    for (const m of reach(c, o)) if (c.modules[m] && c.modules[m].lifecycle === "planned") errors.push(`${f}: 이번 릴리스 기능이 착수 전(planned) 모듈 ${m} 을 거친다`);
  }
  if (current.size) {
    for (const m of Object.values(c.modules)) {
      const mine = Object.keys(owners).filter((f) => owners[f].has(m.id));
      if (m.lifecycle !== "planned" && mine.length && !mine.some((f) => current.has(f)) && !Object.values(units).some((u) => u.calls.includes(m.id)))
        warnings.push(`모듈 ${m.id}: 담당 기능이 모두 이번 릴리스 밖이다. 다음 릴리스에서만 쓰면 수명주기를 planned 로 둔다`);
    }
  }
  const milestones = ms.map((m) => ({ ...m, modules: [...new Set(m.features.flatMap((f) => (ownerOf(f) ? [...reach(c, ownerOf(f))] : [])))].filter((x) => c.modules[x] || c.entries[x]).sort() }));
  for (const m of milestones) {
    if (m.related.length && m.related.slice().sort().join(",") !== m.modules.join(",")) errors.push(`${m.id}: milestones.md 의 관련 모듈(${m.related.join(", ")})이 생성값(${m.modules.join(", ")})과 다르다. module-catalog.md 의 값을 옮긴다`);
  }
  return { errors, warnings, milestones };
}

/** 사람이 읽는 카탈로그와 기능 구성도 */
function render(c, result) {
  const units = { ...c.modules, ...c.entries };
  const feat = (list) => (list.length ? list.map((f) => (f === "common" ? "공통" : f)).join(", ") : "공통");
  const out = ["# 모듈 카탈로그", "", "> `module-catalog.yaml` 과 `contracts/` 에서 생성한 문서다. 직접 수정하지 않는다. 다시 만들 때: `node .claude/scripts/factory/catalog.js`", ""];
  let t = 1;
  // 기획 모듈 소속 열은 카탈로그에 그 항목이 있을 때만 둔다
  const planning = Object.values(c.modules).some((m) => m.planning_module !== undefined);
  const pHead = planning ? " 기획 모듈 |" : "";
  out.push("## 모듈", "", `*표 ${t++}. 모듈*`, "", `| 모듈 | 책임 |${pHead} 성격 | 애그리거트 | 수명주기 | 동기 호출 | 구독 이벤트 | 외부 시스템 | 서비스 | 코드 |`, `|---|---|${planning ? "---|" : ""}---|---|---|---|---|---|---|---|`);
  for (const m of Object.values(c.modules))
    out.push(`| \`${m.id}\` | ${m.responsibility || ""} |${planning ? ` ${m.planning_module || ""} |` : ""} ${KIND_NAME[m.kind] || m.kind} | ${m.aggregates.join(", ")} | ${m.lifecycle} | ${m.calls.join(", ") || "—"} | ${m.receives.map((x) => `\`${x}\``).join("<br/>") || "—"} | ${m.external.join(", ") || "—"} | ${m.service || ""} | ${m.code ? `\`${m.code}\`` : ""} |`);
  if (Object.keys(c.entries).length) {
    out.push("", `*표 ${t++}. 진입 계층*`, "", "| 진입점 | 종류 | 책임 | 동기 호출 | 배치 |", "|---|---|---|---|---|");
    for (const e of Object.values(c.entries)) out.push(`| \`${e.id}\` | ${e.kind} | ${e.responsibility || ""} | ${e.calls.join(", ") || "—"} | ${e.service || ""} |`);
  }
  out.push("", "## 기능 구성도", "", "모듈 > 애그리거트 > 처리 단위의 계층과 담당 기능이다. 괄호 안은 담당 기능이다.", "");
  for (const m of Object.values(c.modules)) {
    out.push(`- \`${m.id}\` (${KIND_NAME[m.kind] || m.kind})`);
    out.push(`  - 애그리거트: ${m.aggregates.join(", ")}`);
    for (const [n, o] of Object.entries(c.ops).filter(([, o]) => o.owner === m.id).sort()) out.push(`  - ${o.kind === "query" ? "조회" : "명령"} \`${n}\` (${feat(o.features)})`);
    for (const p of c.policies.filter((p) => p.owner === m.id)) out.push(`  - 정책 \`${p.event}\` 수신 (${feat(p.features)})`);
    for (const s of c.schedules.filter((s) => s.owner === m.id)) out.push(`  - 예약 작업 \`${s.name}\` (${feat(s.features)})`);
  }
  for (const e of Object.values(c.entries).filter((e) => e.kind === "bff")) {
    const own = Object.entries(c.ops).filter(([, o]) => o.owner === e.id);
    if (!own.length) continue;
    out.push(`- \`${e.id}\` (BFF)`);
    for (const [n, o] of own.sort()) out.push(`  - ${o.kind === "query" ? "조회" : "명령"} \`${n}\` (${feat(o.features)})`);
  }
  out.push("", "## 발행 이벤트", "", `*표 ${t++}. 발행 이벤트와 구독자*`, "", "| 이벤트 | 발행 모듈 | 설명 | 구독 |", "|---|---|---|---|");
  for (const [n, e] of Object.entries(c.events).sort()) {
    const subs = [...new Set(c.policies.filter((p) => p.event === n).map((p) => p.owner))];
    out.push(`| \`${n}\` | ${e.owner} | ${e.summary} | ${subs.join(", ") || (e.public ? "외부 공개" : "—")} |`);
  }
  const cols = Object.keys(c.modules);
  out.push("", "## 연결 매트릭스", "", "행이 호출하거나 구독하는 쪽, 열이 제공하는 쪽이다.", "", `*표 ${t++}. 연결 매트릭스*`, "", `| 사용 \\ 제공 | ${cols.map((x) => `\`${x}\``).join(" | ")} |`, `|---|${cols.map(() => "---|").join("")}`);
  for (const r of Object.keys(units)) {
    const u = units[r];
    const cells = cols.map((x) => {
      const v = [];
      if (u.calls.includes(x)) v.push("호출");
      if (c.modules[r] && c.modules[r].receives.some((ev) => c.events[ev] && c.events[ev].owner === x)) v.push("구독");
      return v.join(", ");
    });
    if (cells.some(Boolean)) out.push(`| \`${r}\` | ${cells.join(" | ")} |`);
  }
  if (result.milestones.length) {
    out.push("", "## 마일스톤별 관련 모듈", "", "마일스톤에 배정된 인수 기준의 기능이 거치는 모듈(담당 모듈, 그 모듈이 호출하는 모듈, 그 모듈의 이벤트를 구독하는 모듈)이다.", "", `*표 ${t++}. 마일스톤별 관련 모듈*`, "", "| 마일스톤 | 기능 | 관련 모듈 |", "|---|---|---|");
    for (const m of result.milestones) out.push(`| ${m.title} | ${m.features.join(", ")} | ${m.modules.map((x) => `\`${x}\``).join(", ")} |`);
  }
  out.push("", "## 검사 결과", "", `- 위반: ${result.errors.length ? `${result.errors.length}건` : "없음"}`);
  for (const e of result.errors) out.push(`  - ${e}`);
  out.push(`- 경고: ${result.warnings.length ? `${result.warnings.length}건` : "없음"}`);
  for (const w of result.warnings) out.push(`  - ${w}`);
  return out.join("\n") + "\n";
}

// ─── 코드 경계 규칙 생성 ────────────────────────────────
// 카탈로그가 정본이고 경계 검사 설정은 생성물이다. 생성한 파일 머리에 생성 명령을 적어 두고,
// CI 의 `catalog.js rules verify` 가 다시 생성해 비교한다. 카탈로그를 고치고 다시 생성하지 않으면 CI 가 실패한다.

const GEN_MARK = "생성: node .claude/scripts/factory/catalog.js rules ";

/** 모듈마다 의존해도 되는 모듈: 동기 호출(calls)과, 구독하는 이벤트를 발행하는 모듈(이벤트 클래스를 참조하므로) */
function allowedDeps(c) {
  const out = {};
  for (const m of Object.values(c.modules)) {
    const set = new Set(m.calls);
    for (const ev of m.receives) {
      const owner = (c.events[ev] && c.events[ev].owner) || String(ev).split(".")[0];
      if (owner && owner !== m.id) set.add(owner);
    }
    out[m.id] = [...set].filter((x) => c.modules[x]).sort();
  }
  return out;
}

/** 모듈의 자바(코틀린) 패키지. 코드 위치가 src/main/java/ 아래면 그 경로에서, 아니면 기준 패키지 + 모듈 ID */
function javaPackage(m, basePkg) {
  const hit = String(m.code || "").match(/src\/main\/(?:java|kotlin)\/(.+?)\/?$/);
  if (hit) return hit[1].replace(/\//g, ".");
  return basePkg ? `${basePkg}.${m.id}` : null;
}

function commonPrefix(pkgs) {
  if (!pkgs.length) return "";
  const parts = pkgs.map((p) => p.split("."));
  const out = [];
  for (let i = 0; parts.every((p) => i < p.length - 1 && p[i] === parts[0][i]); i++) out.push(parts[0][i]);
  return out.join(".");
}

/** ArchUnit 시험 클래스(JUnit 5). 모듈 패키지가 허용하지 않은 모듈 패키지를 쓰면 실패한다 */
function rulesArchUnit(c, { pkg, cls } = {}) {
  const allowed = allowedDeps(c);
  const pkgs = {};
  for (const m of Object.values(c.modules)) {
    const p = javaPackage(m, pkg);
    if (p) pkgs[m.id] = p;
  }
  const ids = Object.keys(pkgs).sort();
  if (!ids.length) throw new Error("자바 패키지를 정할 수 있는 모듈이 없다. 모듈의 code 를 src/main/java/<패키지 경로> 로 쓰거나 --package 를 준다");
  const root = pkg || commonPrefix(Object.values(pkgs));
  const fqcn = cls || `${root}.ModuleBoundaryTest`;
  const clsPkg = fqcn.split(".").slice(0, -1).join(".");
  const clsName = fqcn.split(".").pop();
  const args = ["archunit"].concat(pkg ? ["--package", pkg] : [], cls ? ["--class", cls] : []).join(" ");
  const out = [
    `// ${GEN_MARK}${args}`,
    "// 직접 고치지 않는다. docs/engineering/module-catalog.yaml 을 고친 뒤 같은 명령으로 다시 생성한다",
    `package ${clsPkg};`,
    "",
    "import com.tngtech.archunit.core.importer.ImportOption;",
    "import com.tngtech.archunit.junit.AnalyzeClasses;",
    "import com.tngtech.archunit.junit.ArchTest;",
    "import com.tngtech.archunit.lang.ArchRule;",
    "",
    "import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;",
    "",
    "/** 모듈 경계. 모듈은 카탈로그의 calls 와, 구독하는 이벤트를 발행하는 모듈에만 의존한다 */",
    `@AnalyzeClasses(packages = "${root}", importOptions = ImportOption.DoNotIncludeTests.class)`,
    `class ${clsName} {`,
  ];
  for (const id of ids) {
    const forbidden = ids.filter((x) => x !== id && !allowed[id].includes(x)).map((x) => `"${pkgs[x]}.."`);
    if (!forbidden.length) continue;
    const because = allowed[id].length ? `${id} 는 ${allowed[id].join(", ")} 만 쓴다` : `${id} 는 다른 모듈을 쓰지 않는다`;
    out.push(
      "",
      "    @ArchTest",
      `    static final ArchRule module_${id.replace(/[^A-Za-z0-9]/g, "_")} = noClasses()`,
      `            .that().resideInAPackage("${pkgs[id]}..")`,
      `            .should().dependOnClassesThat().resideInAnyPackage(${forbidden.join(", ")})`,
      "            .allowEmptyShould(true)",
      `            .because("module-catalog.yaml: ${because}");`
    );
  }
  out.push("}", "");
  return out.join("\n");
}

/** dependency-cruiser 설정. 자바, 코틀린이 아닌 모듈(Node, 프론트의 모듈 폴더)의 경계 */
function rulesDepcruise(c) {
  const allowed = allowedDeps(c);
  const mods = Object.values(c.modules).filter((m) => m.code && !/src\/main\/(?:java|kotlin)\//.test(m.code));
  if (!mods.length) throw new Error("dependency-cruiser 로 검사할 모듈(자바, 코틀린이 아닌 code 경로)이 없다");
  const esc = (s) => String(s).replace(/\/$/, "").replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const forbidden = [];
  for (const m of mods.sort((a, b) => a.id.localeCompare(b.id))) {
    const others = mods.filter((x) => x.id !== m.id && !allowed[m.id].includes(x.id));
    if (!others.length) continue;
    forbidden.push({
      name: `module-${m.id}`,
      comment: `module-catalog.yaml: ${m.id} 는 ${allowed[m.id].length ? allowed[m.id].join(", ") + " 만 쓴다" : "다른 모듈을 쓰지 않는다"}`,
      severity: "error",
      from: { path: `^${esc(m.code)}/` },
      to: { path: `^(${others.map((x) => esc(x.code)).join("|")})/` },
    });
  }
  const conf = { forbidden, options: { doNotFollow: { path: "node_modules" }, tsPreCompilationDeps: true } };
  return [
    `// ${GEN_MARK}depcruise`,
    "// 직접 고치지 않는다. docs/engineering/module-catalog.yaml 을 고친 뒤 같은 명령으로 다시 생성한다",
    `module.exports = ${JSON.stringify(conf, null, 2)};`,
    "",
  ].join("\n");
}

/** 파이썬 모듈의 점 이름. code 가 src/<패키지 경로> 면 src 를 뺀 경로, 아니면 경로 그대로 */
function pythonPackage(code) {
  return String(code).replace(/\/$/, "").replace(/^src\//, "").replace(/\//g, ".");
}

/** pytest 경계 시험. 템플릿의 검사기에 카탈로그의 모듈 경로와 허용 의존을 넣는다 */
function rulesPytest(c, { open } = {}) {
  const allowed = allowedDeps(c);
  const mods = Object.values(c.modules).filter((m) => m.code && !/src\/main\/(?:java|kotlin)\//.test(m.code)).sort((a, b) => a.id.localeCompare(b.id));
  if (!mods.length) throw new Error("pytest 로 검사할 모듈(code 경로가 있는 파이썬 모듈)이 없다");
  const openIds = String(open || "").split(",").map((s) => s.trim()).filter(Boolean).sort();
  for (const id of openIds) if (!c.modules[id]) throw new Error(`--open 의 모듈이 카탈로그에 없다: ${id}`);
  const py = (v) => JSON.stringify(v);
  const dict = (entries) => `{\n${entries.map(([k, v]) => `    ${py(k)}: ${v},`).join("\n")}\n}`;
  const set = (xs) => (xs.length ? `frozenset({${xs.map(py).join(", ")}})` : "frozenset()");
  const ids = mods.map((m) => m.id);
  const config = [
    "# 카탈로그에서 생성한 값. 직접 고치지 않는다",
    `MODULE_PATHS = ${dict(mods.map((m) => [m.id, py(String(m.code).replace(/\/$/, ""))]))}`,
    `MODULE_PACKAGES = ${dict(mods.map((m) => [m.id, py(pythonPackage(m.code))]))}`,
    `ALLOWED = ${dict(mods.map((m) => [m.id, set(allowed[m.id].filter((x) => ids.includes(x)))]))}`,
    `OPEN_MODULES = ${set(openIds)}`,
  ].join("\n");
  const template = fs.readFileSync(path.join(__dirname, "..", "..", "templates", "module-boundary-pytest.py.tmpl"), "utf-8").replace(/\r\n/g, "\n");
  const args = ["pytest"].concat(openIds.length ? ["--open", openIds.join(",")] : []).join(" ");
  return [
    `# ${GEN_MARK}${args}`,
    "# 직접 고치지 않는다. docs/engineering/module-catalog.yaml 을 고친 뒤 같은 명령으로 다시 생성한다",
    template.replace("# {{CONFIG}}", config),
  ].join("\n");
}

function generate(c, args) {
  const fmt = args[0];
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (fmt === "archunit") return rulesArchUnit(c, { pkg: opt("--package"), cls: opt("--class") });
  if (fmt === "depcruise") return rulesDepcruise(c);
  if (fmt === "pytest") return rulesPytest(c, { open: opt("--open") });
  throw new Error(`모르는 형식: ${fmt}. archunit, depcruise, pytest 가운데 하나`);
}

/** 저장소에서 생성 표시가 있는 파일을 찾아 다시 생성해 비교한다. 다르면 목록을 돌려준다 */
function verifyGenerated(c, root = ".") {
  const r = require("child_process").spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf-8" });
  const files = (r.stdout || "").split("\n").filter((f) => /\.(java|kt|c?js|mjs|py)$/.test(f));
  const results = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), "utf-8");
    const head = text.split("\n").slice(0, 3).join("\n");
    const at = head.indexOf(GEN_MARK);
    if (at < 0) continue;
    const args = head.slice(at + GEN_MARK.length).split("\n")[0].trim().split(/\s+/);
    const norm = (s) => s.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
    let fresh;
    try {
      fresh = generate(c, args);
    } catch (e) {
      results.push({ file: f, ok: false, reason: e.message });
      continue;
    }
    results.push({ file: f, ok: norm(fresh) === norm(text), reason: "카탈로그와 다르다. 다시 생성한다" });
  }
  return results;
}

function rulesCommand(c, args) {
  if (args[0] === "verify") {
    const results = verifyGenerated(c);
    if (!results.length) {
      console.log("생성한 경계 규칙 파일이 없다(catalog.js rules archunit|depcruise|pytest --out <파일> 로 만든다)");
      return 0;
    }
    for (const r of results) console.log(`${r.ok ? "일치" : "불일치"}: ${r.file}${r.ok ? "" : ` — ${r.reason}`}`);
    return results.every((r) => r.ok) ? 0 : 1;
  }
  const text = generate(c, args);
  const i = args.indexOf("--out");
  if (i >= 0) {
    fs.mkdirSync(path.dirname(args[i + 1]), { recursive: true });
    fs.writeFileSync(args[i + 1], text);
    console.log(`경계 규칙을 생성했다: ${args[i + 1]}`);
  } else process.stdout.write(text);
  return 0;
}

function main(argv) {
  const draft = argv.includes("--draft");
  const rest = argv.filter((a) => a !== "--draft");
  const cmd = rest[0] || "build";
  usePaths(draft);
  const c = load(".");
  if (!c) {
    console.log(`모듈 카탈로그 정본(${P.yaml})이 없다. 설계의 P2-8 모듈 구성 정의에서 만든다`);
    return 1;
  }
  if (cmd === "rules") {
    try {
      return rulesCommand(c, rest.slice(1));
    } catch (e) {
      console.log(`규칙을 만들지 못했다: ${e.message}`);
      return 1;
    }
  }
  if (cmd === "deps") {
    const deps = {};
    for (const u of [...Object.values(c.modules), ...Object.values(c.entries)]) deps[u.id] = u.calls;
    console.log(JSON.stringify(deps, null, 2));
    return 0;
  }
  const result = check(c);
  if (cmd === "build") fs.writeFileSync(P.md, render(c, result));
  for (const e of result.errors) console.log(`위반: ${e}`);
  for (const w of result.warnings) console.log(`경고: ${w}`);
  console.log(`모듈 ${Object.keys(c.modules).length}개, 오퍼레이션 ${Object.keys(c.ops).length}개, 이벤트 ${Object.keys(c.events).length}개. 위반 ${result.errors.length}건, 경고 ${result.warnings.length}건`);
  return result.errors.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { load, check, render, tables, usePaths, main, allowedDeps, rulesArchUnit, rulesDepcruise, rulesPytest, verifyGenerated };

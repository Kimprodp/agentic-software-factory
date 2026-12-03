#!/usr/bin/env node
/**
 * design-ref.js — 디자인 레퍼런스 추출, 선택지 그림 비교, 레퍼런스 대비 비교
 *
 *   node .claude/scripts/design-review/design-ref.js extract --name <레퍼런스 이름> --url <주소> [--url <주소>]... [--out <폴더>]
 *        레퍼런스 사이트의 화면을 캡처하고 실제 적용된 스타일 값(글꼴, 글자 크기와 굵기, 글자색, 배경색, 테두리, 모서리, 그림자, 간격)을 집계한다.
 *        결과: <폴더>/<화면>.png, <화면>.txt(본문), styles.json, summary.md(토큰 후보 표). 기본 폴더 .draft/design/references/<이름>
 *   node .claude/scripts/design-review/design-ref.js gallery --items <레이더 id>,<id>... [--title "<제목>"] [--out <파일.html>]
 *   node .claude/scripts/design-review/design-ref.js gallery --urls "<이름>=<주소>,<이름>=<주소>" [--title ...] [--out ...]
 *        선택지마다 대표 화면을 캡처하여 한 장의 비교 페이지(HTML, 이미지 포함)로 만든다. --items 는 기술 레이더의 demo 주소와 설명을 쓴다.
 *        기본 파일 .draft/design/options/<제목>.html
 *   node .claude/scripts/design-review/design-ref.js compare --url <만든 화면 주소> --ref <레퍼런스 캡처.png> [--name <화면 이름>] [--out <파일.html>]
 *        만든 화면과 레퍼런스 화면을 나란히 놓은 비교 페이지를 만든다(/design-review 의 레퍼런스 대비 점검)
 *
 * 레퍼런스에서 가져오는 것은 스타일 규칙(색 조합과 명도 차이, 글자 단계, 간격, 모서리, 컴포넌트 모양)과 UX 패턴(배치, 흐름, 상호작용, 표현 방식)이다.
 * 로고, 이미지, 아이콘 같은 자산과 고유한 브랜드 표현은 가져오지 않는다. 캡처는 .draft/ 에 두며 저장소에 커밋하지 않는다.
 */

const fs = require("fs");
const path = require("path");

const CLAUDE_DIR = path.resolve(__dirname, "../..");

/** 브라우저 안에서 실행하는 스타일 집계. 화면 아래 3배 높이까지의 보이는 요소만 센다 */
function collectInPage() {
  const count = (m, k) => { if (k) m[k] = (m[k] || 0) + 1; };
  const s = { font: {}, size: {}, weight: {}, color: {}, bg: {}, border: {}, radius: {}, shadow: {}, pad: {}, gap: {}, el: 0 };
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight * 3) continue;
    const c = getComputedStyle(el);
    if (c.visibility === "hidden" || c.display === "none") continue;
    s.el++;
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      count(s.font, c.fontFamily.split(",")[0].replace(/["']/g, "").trim());
      count(s.size, c.fontSize);
      count(s.weight, c.fontWeight);
      count(s.color, c.color);
    }
    if (c.backgroundColor !== "rgba(0, 0, 0, 0)") count(s.bg, c.backgroundColor);
    if (c.borderTopWidth !== "0px" && c.borderTopStyle !== "none") count(s.border, `${c.borderTopWidth} ${c.borderTopColor}`);
    if (c.borderTopLeftRadius !== "0px") count(s.radius, c.borderTopLeftRadius);
    if (c.boxShadow !== "none") count(s.shadow, c.boxShadow);
    for (const p of ["paddingTop", "paddingLeft"]) if (c[p] !== "0px") count(s.pad, c[p]);
    if (c.gap && c.gap !== "normal" && c.gap !== "0px") count(s.gap, c.gap);
  }
  return s;
}

/** rgb(a) 문자열을 #rrggbb(/투명도)로. 순수 함수 */
function hex(text) {
  return String(text).replace(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g, (m, r, g, b, a) => "#" + [r, g, b].map((t) => (+t).toString(16).padStart(2, "0")).join("") + (a !== undefined ? `/${a}` : ""));
}

/** 화면별 집계를 합쳐 항목마다 상위 값 목록으로. 순수 함수 */
function mergeStats(list, top = 8) {
  const keys = ["font", "size", "weight", "color", "bg", "border", "radius", "shadow", "pad", "gap"];
  const out = {};
  for (const k of keys) {
    const m = {};
    for (const s of list) for (const [v, c] of Object.entries((s && s[k]) || {})) m[hex(v)] = (m[hex(v)] || 0) + c;
    out[k] = Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, top);
  }
  return out;
}

const LABEL = { font: "글꼴", size: "글자 크기", weight: "굵기", color: "글자색", bg: "배경색", border: "테두리", radius: "모서리", shadow: "그림자", pad: "안쪽 여백", gap: "요소 간격" };

/** 토큰 후보 표(Markdown). 순수 함수 */
function summaryMarkdown(name, screens, merged) {
  const rows = Object.entries(merged).map(([k, vals]) => `| ${LABEL[k]} | ${vals.map(([v, c]) => `\`${v}\` ×${c}`).join("<br>") || "-"} |`);
  return [
    `# ${name} 스타일 집계`,
    "",
    `화면: ${screens.map((s) => `${s.name}(${s.url})`).join(", ")}`,
    "",
    "*표 1. 실제 적용된 값의 빈도(상위)*",
    "",
    "| 항목 | 값과 빈도 |",
    "|---|---|",
    ...rows,
    "",
  ].join("\n");
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

/** 선택지 비교 페이지. entries: [{ name, image(base64 jpeg 또는 null), url, lines: [] }]. 순수 함수 */
function galleryHtml(title, entries) {
  const cards = entries.map((e) => `<article><div class="shot">${e.image ? `<img src="data:image/jpeg;base64,${e.image}" alt="${esc(e.name)} 화면">` : `<p class="miss">캡처하지 못함</p>`}</div><h2>${esc(e.name)}</h2>${(e.lines || []).map((l) => `<p>${esc(l)}</p>`).join("")}<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.url)}</a></article>`).join("\n");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;padding:24px 16px;font:15px/1.6 system-ui,"Malgun Gothic",sans-serif;background:#f5f5f7;color:#222}h1{font-size:22px;margin:0 0 16px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}article{background:#fff;border:1px solid #e3e3e8;border-radius:10px;overflow:hidden;padding-bottom:12px}.shot img{width:100%;display:block;aspect-ratio:16/10;object-fit:cover;object-position:top left;border-bottom:1px solid #e3e3e8}.miss{padding:40px 12px;color:#888}h2{font-size:16px;margin:10px 12px 4px}article p{margin:0 12px;font-size:13.5px;color:#555}article a{display:block;margin:6px 12px 0;font-size:13px;color:#3d5bd9;overflow-wrap:anywhere}</style></head>
<body><h1>${esc(title)}</h1><main>${cards}</main></body></html>`;
}

/** 나란히 비교 페이지. 순수 함수 */
function compareHtml(name, refB64, builtB64, url) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(name)} 레퍼런스 대비</title><style>body{margin:0;padding:16px;font:14px system-ui,"Malgun Gothic",sans-serif;background:#f5f5f7}main{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0;background:#fff;border:1px solid #ddd;border-radius:8px;overflow:hidden}figcaption{padding:8px 10px;font-weight:600}img{width:100%;display:block}</style></head>
<body><main><figure><figcaption>레퍼런스</figcaption><img src="data:image/png;base64,${refB64}" alt="레퍼런스 화면"></figure><figure><figcaption>만든 화면 (${esc(url)})</figcaption><img src="data:image/png;base64,${builtB64}" alt="만든 화면"></figure></main></body></html>`;
}

function opt(argv, k) {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

function optAll(argv, k) {
  return argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]] : []));
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-|-$/g, "") || "page";
}

async function browser() {
  require("../_shared/ensure-playwright").ensurePlaywright();
  const { chromium } = require(path.join(CLAUDE_DIR, "node_modules/playwright"));
  return chromium.launch({ headless: true, args: ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] });
}

async function shoot(ctx, url, settle = 8000, type = "jpeg") {
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(settle);
    const buf = await page.screenshot(type === "jpeg" ? { type: "jpeg", quality: 72 } : { type: "png" });
    return { page, buf };
  } catch (e) {
    await page.close();
    return { error: e.message.split("\n")[0] };
  }
}

async function extract(argv) {
  const name = opt(argv, "--name");
  const urls = optAll(argv, "--url");
  if (!name || !urls.length) throw new Error("--name 과 --url 이 필요하다");
  const out = opt(argv, "--out") || path.join(".draft", "design", "references", slug(name));
  fs.mkdirSync(out, { recursive: true });
  const b = await browser();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  const screens = [];
  const stats = [];
  for (const [i, url] of urls.entries()) {
    const n = `${String(i + 1).padStart(2, "0")}-${slug(new URL(url).pathname.split("/").filter(Boolean).pop() || "home")}`;
    const r = await shoot(ctx, url, Number(opt(argv, "--settle") || 9000), "png");
    if (r.error) { console.log(`실패 ${url}: ${r.error}`); continue; }
    fs.writeFileSync(path.join(out, `${n}.png`), r.buf);
    fs.writeFileSync(path.join(out, `${n}.txt`), await r.page.evaluate(() => document.body.innerText.slice(0, 8000)));
    stats.push(await r.page.evaluate(collectInPage));
    screens.push({ name: n, url: r.page.url() });
    await r.page.close();
    console.log(`캡처 ${n} ${url}`);
  }
  await b.close();
  const merged = mergeStats(stats);
  fs.writeFileSync(path.join(out, "styles.json"), JSON.stringify({ name, screens, merged }, null, 1));
  fs.writeFileSync(path.join(out, "summary.md"), summaryMarkdown(name, screens, merged));
  console.log(`결과: ${out}/summary.md, styles.json, 화면 ${screens.length}개`);
  return 0;
}

async function gallery(argv) {
  const title = opt(argv, "--title") || "선택지 비교";
  let entries = [];
  if (opt(argv, "--items")) {
    const radar = require("../factory/tech-radar").load();
    for (const id of opt(argv, "--items").split(",").map((s) => s.trim())) {
      const it = (radar.items || {})[id];
      if (!it || !it.demo) { console.log(`레이더에 ${id} 의 demo 가 없다`); continue; }
      entries.push({ name: it.name, url: it.demo, lines: [`${it.ring} · ${it.area} · 라이선스 ${it.license}`, `쓰는 조건: ${it.use_when}`, `AI 친숙도 ${(it.ai_familiarity || {}).grade}: ${(it.ai_familiarity || {}).basis || ""}`] });
    }
  }
  for (const pair of (opt(argv, "--urls") || "").split(",").filter(Boolean)) {
    const i = pair.indexOf("=");
    entries.push({ name: pair.slice(0, i).trim(), url: pair.slice(i + 1).trim(), lines: [] });
  }
  if (!entries.length) throw new Error("--items 나 --urls 가 필요하다");
  const b = await browser();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  for (const e of entries) {
    const r = await shoot(ctx, e.url);
    if (r.error) { console.log(`캡처 실패 ${e.name}: ${r.error}`); e.image = null; continue; }
    e.image = r.buf.toString("base64");
    await r.page.close();
    console.log(`캡처 ${e.name}`);
  }
  await b.close();
  const out = opt(argv, "--out") || path.join(".draft", "design", "options", `${slug(title)}.html`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, galleryHtml(title, entries));
  console.log(`비교 페이지: ${out}`);
  return 0;
}

async function compare(argv) {
  const url = opt(argv, "--url");
  const ref = opt(argv, "--ref");
  if (!url || !ref) throw new Error("--url 과 --ref 가 필요하다");
  const name = opt(argv, "--name") || "화면";
  const b = await browser();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  const r = await shoot(ctx, url, 3000, "png");
  await b.close();
  if (r.error) throw new Error(`캡처 실패: ${r.error}`);
  const out = opt(argv, "--out") || path.join(".draft", "design", "compare", `${slug(name)}.html`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, compareHtml(name, fs.readFileSync(ref).toString("base64"), r.buf.toString("base64"), url));
  console.log(`비교 페이지: ${out}`);
  return 0;
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  const run = { extract, gallery, compare }[cmd];
  if (!run) {
    console.error("사용법: design-ref.js extract | gallery | compare (머리 주석 참조)");
    process.exit(2);
  }
  run(rest).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
}

module.exports = { hex, mergeStats, summaryMarkdown, galleryHtml, compareHtml, collectInPage };

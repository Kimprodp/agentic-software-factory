const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const radar = require("./tech-radar");
const ref = require("../design-review/design-ref");

test("tech-radar: 팩토리 레이더 형식이 정상이고 시각화 항목은 데모 주소와 디자인 결정 항목을 가진다", () => {
  const r = radar.load();
  assert.deepEqual(radar.check(r), []);
  const items = radar.items(r);
  assert.ok(items.length > 20);
  const vis = items.filter((i) => String(i.area).startsWith("시각화/"));
  assert.ok(vis.length >= 10, "시각화 항목");
  for (const i of vis) assert.match(i.demo, /^https:\/\//);
  assert.equal(items.filter((i) => String(i.area).startsWith("제조")).length, 0, "제조 영역은 필요할 때 조사해 추가한다");
});

test("tech-radar: 형식 위반, 재확인 기한, 확인일 갱신", () => {
  const bad = { items: {
    a: { name: "A", area: "백엔드", ring: "Maybe", use_when: "", license: "MIT", ai_familiarity: { grade: "상" }, checked: "2026-11-03", recheck_by: "2026-01-01", alternatives: ["zzz"] },
    v: { name: "V", area: "시각화/그래프", ring: "Adopt", use_when: "", license: "MIT", ai_familiarity: {}, checked: "2026-11-03", recheck_by: "2027-05-03" },
  } };
  const v = radar.check(bad).join("\n");
  assert.match(v, /a: ring/);
  assert.match(v, /a: 대안 zzz/);
  assert.match(v, /a: recheck_by 는 checked 보다 뒤/);
  assert.match(v, /v: ai_familiarity\.grade/);
  assert.match(v, /v: 시각화 항목은 demo/);
  const s = radar.stale({ items: { x: { recheck_by: "2027-01-01" }, y: { recheck_by: "2027-09-01" } } }, "2027-03-01");
  assert.deepEqual(s.map((i) => i.id), ["x"]);
  assert.equal(radar.addMonths("2026-11-05", 6), "2027-05-05");
  const text = "items:\n  a:\n    name: A\n    checked: 2026-01-01\n    recheck_by: 2026-07-01\n  b:\n    checked: 2026-01-01\n";
  const t = radar.touchText(text, "a", "2026-11-05", 6);
  assert.match(t, / {2}a:\n {4}name: A\n {4}checked: 2026-11-05\n {4}recheck_by: 2027-05-05/);
  assert.match(t, / {2}b:\n {4}checked: 2026-01-01/, "다른 항목은 그대로");
});

test("design-ref: 스타일 집계를 합쳐 토큰 후보 표와 비교 페이지를 만든다", () => {
  assert.equal(ref.hex("rgb(83, 63, 209)"), "#533fd1");
  assert.equal(ref.hex("rgba(83, 63, 209, 0.04)"), "#533fd1/0.04");
  const m = ref.mergeStats([{ size: { "12px": 3, "14px": 1 }, color: { "rgb(0, 0, 0)": 2 } }, { size: { "12px": 2 } }]);
  assert.deepEqual(m.size, [["12px", 5], ["14px", 1]]);
  assert.deepEqual(m.color, [["#000000", 2]]);
  const md = ref.summaryMarkdown("demo", [{ name: "01-home", url: "https://x" }], m);
  assert.match(md, /\| 글자 크기 \| `12px` ×5<br>`14px` ×1 \|/);
  const g = ref.galleryHtml("그래프 <선택>", [{ name: "A", image: null, url: "https://a", lines: ["쓰는 조건: x"] }]);
  assert.match(g, /그래프 &lt;선택&gt;/);
  assert.match(g, /캡처하지 못함/);
  assert.match(g, /href="https:\/\/a"/);
});

test("디자인 템플릿: 레퍼런스 문서와 특수 시각화 절, 화면별 레퍼런스", () => {
  const tpl = path.join(__dirname, "..", "..", "templates");
  const refs = fs.readFileSync(path.join(tpl, "design-references-template.md"), "utf-8");
  for (const h of ["## 1. 레퍼런스 목록", "## 2. 스타일 요소", "## 3. UX 패턴", "## 4. 반영 범위"]) assert.ok(refs.includes(h), h);
  const ds = fs.readFileSync(path.join(tpl, "design-system-template.md"), "utf-8");
  assert.match(ds, /## 6\. 특수 시각화/);
  assert.match(ds, /3D 모델 조달/);
  assert.match(fs.readFileSync(path.join(tpl, "screens-template.md"), "utf-8"), /참고 레퍼런스/);
});

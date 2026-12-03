// node --test .claude/scripts/factory/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const rc = require("./review-checks");

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-"));
  const g = (...a) => {
    const r = spawnSync("git", a, { cwd: dir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout;
  };
  g("init", "-q");
  g("config", "user.email", "t@t");
  g("config", "user.name", "t");
  g("config", "core.autocrlf", "false");
  const w = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), s);
  };
  return { dir, g, w };
}

test("review-checks: 시험 파일 판별", () => {
  for (const p of ["src/test/java/a/OrderServiceTest.java", "web/src/a.test.tsx", "tests/test_order.py", "pkg/order_test.go", "tests/e2e/uc-001.feature", "src/__tests__/x.js"]) assert.ok(rc.isTest(p), p);
  for (const p of ["src/main/java/a/OrderService.java", "web/src/latest.ts", "src/testing-utils.ts"]) assert.ok(!rc.isTest(p), p);
});

test("review-checks: 시험 삭제와 새 건너뛰기는 차단, 단언 감소와 범위 밖 시험 수정은 보고", () => {
  const files = [
    { status: "D", path: "src/test/java/a/GoneTest.java" },
    { status: "M", path: "web/src/order.test.ts" },
    { status: "M", path: "web/src/other.test.ts" },
  ];
  const added = (f) =>
    f.path === "web/src/order.test.ts"
      ? [{ line: 3, text: "  it.skip('works', () => {" }, { line: 9, text: "  it.only('x', () => {}) " }, { line: 12, text: "  xit('later', () => {}) // review-checks: allow-skip 외부 API 점검 중" }]
      : [];
  const before = (f) => (f.path === "web/src/order.test.ts" ? "expect(a).toBe(1)\nexpect(b).toBe(2)\nit('a', ()=>{})\nit('b', ()=>{})" : "expect(1)");
  const after = (f) => (f.path === "web/src/order.test.ts" ? "expect(a).toBe(1)\nit('a', ()=>{})" : "expect(1)");
  const r = rc.judgeTests(files, { added, before, after, allowed: (p) => p === "web/src/order.test.ts" });
  const types = r.blocking.map((x) => x.type);
  assert.deepEqual(types.sort(), ["test-deleted", "test-skipped", "test-skipped"]);
  const w = r.warnings.map((x) => x.type).sort();
  assert.deepEqual(w, ["assertions-reduced", "test-outside-scope", "test-skipped", "tests-reduced"]);
});

test("review-checks: diff 에서 추가된 줄의 번호를 읽는다", () => {
  const diff = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,0 +4,2 @@\n+a\n+b\n@@ -10 +12 @@\n-c\n+d\n";
  assert.deepEqual(rc.parseAdded(diff), [{ line: 4, text: "a" }, { line: 5, text: "b" }, { line: 12, text: "d" }]);
});

test("review-checks: tech-spec 12절에서 작업의 파일 범위를 읽고 경로를 대조한다", () => {
  const spec = [
    "## 11. 실패 대응",
    "",
    "## 12. 작업 분해",
    "",
    "| 작업 | 대상 인수 기준 | 변경 파일 범위 | 의존 |",
    "|---|---|---|---|",
    "| 1. 예약 저장 | AC-002-01 | `src/main/java/com/acme/reservation/`, `src/main/resources/db/migration/V2__*.sql` | — |",
    "| 2. 충돌 차단 | AC-002-04 | src/main/java/com/acme/reservation/Conflict*.java<br>src/test/** | 1 |",
    "",
    "## 13. 다음",
  ].join("\n");
  const r1 = rc.taskRange(spec, 1);
  assert.deepEqual(r1, ["src/main/java/com/acme/reservation/", "src/main/resources/db/migration/V2__*.sql"]);
  assert.ok(rc.inRange("src/main/java/com/acme/reservation/Reservation.java", r1));
  assert.ok(rc.inRange("src/main/resources/db/migration/V2__reservation.sql", r1));
  assert.ok(!rc.inRange("src/main/java/com/acme/room/Room.java", r1));
  const r2 = rc.taskRange(spec, 2);
  assert.ok(rc.inRange("src/main/java/com/acme/reservation/ConflictChecker.java", r2));
  assert.ok(rc.inRange("src/test/java/a/b/CTest.java", r2));
  assert.ok(!rc.inRange("src/main/java/com/acme/reservation/Other.java", r2));
  assert.equal(rc.taskRange(spec, 9), null);
});

test("review-checks: 의존성 파일에서 새 의존성을 찾는다(npm, Gradle, Maven)", () => {
  assert.deepEqual(rc.npmDeps('{"dependencies":{"react":"^19.0.0"},"devDependencies":{"vitest":"3.0.0"}}'), { react: "^19.0.0", vitest: "3.0.0" });
  const gr = rc.gradleDeps('dependencies {\n implementation("org.springframework.boot:spring-boot-starter-web")\n testImplementation \'com.tngtech.archunit:archunit-junit5:1.3.0\'\n}\n');
  assert.deepEqual(Object.keys(gr).sort(), ["com.tngtech.archunit:archunit-junit5", "org.springframework.boot:spring-boot-starter-web"]);
  const toml = rc.gradleDeps('[libraries]\narchunit = { module = "com.tngtech.archunit:archunit-junit5", version.ref = "archunit" }\njackson = { group = "com.fasterxml.jackson.core", name = "jackson-databind" }\n');
  assert.deepEqual(Object.keys(toml).sort(), ["com.fasterxml.jackson.core:jackson-databind", "com.tngtech.archunit:archunit-junit5"]);
  const pom = rc.mavenDeps("<dependency><groupId>org.mapstruct</groupId><artifactId>mapstruct</artifactId><version>1.6.3</version></dependency>");
  assert.deepEqual(pom, { "org.mapstruct:mapstruct": "1.6.3" });
  const files = [{ status: "M", path: "web/package.json" }, { status: "M", path: "requirements.txt" }, { status: "M", path: "node_modules/x/package.json" }];
  const before = () => '{"dependencies":{"react":"19"}}';
  const after = () => '{"dependencies":{"react":"19","reakt-query":"1.0.0"}}';
  const r = rc.newDeps(files, before, after);
  assert.deepEqual(r.found.map((d) => d.name), ["reakt-query"]);
  assert.deepEqual(r.unchecked, ["requirements.txt"]);
});

test("review-checks: 레지스트리에 없는 패키지와 확인 못 한 패키지는 차단, 갓 만든 패키지는 보고", async () => {
  const fetcher = async (url) => {
    if (url.includes("reakt-query")) return { status: 404 };
    if (url.includes("down")) throw new Error("network");
    if (url.includes("fresh")) return { status: 200, body: { time: { created: "2026-11-01T00:00:00Z" } } };
    return { status: 200, body: { time: { created: "2015-01-01T00:00:00Z" } } };
  };
  const found = [
    { eco: "npm", name: "reakt-query", file: "package.json" },
    { eco: "npm", name: "down-pkg", file: "package.json" },
    { eco: "npm", name: "fresh-pkg", file: "package.json" },
    { eco: "maven", name: "org.mapstruct:mapstruct", file: "build.gradle" },
    { eco: "npm", name: "@acme/internal-ui", file: "package.json" },
  ];
  const r = await rc.judgeDeps(found, { fetcher, privatePatterns: ["^@acme/"], now: Date.parse("2026-11-03T00:00:00Z") });
  assert.deepEqual(r.blocking.map((x) => x.type).sort(), ["package-not-found", "package-unverified"]);
  assert.deepEqual(r.warnings.map((x) => x.type), ["package-new"]);
  assert.equal(r.list.length, 5);
  const off = await rc.judgeDeps(found, { offline: true, fetcher });
  assert.equal(off.blocking.length, 0, "--offline 이면 확인하지 않는다");
});

test("review-checks: 레지스트리 주소(스코프 패키지, Maven)", async () => {
  const urls = [];
  const fetcher = async (u) => {
    urls.push(u);
    return { status: 200 };
  };
  await rc.exists({ eco: "npm", name: "@tanstack/react-query" }, fetcher);
  await rc.exists({ eco: "maven", name: "com.tngtech.archunit:archunit-junit5" }, fetcher);
  assert.deepEqual(urls, ["https://registry.npmjs.org/@tanstack%2Freact-query", "https://repo1.maven.org/maven2/com/tngtech/archunit/archunit-junit5/maven-metadata.xml"]);
});

test("review-checks: 바뀐 줄이 다른 파일과 같은 덩어리면 중복으로 보고", () => {
  const body = ["function total(items) {", "  let sum = 0", "  for (const i of items) {", "    if (!i.active) continue", "    sum += i.price * i.qty", "  }", "  const tax = sum * 0.1", "  const fee = sum > 100 ? 0 : 5", "  return sum + tax + fee", "}"].join("\n");
  const corpus = { "src/a.js": body, "src/b.js": "// copy\n" + body, "src/c.js": "const x = 1\n" };
  const changed = [{ file: "src/b.js", added: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, { file: "src/c.js", added: [1] }];
  const hits = rc.findDuplicates(changed, corpus, 6);
  assert.equal(hits.length, 1);
  assert.match(hits[0].message, /src\/b\.js:\d+-\d+ 이 src\/a\.js:1 과 같다/);
});

test("review-checks: 계약 변경 판정(깨는 변경 차단, ADR 이 있으면 허용, AsyncAPI 는 보고)", () => {
  const files = [
    { status: "M", path: "contracts/reservation.openapi.yaml" },
    { status: "M", path: "contracts/room.openapi.yaml" },
    { status: "M", path: "contracts/reservation.asyncapi.yaml" },
    { status: "A", path: "contracts/notification.openapi.yaml" },
    { status: "M", path: "docs/decisions/0012-room-api-v2.md" },
  ];
  const after = (f) => (f.path.includes("asyncapi") ? "asyncapi: 3.0.0" : "openapi: 3.1.0");
  const runOasdiff = (b, a, file) => ({ breaking: true, output: `error [request-property-removed] ${file}` });
  const r = rc.judgeContracts(files, { before: after, after, adrTexts: ["# ADR-0012 room.openapi.yaml 을 v2 로 바꾼다"], runOasdiff });
  assert.deepEqual(r.blocking.map((x) => x.file), ["contracts/reservation.openapi.yaml"]);
  assert.deepEqual(r.warnings.map((x) => x.type).sort(), ["contract-async-changed", "contract-breaking", "contract-new"]);
  assert.equal(rc.contractKind("src/app.yaml", "openapi: 3.1.0"), null, "contracts/ 밖의 일반 yaml 은 계약이 아니다");
});

test("review-checks: git 저장소에서 tests, deps(오프라인), scope 를 함께 돌린다", async () => {
  const { dir, g, w } = repo();
  w("src/main/java/com/acme/reservation/Reservation.java", "class Reservation {}\n");
  w("src/test/java/com/acme/reservation/ReservationTest.java", "class ReservationTest {\n  @Test void a() { assertThat(1).isEqualTo(1); }\n  @Test void b() { assertThat(2).isEqualTo(2); }\n}\n");
  w("src/test/java/com/acme/room/RoomTest.java", "class RoomTest { @Test void a() { assertThat(1); } }\n");
  w("build.gradle", "dependencies {\n implementation(\"org.springframework.boot:spring-boot-starter-web\")\n}\n");
  w(".draft/slices/s/tech-spec.md", "## 12. 작업 분해\n\n| 작업 | 대상 인수 기준 | 변경 파일 범위 | 의존 |\n|---|---|---|---|\n| 1. 저장 | AC-1 | `src/main/java/com/acme/reservation/` | — |\n");
  g("add", "-A");
  g("commit", "-qm", "base");
  w("src/test/java/com/acme/reservation/ReservationTest.java", "class ReservationTest {\n  @Disabled @Test void a() { assertThat(1).isEqualTo(1); }\n}\n");
  fs.rmSync(path.join(dir, "src/test/java/com/acme/room/RoomTest.java"));
  w("build.gradle", "dependencies {\n implementation(\"org.springframework.boot:spring-boot-starter-web\")\n implementation(\"com.example:made-up-lib:1.0\")\n}\n");
  w("src/main/java/com/acme/room/Room.java", "class Room {}\n");
  const r = await rc.run("all", { base: "HEAD", head: null, spec: path.join(dir, ".draft/slices/s/tech-spec.md"), task: "1", offline: true, minLines: 8 }, dir);
  assert.deepEqual(r.tests.blocking.map((x) => x.type).sort(), ["test-deleted", "test-skipped"]);
  assert.ok(r.tests.warnings.some((x) => x.type === "tests-reduced"));
  assert.deepEqual(r.deps.list.map((x) => x.message.split(": ")[1].split(" ")[0]), ["com.example:made-up-lib"]);
  assert.ok(r.scope.warnings.some((x) => x.file === "src/main/java/com/acme/room/Room.java"), "범위 밖 새 파일");
  assert.ok(r.scope.warnings.some((x) => x.file === "build.gradle"));
  assert.equal(rc.report(r).blocked, 2);
});

test("inRange: 설계가 경로 앞부분을 줄여 적어도 끝부분이 같으면 범위 안, 진행 기록은 늘 범위 안", () => {
  const r = ["core/db.py", "loans/", "tests/unit/test_*.py"];
  assert.ok(rc.inRange("src/equipment_loan/core/db.py", r));
  assert.ok(rc.inRange("src/equipment_loan/loans/service.py", r));
  assert.ok(rc.inRange("tests/unit/test_rules.py", r));
  assert.ok(!rc.inRange("src/equipment_loan/core/config.py", r));
  assert.ok(!rc.inRange("src/equipment_loan/equipment/repository.py", r));
  assert.ok(rc.inRange("docs/progress/tasks.md", []));
  assert.ok(rc.inRange(".factory/shadow.jsonl", []));
  assert.ok(!rc.inRange("db.py", ["core/db.py"]), "끝부분 일치는 폴더 경계에서만");
  assert.ok(!rc.inRange("src/xcore/db.py", ["core/db.py"]), "폴더 이름 일부만 같은 경우는 범위 밖");
});

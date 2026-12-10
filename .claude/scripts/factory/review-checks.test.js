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
  const files = [{ status: "M", path: "web/package.json" }, { status: "M", path: "Gemfile" }, { status: "M", path: "node_modules/x/package.json" }];
  const before = () => '{"dependencies":{"react":"19"}}';
  const after = () => '{"dependencies":{"react":"19","reakt-query":"1.0.0"}}';
  const r = rc.newDeps(files, before, after);
  assert.deepEqual(r.found.map((d) => d.name), ["reakt-query"]);
  assert.deepEqual(r.unchecked, ["Gemfile"]);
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

test("review-checks: PyPI, Go, Cargo 의존성 파일에서 새 의존성을 찾는다", () => {
  const req = rc.requirementsDeps("# 주석\n-r base.txt\nDjango>=5.0\nrequests[socks]==2.32.3 ; python_version >= '3.9'\n-e git+https://x/y.git#egg=y\nmylib @ https://x/mylib.whl\nPython_Dateutil\n");
  assert.deepEqual(req, { django: ">=5.0", requests: "==2.32.3", "python-dateutil": "" });
  const pp = rc.pyprojectDeps([
    "[project]",
    'name = "app"',
    "dependencies = [",
    '  "fastapi>=0.115",',
    '  "SQLAlchemy[asyncio]~=2.0",  # ORM',
    "]",
    "[project.optional-dependencies]",
    'test = ["pytest>=8"]',
    "[dependency-groups]",
    'dev = ["ruff", {include-group = "test"}]',
    "[tool.poetry.dependencies]",
    'python = "^3.12"',
    'httpx = "^0.27"',
    'local = { path = "../local" }',
    'celery = { version = "^5.4", extras = ["redis"] }',
  ].join("\n"));
  assert.deepEqual(Object.keys(pp).sort(), ["celery", "fastapi", "httpx", "pytest", "ruff", "sqlalchemy"]);
  assert.equal(pp.celery, "^5.4");
  const gm = rc.goModDeps("module example.com/app\n\ngo 1.23\n\nrequire github.com/gin-gonic/gin v1.10.0\n\nrequire (\n\tgithub.com/google/uuid v1.6.0\n\tgolang.org/x/text v0.21.0 // indirect\n)\nreplace example.com/x => ../x\n");
  assert.deepEqual(gm, { "github.com/gin-gonic/gin": "v1.10.0", "github.com/google/uuid": "v1.6.0", "golang.org/x/text": "v0.21.0" });
  const cg = rc.cargoDeps([
    "[package]",
    'name = "app"',
    'version = "0.1.0"',
    "[dependencies]",
    'serde = { version = "1", features = ["derive"] }',
    'tokio = "1.42"',
    'mylib = { path = "../mylib" }',
    'shared = { workspace = true }',
    'json = { package = "serde_json", version = "1" }',
    "[target.'cfg(windows)'.dependencies]",
    'winapi = "0.3"',
    "[dev-dependencies.proptest]",
    'version = "1.5"',
    "[build-dependencies.local-build]",
    'path = "build"',
  ].join("\n"));
  assert.deepEqual(cg, { serde: "1", tokio: "1.42", serde_json: "1", winapi: "0.3", proptest: "1.5" });
  const files = [{ status: "M", path: "requirements.txt" }, { status: "A", path: "svc/go.mod" }, { status: "M", path: "Cargo.toml" }];
  const before = (f) => (f.path === "requirements.txt" ? "django==5.0\n" : '[dependencies]\ntokio = "1"\n');
  const after = (f) => (f.path === "requirements.txt" ? "django==5.0\nreqeusts==2.0\n" : f.path === "svc/go.mod" ? "require github.com/gorila/mux v1.8.1\n" : '[dependencies]\ntokio = "1"\nserde_jsno = "1"\n');
  const r = rc.newDeps(files, before, after);
  assert.deepEqual(r.found.map((d) => `${d.eco}:${d.name}`), ["pypi:reqeusts", "go:github.com/gorila/mux", "cargo:serde_jsno"]);
});

test("review-checks: PyPI, Go, Cargo 레지스트리 주소와 실재 판정", async () => {
  assert.equal(rc.registryUrl({ eco: "pypi", name: "python-dateutil" }), "https://pypi.org/pypi/python-dateutil/json");
  assert.equal(rc.registryUrl({ eco: "go", name: "github.com/BurntSushi/toml" }), "https://proxy.golang.org/github.com/!burnt!sushi/toml/@latest");
  assert.equal(rc.registryUrl({ eco: "cargo", name: "serde_json" }), "https://crates.io/api/v1/crates/serde_json");
  const fetcher = async (url) => {
    if (url.includes("made-up")) return { status: 404 };
    if (url.includes("gone-module")) return { status: 410 };
    if (url.includes("pypi.org")) return { status: 200, body: { releases: { "0.2": [{ upload_time_iso_8601: "2026-11-20T00:00:00Z" }], "0.1": [{ upload_time_iso_8601: "2026-11-10T00:00:00Z" }] } } };
    if (url.includes("crates.io")) return { status: 200, body: { crate: { created_at: "2016-01-01T00:00:00Z" } } };
    return { status: 200, body: {} };
  };
  const found = [
    { eco: "pypi", name: "fresh-lib", file: "requirements.txt" },
    { eco: "pypi", name: "made-up-lib", file: "requirements.txt" },
    { eco: "go", name: "example.com/gone-module", file: "go.mod" },
    { eco: "cargo", name: "tokio", file: "Cargo.toml" },
  ];
  const r = await rc.judgeDeps(found, { fetcher, now: Date.parse("2026-12-01T00:00:00Z"), popular: {} });
  assert.deepEqual(r.blocking.map((x) => x.file).sort(), ["go.mod", "requirements.txt"]);
  assert.deepEqual(r.warnings.map((x) => x.type), ["package-new"], "PyPI 는 가장 이른 배포 시각으로 판정");
});

test("review-checks: 유명 패키지와 이름이 비슷하면 보고하고, Maven 은 그룹 ID 를 본다", async () => {
  const popular = rc.__popular || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "factory", "popular-packages.json"), "utf-8"));
  const sim = (eco, name) => rc.similarNames({ eco, name }, popular);
  assert.equal(rc.editDistance("requests", "reqeusts"), 1, "이웃한 글자의 자리 바꿈은 한 번");
  assert.equal(rc.editDistance("kitten", "sitting"), 3);
  assert.ok(sim("pypi", "reqeusts").length, "글자 순서 바꿈");
  assert.ok(sim("pypi", "python_dateutl").length, "PyPI 이름 정규화 뒤 비교");
  assert.deepEqual(sim("pypi", "Requests"), [], "정규화하면 같은 이름");
  assert.ok(sim("npm", "expresss").length);
  assert.ok(sim("npm", "lodahs").length);
  assert.deepEqual(sim("npm", "react"), []);
  assert.deepEqual(sim("npm", "preact"), [], "목록에 있는 이름은 비교하지 않는다");
  assert.deepEqual(sim("npm", "reacts").length, 1, "짧은 이름은 거리 1 까지");
  assert.deepEqual(sim("npm", "reactjs-x"), []);
  assert.deepEqual(sim("npm", "vue-router"), []);
  assert.ok(sim("go", "github.com/gorila/mux").length);
  assert.ok(sim("cargo", "serde-json").length === 0, "Cargo 는 -와 _를 같은 이름으로 본다");
  assert.ok(sim("cargo", "toklo").length);
  assert.match(sim("maven", "com.fasterxmi.jackson.core:jackson-databind").join(" "), /artifact 가 같고/);
  assert.match(sim("maven", "org.sprinqframework.boot:spring-boot-starter-mail").join(" "), /그룹 ID .* 유명 그룹 org\.springframework/);
  assert.deepEqual(sim("maven", "org.springframework.boot:spring-boot-starter-mail"), [], "유명 그룹 아래의 다른 artifact");
  assert.deepEqual(sim("maven", "com.acme.billing:billing-core"), []);
  const r = await rc.judgeDeps([{ eco: "pypi", name: "reqeusts", file: "requirements.txt" }], { offline: true, popular });
  assert.deepEqual(r.warnings.map((x) => x.type), ["package-similar-name"]);
  const priv = await rc.judgeDeps([{ eco: "pypi", name: "reqeusts", file: "requirements.txt" }], { offline: true, popular, privatePatterns: ["^reqeusts$"] });
  assert.equal(priv.warnings.length, 0, "사내 패키지는 보지 않는다");
});

test("review-checks: 잠금 파일에서 패키지와 설치 스크립트를 읽는다", () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "app" }, "node_modules/a": { version: "1.0.0" }, "node_modules/@s/b": { version: "2.0.0", hasInstallScript: true }, "node_modules/a/node_modules/c": { version: "1.0.0" }, "packages/local": { link: true } } });
  assert.deepEqual([...rc.npmLock(lock).entries()], [["a", { install: false }], ["@s/b", { install: true }], ["c", { install: false }]]);
  const v1 = JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: "1", dependencies: { c: { version: "1" } } } } });
  assert.deepEqual([...rc.npmLock(v1).keys()], ["a", "c"]);
  const pnpm = "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    dependencies:\n      a:\n        specifier: ^1\n\npackages:\n\n  a@1.0.0:\n    resolution: {integrity: x}\n\n  '@s/b@2.0.0(react@18.0.0)':\n    resolution: {integrity: y}\n    requiresBuild: true\n\n  /old@1.0.0:\n    resolution: {integrity: z}\n";
  assert.deepEqual([...rc.pnpmLock(pnpm).entries()], [["a", { install: false }], ["@s/b", { install: true }], ["old", { install: false }]]);
  const yarn = '# yarn lockfile v1\n\n"@babel/core@^7.0.0", "@babel/core@^7.1.0":\n  version "7.2.0"\n\nlodash@^4.17.21:\n  version "4.17.21"\n\n"left-pad@npm:^1.3.0":\n  version: 1.3.0\n';
  assert.deepEqual([...rc.yarnLock(yarn).keys()], ["@babel/core", "lodash", "left-pad"]);
  assert.deepEqual([...rc.tomlPackageLock("pypi")('[[package]]\nname = "Requests"\nversion = "2"\n\n[[package]]\nname = "idna"\n').keys()], ["requests", "idna"]);
  assert.deepEqual([...rc.goSum("github.com/a/b v1.0.0 h1:x=\ngithub.com/a/b v1.0.0/go.mod h1:y=\n").keys()], ["github.com/a/b"]);
});

test("review-checks: 설정 파일 변경, 새 하위 의존성, 새 설치 스크립트는 자동 merge 보류", () => {
  const files = [
    { status: "M", path: "package-lock.json" },
    { status: "M", path: "package.json" },
    { status: "M", path: ".claude/settings.json" },
    { status: "A", path: ".vscode/tasks.json" },
    { status: "M", path: "go.sum" },
    { status: "M", path: "src/app.ts" },
  ];
  const lockBefore = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0" }, "node_modules/b": { version: "1.0.0", hasInstallScript: true } } });
  const lockAfter = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.1.0", hasInstallScript: true }, "node_modules/b": { version: "1.1.0", hasInstallScript: true }, "node_modules/evil-helper": { version: "0.0.1" } } });
  const before = (f) => ({ "package-lock.json": lockBefore, "package.json": '{"scripts":{"test":"vitest"}}', "go.sum": "github.com/a/b v1.0.0 h1:x=\n" })[f.path] || "";
  const after = (f) => ({ "package-lock.json": lockAfter, "package.json": '{"scripts":{"test":"vitest","postinstall":"node setup.js"}}', "go.sum": "github.com/a/b v1.1.0 h1:y=\n" })[f.path] || "";
  const r = rc.judgeSupply(files, before, after);
  assert.equal(r.blocking.length, 0, "보류는 차단이 아니다");
  const types = r.hold.map((x) => `${x.type}:${x.file}`).sort();
  assert.deepEqual(types, [
    "agent-config-changed:.claude/settings.json",
    "agent-config-changed:.vscode/tasks.json",
    "install-script-new:package-lock.json",
    "install-script-new:package.json",
    "lock-new-package:package-lock.json",
  ]);
  assert.deepEqual(r.hold.find((x) => x.type === "lock-new-package").packages, ["evil-helper"]);
  assert.match(r.hold.find((x) => x.type === "install-script-new" && x.file === "package-lock.json").message, /^a /, "b 는 원래 설치 스크립트가 있었다");
  const rep = rc.report({ supply: r });
  assert.equal(rep.blocked, 0);
  assert.equal(rep.held, 5);
  assert.match(rep.text, /보류: /);
});

test("review-checks: --automerge 면 보류가 있을 때 종료 코드 1, 없으면 0", () => {
  const { dir, g, w } = repo();
  w("package.json", '{"dependencies":{"a":"1.0.0"}}');
  w("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0" } } }));
  g("add", "-A");
  g("commit", "-qm", "base");
  w("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.1" } } }));
  g("commit", "-qam", "patch");
  w("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.2" }, "node_modules/sneaky": { version: "0.0.1" } } }));
  g("commit", "-qam", "patch with new dep");
  const script = path.join(__dirname, "review-checks.js");
  const call = (base, head, extra = []) => spawnSync(process.execPath, [script, "deps", "--base", base, "--head", head, "--offline", ...extra], { cwd: dir, encoding: "utf-8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
  assert.equal(call("HEAD~2", "HEAD~1", ["--automerge"]).status, 0, "버전만 바뀐 갱신");
  const held = call("HEAD~1", "HEAD", ["--automerge"]);
  assert.equal(held.status, 1, held.stdout + held.stderr);
  assert.match(held.stdout, /보류: package-lock\.json 에 새 하위 의존성 1개: sneaky/);
  assert.equal(call("HEAD~1", "HEAD").status, 0, "평소에는 보고로만");
});

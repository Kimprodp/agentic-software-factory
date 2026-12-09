const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const h = require("../../hooks/session-context.js");

const PLAN = `# Plan Progress

- **시작**: 2026-11-06 10:00
- **호출**: kickoff

## 단계
- [x] P1-1 요청 접수
- [x] P1-2 기존 기획 대조 (받았을 때)
- [ ] P1-3 문제 정의 ⏳
- [ ] P1-4 현황 조사

## 사람의 결정
- P1-10 진행 판정:
- P1-7 기획 방식 판정: <계획형 / 탐색형>
- P1-16 사업화 정의: 사업화 가정만

## 진행 중 합의
- P1-3 데이터 카탈로그 검색은 범위에서 제외
- P1-3 대상 사용자는 공정 엔지니어와 데이터 분석가
`;

test("session-context: progress 파일에서 현재 단계, 채운 결정, 진행 중 합의를 요약한다", () => {
  const s = h.summarize(PLAN, ".draft/plan/plan-progress.md");
  assert.match(s, /Plan Progress/);
  assert.match(s, /2\/4 단계 완료, 현재 단계: P1-3 문제 정의/);
  assert.match(s, /사업화 가정만/);
  assert.doesNotMatch(s, /P1-10 진행 판정/, "비어 있는 결정은 제외");
  assert.doesNotMatch(s, /P1-7/, "템플릿 자리표시만 있는 결정은 제외");
  assert.match(s, /범위에서 제외/);
  const done = PLAN.replace(/- \[ \]/g, "- [x]").replace(/## 진행 중 합의[\s\S]*$/, "");
  assert.equal(h.summarize(done, "x"), null, "모든 단계를 마치고 합의가 없으면 요약하지 않는다");
});

test("session-context: 보관 폴더는 읽지 않고, 압축 직후에는 확인 안내를 넣으며, 작업이 없으면 출력하지 않는다", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sc-"));
  const run = (source) => spawnSync("node", [path.join(__dirname, "..", "..", "hooks", "session-context.js")], {
    cwd: tmp, input: JSON.stringify({ source }), encoding: "utf-8", env: { ...process.env, CLAUDE_PROJECT_DIR: tmp },
  });
  assert.equal(run("startup").stdout, "", "progress 파일이 없으면 출력 없음");
  fs.mkdirSync(path.join(tmp, ".draft", "plan"), { recursive: true });
  fs.mkdirSync(path.join(tmp, ".draft", "plan.20261001-0900"), { recursive: true });
  fs.writeFileSync(path.join(tmp, ".draft", "plan", "plan-progress.md"), PLAN);
  fs.writeFileSync(path.join(tmp, ".draft", "plan.20261001-0900", "plan-progress.md"), "# Old Plan\n- [ ] P1-1 요청 접수\n");
  const out = JSON.parse(run("compact").stdout);
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(ctx, /대화 압축 직후/);
  assert.match(ctx, /사람에게 확인/);
  assert.match(ctx, /\.draft\/plan\/plan-progress\.md/);
  assert.doesNotMatch(ctx, /Old Plan/);
  assert.doesNotMatch(JSON.parse(run("startup").stdout).hookSpecificOutput.additionalContext, /사람에게 확인/);
});

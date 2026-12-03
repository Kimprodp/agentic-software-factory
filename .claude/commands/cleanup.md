---
description: 기술 부채 탐지. 오래된 TODO, 참조 없는 파일, 큰 파일, 빈 폴더를 스캔해 정리를 제안한다(삭제는 승인 후)
argument-hint: [옵션 — --stale-days=N (기본 90), --large-threshold=N (기본 500 줄)]
---

# /cleanup — 기술 부채 탐지와 정리 제안

당신(메인 AI)은 `.claude/scripts/cleanup/detect.js` 로 프로젝트를 스캔해 제거 또는 리팩터 후보를 찾고, 사용자 승인을 받은 항목만 정리한다.

사용 시점:
- 정기 정리(`.claude/settings.json` 의 `reminders.cleanup_interval_days` 주기, 기본 45일)
- `/slice-close` 에서 정리 주기 경고를 받았을 때
- 프로젝트 규모가 커져 코드와 파일 구성이 복잡해졌을 때
- PR 을 올리기 전 정리가 필요할 때

---

## 커맨드 규칙

> 말투, 승인 절차 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 탐지와 삭제 분리: 탐지 단계는 읽기 전용이며, 삭제는 명시적 승인 후에만 수행한다.
2. 오탐 전제: 참조 없는 파일 탐지는 간이 분석이므로 실제로 사용 중인 파일이 포함될 수 있다.
3. 일괄 자동 정리 금지: 여러 파일을 삭제할 때는 한 번 더 확인한다.
4. 보호 경로 보존: `.git`, `node_modules`, 빌드 산출물은 요청이 있어도 거부한다.
5. state 기록: 기록된 이력은 주기 알림의 근거로 사용된다.

실행에는 `.git` 과 Node.js 가 필요하다.

---

## Phase 0: 선행 확인

1. `.claude/scripts/cleanup/detect.js` 존재 확인.
2. `.git` 존재 확인.
3. 인자 파싱 (`--stale-days`, `--large-threshold`).

---

## Phase 1: 탐지 실행

```bash
node .claude/scripts/cleanup/detect.js \
  [--stale-days <기본 90>] \
  [--large-threshold <기본 500>]
```

결과 JSON:
```json
{
  "scannedFiles": 127,
  "thresholds": { "staleDays": 90, "largeThreshold": 500 },
  "staleTodos": [
    { "file": "src/auth.ts", "line": 42, "kind": "TODO", "text": "handle expired token", "ageDays": 124, "commitDate": "2026-01-10" }
  ],
  "orphanFiles": ["src/utils/legacy-helper.ts"],
  "largeFiles": [{ "file": "src/components/Dashboard.tsx", "lines": 812 }],
  "emptyDirs": ["tests/old"]
}
```

---

## Phase 2: 리포트 제시

탐지 결과를 다음 형식으로 정리해 제시한다.

```markdown
# 정리 보고서 — <타임스탬프>

- 스캔 범위: git 추적 파일 N개
- 임계값: 오래된 항목 90일 이상, 큰 파일 500줄 이상

## 1. 오래된 TODO, FIXME (N건)

### 🔴 기각 또는 재평가 대상(180일 이상)
- `src/auth.ts:42` [TODO 180일] "handle expired token"
- `api/billing.go:98` [FIXME 210일] "rate limiting 미적용"

### 🟡 검토 필요(90~180일)
- `components/Modal.tsx:15` [TODO 124일] "a11y: focus trap 필요"

→ 제안: 항목마다 해결, task 전환, 주석 삭제 중 하나를 선택

## 2. 참조 없는 파일 후보(N개)

간이 정적 분석이라 오탐 가능성이 있다. 삭제 전 사용자 확인 필수.

- `src/utils/legacy-helper.ts` — 어떤 import 에도 나타나지 않음
- `src/old/deprecated-client.ts` — 주석에 "deprecated" 포함

→ 제안: 실제 미사용 여부를 확인한 뒤 삭제. 진입점, CLI, 동적 import 는 탐지하지 못함.

## 3. 큰 소스 파일(500줄 초과, N개)

- `src/components/Dashboard.tsx` — 812 줄
- `src/services/PaymentService.ts` — 634 줄

→ 제안: 파일 분할 또는 책임 분리 리팩터 task 추가 검토

## 4. 빈 폴더(N개)

- `tests/old/`
- `src/legacy/unused/`

→ 제안: 폴더 삭제

---

## 요약
- 🔴 높음: N건
- 🟡 보통: N건
- 💡 정보: N건
- 예상 작업 시간: 약 N분
```

---

## Phase 3: 선택적 정리

보고서를 제시한 뒤 대화로 처리 방식을 확인한다.

```
처리 방식을 선택해 주세요.

일괄 처리
- "전부 tasks.md 에 추가"  → 각 항목을 todo 로 등록(자동 삭제 없음)
- "오래된 TODO 만 처리"    → 해당 분류만 대화로 하나씩 처리
- "빈 폴더만 삭제"         → 위험 낮음, 일괄 삭제 승인

개별 처리
- "src/utils/legacy-helper.ts 삭제 확정"  → 해당 파일 삭제(승인 기반)
- "Dashboard.tsx 리팩터 task 추가"       → tasks.md 항목 생성
- "TODO#1 주석 삭제"                    → 해당 라인 주석만 제거

종료
- "보고서 확인 후 종료"  → 변경 없음
```

### 처리 유형별 대응

| 요청 | 메인 AI 처리 |
|---|---|
| 파일 삭제 확정 | 해당 파일 최종 확인 후 `fs.unlinkSync`(Edit 대신 rm). 커밋은 사용자가 별도 수행 |
| tasks.md 추가 | 현재 마일스톤의 공통 / 인프라 섹션 아래 `#### 정리 (YYYY-MM-DD)` 에 항목 추가 |
| TODO 주석 삭제 | 해당 라인을 Edit 로 제거(라인 번호 재확인 필수) |
| 리팩터 task 추가 | 「파일 분할: Dashboard.tsx → N개」 형식의 todo |

### 삭제 안전 장치

- 여러 파일 일괄 삭제 요청 시 한 번 더 확인(「N개 파일을 삭제합니다. 진행할까요?」)
- `.git`, `node_modules`, `dist`, `build` 안의 파일은 탐지 단계에서 이미 제외된다. 감지되더라도 반드시 거부
- 삭제 전 `git status` 로 커밋하지 않은 변경을 확인. 있으면 사용자 확인 1회

---

## Phase 4: state 파일 갱신

정리 완료 후 `.claude/state/cleanup.json` 갱신:

```json
{
  "last_cleanup": {
    "date": "<YYYY-MM-DD>",
    "issues_found": {
      "staleTodos": 5,
      "orphanFiles": 2,
      "largeFiles": 3,
      "emptyDirs": 1
    },
    "issues_resolved": {
      "deleted_files": 1,
      "removed_todos": 2,
      "added_to_tasks": 4
    }
  },
  "history": [
    { "date": "<prev>", "found": 10, "resolved": 7 }
  ]
}
```

`auto-skill` 훅과 `/project-status` 는 이 파일을 참조하여 주기 초과를 알리고 대시보드에 표시한다.

기록을 마치면 다음 형식으로 보고한다.
```
정리 이력 기록: .claude/state/cleanup.json

처리 요약:
- 삭제: N개 파일, K개 주석
- tasks.md 등록: M건
- 잔여 항목: J건(다음 정리 때 재검토)
```

---

## Phase 5: 후속 제안(선택)

규모가 큰 리팩터 항목이 있으면 다음과 같이 제안한다.
```
큰 파일 리팩터 후보:
   src/components/Dashboard.tsx (812줄)

`/slice-plan refactor-dashboard` 로 정식 리팩터 계획을 수립할 수 있습니다(먼저 현재 마일스톤 슬라이스 표에 추가).
```

---

## 실패 대응

| 상황 | 대응 |
|---|---|
| `.git` 없음 | 「git 저장소가 아닙니다.」 보고 후 정리 중단 |
| 스캔 결과 0건 | 「정리할 항목이 없습니다.」 보고 후 state 만 갱신 |
| 탐지 스크립트 실패 | 오류 보고 후 해당 탐지 생략(전체 중단 없음) |
| 사용자의 대량 삭제 요청 | 파일별 최종 확인 1회 추가 |
| 오탐 파일 삭제 위험 | `git grep <파일명>` 으로 미사용 여부 확인 제안 |
| 대용량 프로젝트(수천 개 파일)의 느린 실행 | `git ls-files` 기반이라 정상. 첫 실행만 오래 걸림 |

---

## `/slice-close`, `/project-status`, auto-skill 연계

- `/slice-close` 의 슬라이스 통합에서 정리 주기 초과를 감지하면 경고한다. 차단하지는 않는다
- `/project-status` 는 `state/cleanup.json` 을 읽어 「기술 부채」 섹션에 표시한다
- `auto-skill` 훅이 `skill-rules.json` 의 키워드("기술 부채", "리팩터", "안 쓰는 파일", "TODO 처리", "코드가 지저분")나 주기 초과를 감지하면 힌트를 주입한다

---
description: 현재 위치 요약 — 마일스톤 진행, 활성 기능, 블로커, 최근 활동, 점검 주기
---

# /project-status — 현재 위치 요약

당신(메인 AI)은 프로젝트의 현재 진행 위치를 한눈에 보이게 정리한다.

- 사용 시점: 오랜만에 작업에 복귀할 때, 새 세션에서 맥락을 파악할 때, 회고 전.

---

## 커맨드 규칙

> 말투 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 어떤 파일도 수정하지 않는다. 읽기 전용이다.
2. 원문을 복사하지 않는다. 요약하고 발췌한다. 전문이 필요하면 사용자가 따로 요청한다.
3. 누락된 문서, 오래된 문서, 중단된 작업을 눈에 띄게 표시한다.
4. 추천은 구체적으로 한다. "작업을 진행하십시오" 가 아니라 "`/task-start` 로 <작업> 을 이어서 진행하십시오" 처럼 쓴다.

---

## Phase 0: 선행 확인

1. `docs/product/prd.md` 존재 확인. 없으면 `/kickoff` 안내 후 중단.
2. 나머지 문서 존재 확인. 누락된 문서는 보고서에 경고로 표시한다.
3. `.git` 존재 확인. 없으면 git 관련 절을 생략한다.

---

## Phase 1: 수집

다음 문서를 Read 로 읽는다.

| 문서 | 추출 항목 |
|---|---|
| `docs/product/prd.md` | 제품 정의(요약의 문제와 해결 방향) |
| `docs/progress/milestones.md` | 진행 중 릴리스와 범위의 기능 상태, 진행 중 마일스톤, 완료 조건, 목표 시점, 기능 슬라이스 상태, 인수 기준 통과 수 |
| `docs/progress/tasks.md` | 진행 중 항목, 미완료 목록, 블로커 |
| `docs/engineering/system-architecture.md` | 재검토 조건(7.1), 기술 부채(7.2) |
| `docs/engineering/architecture-drivers.md` | 위험과 미결 결정(6절) |
| `docs/decisions/` | 최근 ADR(번호가 큰 것부터) |
| `docs/progress/status.md` | 구현 현황 |
| `docs/product/features/*/spec.md` | 진행 중 슬라이스가 속한 기능의 한 줄 요약 |

다음 파일은 선택적으로 읽는다.

- `.draft/kickoff-progress.md`, `.draft/plan/plan-progress.md`, `.draft/design/design-progress.md`, `.draft/release-start/progress.md`, `.draft/deploy-setup/progress.md`, `.draft/milestone-start/*-progress.md`, `.draft/milestone-close/*-progress.md`, `.draft/slices/*/*-progress.md` — 중단된 작업
- `.factory/security-audit.json`, `.claude/state/cleanup.json`, `.claude/state/perf-baseline.json`
- `.claude/settings.json` — 주기 설정
- `docs/engineering/infrastructure.md` — 배포 대상
- `docs/engineering/operations.md` — 마지막 배포 리허설 날짜
- `.draft/release-start/release-input.md` — 다음 릴리스 기획의 입력
- `docs/progress/releases/` — 최근 릴리스 기록의 버전과 `status`(준비 중, 검증 중, 판정 대기, 출시, 보류, 롤백)
- `docs/progress/incidents/`, `docs/progress/capacity/` — 최근 장애 사후 보고와 용량 검토 보고
- `.factory/improvement-backlog.md` — 상태별 개선안 수(제안, 보류, 반영)
- `.factory/factory-proposals.md` — 상태별 팩토리 결함 보고 수(제안은 아직 보내지 않은 것, 보고함은 팩토리 저장소에 보낸 것)
- 섀도 일치율: `node .claude/scripts/factory/shadow.js summary`

## Phase 2: git 활동

```bash
git branch --show-current
git log --oneline -10
git status --short
```

문서 신선도는 git 으로 판정한다. 문서에 적힌 날짜 필드는 보지 않는다. 수동으로 관리하는 값은 실제 수정 시점과 어긋난다.

```bash
git log -1 --format=%cd --date=short -- docs/product/prd.md
git log -1 --format=%cd --date=short -- docs/engineering/system-architecture.md
git log -1 --format=%cd --date=short -- docs/progress/status.md
git log -1 --format=%cd --date=short -- docs/progress/tasks.md
git log -1 --format=%cd --date=short -- docs/engineering/data-architecture.md
git log -1 --format=%cd --date=short -- docs/engineering/infrastructure.md
```

커밋되지 않은 변경이 있는 문서는 "미커밋 변경 있음" 으로 표시한다.

---

## Phase 3: 출력

```markdown
# 프로젝트 현황 — <YYYY-MM-DD HH:MM>

## 제품
- <이름> — <한 줄 설명>
- 현재 릴리스와 목표 성숙도: <예: 1.0 베타, MVP2>
- 브랜치: <현재 브랜치>

## 현재 위치

```
릴리스     <이름>            기능 <m>/<N> 완료          목표 <YYYY-MM>
 └ 마일스톤 <번호 이름>       인수 기준 <a>/<b> 통과          목표 <YYYY-MM>
    └ 슬라이스 <이름>          (기능 <ID>) 작업 <c>/<d>
```

<목표 시점이 지났으면 눈에 띄게 표시>

## 마일스톤

<진행 중 마일스톤>
> 완료 조건: <원문>

| 기능 슬라이스 | 기능 | 상태 |
|---|---|---|
| <이름> | <ID> | 완료 / 진행 / 예정 |

다음 작업: <아래 판정 중 하나>
- `.factory/run-state.json` 이 있으면 먼저 읽는다(`node .claude/scripts/factory/state.js show`). status 가 stopped 면 중단 이유를 맨 앞에 표시하고, paused 면 일시정지 중임을 알린다. A2 마일스톤이 ready 면 `/factory-run` 을 안내한다
- 현재 마일스톤이 아직 예정 상태(슬라이스 표만 채워진 첫 마일스톤 포함) → `/milestone-start`
- 진행 중 슬라이스에 남은 작업 있음 → `/task-start`
- 진행 중 슬라이스의 작업이 모두 완료 → `/slice-close`
- 예정 슬라이스 남음 → `/slice-start`
- 슬라이스는 모두 완료, 마일스톤은 진행 상태 → `/milestone-close`
- 마일스톤 완료, 다음 마일스톤 있음 → `/milestone-start`
- 예정 마일스톤 없음, 범위에 끝나지 않은 기능이 남음 → `/release-start` 로 남은 기능을 포함할 마일스톤 보강
- 릴리스 범위의 기능이 모두 완료, 그 버전의 릴리스 기록이 없거나 `status` 가 준비 중, 검증 중 → 정규 릴리스 준비. 운영 러너가 있으면 GitHub Actions 의 deploy-prepare 를 kind=regular 로, 없으면 `/deploy-prepare regular`. 배포 준비물(`deploy/platform.sh`)이 설정 전이면 먼저 `/deploy-setup`
- 릴리스 기록의 `status` 가 판정 대기 → 릴리스 PR 을 읽고 출시를 판정(merge 하면 운영 반영)
- 운영 반영 뒤 출시 마감 전(릴리스 기록의 「배포 결과」 에 관찰 결과가 비어 있음) → `/deploy-close`
- 현재 릴리스가 출시됨 → 다음 릴리스 기획 `/release-start`

## 진행 중 작업

<tasks.md 의 진행 중 항목. 없으면 다음 후보 3개>

## 진행 중 기능

- <ID> <기능명> — 슬라이스 <완료 수>/<전체 수>
  <spec.md 한 줄 요약>

## 최근 결정

<docs/decisions/ 의 최근 ADR 3~5개. 번호, 날짜, 태그, 요약>

## 블로커와 미결

### 블로커
<progress/status.md 의 블로커>

### 아키텍처 미결
<architecture-drivers.md 6절의 미결 결정과 system-architecture.md 7.1 재검토 조건 가운데 재검토 시점이 된 항목>

### 백로그 상위
<tasks.md 백로그 중 우선순위 높은 3~5개>

## 최근 활동

<git log 10개>

<git status 요약>

## 중단된 작업

<.draft/ 의 progress 파일 감지 시. 진행 위치와 재개 방법>

## 점검 상태

| 항목 | 마지막 | 경과 | 판정 |
|---|---|---|---|
| 보안 감사 | <date> | N일 | 🟢/🟡/🔴 |
| 기술 부채 점검 | <date> | N일 | 🟢/🟡/🔴 |
| 성능 기준선 | <date> | N일 | 🟢/🟡/⚪ |
| 배포 롤백 리허설 | <date> | N일 | 🟢/🟡/⚪ |

<개선 백로그에 제안이나 보류 개선안이 있으면: "개선안 판정 대기 N건 — .factory/improvement-backlog.md">
<팩토리 결함 보고 중 상태가 제안인 것이 있으면: "보내지 않은 팩토리 결함 보고 N건 — /factory-improve report">

<민감 영역 변경이 감사 이후 있었으면 목록>

## 문서 신선도(git 기준)

| 문서 | 마지막 커밋 | 경과 |
|---|---|---|
| prd.md | <date> | N일 |
| system-architecture.md | <date> | N일 |
| data-architecture.md | <date> | N일 |
| status.md | <date> | N일 |
| tasks.md | <date> | N일 |

## 다음 행동

<상황에 맞는 구체적인 행동 1~3개>
```

### 판정 기준

| 항목 | 🟢 | 🟡 | 🔴 |
|---|---|---|---|
| 보안 감사 | 주기 내, 민감 변경 없음 | 주기 초과 또는 민감 변경 있음 | 주기 초과와 민감 변경 모두 해당 |
| 기술 부채 | 주기 내 | 주기 초과 | 주기 2배 초과 |
| 성능 기준선 | 30일 이내 | 30일 초과 | — (⚪ 는 기준선 없음) |
| 문서 | 7일 이내 | 8~30일 | 30일 초과 |

주기 기본값은 `.claude/settings.json` 의 `reminders` 를 따른다. 보안 감사 30일, 기술 부채 45일.

문서 신선도는 참고 지표다. 안정된 프로젝트에서 `prd.md` 가 오래된 것은 정상이다. 커밋은 계속 누적되는데 `tasks.md` 나 `status.md` 가 오래되었으면 문제로 보고 보고서에서 지적한다.

---

## 후속

보고서 출력 후 자연어 대화로 이어진다.

| 요청 | 행동 |
|---|---|
| "<기능> 자세히" | 해당 기능 spec.md 의 요구사항 요약과 하위 기능 |
| "<ADR> 설명" | `docs/decisions/` 의 해당 ADR 파일 전문 |
| "tasks 전체" | 파일 원문 출력 |
| "이어서 작업" | `/task-start` 로 전환 |
| "구조 점검" | `/design-start` 로 전환 |

---

## 실패 대응

| 상황 | 대응 |
|---|---|
| `docs/` 전체 없음 | `/kickoff` 안내 후 종료 |
| 일부 문서만 있음 | 있는 문서로 부분 보고서 작성과 누락 경고 |
| `.git` 없음 | git 절과 문서 신선도 절 생략과 생략 사실 표시 |
| `milestones.md` 없음 | 마일스톤 절 생략하고 생성을 권장 |
| `features/` 비어 있음 | "활성 기능 없음" |
| 문서가 한 번도 커밋되지 않음 | "미커밋" 으로 표시 |

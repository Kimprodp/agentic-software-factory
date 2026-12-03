---
description: 프로젝트 킥오프 — 기획 프로세스와 설계 프로세스를 차례로 진행하고 docs/ 산출물을 생성한다
argument-hint: [받은 기획 문서 경로 — 생략하면 /plan-start 가 묻는다]
---

# /kickoff — 프로젝트 킥오프

당신(메인 AI)은 프로젝트를 처음 시작하는 작업을 진행한다. 프로세스별 커맨드를 차례로 내부 호출하고, 결과를 한 번에 `docs/` 산출물로 확정한다.

```
/kickoff
  Phase 1  기획 프로세스(P1)   /plan-start 를 내부 호출 → .draft/plan/
  Phase 2  설계 프로세스(P2)   /design-start 를 내부 호출 → P2-26 설계 확정과 마무리(docs/ 이관, 저장소 구성, 첫 커밋)
  Phase 3  완료 보고
```

새 아이디어로 시작하는 경우와 별도로 작성한 기획 문서가 있는 경우 모두 순서가 같다. 기획 문서가 있으면 `/plan-start` 가 대조해 누락된 내용만 보완한다.

---

## 커맨드 규칙

> 말투, 승인 절차, 초안과 확정 구분 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 프로세스별 커맨드 위임: 각 프로세스는 해당 프로세스의 커맨드가 진행한다. 이 커맨드는 기획이나 설계의 단계를 직접 진행하지 않는다.
2. 진행 파일 갱신: 각 Phase 완료 직후 `.draft/kickoff-progress.md` 를 갱신한다. 중간에 끊겨도 이어서 진행할 수 있게 한다.
3. 기획 중단 시 함께 중단: `/plan-start` 가 P1-10 가치 판정에서 보류나 중단을 반환하면 설계로 진행하지 않는다.

---

## Phase 0: 선행 확인

### 0.1 환경 확인

- 프로젝트 루트인지 확인. 아니면 중단하고 사유 보고.
- `.git` 존재 확인. 없으면 "Git 저장소가 초기화되지 않았습니다. `git init` 을 실행할까요?" 라고 묻는다. 거절하면 `/slice-close`, `/project-status` 등의 기능이 제한된다고 알리고 진행.
- 쓰기 권한 확인.

### 0.2 기존 상태 감지

`docs/product/prd.md` 가 있으면 이미 킥오프된 프로젝트다. 사용자에게 확인한다.

- 덮어쓰기 — 기존 `docs/` 를 `docs.backup-<timestamp>/` 로 백업
- 취소
- 일부 Phase 재실행 — 대상 Phase 확인

`.draft/kickoff-progress.md` 가 있으면 읽고 마지막 완료 Phase 부터 이어서 진행할지 묻는다.

### 0.3 작업 공간 준비

`.draft/` 생성 후 `kickoff-progress.md` 초기화.

```markdown
# Kickoff Progress

- **시작**: YYYY-MM-DD HH:MM

## Phases
- [ ] Phase 1 — 기획 프로세스
- [ ] Phase 2 — 설계 프로세스
- [ ] Phase 3 — 완료 보고
```

각 Phase 시작 시 `⏳`, 완료 시 `[x] ✅ <timestamp>` 로 갱신한다.

---

## Phase 1: 기획 프로세스

`.claude/commands/plan-start.md` 를 Read 로 로드하고 `/kickoff` 내부 호출로 수행한다. 인자로 받은 기획 문서 경로가 있으면 전달한다. P1-30 기획 확정까지 수행하고 복귀한다. 결과는 `.draft/plan/` 에 있다.

P1-10 가치 판정이 보류나 중단이면 이유를 보고하고 이 Phase 에서 종료한다.

---

## Phase 2: 설계 프로세스

`.claude/commands/design-start.md` 를 Read 로 로드하고 `/kickoff` 내부 호출로 수행한다. 첫 설계이므로 재설계 진단은 하지 않는다. P2-26 설계 확정까지 수행하고 복귀한다.

- 기획 문서는 아직 `.draft/plan/` 에 있다. P2-3 아키텍처 결정 요인 정의는 `product-concept.md`, `offering.md`, `requirements.md` 에서 답이 나온 항목을 다시 묻지 않고 확인만 받는다. P2-9 논리 데이터 모델 정의는 `concept-model.md` 를 승계한다
- 마일스톤은 P2-23 마일스톤 수립에서 `.draft/plan/roadmap.md` 의 첫 릴리스를 분할해 구성한다
- P2-26 설계 확정 뒤 `/design-start` 의 Phase 7 설계 확정 마무리를 수행한다. 기획 문서와 설계 문서를 `docs/` 로 이관하고, AGENTS.md, CLAUDE.md, status.md, 빈 tasks.md 를 생성하며, CI 설정 확인, 저장소 구성과 첫 커밋까지 완료한다

---

## Phase 3: 완료 보고

`kickoff-progress.md` 에 완료 스탬프를 기록한다. `.draft/` 중간 산출물은 삭제하지 않고 보존한다.

```
✅ 킥오프 완료

생성된 문서:
- docs/product/        기획 문서, 정책, IA
- docs/engineering/    결정 요인, 시스템 아키텍처, 모듈 카탈로그, 데이터 아키텍처, 인프라, 보안, 코드 규약, 테스트 전략, 운영
- docs/decisions/      결정 기록 (ADR N건)
- docs/progress/       milestones, tasks(빈 틀), status
- .factory/config.yaml 팩토리 설정
- AGENTS.md, CLAUDE.md 에이전트용 지도와 Claude Code 연결

주요 결정:
- <핵심 결정 3~5개, 각 한 줄>

보류한 결정:
- <보류한 결정과 재검토 조건>

다음 단계:
- 첫 마일스톤 착수: /milestone-start (자율 수준 설정, 선행 조건 점검, 슬라이스 계획 수립. 개발 환경과 스테이징 구성은 첫 마일스톤의 인프라 슬라이스로 들어간다)
```

---

## 중단과 재시작

작업이 중단되거나 세션이 끊기면 현재까지의 산출물을 `.draft/` 에 저장하고 `kickoff-progress.md` 에 마지막 상태를 기록한다. 재실행하면 해당 지점부터 이어서 진행한다. 기획이나 설계 도중이면 각 커맨드의 진행 파일(`.draft/plan/plan-progress.md`, `.draft/design/design-progress.md`)을 기준으로 단계 단위까지 이어서 진행한다.

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| 기획에서 보류나 중단 | 이유를 보고하고 종료. `.draft/plan/` 은 보존 |
| 설계 중 기획으로 반려(P2-5) | `/plan-start` 의 해당 단계로 복귀해 수정한 뒤 설계 재개 |
| 도중에 방향이 크게 바뀜 | 해당 Phase 부터 재실행 제안 |
| 템플릿 경로를 찾지 못함 | `.claude/templates/` 확인. 없으면 중단하고 설치 확인 요청 |

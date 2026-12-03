---
description: 슬라이스 설계 — P3-6 슬라이스 설계. 기술 설계(tech-spec) 작성, 테스트 계획, 작업 분해
argument-hint: [슬라이스 이름 — 생략하면 진행 중인 슬라이스]
---

# /slice-plan — 슬라이스 설계

당신(메인 AI)은 `/slice-start` 로 시작한 슬라이스의 기술 설계를 작성한다. 개발 프로세스의 P3-6 슬라이스 설계다. P2 설계 프로세스가 시스템 전체의 구조를 정하고, 이 커맨드는 그 구조 안에서 슬라이스 하나를 코드로 구현하는 방법을 정한다.
`tech-spec` 스킬을 따라 4개 섹션을 순차 수행하고, `@plan-reviewer` 검토와 사용자 확인을 거쳐 `.draft/slices/<슬라이스>/tech-spec.md` 로 확정한다.
마지막으로 `docs/progress/tasks.md` 에 작업을 분해한다. 브랜치는 `/slice-start` 가 이미 생성했다.

**기술 설계는 git 에 커밋하지 않는다.** 슬라이스를 구현하는 동안 `/task-start` 가 읽는 작업 문서다. 오래 유지해야 할 결정은 ADR 로, 구조 변화는 `system-architecture.md` 로, 데이터 구조 변화는 `data-architecture.md` 로 이관한다.

- 인자: 슬라이스 이름. 생략하면 `docs/progress/milestones.md` 에서 상태가 진행인 슬라이스

---

## 커맨드 규칙

> 말투, 승인 절차, 초안과 확정 구분 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 섹션 순차 진행: 앞 섹션의 이슈를 해결한 뒤 다음 섹션으로 진행한다. 병렬로 진행하지 않는다.
2. 자율 수준별 확인 방식
   - A0: 섹션마다 이슈를 하나씩 사람과 함께 정한다. 여러 질문을 한 번에 묶어 묻지 않는다
   - A1: 에이전트가 권장안으로 정하고 이유를 기록한 뒤, 4.1 의 승인 요약 하나로 설계 전체를 확인받는다. 되돌리기 어려운 결정(`conventions.md` 5절 사전 확인 대상, 아키텍처에 미치는 영향)과 Step 0 의 축소 제안만 그 자리에서 묻는다
   - A2: 사람에게 묻지 않고 권장안으로 정해 작업 기록의 「에이전트 결정」에 기록한다. 판정은 `@plan-reviewer` 가 한다(4.1). Step 0 에서 복잡도가 임계값을 넘거나 되돌리기 어려운 결정이 필요하면 중단한다. Outside Voice 는 건너뛴다
3. 회귀 테스트 기본 포함: 확인 없이 자동으로 추가한다.
4. 기능 명세 범위 준수: 설계가 `spec.md` 에 없는 동작을 만들면 `spec.md` 수정 여부를 확인한다.
5. 아키텍처 영향 결정 금지: 아키텍처에 영향이 있으면 여기서 정하지 않고 `/design-start` 를 먼저 실행하도록 안내한다.
6. 테스트 전략 적용: `docs/engineering/testing-strategy.md` 의 테스트 전략을 이 슬라이스에 적용해 테스트 목록을 정한다. 전략과 다르게 해야 하면 중단하고 ADR 을 제안한다.
7. 인수 테스트 수정 금지: `/slice-start` 가 작성한 인수 테스트는 판정 기준이다. 설계가 인수 테스트와 맞지 않으면 중단하고 사람이 정한다.
8. 검토 반영 상한: `limits.doc_review`(기본 2회)까지 반영한다. `@plan-reviewer` 의 지적을 상한만큼 반영해도 남으면 사람이 정한다.

---

## Phase 0: 선행 확인과 맥락 로드

### 0.1 맥락 로드

- Read: `docs/progress/milestones.md` 에서 슬라이스 행(속한 기능, 연결한 인수 기준)
- Read: `docs/product/features/<기능>/spec.md` (기능 슬라이스면 필수. 없으면 `/slice-start <슬라이스>` 안내 후 중단). 인프라 슬라이스면 대신 `.draft/slices/<슬라이스>/infra.md` 의 완료 상태와 확인 방법을 읽는다. 이후 「인수 기준」은 「완료 상태」로 읽고, 인수 테스트 대신 완료 상태의 확인 방법을 작업에 연결한다
- Read: `docs/product/features/<기능>/screens.md` (있으면)
- Read: `.draft/slices/<슬라이스>/slice-start-progress.md` (이번 슬라이스가 바꾼 규칙과 영향 목록)
- Read: `docs/product/prd.md`, `docs/engineering/system-architecture.md`, `docs/engineering/data-architecture.md`, `docs/engineering/conventions.md`, `docs/decisions/`(관련 ADR)
- 연결한 인수 기준은 `spec.md` 9절에서, 관련 시나리오는 `use-cases.md` 에서 Read. 받은 기획 문서가 기준 문서이면 `docs/product/definition/` 에서
- `/slice-start` 가 작성한 인수 테스트(테스트 이름의 인수 기준 ID 로 찾는다)
- `docs/engineering/infrastructure.md`(현재 구성과 6절 단계별 확장), `testing-strategy.md`
- 이번 슬라이스가 만드는 동작을 한두 문장으로 요약해 설계 시작을 알린다. **설계 대상은 연결한 인수 기준을 충족하는 동작뿐이다.** `spec.md` 의 다른 동작은 이미 구현되어 있다.

`docs/product/prd.md` 나 `docs/engineering/system-architecture.md` 가 없으면 `/kickoff` 안내 후 중단한다.

### 0.2 기존 설계 확인

- `.draft/slices/<슬라이스>/tech-spec.md` 가 이미 있으면 사용자에게 확인한다.
    - A. 덮어쓰기(기존 파일은 `tech-spec.backup-<timestamp>.md` 로 보관)
    - B. 취소
- `.draft/slices/<슬라이스>/slice-plan-progress.md` 가 있으면 이어서 진행할지 확인.

### 0.3 작업 공간 준비

- `.draft/slices/<슬라이스>/` 생성 확인.
- 진행 파일 초기화:

```markdown
# 슬라이스 설계 진행 — <슬라이스>
- 시작: YYYY-MM-DD HH:MM
- [ ] Step 0 — 범위 검증(Scope Challenge)
- [ ] 섹션 1 — 아키텍처 리뷰
- [ ] 섹션 2 — 코드 품질 리뷰
- [ ] 섹션 3 — 테스트 리뷰(Coverage Diagram)
- [ ] 섹션 4 — 성능 리뷰
- [ ] Outside Voice(선택)
- [ ] tech-spec 초안 생성
- [ ] 검토와 확정
- [ ] tasks.md 작업 분해 추가
```

### 0.4 브랜치 확인

`/slice-start` 가 `feat/<슬라이스>`(인프라 슬라이스는 `infra/<슬라이스>`) 브랜치를 생성했다. 현재 그 브랜치에 있는지 확인한다.

```bash
git branch --show-current
```

- 슬라이스 브랜치에 있으면 건너뛴다
- 슬라이스 브랜치가 있는데 다른 브랜치에 있으면 전환할지 묻는다
- 슬라이스 브랜치가 없으면 `.claude/commands/slice-start.md` 의 0.6 과 같은 방법으로 생성한다
- git 저장소가 아니면 건너뛰고 알린다

작업 분해(Phase 5)가 `tasks.md` 를 수정하므로 그 전에 확인한다.

---

## Phase 1: tech-spec 스킬 수행

### 1.0 스킬 로드
Skill 도구로 `tech-spec` 스킬을 로드한다.

### 1.1 Step 0 — 범위 검증(Scope Challenge, 필수)

- 복잡도 확인(파일 8개 이상, 또는 새 클래스나 서비스 2개 이상이면 축소 제안).
- 기존 코드 재활용 가능성 점검.
- 복잡도 초과 시 사용자에게 「A. 진행 / B. 축소 / C. 단계적 도입」 선택지 제시.

### 1.2 섹션 1 — 아키텍처 리뷰

평가 항목은 tech-spec 스킬 지침을 따른다. 필수 산출물은 다음과 같다.
- 자명하지 않은 흐름의 ASCII 다이어그램
- 새 코드 경로마다 **실제 운영 환경에서 일어날 실패 1개** 식별과 처리 여부

섹션 끝: 발견한 이슈를 규칙 2 의 수준별 방식으로 확인한다. 모두 해결한 뒤 섹션 2로 진행한다.

### 1.3 섹션 2 — 코드 품질 리뷰

- DRY 위반을 적극적으로 지적.
- 오래된 ASCII 다이어그램의 갱신 여부 확인.
- 섹션 끝에서 규칙 2 의 수준별 방식으로 확인.

### 1.4 섹션 3 — 테스트 리뷰

Coverage Diagram 은 반드시 생성한다.
- 3.1 실행 추적(분기와 오류 경로 전부 ASCII 로)
- 3.2 사용자 흐름과 인터랙션의 엣지 케이스
- 3.3 커버리지 점수(★★★/★★/★)
- 3.4 공백 식별(unit, integration, E2E, eval)
- 3.5 테스트 계획 산출. 단위 테스트, 통합 테스트, 인수 매핑(인수 기준마다 `/slice-start` 가 작성한 인수 테스트와 그 테스트를 통과시킬 작업), 회귀 범위(이 슬라이스가 영향을 주는 기존 기능의 테스트). 이 슬라이스가 완료 조건 시나리오의 일부면 `tests/e2e/` 의 해당 시나리오에서 이 슬라이스가 채울 단계 정의를 기록한다. `/slice-start` 에서 기존 규칙을 바꿨으면 실패하게 되는 기존 테스트를 수정 목록에 추가한다

**회귀(regression) 테스트는 기본 포함한다.** AskUserQuestion 없이 자동 추가.

### 1.5 섹션 4 — 성능 리뷰

N+1, 메모리, 캐싱, 느린 경로, 인덱스, 예상 트래픽.

### 1.5b 인프라와 기능 플래그

- 인프라: 이 기능이 현재 인프라에 없는 구성 요소(캐시, 큐, 파일 저장소 등)를 요구하는지 확인한다. `infrastructure.md` 6절 단계별 확장에 있으면 인프라 작업을 이 슬라이스에 포함하거나 인프라 슬라이스로 이관한다. 계획에 없던 구성 요소면 중단하고 사람에게 묻는다(`/design-start`)
- 기능 플래그: 사용자에게 보이는 새 기능은 기능 플래그 뒤에 구현한다. 플래그 이름과 기본값(꺼짐)을 tech-spec 11절에 기록한다. 내부 정리나 화면 없는 변경에는 플래그를 두지 않는다
- 처리 단위: 이 슬라이스가 구현하는 처리 단위(오퍼레이션, 정책, 예약 작업)와 발행 이벤트를 모듈 카탈로그 이름으로 tech-spec 의 「구현할 처리 단위」 표에 기록한다. 기능 명세(`spec.md`) 2절 하위 기능 표의 처리 단위 칸도 같은 이름으로 채운다. 카탈로그에 없는 처리 단위가 필요하면 재사용 검색(같은 애그리거트, 같은 동사, 지원·일반 모듈)을 거쳐 계약 파일과 `docs/engineering/module-catalog.yaml` 에 먼저 추가하고 `node .claude/scripts/factory/catalog.js` 로 카탈로그를 다시 생성해 위반이 없음을 확인한다. 설계에서 이름만 둔 처리 단위는 요청과 응답 형식을 계약 파일에 채운다. 유스케이스 클래스는 처리 단위 하나에 하나다
- 서비스 범위: 서비스 목록(`docs/engineering/services.yaml`)이 있으면 이 슬라이스가 바꾸는 서비스를 tech-spec 에 기록한다. 서비스 사이 API 를 바꾸면 계약 파일도 함께 변경하고, 사용하는 서비스와 호환되지 않는 변경(필드 삭제, 이름이나 타입 변경, 필수 입력 추가)은 확장으로만 수행하고 삭제는 사용하는 서비스가 이전을 마친 뒤의 슬라이스로 분리한다. 한 슬라이스가 세 개 이상의 서비스를 바꾸면 모듈 경계나 서비스 경계를 다시 검토한다
- 스키마 변경: 설계에 스키마 변경이 있으면 변경마다 확장, 데이터 이관, 축소 중 무엇인지 분류해 tech-spec 의 데이터 흐름에 기록한다. 컬럼 삭제, 이름 변경, 타입 변경은 이 슬라이스에서 확장과 이관만 수행하고, 축소는 확장이 운영에 출시된 뒤의 슬라이스로 분리해 NOT in scope 에 기재한다. 분리한 축소는 스키마 변경 기록(`docs/engineering/schema-changes.md`)에 축소 대기로 추가할 대상으로 표시한다. `infrastructure.md` 의 배포 전략이 재생성이고 다운타임이 허용되면 한 번에 변경할 수 있으며, 이 판단을 tech-spec 에 기록한다
- 포매터를 처음 켜는 작업: 이 슬라이스에서 포매터나 포맷 검사를 처음 켜면, 이미 잠긴 인수 테스트와 시나리오 파일이 검사에서 위반으로 검출되는지 그 작업의 첫 단계에서 확인한다고 기록한다. 검출되면 그 작업이 중단하고, 사람이 해당 항목만 한 번 풀어(`"unlocked": true`) 포맷만 적용한 diff(공백과 줄바꿈뿐)를 확인한 뒤 다시 잠근다. 포매터의 검사 대상에서 잠긴 파일을 제외하는 방식으로 회피하지 않는다
- 새 반복 설계 문제: `conventions.md` 3절에 없는 반복될 설계 문제가 보이면 패턴을 제안하고 `/decision` 으로 상태 "가정" 인 ADR 을 기록한다. `conventions.md` 반영은 사람이 정한다

### 1.5c 참고 조사

다음에 해당하면 구현 전에 참고 조사를 한다. 에이전트가 쓴 코드는 학습 시점의 옛 API 나 없는 옵션을 쓰기 쉽고, 리뷰에서 찾는 것보다 설계에서 확인해 두는 편이 싸고 결과가 일정하다.

- 이 프로젝트에서 처음 쓰는 라이브러리, 프레임워크 기능, 외부 API
- 알려진 함정이 있는 어려운 문제(동시 예약의 잠금, 멱등한 결제 처리, 시간대, 대용량 업로드, 재시도와 순서 보장)
- 스택 팩 3절의 「에이전트가 자주 틀리는 것」에 해당하는 영역

방법:
- 의존성 파일에서 그 라이브러리의 버전을 확인하고, 그 버전의 공식 문서(레퍼런스, 이전 안내)를 먼저 읽는다. 블로그와 질문 답변은 버전이 맞는지 확인한 뒤 보조로만 쓴다
- 저장소 안의 기존 사용처를 먼저 찾는다(재사용할 것이 있는지)
- 다른 저장소의 코드는 베끼지 않는다. 방식만 참고한다(라이선스와 낡은 조언 위험)
- 결과는 tech-spec 13절 「참고 조사」에 항목마다 「주제, 쓰기로 한 방식, 근거 문서와 버전, 확인 날짜, 하지 않기로 한 방식과 이유」로 기록한다. 리뷰(`@ai-code-reviewer`, `@code-reviewer`)가 이 기록과 구현을 대조한다
- 해당하는 것이 없으면 13절에 「해당 없음」 한 줄

### 1.6 Outside Voice(선택)

섹션 4까지 통과한 뒤 사용자에게 다음을 제시한다. A2 에서는 건너뛴다.
```
권장: A(독립된 2차 의견이 구조적 맹점을 찾아낸다).
A. Outside Voice 받기(Codex 또는 Claude 서브에이전트로 독립 검증)
B. 건너뛰기
```

A 선택 시:
- 가능하면 독립 모델로 같은 기능 명세와 초안 설계를 검증.
- 결과를 원본 그대로 제시.
- 모델 간 의견 충돌이 있으면 개별 AskUserQuestion 으로 해결.
- Outside Voice 의견 **자동 반영 금지**.

---

## Phase 2: tech-spec.md 초안 생성

### 실행
1. Phase 1에서 수집한 정보를 모두 통합.
2. `.claude/templates/slice-tech-spec-template.md` 를 로드해 빈칸을 채움.
3. tech-spec 스킬 고유 섹션 추가:
   - Scope Challenge 결과
   - Coverage Diagram(ASCII)
   - Failure Modes Registry(표)
   - Parallelization Strategy(표)
   - Outside Voice 결과(수행한 경우)
   - Completion Summary(섹션별 발견 건수)
4. `.draft/slices/<슬라이스>/tech-spec-draft.md` 에 저장.

### 필수 산출물 섹션(tech-spec 초안에 모두 포함)

1. NOT in scope — 명시적 제외 항목과 근거
2. What already exists — 재활용할 코드, 다시 구현할 필요가 없는 코드
3. Test coverage diagram — ASCII
4. Failure modes — 새 경로마다 실패와 처리, 테스트, 가시성
5. Parallelization strategy — 의존성 표, 레인, 실행 순서
6. Completion summary

---

## Phase 3: @plan-reviewer 검토

먼저 `node .claude/scripts/factory/catalog.js check` 를 실행하고 출력을 프롬프트의 「모듈 카탈로그 검사 결과」에 그대로 포함한다. 검토 에이전트는 스크립트를 실행하지 못한다.

Agent 도구를 다음과 같이 호출한다.

```
Agent(
  subagent_type: "plan-reviewer",
  description: "슬라이스 기술 설계 배치 검토",
  prompt: `
다음 파일을 「슬라이스 기술 설계」 문서 종류로 검토하고 Plan Review Report를 반환하라.
사용자와 대화하지 말고 리포트만 반환하라.

- .draft/slices/<슬라이스>/tech-spec-draft.md

참조 맥락:
- docs/progress/milestones.md (이 슬라이스의 기능과 연결한 인수 기준)
- docs/product/features/<기능>/spec.md (이 슬라이스의 동작 규칙을 빠짐없이 설계했는가)
- docs/product/features/<기능>/screens.md (있으면. 화면 요구를 설계가 감당하는가)
- docs/engineering/system-architecture.md (구조 제약과 코드 규약을 준수하는가)
- docs/engineering/data-architecture.md (엔티티 변경이 반영됐는가)
- docs/decisions/ (기존 ADR 과 충돌하는가)

모듈 카탈로그 검사 결과(catalog.js check 출력):
<메인 AI 가 실행한 출력>

확인 항목:
1. @plan-reviewer 의 「슬라이스 기술 설계」 체크리스트. 모듈 카탈로그 확인은 아래 검사 결과로 한다
2. 이 슬라이스의 범위(연결한 인수 기준)를 벗어나지 않는가
3. spec.md 에서 이 슬라이스가 만드는 동작의 규칙과 예외 처리가 설계에 전부 반영됐는가
4. 필수 산출물 섹션 완비
5. Coverage Diagram 이 실제로 경로를 다루는가
6. Failure Modes 가 실제 운영 환경에서 일어날 실패인가
7. system-architecture.md 3.3 의 코드 구조 결정(패키지, 예외 처리)을 따르는가
8. conventions.md 3절의 패턴을 따르는가. 5절 사전 확인 대상에 해당하는 설계가 사람 확인 없이 들어가지 않았는가
9. 인수 기준마다 그것을 통과시킬 작업이 있는가. 작업마다 ID, 인수 기준, 파일 범위, 의존이 있는가
10. 사용자에게 보이는 새 기능이 기능 플래그 뒤에 있는가
`
)
```

---

## Phase 4: 승인과 확정

### 4.1 사용자 승인 반복

1. 검토 보고서 제시. A0 이면 보고서와 tech-spec 을 함께 본다. A1 이면 보고서와 tech-spec 전문 대신 다음 승인 요약을 제시하고 전문은 경로만 알린다. A2 이면 사람에게 제시하지 않는다. 판정 주체의 판정이 pass 면 4.2 로 확정하고, fix 면 지적을 반영해 Phase 3 을 다시 수행한다(`limits.doc_review` 까지. 넘으면 중단한다).

```
P3-6 슬라이스 설계 — <슬라이스>

  접근: <한두 문장>
  사람이 정할 사항: <섹션에서 묻지 않고 보류한 선택지와 권장안. 없으면 없음>
  에이전트가 정한 사항: <결정마다 한 줄. 선택한 안과 이유. ADR 후보는 표시>
  위험: <처리하지 않은 실패 모드, 성능과 보안의 주의점>
  범위: 작업 <n>개, 예상 파일 <n>개. 범위에서 제외한 항목: <NOT in scope 요약>
  테스트: 인수 기준 <n>개 모두 작업에 연결 / 누락 <목록>
  검토: @plan-reviewer 차단 <n>건(반영), 권고 <n>건
  판정 주체(A2 기준): pass / fix

  전문: .draft/slices/<슬라이스>/tech-spec-draft.md
```

2. 선택지:
   - A. 그대로 확정: 4.2로 진행
   - B. 특정 섹션 수정: 대화로 수정 → tech-spec-draft 갱신 → Phase 3 재실행(검토 반영은 `limits.doc_review` 까지)
   - C. 특정 섹션 재실행: Phase 1의 섹션 1~4 중 하나를 재시작
   - D. 취소: draft 유지, 중단
3. A 를 선택할 때까지 반복.

A1 이면 사람이 정한 뒤 섀도 기록을 작성한다(`autonomy-levels.md` 의 섀도 기록). 판정 주체의 판정은 `@plan-reviewer` 보고서에 차단 지적(🚨 치명적)이 없으면 pass, 있으면 fix 다.

### 4.2 확정(tech-spec-draft → tech-spec.md)

1. `.draft/slices/<슬라이스>/tech-spec-draft.md` → `.draft/slices/<슬라이스>/tech-spec.md`.
2. 진행 파일에 완료 표시.
3. 설계에서 나온 결정 가운데 슬라이스가 끝난 뒤에도 유지해야 할 결정은 `/decision` 으로 ADR 을 제안한다. 기술 설계 파일은 git 에 커밋되지 않기 때문이다.

### 4.3 아키텍처 영향 반영

설계 중에 시스템 구조나 데이터 모델을 바꿔야 한다는 점이 드러났으면 여기서 처리한다.

- 작은 변경(엔티티에 컬럼 추가처럼 기존 구조 안에서 해결되는 변경): `docs/engineering/data-architecture.md` 를 갱신하고 `/decision` 으로 ADR 을 기록한다.
- 큰 변경(새 엔티티 여러 개, 구성 요소 추가, 통신 방식 변경, DB 변경): 여기서 수정하지 않는다. 사용자에게 알리고 `/design-start` 를 먼저 실행하도록 안내한다.

```
이 설계는 시스템 구조 변경을 수반합니다.

  <바뀌어야 하는 구조>

/design-start 로 구조를 먼저 정리한 뒤 이 슬라이스로 복귀하기를 권장합니다.
그대로 진행하면 system-architecture.md 와 실제 코드가 어긋납니다.

  - "/design-start 실행"  → 구조 재검토로 전환
  - "그대로 진행"         → 경고만 기록하고 계속
```

---

## Phase 5: tasks.md 에 작업 분해 추가

### tasks.md 와 tech-spec.md 의 역할

- tasks.md: 자연어 인덱스(사람이 읽는 현재 단계와 진행 중인 작업). 단계명만 기록
- .draft/slices/<슬라이스>/tech-spec.md: 코드 수준 세부(AC, 함수 시그니처, 엣지 케이스). 세션이 참조하는 기준 문서

같은 정보를 양쪽에 중복 기록하지 않는다. tasks.md 에는 자연어 단계만 쓰고, 코드 수준 AC 는 tech-spec 을 참조하도록 한다.

### 실행
1. `tech-spec.md` 의 "Parallelization Strategy" 와 8절 테스트 계획을 기반으로 구체 작업 도출.
2. 작업마다 **자연어 단계명과 Effort(S/M/L/XL)** 부여.
3. tech-spec 12절(작업 분해)에 작업마다 다음 항목을 기록한다. `/task-start` 와 `/task-close` 가 이 표를 읽는다.

| 작업 | 대상 인수 기준 | 변경 파일 범위 | 의존 |
|---|---|---|---|
| 1. <단계명> | AC-012-01 | `bookmark/domain/`, `bookmark/api/` | — |
| 2. <단계명> | AC-012-02 | `bookmark/api/` | 1 |

   - 작업 하나는 인수 기준 하나 이상을 통과시키거나, 인수 기준 통과를 위한 기반 작업이다
   - 파일 범위는 디렉터리나 파일 단위로 기록한다. 범위가 겹치는 작업은 의존으로 묶는다
4. `docs/progress/tasks.md` 의 현재 마일스톤 아래 해당 슬라이스 하위 섹션에 추가.
5. `tasks.md` 와 이 단계에서 수정한 저장소 문서(`/decision` 으로 만든 ADR, 구조나 데이터 변화를 옮긴 설계 문서)를 슬라이스 브랜치에 커밋한다. 메시지를 제안하고 승인받는다(예: `docs: <슬라이스> 작업 분해`). 기술 설계(`tech-spec.md`)는 `.draft/` 에 있어 커밋되지 않는다. 공통 작업 규칙의 「진행 문서의 커밋 위치」를 따른다

### 형식(자연어 인덱스, 권장)

```markdown
### 슬라이스: <슬라이스> (진행 중)

> 기능: <ID> <기능명>
> 단계: 1/N — <첫 번째 자연어 단계명>
> 내용: <비개발자도 이해할 수 있는 한 줄 설명>
> 다음: <다음 단계 자연어>

명세: docs/product/features/<기능>/spec.md        만드는 이유와 동작
설계: .draft/slices/<슬라이스>/tech-spec.md     코드 수준 AC, 시그니처

#### 단계
- [ ] 1. <자연어 단계명> [Effort]
- [ ] 2. <자연어 단계명> [Effort]
- [ ] 3. <자연어 단계명> [Effort]
- [ ] 4. 회귀 테스트 보강 [Effort]
```

### 안티패턴

```markdown
❌ T1: <작업 제목>   ← T 접두사 금지. "1." 또는 자연어 단계명만
❌ Phase 1.1, 1.2   ← 중첩 Phase 코드 금지
❌ AC: validate_round_n_test() 가 round_count >= 3 일 때 ...   ← 코드 식별자와 함수명 직접 노출 금지. tech-spec.md 에서만 사용
❌ AC: <긴 측정 기준 1~5개 모두 나열>   ← tasks.md 는 인덱스. 세부는 tech-spec.md 의 섹션 3
```

### 작은 작업(동작이 바뀌지 않는 경우)

슬라이스가 아닌 작은 보조 작업은 todo 형식을 쓸 수 있다.

```markdown
- [ ] **<작업 제목>** [Effort]
  - AC: <측정 가능한 완료 기준>
  - 의존: <선행 작업> (있으면)
```

---

## 산출

진행 상태를 기록한다: `node .claude/scripts/factory/state.js set --step P3-6 --next /task-start --status ready`.

```
✅ 슬라이스 설계 완료 — <슬라이스>

생성:
- .draft/slices/<슬라이스>/tech-spec.md   (git 제외)
- docs/progress/tasks.md 에 작업 <N>개 추가 (슬라이스 브랜치에 커밋)

<아키텍처 영향이 있었으면 여기에 표시>
<ADR 로 기록할 결정이 있으면 여기에 표시>

이어서 구현을 시작할지 선택해 주세요.
- "네" → /task-start 실행(첫 작업 맥락 로드)
- "나중에" → 종료
```

### 연속 호출

사용자가 동의하면 `.claude/commands/task-start.md` 를 Read 로 로드하고 그 지시를 이어서 수행한다.

---

## 중단과 재시작

- 섹션 중간에 중단하면 `.draft/slices/<슬라이스>/` 에 부분 산출물을 저장하고 진행 파일을 갱신한다.
- 섹션 3(테스트)은 특히 길다. Coverage Diagram 작성 중 중단되면 그때까지의 Coverage Diagram 을 반드시 저장한다.
- 재실행 시 진행 파일을 읽고 이어서 진행한다.

---

## 실패 대응

| 상황 | 대응 |
|---|---|
| `spec.md` 없음 | `/slice-start <슬라이스>` 안내 후 중단 |
| 설계가 슬라이스 범위를 벗어남 | `spec.md` 와 슬라이스 범위 확대 또는 설계 축소 여부 확인 |
| 시스템 구조 변경 필요 | Phase 4.3 의 안내대로 `/design-start` 선행 권장 |
| 슬라이스 브랜치 없음 | `/slice-start` 0.6 과 같은 방법으로 생성 |
| 인수 테스트가 없는 슬라이스 | `/slice-start` 의 Phase 5 로 지금 작성할지, 측정 가능한 완료 기준으로 진행할지 확인 |
| git 저장소가 아님 | 브랜치 확인을 건너뛰고 알림 |
| 설계가 인수 테스트와 맞지 않음 | 테스트를 수정하지 않고 중단. 기준이 틀렸으면 `/slice-start` 로 전환 |
| 계획에 없던 인프라 필요 | 중단 후 `/design-start` 로 전환 |
| 검토 반영이 상한에 도달했는데 지적이 남음 | 남은 지적을 제시하고 사람이 결정 |
| 섹션 3 중간에 중단 | Coverage Diagram 을 반드시 draft 에 저장 |

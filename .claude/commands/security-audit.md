---
description: 독립 보안 감사. @security-reviewer 를 감사 모드로 호출해 정기 감사나 전면 감사를 수행한다.
argument-hint: [감사 범위 — 예: "인증", "결제", "외부API" / 생략 시 전체]
---

# /security-audit: 독립 보안 감사

당신(메인 AI)은 `@security-reviewer` 를 감사 모드로 **독립적으로** 호출해 프로젝트의 특정 영역이나 전체에 대한 보안 감사를 수행한다.
감사가 끝나면 `.factory/security-audit.json` 에 이력을 자동으로 기록한다.

`/code-review 보안까지` 와의 차이:
- `/code-review`: 최근 코드 변경(git diff)에 초점
- `/security-audit`: 정기 감사나 전면 감사(변경 유무와 무관)

사용 시점:
- 정기 보안 점검(월 1회 등)
- 민감한 기능(결제, 인증) 구현 직후의 집중 감사
- 외부 감사 준비
- `auto-skill` Hook 이 감사 주기 초과 알림을 표시했을 때

---

## 커맨드 규칙

> 말투, 승인 절차, 에이전트 호출 방식 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. **OWASP 체크리스트를 임의로 줄이지 않는다.** "이상 없음" 절도 반드시 포함한다.
2. state 파일을 반드시 갱신한다. 감사 주기 알림의 근거가 된다.
3. 리포트를 파일로 저장하지 않는다. 기록이 필요하면 `tasks.md` 항목으로 기록한다.
4. 메인 세션은 지휘만 한다. 메인 세션은 파일 식별, 맥락 수집, 대화를 맡고 분석은 에이전트가 수행한다.

---

## Phase 0: 선행 확인

1. `.claude/agents/security-reviewer.md` 존재 확인.
2. `.claude/state/` 폴더 존재 확인(없으면 생성).
3. `docs/decisions/` 의 보안 관련 ADR(`[security]` 태그) 확인.

---

## Phase 1: 감사 범위 수집

### 1.1 인자 해석

| 인자 예시 | 감사 범위 |
|---|---|
| (없음) | 전체 감사(모든 영역) |
| "인증" / "auth" | 인증, 세션, 토큰 관련 |
| "결제" / "payment" | 결제, 환불, PG 연동 |
| "외부API" / "external" | 서드파티 API 호출 |
| "권한" / "admin" | 권한, 관리자 기능 |
| "데이터" / "storage" | DB, 파일, 암호화 |
| 파일 경로 | 해당 파일이나 폴더만 |
| `--owasp A01,A03` | 특정 OWASP 카테고리 |

인자 해석이 모호하면 사용자에게 한 번 확인한다.

### 1.2 대상 파일 식별

범위가 "인증" 이면:
- 키워드 검색(Grep): `login`, `auth`, `session`, `jwt`, `token`, `password`, `oauth`, `sign`
- 디렉터리 추정: `auth/`, `login/`, `middleware/`, `user/`
- `docs/product/features/<auth|login|signup 포함>/spec.md` 와 해당 슬라이스의 `.draft/slices/<슬라이스>/tech-spec.md` 참조

범위가 "결제" 이면 `payment`, `card`, `refund`, `billing`, `checkout`, `stripe`, `paypal` 등으로 검색한다.

최종 대상 목록을 사용자에게 간략히 제시한다.

```
감사 대상 (추정):
- 파일 12개
- 주요 경로: auth/, middleware/session.ts, user/password.ts
- 관련 ADR: docs/decisions/ [security] 태그 3건
진행 여부: Y / 대상 수정
```

### 1.3 맥락 확인

`docs/decisions/` 에 `[security]`, `[feature: <해당>]` 태그가 붙은 ADR 이 있으면 Read 로 읽어 배경 맥락을 파악한다. 파악한 맥락은 `@security-reviewer` 를 호출할 때 프롬프트에 포함한다.

---

## Phase 2: @security-reviewer 호출(감사 모드)

Agent 도구로 `security-reviewer` 서브에이전트를 호출한다. 에이전트는 읽기만 하므로(Read, Grep, Glob) 감사 대상 파일 목록과 맥락을 프롬프트에 포함한다. 정적 분석 결과(최근 CI 의 `sast` 결과물이나 노트북 실행 결과)가 있으면 경로를 함께 준다.

```
Agent(
  subagent_type: "security-reviewer",
  description: "독립 보안 감사 — <범위>",
  prompt: `
감사 모드로 다음 범위를 감사하라.
이번 감사는 최근 변경이 아니라 전면 감사다. 실제로 악용할 수 있는 취약점에 집중한다.

감사 대상:
<Phase 1.2 에서 식별한 파일 목록>

범위 키워드: <"인증" 등>

참조 문서 (Read 로 로드):
- docs/engineering/security.md (위험 프로파일과 보안 요구 수준, 위협 목록, 수용 위험, 확인 방법, 접속기록)
- docs/product/policies.md (권한 체계, 보존과 파기)
- docs/engineering/conventions.md (프로젝트 규칙)
- docs/decisions/ (관련 [security] ADR)
- docs/product/features/<관련 기능>/spec.md (있으면)
- 정적 분석 결과: <경로 또는 없음>

감사 체크리스트:
1. 에이전트의 점검 항목 전체(OWASP Top 10:2025 순서)와 제품 조건에 따른 항목(테넌트, 개인정보, LLM, 모바일)
2. 이 프로젝트의 맥락에 특화된 위험 (예: 결제는 PG 토큰 관리, 인증은 세션 저장 방식)
3. 위협별 대응 표, 정적 분석 판정 표, "검토했고 이상 없음" 절을 반드시 포함
4. 지적마다 실제 악용 시나리오 서술

출력은 `.claude/agents/security-reviewer.md` 의 출력 형식을 따른다.
사용자와 대화하지 않고 리포트만 반환한다.
`
)
```

---

## Phase 3: 결과 제시와 요약

### 3.1 리포트 원문 출력
에이전트 리포트를 원문 그대로 사용자에게 전달한다.

### 3.2 요약 블록

```
─────────────────────────────
보안 감사 요약
- 범위: <Phase 1 범위>
- 차단: N건(확신도 높음 N)
- 권고: N건
- 참고: N건
- 위협별 대응: 구현됨 N, 빠짐 N, 확인 못 함 N
- 검토했고 이상 없음: K 항목
- 운영 배포 가능 여부: 가능 / 차단 지적을 수정한 뒤 가능 / 불가
─────────────────────────────
```

### 3.3 후속 조치 안내

```
후속 조치 선택:

• "X1, X2 지금 고쳐줘"          → 대화로 코드 수정
• "차단, 권고 tasks.md 에 추가"   → 할 일로 기록
• "X3 더 설명해"                → 상세 설명과 공격 시나리오 재구성
• "리포트만 보고 종료"           → 감사 이력만 기록하고 종료

후속 조치 없이 종료해도 된다.
```

---

## Phase 4: 후속 조치

| 사용자 요청 | 메인 AI 조치 |
|---|---|
| "<ID> 고쳐줘" | 사용자 확인을 받으며 해당 파일 수정 |
| "tasks.md 에 추가" | `#### 보안 수정 (<YYYY-MM-DD> 감사)` 섹션 추가 |
| "<ID> 더 설명" | 에이전트 리포트에서 해당 항목의 맥락 상세 제시 |
| "리포트만, 종료" | Phase 5 기록 후 종료 |
| "이건 수용 가능한 위험이야" | `docs/engineering/security.md` 4절 수용 위험에 사유, 결정자, 재검토 조건과 함께 기록하도록 제안한다(사람이 결정). 다음 리뷰부터 차단으로 내지 않는다 |

### tasks.md 추가 형식 (요청 시)

```markdown
### 공통 / 보안
  #### 보안 수정 (<YYYY-MM-DD> 감사, 범위: <범위>)
    - [ ] **[X1] <지적 제목>** [S/M/L]
      - 파일: <경로:라인>
      - 공격 시나리오: <1줄 요약>
      - AC: <수정 후 공격 재현 실패>
    - [ ] **[X2] ...**
```

---

## Phase 5: state 파일 자동 기록

감사가 끝난 직후(리포트 출력 직후) `.factory/security-audit.json` 을 갱신한다.

### 5.1 파일 읽기

파일이 없으면 초기 구조로 시작한다.
```json
{
  "last_audit": null,
  "audits_history": [],
  "sensitive_changes_since_last_audit": []
}
```

### 5.2 갱신 내용

```json
{
  "last_audit": {
    "date": "<오늘 ISO>",
    "scope": "<Phase 1 범위 — 예: '인증' 또는 '전체'>",
    "issues_found": {
      "high": <Phase 3 요약의 차단 개수>,
      "medium": <권고 개수>,
      "low": <참고 개수>
    }
  },
  "audits_history": [
    ...기존 이력,
    { "date": "<오늘>", "scope": "<범위>", "high": N, "medium": M, "low": K }
  ],
  "sensitive_changes_since_last_audit": []
}
```

- `last_audit` 은 최신 감사로 덮어쓴다.
- `audits_history` 는 끝에 추가한다(최근 10개만 유지).
- `sensitive_changes_since_last_audit` 는 빈 배열로 **초기화**한다(이후 변경부터 다시 누적).

### 5.3 기록 완료 안내 (짧게)

```
감사 이력 기록: .factory/security-audit.json
```

---

## 실패 시나리오 대응

| 상황 | 대응 |
|---|---|
| 범위 식별 실패(검색 키워드에 해당하는 파일 없음) | 사용자에게 파일이나 폴더 명시 요청 |
| @security-reviewer 호출 실패 | 오류 보고와 재시도 제안 |
| 에이전트의 빈 리포트 반환 | 맥락을 보강해 수동 재호출 |
| state 파일 쓰기 실패 | 권한과 경로 확인 결과 보고. 감사 결과는 이미 전달되었으므로 치명적이지 않음 |
| "전체" 범위의 대상 과다(500개 이상 파일) | 사용자에게 우선순위 영역의 선행 감사 제안 |

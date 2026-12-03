---
description: 동작 검증 — 브라우저 모드와 API 모드. 시나리오를 작성해 실행하고 결과를 보고
argument-hint: [자연어 시나리오 설명 — 예: "로그인 플로우" / --api, --quick, --exhaustive, --headed]
---

# /qa — 동작 검증

당신(메인 AI)은 기능이 실제로 동작하는지 검증한다. 시나리오 JSON 을 작성하고, 승인을 받고, 실행하고, 결과를 제시한다.

검증 모드는 브라우저와 API 로 나뉜다.

| 모드 | 대상 | 도구 |
|---|---|---|
| 브라우저 | 화면이 있는 기능 | Playwright |
| API | 백엔드만 있는 기능 | Node 내장 fetch. Playwright 불필요 |

**다른 커맨드와의 차이**: `/code-review` 는 코드를 읽고, `/issue-analyze` 는 원인을 찾고, `/qa` 는 실제로 실행해 동작을 확인한다.

---

## 커맨드 규칙

> 어조, 승인 절차 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 승인 없이 실행하지 않는다. 시나리오를 제시하고 확인받은 뒤 실행한다.
2. 코드를 수정하지 않는다. 실패하면 `/issue-analyze` 로 이관한다.
3. 시나리오를 저장한다. 일회성 실행도 저장한다. 저장한 시나리오는 회귀 검증의 기반이 된다.
4. 실패를 모호하게 묶어 보고하지 않는다. 실패를 통과처럼 보이게 작성하지 않는다.
5. 경고를 무시하지 않는다. step 이 통과해도 콘솔 오류나 느린 응답이 있으면 요약에 기록한다.

---

## Phase 0: 선행 확인

1. `.claude/scripts/qa/runner.js` 와 `api-runner.js` 존재 확인.
2. 모드 결정.
   - 인자에 `--api` 가 있으면 API 모드
   - 슬라이스가 속한 기능의 `docs/product/features/<X>/` 에 `screens.md` 가 없으면 API 모드로 추정
   - 그 외 브라우저 모드
   - 추정 결과를 사용자에게 한 줄로 확인한다
3. 서버 주소 결정. 인자에 있으면 인자 값을 쓰고, 없으면 브라우저는 `http://localhost:3000`, API 는 `http://localhost:8080` 을 기본으로 제시하고 확인받는다.
4. 브라우저 모드에서 Playwright 가 없으면 설치 동의를 받는다. 약 320MB 를 내려받는다. **API 모드는 설치가 필요 없다.**

---

## Phase 1: 시나리오 수집

### 1.1 모드별 세부 설정

**브라우저 모드**

| 인자 | 범위 |
|---|---|
| `--quick` | 30초 스모크. 홈과 주요 경로 이동, 콘솔 오류 감지 |
| (기본) | 핵심 플로우 1~2개. 콘솔과 네트워크 확인 |
| `--exhaustive` | 모든 플로우, 상호작용 상태, 반응형 |

API 모드는 검증할 엔드포인트 묶음으로 범위를 정한다.

### 1.2 필요한 정보

- 확인 목적
- 시작 지점 (경로 또는 엔드포인트)
- 전제 조건 (로그인 필요 여부, 시드 데이터)
- 통과 기준

`docs/product/features/<X>/spec.md` 가 있으면 먼저 읽는다. `spec.md` 에 동작 규칙과 예외 상황이 있으므로 사용자에게 묻지 않고 시나리오 초안을 작성할 수 있다. **특히 경계값과 예외 상황 표를 시나리오로 전환한다.** 정상 경로만 검증하면 검증 범위가 절반에 그친다.

---

## Phase 2: 시나리오 작성

### 2.1 API 모드

`.claude/scripts/qa/scenarios/<이름>.json` 에 저장한다.

```json
{
  "name": "auth-flow",
  "type": "api",
  "baseUrl": "http://localhost:8080",
  "headers": { "Content-Type": "application/json" },
  "vars": { "email": "test@example.com" },
  "steps": [
    {
      "action": "request",
      "name": "로그인",
      "method": "POST",
      "path": "/api/login",
      "body": { "email": "{{email}}", "password": "pw1234" },
      "expect": { "status": 200, "jsonHas": ["token"] },
      "capture": { "token": "$.token" }
    },
    {
      "action": "request",
      "name": "토큰으로 내 정보 조회",
      "method": "GET",
      "path": "/api/me",
      "headers": { "Authorization": "Bearer {{token}}" },
      "expect": { "status": 200, "jsonEquals": { "email": "{{email}}" }, "maxMs": 1000 }
    },
    {
      "action": "request",
      "name": "토큰 없이 접근하면 거부",
      "method": "GET",
      "path": "/api/me",
      "expect": { "status": 401 }
    }
  ]
}
```

**`type: "api"` 가 필수다.** 이 값이 있으면 브라우저를 실행하지 않는다.

**action**

| action | 필드 |
|---|---|
| `request` | `method`, `path` 또는 `url`, `headers`, `body`, `expect`, `capture`, `timeout`, `name` |
| `wait` | `ms` |

**expect**

| 키 | 검증 내용 |
|---|---|
| `status` | 응답 코드. 숫자 또는 배열 |
| `statusLt` | 응답 코드가 이 값 미만 |
| `contains` / `notContains` | 본문 문자열 포함 여부 |
| `jsonHas` | JSON 경로 존재. `["token", "user.id"]` |
| `jsonEquals` | 경로별 기대값. `{"user.email": "a@b.c"}` |
| `maxMs` | 응답 시간 상한 |

`capture` 로 응답값을 변수에 저장해 다음 step 에서 `{{변수명}}` 으로 사용한다. 경로, 헤더, 본문, 기대값 모두에서 치환된다.

**검증 대상을 정상 경로로 한정하지 않는다.** 권한 없는 접근, 잘못된 입력, 존재하지 않는 자원, 중복 요청도 검증한다. `spec.md` 의 예외 처리 표가 그대로 시나리오가 된다.

### 2.2 브라우저 모드

```json
{
  "name": "login-flow",
  "mode": "standard",
  "url": "http://localhost:3000",
  "viewport": { "width": 1280, "height": 800 },
  "steps": [
    { "action": "goto", "path": "/login" },
    { "action": "fill", "selector": "#email", "value": "test@example.com" },
    { "action": "fill", "selector": "#password", "value": "password123" },
    { "action": "click", "selector": "button[type=submit]" },
    { "action": "waitForURL", "pattern": "**/dashboard", "timeout": 5000 },
    { "action": "expect", "selector": "h1", "contains": "Dashboard" }
  ]
}
```

| action | 필드 |
|---|---|
| `goto` | `path` 또는 `url`, `waitUntil`, `timeout` |
| `click` | `selector`, `timeout` |
| `fill` | `selector`, `value`, `timeout` |
| `press` | `key` |
| `waitForSelector` | `selector`, `timeout` |
| `waitForURL` | `pattern`, `timeout` |
| `wait` | `ms` |
| `expect` | `selector` + `contains`, 또는 `urlContains` |

`screens.md` 의 상태별 표시(로딩, 데이터 없음, 오류, 권한 없음)를 시나리오에 포함한다. 상태별 표시는 실제로 결함이 자주 발생하는 부분이다.

### 2.3 승인

```
아래 시나리오로 진행합니다.

  모드: API
  대상: http://localhost:8080

  1. POST /api/login          → 200, token 반환
  2. GET  /api/me (토큰)      → 200, email 일치, 1초 이내
  3. GET  /api/me (토큰 없음) → 401

  저장: .claude/scripts/qa/scenarios/auth-flow.json

진행하시겠습니까? (수정할 부분이 있으면 알려 주십시오)
```

---

## Phase 3: 실행

```bash
node .claude/scripts/qa/runner.js --scenario .claude/scripts/qa/scenarios/<이름>.json
```

`runner.js` 가 시나리오의 `type` 을 보고 API 면 `api-runner.js` 로 전달한다. 브라우저 모드는 `--headed` 로 브라우저 창을 표시할 수 있다.

**종료 코드**

| 코드 | 의미 |
|---|---|
| 0 | 전체 통과 |
| 1 | step 실패 |
| 2 | 잘못된 인자 |
| 3 | 서버 응답 없음 |
| 4 | 내부 오류 |

---

## Phase 4: 결과 제시

stdout 의 JSON 을 파싱해 읽기 쉽게 정리한다.

```
QA 리포트 — auth-flow (API)

  ✅ 1. 로그인                    POST /api/login   200   21ms
  ✅ 2. 토큰으로 내 정보 조회      GET  /api/me      200    8ms
  🔴 3. 토큰 없이 접근하면 거부    GET  /api/me      200    7ms
     └ status 200 (기대 401)

─────────────────────────────
판정: 🔴 실패 (3/3 step 중 1개)
- 통과 2 / 실패 1
- 최대 응답 21ms
─────────────────────────────
```

브라우저 모드면 콘솔 오류, 네트워크 실패, 스크린샷 경로를 함께 제시한다.

실패한 step 의 응답 본문을 함께 제시한다. 원인 파악에 필요하다.

---

## Phase 5: 후속 조치

### 실패 시

```
원인을 조사하시겠습니까?

• "/issue-analyze"        → 체계적 원인 분석
• "시나리오 수정"        → Phase 2 로 복귀해 수정 후 재실행
• "tasks.md 에 버그 추가" → 기록만
• "넘어가"              → 종료
```

### 통과 시

```
✅ 전체 통과.

• "/task-close"     → 작업 완료 처리
• "예외 경로도 추가"  → 시나리오 보강 후 재실행
• "다른 시나리오"     → Phase 1 로 이동
```

| 사용자 요청 | 조치 |
|---|---|
| `/issue-analyze` | 실패한 step 과 응답을 증상으로 전달하며 전환 |
| tasks.md 에 버그 추가 | 해당 슬라이스 섹션(없으면 공통 / 인프라)에 `#### 버그 수정` 항목 추가 |
| 재실행 | 시나리오 경로를 기억해 두고 바로 재실행 |
| 시나리오 수정 | 기존 JSON 을 읽고 변경점을 논의한 뒤 덮어쓰고 재승인 |
| 성능이 걱정됨 | `/perf` 로 전환. `/qa` 는 요청을 한 번씩만 호출하므로 부하 측정 도구가 아님 |

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| 서버 응답 없음 (코드 3) | 서버를 먼저 실행하도록 안내 후 중단 |
| Playwright 설치 거부 | 브라우저 모드 중단. API 모드는 그대로 가능하다고 안내 |
| 선택자가 틀림 (첫 step 부터 실패) | 올바른 선택자를 묻거나 페이지 구조를 읽어 확인 |
| capture 실패 | 응답 본문을 제시하고 경로를 함께 수정 |
| 간헐 실패 | 한 번 재실행. 반복되면 `/issue-analyze` 권장 |
| 내부 오류 (코드 4) | stderr 스택 확인. Node 버전이나 시나리오 형식 문제 |
| 요구가 모호함 | 한 번 재질문하고 그래도 모호하면 가정을 명시한 채 진행 |

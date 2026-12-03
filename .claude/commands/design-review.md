---
description: 시각 품질 감사. AI Slop 패턴 점검, 개선 목업 생성, 여러 방향의 시안 동시 생성
argument-hint: [URL 또는 자연어 — 예: "랜딩 페이지 http://localhost:3000" / --shotgun <주제>]
---

# /design-review — 디자인 품질 감사

당신(메인 AI)은 Playwright 로 스크린샷을 캡처하고, DOM 규칙 기반의 빠른 검사와 **스크린샷 시각 분석**을 결합해 디자인 품질을 감사한다.
기준은 `design-slop-patterns` 스킬의 AI Slop 패턴이다.

`/qa` 와의 차이:
- `/qa`: 기능 동작 검증(클릭, 입력, 리다이렉트)
- `/design-review`: 시각적 품질 감사(슬롭 패턴, Design Grade, AI Slop Score)

`/code-review` 와의 차이:
- `/code-review`: 코드의 정적 품질
- `/design-review`: 렌더링된 화면의 시각 품질(코드는 보지 않음)

---

## 모드

| 모드 | 사용 시점 | 수행 내용 |
|---|---|---|
| 감사(기본) | 현재 화면 상태를 확인할 때 | 스크린샷 캡처, 슬롭 패턴 점검, 등급 산정 |
| 목업 | 이슈의 개선안 하나를 확인할 때 | 개선안 하나를 HTML 로 작성해 원본과 나란히 비교 |
| 시안 다발(`--shotgun`) | 디자인 방향 자체를 정하지 못했을 때 | 스타일이 다른 시안 3~5개를 동시에 생성해 비교 |

권장 흐름은 감사에서 이슈를 찾고, 방향을 정하지 못하면 시안 다발로 방향을 탐색하고, 방향이 정해지면 목업으로 다듬는 순서다.

---

## 커맨드 규칙

> 말투, 승인 절차 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 패턴 전수 평가: 10개 패턴을 모두 평가하고 임의로 줄이지 않는다. 해당하지 않으면 해당 없음으로 기록한다.
2. DOM 과 시각 분석의 교차 검증: 한쪽만 신뢰하지 않으며, 최종 판단은 시각 분석이 한다.
3. 구체적 근거: 「폰트가 이상하다」가 아니라 「h1 900, 본문 300 극단 대비」처럼 구체적으로 기술한다.
4. 두 점수의 분리: Design Grade 와 AI Slop Score 를 섞지 않고 둘 다 산출한다.
5. 코드 수정 금지: 목업과 시안까지만 작성한다. 실제 반영은 승인 후 별도 대화로 진행한다.
6. 요청 시에만 목업과 시안 생성: 감사할 때마다 자동으로 만들지 않는다.

dev server 가 실행 중이어야 하며, Playwright 는 설치되어 있지 않으면 자동 설치된다. `--shotgun` 모드는 dev server 없이도 동작한다.

---

## Phase 0: 선행 확인

1. `.claude/scripts/design-review/capture.js`, `dom-check.js`, `mockup-gen.js`, `shotgun-gen.js` 존재 확인.
2. `.claude/skills/design-slop-patterns/SKILL.md` 존재 확인. Skill 도구로 로드.
3. 대상 URL 결정(인자 또는 기본값 `http://localhost:3000`).

---

## Phase 1: 감사 대상 수집

사용자 인자나 대화로 다음을 확정한다.

- URL 또는 경로: 구체적인 페이지(예: `/`, `/pricing`, `/dashboard`)
- viewport: 기본은 desktop 과 mobile. 필요하면 tablet, widescreen 추가.
- 다크 모드: 감지되면 자동 포함. 또는 사용자가 명시(`다크 포함`).
- 특정 상호작용 상태: hover, 모달 열림 등이 필요하면 캡처 전 준비 방법 안내.

응답 예시:
```
감사 계획:
- URL: http://localhost:3000/pricing
- viewport: desktop (1440x900), mobile (375x812)
- 다크 모드: 라이트만(다크 모드 미구현으로 가정)

이대로 진행할지 확인해 주세요.
```

---

## Phase 2: 스크린샷 캡처

Bash 로 `capture.js` 를 실행한다.

```bash
node .claude/scripts/design-review/capture.js \
  --url <URL> \
  --name <page-name> \
  [--viewports=desktop,mobile,tablet] \
  [--dark]
```

결과 JSON 에서 캡처 파일 경로를 추출한다. 경로 예: `.claude/scripts/design-review/reports/<ts>-pricing-desktop.png`

---

## Phase 3: DOM 자동 검사(규칙 기반 빠른 필터)

Bash 로 `dom-check.js` 를 실행한다.

```bash
node .claude/scripts/design-review/dom-check.js --url <URL> [--dark]
```

결과 JSON 구조:
```json
{
  "findings": {
    "ctaCount": 3,
    "fontWeights": ["300", "400", "600", "800"],
    "gradientCount": 5,
    "emojiDensity": 7,
    "repeatingThreeColumnGrids": 2,
    "lowContrastSamples": [...],
    "designSystem": {
      "colors": ["rgb(10, 10, 10)", "rgb(255, 255, 255)", ...],
      "fonts": ["Inter", "JetBrains Mono"],
      "fontSizes": [12, 14, 16, 20, 28, 40],
      "spacings": [4, 8, 12, 16, 24, 32, 48, 64],
      "radii": [8],
      "shadows": ["0 1px 3px rgba(0,0,0,0.1)", ...]
    }
  },
  "hints": [
    { "pattern": "#8 CTA 폭주", "severity": "high", "detail": "..." },
    { "pattern": "팔레트 많음", "severity": "medium", "detail": "색상 10 종" },
    { "pattern": "#4 균일 버블 radius", "severity": "medium", "detail": "모든 요소 radius 8px 단일" }
  ]
}
```

이 hints 는 Phase 4 시각 분석의 **사전 정보**로 활용한다. 시각 분석 결과를 덮어쓰지 않는다(최종 판단은 시각 분석).

---

## Phase 4: 시각 분석(핵심)

### 4.1 스크린샷 Read
Phase 2 에서 캡처한 PNG 를 하나씩 Read 도구로 로드한다.

### 4.2 패턴 대조
`design-slop-patterns/SKILL.md` 의 10개 패턴을 기준으로 스크린샷마다 분석한다.
- 패턴마다 🔴 높음 / 🟡 보통 / 🟢 낮음 또는 "해당 없음"
- 근거: 스크린샷에서 관찰한 구체적 시각 요소(색상, 크기, 배치 등)

### 4.3 DOM 힌트 교차 검증
Phase 3 hints 를 시각 분석의 관찰과 교차 검증한다.
- DOM 힌트는 있으나 화면에서 보이지 않음 → 화면 밖 요소일 가능성(무시 가능)
- 화면에서 보이나 DOM 힌트 없음 → 시각 분석으로 검출(더 정확)
- 양쪽 모두 감지 → 강한 확정 신호

### 4.3b 디자인 기준 준수

프로젝트에 디자인 기준(`docs/product/design-system.md`)이 있으면 함께 대조한다. 슬롭 패턴이 일반적인 기준이라면 디자인 기준은 이 제품이 정한 기준이다.

- 토큰: DOM 자동 추출의 색, 글꼴, 글자 크기, 모서리, 간격이 디자인 토큰 밖의 값을 쓰는가
- 컴포넌트: 기반 디자인 시스템의 컴포넌트 대신 같은 역할을 직접 만든 요소가 있는가
- 사용 규칙: 버튼 배치, 확인 모달, 결과 알림, 폼 라벨, 빈 상태와 오류 문구가 사용 규칙과 같은가
- 화면 사이 일관성: 여러 화면을 감사하면 같은 것이 같게 제시하고 같은 자리에 있는가

- 레퍼런스 대비: 화면 명세(`screens.md`)에 참고 레퍼런스가 지정된 화면은 `node .claude/scripts/design-review/design-ref.js compare --url <화면 주소> --ref <레퍼런스 캡처>` 로 두 화면을 나란히 놓고, 레퍼런스에서 가져오기로 한 것(`design-references.md` 4절)이 지켜졌는지 본다. 간격 밀도, 글자 단계와 위계, 색 역할, 빈 상태와 표현 방식이 어긋난 곳을 지적한다. 레퍼런스를 그대로 복제한 자산(로고, 이미지, 아이콘)이 있으면 함께 지적한다

기준과 불일치하는 부분은 「디자인 기준 위반」으로 보고서에 기재한다. 사용 규칙 위반으로 사용자 혼란을 유발하는 경우는 🔴 심각, 그 밖은 🟡 경고로 분류한다. `/slice-start` 의 화면 시안 확인(A2)은 🔴 심각이 없어야 통과한다.

### 4.4 Design Grade, AI Slop Score 산출
`design-slop-patterns` 의 평가 기준을 적용한다.
- Design Grade: A~F(브랜드 정체성, 타이포그래피, 리듬, 우선순위 기반)
- AI Slop Score: A~F(슬롭 패턴 가시성 기반)

두 점수는 서로 독립적이며, 각각 근거를 명시한다.

---

## Phase 5: 보고서와 요약

```markdown
# Design Review — <URL>

스크린샷
- desktop: .claude/scripts/design-review/reports/<ts>-<name>-desktop.png
- mobile: .../<ts>-<name>-mobile.png
- (dark): .../<ts>-<name>-desktop-dark.png

## 종합 평가
- Design Grade: B(근거: 타이포그래피는 정돈되었으나 CTA 우선순위 불명확)
- AI Slop Score: C(근거: 그라데이션 과다, 3열 카드 그리드)

## 디자인 시스템(자동 추출)

dom-check.js 의 `designSystem` 결과 기반:

- 색상: N종(🟢 ≤8 / 🟡 9~12 / 🔴 13+) — 주요 팔레트 5~8개 예시
- 폰트 패밀리: N종(🟢 1~2 / 🟡 3 / 🔴 4+) — 각 이름 명시
- 폰트 크기: N종 — 숫자 목록(예: 12 / 14 / 16 / 20 / 28 / 40). modular scale 비율 감지 시 ✅
- 폰트 굵기: N종(findings.fontWeights 와 같은 출처)
- 간격: N종 — 숫자 목록. 8의 배수 정렬 여부 명시
- 모서리 반경: N종 — 단일(#4 슬롭 가능성) 또는 다양(위계 있음)
- 그림자: N종

> 시각 분석 판정과 별개의 정량 데이터이며, 10개 패턴의 결론과 교차 검증하는 데 사용한다.

## 🔴 심각(높음)

### #3 바퍼웨이브 그라데이션(보라→핑크)
- 근거: hero 배경, "기능" 섹션 배경, CTA 모두 같은 그라데이션
- DOM 확인: gradient 요소 5개
- 개선: 단일 브랜드 색상과 미세한 tint 로 교체. 최대 1~2곳에만 사용

### #8 CTA 폭주
- 근거: hero 에 "Get Started", "Watch Demo", "Contact Sales" 3개
- DOM 확인: ctaCount: 3
- 개선: primary 버튼 1개("Get Started")와 링크 스타일 "Watch Demo". "Contact Sales" 는 섹션 내부로 이동

## 🟡 경고(보통)

### #2 3열 카드 그리드
- 기능 섹션과 가격 섹션 모두 같은 3열 패턴
- 개선: 기능 섹션을 비대칭 2열의 스토리 흐름으로 변경

### #6 폰트 웨이트 카오스
- 300/400/600/800 4종 사용
- 개선: regular 와 bold 2종으로 통일 권장

## 🟢 양호한 부분

- 대비 충족(샘플 50개 중 WCAG AA 미달 0건)
- 섹션 간격의 일관성 양호(8의 배수 스케일 감지)
- 실제 제품 스크린샷 사용(#7 플레이스홀더 없음)

## 권장 후속 조치

1. 🔴 최우선: #3 그라데이션 정리 → 전체 톤 개선 효과가 가장 큼
2. 🔴 #8 CTA 우선순위 재편 → 전환율 영향 큼
3. 🟡 #2, #6 은 리팩터 시 함께 해결
```

### 요약 블록
```
─────────────────────────────
Design Review 요약
- Design Grade: B
- AI Slop Score: C
- 🔴 높음: 2건 / 🟡 보통: 2건 / 🟢 양호한 부분: 3건
─────────────────────────────
```

---

## Phase 6: 대상 목업 생성(사용자 요청 시)

「목업 보여줘」, 「이렇게 바꾸면 어떨지 목업」 같은 요청이 있을 때 수행한다.

### 6.1 대상 선정
목업을 만들 이슈를 확인한다. 예: "#8 CTA 폭주" 수정 목업.

### 6.2 HTML, CSS 작성
해당 섹션의 수정안을 독립된 HTML 파일로 작성한다(스타일 포함, 외부 의존성 없음).

```html
<!DOCTYPE html>
<html><head><style>
  body { margin:0; font-family: system-ui; }
  .hero { min-height: 60vh; padding: 64px 32px; background: #0A0A0A; color: #fff; display: flex; flex-direction: column; justify-content: center; gap: 24px; max-width: 640px; margin: 0 auto; }
  h1 { font-size: 56px; line-height: 1.1; margin: 0; }
  p { font-size: 18px; color: #a0a0a0; margin: 0; }
  .cta-row { display: flex; gap: 16px; align-items: center; margin-top: 8px; }
  .btn { padding: 12px 24px; border-radius: 8px; font-size: 16px; font-weight: 600; border: none; cursor: pointer; }
  .btn-primary { background: #3B82F6; color: white; }
  .link { color: #a0a0a0; text-decoration: none; }
  .link:hover { color: #fff; }
</style></head>
<body>
<section class="hero">
  <h1>실제 제품 가치 카피</h1>
  <p>서브 설명 한 줄.</p>
  <div class="cta-row">
    <button class="btn btn-primary">Get Started</button>
    <a href="#demo" class="link">Watch Demo →</a>
  </div>
</section>
</body></html>
```

임시 파일로 저장: `.claude/scripts/design-review/mockups/_tmp-<ts>.html`

### 6.3 렌더링과 캡처
```bash
node .claude/scripts/design-review/mockup-gen.js \
  --html .claude/scripts/design-review/mockups/_tmp-<ts>.html \
  --name cta-fixed \
  --before .claude/scripts/design-review/reports/<ts>-pricing-desktop.png
```

출력:
- 목업 스크린샷: `mockups/<ts>-cta-fixed.png`
- 비교 HTML: `mockups/<ts>-cta-fixed-compare.html`(원본과 목업을 나란히 배치)

### 6.4 사용자에게 제시
```
목업 생성 완료:
- 목업 스크린샷: .claude/scripts/design-review/mockups/<ts>-cta-fixed.png
- 비교 페이지(브라우저로 열기): mockups/<ts>-cta-fixed-compare.html

이 방향으로 실제 코드를 수정할지 선택해 주세요.
→ "네": 관련 컴포넌트 파일을 찾아 실제 코드에 반영(단계마다 사용자 승인)
```

---

## Phase 6b: 시안 다발 — `--shotgun` 또는 요청 시

디자인 방향 자체를 정하지 못했을 때 사용한다. 목업은 개선안 하나를 다듬는 작업이고, 시안 다발은 **서로 다른 방향 여러 개를 비교해 선택하는 작업**이다.

dev server 가 필요 없다. 순수 HTML 을 렌더링한다.

### 6b-1. 주제와 제약 수집

- 시안의 주제(예: 가격표 카드, 로그인 화면, hero 영역)
- 브랜드 톤이나 기존 디자인 제약
- viewport(기본 1440×900, 모바일이면 375×812)

`/design-review` 감사 직후에 호출되었으면 감사 때 캡처한 스크린샷을 원본으로 함께 포함한다.

### 6b-2. 방향 제안

스타일 방향을 먼저 제안하고 사용자 의견을 받아 조정한다. 3~5개가 적당하다. 1개면 목업 모드가 적합하고, 6개를 넘으면 선택이 어려워진다.

```
시안 방향 초안입니다. 제외하거나 추가할 방향을 알려주세요.

1. Minimal        여백 최대, 흑백에 포인트 색상 하나, 산세리프 regular
2. Bold Editorial 큰 세리프 헤드라인, 비대칭 배치, 강한 대비
3. Warm Friendly  둥근 모서리, 파스텔, 손그림 느낌 아이콘
4. Modern Tech    모노스페이스 포인트, 그리드 강조, 네이비와 시안
5. Brutalist      시스템 폰트, 굵은 테두리, 비정형 배치

모든 시안은 같은 카피와 같은 기능을 포함하며 스타일만 다릅니다.
```

**내용을 바꾸지 않는다.** 카피나 요소가 달라지면 스타일을 비교할 수 없다.

### 6b-3. HTML 작성

방향마다 독립된 HTML 문서를 작성한다.

- `<!DOCTYPE html>` 부터 `</html>` 까지 완결
- `<style>` 인라인. 외부 CSS 를 참조하지 않는다
- 이미지는 CSS 그라데이션 블록이나 플레이스홀더로 대체
- JavaScript 없음
- 모든 시안의 텍스트 내용은 동일

JSON 으로 모아 임시 파일에 저장한다.

```json
{
  "topic": "가격표 카드",
  "viewport": "1440x900",
  "variants": [
    { "name": "minimal", "html": "<!DOCTYPE html>..." },
    { "name": "bold-editorial", "html": "<!DOCTYPE html>..." }
  ]
}
```

저장 위치는 `.claude/scripts/design-review/shotgun/_tmp-<ts>.json`.

### 6b-4. 렌더링

```bash
node .claude/scripts/design-review/shotgun-gen.js \
  --input .claude/scripts/design-review/shotgun/_tmp-<ts>.json \
  [--before <원본 스크린샷 경로>]
```

결과는 `shotgun/<ts>-<주제>/` 아래에 시안별 PNG 와 `compare.html` 로 생성된다. `compare.html` 을 브라우저로 열면 시안을 격자로 나란히 비교할 수 있다.

### 6b-5. 제시

```
시안 <N>개 생성

  비교 페이지: .claude/scripts/design-review/shotgun/<ts>-<주제>/compare.html
  개별 이미지: 같은 폴더

브라우저에서 compare.html 을 열어 비교해 주세요.

다음 선택지:
- "<이름> 방향으로" → 해당 시안을 목업 모드로 다듬기
- "<이름> 기반 변형 추가" → 방향을 좁혀 다시 생성
- "톤 결정"     → /decision 으로 ADR 기록
- "실제 코드로"     → 관련 컴포넌트를 찾아 반영(승인 후)
```

시안 렌더링이 실패하면 해당 시안만 실패로 표시하고 나머지는 정상 진행한다.

한 번 실행에 viewport 하나만 처리한다. 모바일도 확인하려면 다시 실행한다.

---

## Phase 7: 대화형 후속 처리

| 사용자 요청 | 메인 AI 처리 |
|---|---|
| "#3 목업 보여줘" | Phase 6 진입(단일 방향 목업) |
| "방향을 못 정하겠음 / 여러 안 보기" | Phase 6b 시안 다발 모드로 진입 |
| "#8, #3 tasks.md 에 추가" | `#### 디자인 수정` 섹션 추가 |
| "#2 더 자세히" | 해당 패턴 상세와 개선 방향 확장 |
| "모바일 뷰도 다시 봐줘" | mobile 스크린샷 재분석 |
| "다크 모드 확인" | `--dark` 를 추가해 Phase 2 부터 재실행 |
| "실제 코드 수정" | 해당 컴포넌트 파일을 찾아 수정(사용자 승인) |
| "톤/방향 결정됨" | `/decision` 으로 디자인 방향 ADR 기록 제안 |
| "넘어가" | 종료 |

### 권장 흐름
```
감사        화면의 슬롭 패턴 식별
  → 방향 미정    개선 방법 미정
    → 시안 다발 (Phase 6b)   방향 3~5개를 비교해 선택
      → 방향 선택
        → /decision          톤 결정을 ADR 로 기록
          → 목업 (Phase 6)   선택한 방향 하나를 다듬기
            → 실제 코드 반영 (승인 후)
```

### tasks.md 추가 형식

```markdown
### 공통 / 디자인
  #### 디자인 수정 (<YYYY-MM-DD> Design Review)
    - [ ] **[D1] #8 CTA 폭주 정리** [S]
      - 근거: hero 에 CTA 3개
      - 개선: primary 1 + link 1 로 축소
      - 목업: mockups/<ts>-cta-fixed.png
```

---

## 실패 대응

| 상황 | 대응 |
|---|---|
| dev server 없음 | 「dev server 를 실행해 주세요.」 안내 후 중단 |
| capture.js 실패(페이지 로드 시간 초과) | Phase 2 재시도, waitUntil 완화 |
| dom-check.js 실패 | Phase 4 시각 분석만으로 진행(hints 없이도 분석 가능) |
| 캡처는 되었으나 시각 분석 판단이 모호 | 「근거 불충분」 표시와 사용자 수동 확인 요청 |
| 사용자가 빠른 모드 요청 | Phase 3 을 건너뛰고 Phase 2 에서 Phase 4 로 바로 진행(시각 분석만) |

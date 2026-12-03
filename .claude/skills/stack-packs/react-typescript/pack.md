# 스택 팩: react-typescript

## 1. 적용 범위

React 18 이상, TypeScript, Vite 나 비슷한 번들러로 만든 클라이언트 앱. Next.js 처럼 서버 컴포넌트가 있는 프레임워크는 이 묶음에 서버와 클라이언트 경계 점검을 추가한 프로젝트 묶음을 작성한다.

## 2. 기계 검사

리뷰어는 아래 검사가 이미 통과했다고 보고 같은 내용을 지적하지 않는다.

| 검사 | 도구 | 설정 |
|---|---|---|
| 훅 규칙, 의존성 배열, React Compiler 규칙 | eslint-plugin-react-hooks(recommended) | [eslint.config.mjs](eslint.config.mjs) |
| 코드 수준 접근성 | eslint-plugin-jsx-a11y | 같은 파일 |
| 위험한 HTML 주입 | eslint-plugin-react `react/no-danger`, `no-script-url` | 같은 파일 |
| 화면 기능 사이의 경계 | eslint-plugin-boundaries | 같은 파일. 기능 폴더(`src/features/<기능>`)끼리는 각 기능의 공개 진입점(`index.ts`)으로만 쓴다 |
| 타입 | `tsc --noEmit` | 편집 후 검사나 `/task-close` |
| 렌더된 화면의 접근성 | axe(슬라이스 통합의 접근성 검사) | `/slice-close` |
| 디자인 기준 | `/design-review` | `/slice-close`, 마일스톤 마감 |
| 시험 약화, 새 의존성 | review-checks.js | CI 의 review-checks job, `/task-close` |

플러그인 버전은 설정할 때 npm 에서 최신 안정판을 확인해 `package.json` 에 고정하고, `.npmrc` 의 대기 기간(min-release-age)을 준수한다.

## 3. 리뷰 점검표

### 순수성과 Effect

- 렌더 중에 부작용을 일으키지 않는다. props, state, 훅 인자, JSX 에 전달한 값을 변경하지 않는다. 컴포넌트 함수를 직접 호출하지 않는다
- 불필요한 Effect: 다른 상태에서 계산할 수 있는 값을 state 와 Effect 로 동기화하지 않고 렌더 중에 계산한다. prop 이 바뀌면 state 를 초기화하는 Effect 대신 `key` 를 쓴다. 사용자 행동에 따른 처리는 Effect 가 아니라 이벤트 핸들러에 둔다. Effect 를 연쇄하지 않는다
- 데이터를 가져오는 Effect 는 정리 함수에서 이전 요청 결과를 무시해(취소 표시나 AbortController) 경쟁 상태를 방지한다. 서버 상태 라이브러리(TanStack Query 등)를 선정했으면 해당 라이브러리를 사용한다

### 상태

- 같은 정보를 두 상태에 두지 않는다. 서로 모순될 수 있는 상태 조합을 만들지 않는다
- 서버에서 온 데이터(서버 상태)와 화면 상태를 섞지 않는다. 설계(`system-architecture.md` 3.3 의 프론트엔드 구조)에서 정한 상태 관리 방식을 따른다
- 필요 이상으로 상태를 위로 올리거나 전역으로 두지 않는다

### 렌더링 성능

- 목록의 `key` 에 배열 인덱스를 쓰지 않는다(순서가 바뀌는 목록). 긴 목록은 가상화한다
- 큰 라이브러리 전체를 import 하지 않는다. 화면 단위로 코드를 분할한다(lazy)
- React Compiler 를 쓰면 수동 memo 를 지적하지 않는다. 쓰지 않으면 측정한 뒤에 memo 를 쓴다

### 화면 상태와 오류

- 화면 명세(`screens.md`)의 상태별 표시(로딩, 빈 상태, 오류, 권한 없음)를 코드가 모두 처리한다
- 오류 경계(Error Boundary)를 화면 단위로 둔다. 실패한 요청의 오류 메시지를 사용자용 문구로 변경한다

### 접근성

- 클릭할 수 있는 요소는 `button` 이나 `a` 다(`div onClick` 금지). 입력에는 연결된 `label` 이 있다. 이미지는 `alt` 가 있다
- 모달과 화면 전환에서 포커스가 옮겨지고 돌아온다. 키보드만으로 모든 기능을 쓸 수 있다
- 디자인 시스템 컴포넌트의 접근성 속성을 덮어쓰지 않는다

### 보안

- `dangerouslySetInnerHTML` 에 사용자 입력을 넣지 않는다. 불가피하면 DOMPurify 같은 정화 라이브러리를 거친다
- `href` 에 사용자 입력 URL 을 넣으면 `javascript:` 를 차단한다
- 인증 토큰을 localStorage 에 두지 않는다(보안 설계의 결정을 따른다. 기본은 httpOnly 쿠키)
- 번들에 들어가는 환경 변수(`VITE_` 등)에 비밀값을 넣지 않는다

### 디자인 기준

- 디자인 토큰(색, 간격, 글꼴)을 하드코딩하지 않는다. 디자인 시스템에 있는 컴포넌트를 새로 만들지 않는다(`design-system.md`)

### 에이전트가 자주 틀리는 것

- 클래스 컴포넌트, 사라진 라이프사이클, 옛 라우터 API 같은 지난 버전 패턴
- 존재하지 않는 라이브러리 옵션이나 훅. 버전 문서에서 확인한다

## 4. 설계 대조

| 설계 결정 | 코드상 확인 위치 |
|---|---|
| 화면 구조(`ia.md`) | 라우트 경로와 메뉴가 IA 의 `앱:경로` 와 같다. 화면 사이 이동이 IA 의 이동과 같다 |
| 계약 파일 | API 클라이언트의 요청과 응답 타입이 계약과 같다(계약에서 타입을 생성하면 생성물을 쓴다) |
| 정책(권한) | 화면의 권한별 표시가 `policies.md` 의 권한 체계와 같다. 화면에서 숨기는 것만으로 권한을 대신하지 않는다(서버가 확인한다) |
| 디자인 시스템 | 토큰과 공통 컴포넌트를 쓴다 |

## 5. 공식 문서

| 주제 | 문서 | 확인 |
|---|---|---|
| Rules of React | https://react.dev/reference/rules | 2026-11 |
| You Might Not Need an Effect | https://react.dev/learn/you-might-not-need-an-effect | 2026-11 |
| 상태 구조 정하기 | https://react.dev/learn/choosing-the-state-structure | — |
| XSS 방지 | https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html | — |
| WCAG 2.2 | https://www.w3.org/TR/WCAG22/ | — |

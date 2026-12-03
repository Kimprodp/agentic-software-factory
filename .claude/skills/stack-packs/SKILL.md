---
name: stack-packs
description: 기술 스택별 점검 묶음(스택 팩). 리뷰 에이전트 본체는 스택에 독립적으로 유지하며, 제품이 선택한 스택의 점검표, 기계 검사 설정, 공식 문서 링크를 이 묶음에서 로드한다. P2-11 기술 스택 선정이 묶음을 선택하고, P2-20 코드 규약이 기계 검사를 강제 수단으로 반영하며, P3 의 리뷰 에이전트가 점검표를 참조한다.
keywords: ["스택 팩", "stack pack", "리뷰 점검표", "React", "Spring", "ArchUnit", "eslint"]
---

# 스택 팩

리뷰 에이전트(`@code-reviewer`, `@ai-code-reviewer`, `@design-conformance-reviewer`)는 어떤 스택에서도 같은 공통 원칙으로 리뷰한다. 공통 원칙이 그 스택에서 어떤 실수로 나타나는지는 스택마다 다르다. 예를 들어 「트랜잭션 경계」는 Spring 에서 `@Transactional` 자기 호출 문제로, 「렌더 경로의 부작용」은 React 에서 불필요한 Effect 로 나타난다. 스택별 차이는 리뷰어 지침에 고정하지 않고 별도 묶음으로 분리하며, 제품의 스택에 따라 적용한다.

## 묶음의 구성

묶음 하나는 폴더 하나다(`<스택 ID>/pack.md`). `pack.md` 는 다음 절을 갖는다.

| 절 | 내용 | 참조 주체 |
|---|---|---|
| 1. 적용 범위 | 언어, 프레임워크, 버전 범위. 이 범위 밖이면 묶음을 그대로 쓰지 않는다 | P2-11 |
| 2. 기계 검사 | 린터 규칙, 아키텍처 시험, 계약 검사와 설정 예. 리뷰어는 이 검사를 이미 통과한 것으로 보고 같은 지적을 하지 않는다 | P2-20 코드 구조와 규약 정의의 강제 수단, 첫 인프라 슬라이스 |
| 3. 리뷰 점검표 | 기계로 잡지 못해 리뷰어가 보는 것. 공통 원칙별로 그 스택의 전형적인 실수 | `@code-reviewer`, `@ai-code-reviewer` |
| 4. 설계 대조 | 설계 문서의 결정이 그 스택의 코드에서 어디에 나타나는지(모듈 경계의 패키지, 계약과 컨트롤러, 정책과 권한 확인 위치) | `@design-conformance-reviewer` |
| 5. 공식 문서 | 지적의 근거로 제시할 1차 문서와 기준 버전 | 모든 리뷰어, `/slice-plan` 의 참고 조사 |

## 공통 원칙(스택 무관)

모든 묶음의 3절은 아래 원칙을 해당 스택의 용어로 구체화한다.

- 트랜잭션과 일관성 경계: 한 요청이 여러 저장소를 변경하면 같은 경계 안에서 처리한다. 경계 안에서 외부 호출을 오래 하지 않는다
- 데이터 접근 효율: 반복문 안의 조회(N+1), 한도 없는 전체 조회
- 입력 검증 위치: 신뢰 경계(요청을 받는 곳)에서 검증한다. 안쪽 계층은 불변식을 보장한다
- 오류 응답 일관성: 계약 파일의 오류 응답과 같은 형식. 내부 메시지, 스택 추적을 내보내지 않는다
- 외부 노출 모델과 내부 모델 분리: 저장 모델(엔티티)을 그대로 응답이나 요청 바인딩에 쓰지 않는다
- 비밀값과 설정: 코드와 설정 파일에 비밀값을 두지 않는다. 클라이언트 번들에 들어가지 않게 한다
- 렌더와 요청 경로의 부작용: 화면을 그리는 중, 조회 요청 중에 상태를 변경하지 않는다
- 접근성과 출력 인코딩: 사용자 입력을 HTML 로 그대로 넣지 않는다. 화면은 키보드와 보조 기술로 쓸 수 있어야 한다

## 선택 절차

1. P2-11 기술 스택 선정에서 정한 백엔드와 프론트엔드 스택마다 해당하는 묶음을 선택한다. 묶음은 팩토리 묶음(`.claude/skills/stack-packs/<ID>/`)과 프로젝트 묶음(`.factory/stack-packs/<ID>/`) 두 곳에서 찾는다. ID 가 같으면 프로젝트 묶음을 우선한다
2. 선택한 묶음의 ID 를 설계 결정과 함께 기록하며, P2-24 팩토리 설정에서 `.factory/config.yaml` 의 `stack.packs` 에 등록한다(예: `[java-spring, react-typescript]`)
3. 묶음의 2절 기계 검사를 P2-20 코드 구조와 규약 정의에서 `conventions.md` 6절 강제 수단 표에 반영한다. 설정 파일은 첫 마일스톤의 빌드 골격 슬라이스에서 작성한다

### 미지원 스택

선택한 스택에 해당하는 묶음이 없으면(예: Python FastAPI, Go, Vue) 설계 중에 프로젝트 묶음 초안을 작성한다.

1. 그 스택의 공식 문서(버전 명시)에서 위 공통 원칙이 위반되는 형태와 해당 스택에서 통용되는 기계 검사(린터, 아키텍처 시험, 취약점 검사)를 조사한다. 블로그나 질문 답변보다 공식 문서를 우선 참조하며, 출처와 확인 날짜를 5절에 기록한다
2. 아래 「다른 스택의 출발점」 표를 출발점으로 `.factory/stack-packs/<ID>/pack.md` 를 위 절 구성에 따라 작성한다
3. 사람이 확인한다. 확인 전에는 `stack.packs` 에 등록하지 않는다
4. `.factory/factory-proposals.md` 에 「스택 팩 <ID> 를 팩토리에 올린다」 항목을 기록한다. `/factory-improve report` 가 팩토리 결함 보고와 같은 경로로 팩토리 저장소에 전달한다

### 다른 스택의 출발점

아래 표는 묶음 작성의 출발점이며, 공식 문서로 재확인한 뒤 사용한다.

| 스택 | 주요 점검 항목 | 기계 검사 후보 |
|---|---|---|
| Kotlin + Spring | java-spring 묶음 + JPA 엔티티의 open 처리(kotlin-spring, kotlin-jpa 플러그인), data class 엔티티의 equals/hashCode, 널 안전성, 검사 예외가 없어 롤백 규칙이 더 중요 | detekt, ktlint, ArchUnit 또는 Konsist |
| Node / NestJS | 요청 범위 의존성 남용, ValidationPipe 와 whitelist, 예외 필터 일관성, ORM 의 N+1 과 트랜잭션 경계, 처리하지 않은 Promise | typescript-eslint(no-floating-promises), dependency-cruiser(`catalog.js rules depcruise`) |
| Python / FastAPI | async 경로 안의 동기 블로킹 호출, Depends 로 세션 수명 관리, 요청과 응답 모델 분리, 지연 로딩과 async 세션 | ruff, mypy 또는 pyright, 모듈 경계 시험(`catalog.js rules pytest`), Bandit |
| Python / Django | select_related, prefetch_related, atomic 범위, 마이그레이션 호환, mark_safe 남용, CSRF 예외 | ruff, Bandit, 쿼리 수 단언 시험 |
| Go | 오류 무시와 감싸기 누락, context 전파, 고루틴 누수와 경쟁, 트랜잭션 Rollback | go vet, staticcheck, golangci-lint, `go test -race`, govulncheck |
| Vue | 반응성 손실, computed 대신 watch 남용, props 변경, v-html | eslint-plugin-vue, vue-tsc |
| Next.js | react-typescript 묶음 + 서버와 클라이언트 컴포넌트 경계, 서버 전용 코드와 비밀값의 번들 유입, Server Action 의 검증과 인가 | eslint-config-next, server-only |

## 팩토리 묶음

| ID | 스택 | 폴더 |
|---|---|---|
| `java-spring` | Java 17 이상, Spring Boot 3, Spring Data JPA | [java-spring/pack.md](java-spring/pack.md) |
| `react-typescript` | React 18 이상, TypeScript | [react-typescript/pack.md](react-typescript/pack.md) |

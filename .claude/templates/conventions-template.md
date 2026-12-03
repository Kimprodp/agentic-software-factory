# 코드 규약 (Conventions)

---

## 1. 구조

<!-- 코드 배치 위치와 모듈 간 호출 경로. 예: 「모듈은 modules/<모듈 ID>/ 에 두고, 다른 모듈은 api 패키지로만 호출한다」.
     모듈 ID 와 코드 위치는 module-catalog.yaml 의 id, code 와 같게 둔다. 처리 단위 하나에 유스케이스 클래스 하나, 비즈니스 규칙은 애그리거트 안에 둔다 -->

-

## 2. 금지 사항

<!-- 금지하는 구현. 예: 「도메인 계층에서 JPA 엔티티를 직접 반환하지 않는다」.
     팩토리 기본: 다른 모듈의 테이블과 클래스를 직접 참조하지 않는다. 모듈 경계를 넘는 외래 키를 두지 않는다. 코드에서 상품 이름으로 분기하지 않고 기능 키만 확인한다.
     카탈로그(계약 파일, module-catalog.yaml)에 없는 오퍼레이션과 이벤트를 코드에 먼저 만들지 않는다 -->

-

## 3. 적용 패턴

<!-- 반복 문제별 적용 패턴과 코드 위치. 예: 「알림 채널은 전략 패턴을 적용하고 notification/channel/ 에 추가한다」 -->

*표 1. 적용 패턴*

| 반복 문제 | 패턴 | 코드 위치 |
|---|---|---|
|   |   |   |

<!-- 패턴 선택 기준: .claude/skills/system-architecture/patterns.md. 패턴 없이 단순하게 구현하는 문제도 사유와 함께 기재한다 -->

## 4. 코드 규약

<!-- 예외 처리와 응답 형식, 로깅, 명명 규칙, 테스트 작성 규칙, 기술 스택 사용 규칙(예: Lombok 은 @Getter 만 사용), 마이그레이션 파일 규칙.
     팩토리 기본: 커밋 메시지는 구현한 기능 번호(F-001)를, 인수 테스트 이름은 검증하는 인수 기준 번호(AC-001-01)를 포함한다.
     한도는 서버 요청 경로에서 적용하고 초과 시 차단인지 경고인지는 offering.md 를 따른다. 상품에 따른 기능 개방(기능 키)과 출시 전 숨김(기능 플래그)을 나눈다 -->

-

## 5. 사전 확인 대상

이 문서에 정의되지 않은 결정이 필요하면 작업을 중단하고 사람에게 확인한다. 특히 다음 변경은 확인 없이 진행하지 않는다.

- 새 의존성 추가
- DB 구조 변경
- 새 공통 컴포넌트 추가
- 정의된 패턴 외의 구조 도입
- 보안 관련 변경

## 6. 강제 수단

*표 2. 규칙별 강제 수단*

| 규칙 | 강제 방법 | 설정 파일 | 실행 시점 |
|---|---|---|---|
| 모듈 경계 | <!-- 경계 시험은 카탈로그에서 생성한다: `catalog.js rules archunit`(자바, 코틀린), `rules depcruise`(Node 등), `rules pytest`(파이썬. 하위 모듈을 직접 import 해도 되는 공통 기반 모듈은 `--open <모듈 ID>`). Spring Modulith 나 import-linter 를 쓰면 허용 의존을 `catalog.js deps` 에서 만든다. 생성물이 카탈로그와 같은지는 CI 의 `catalog.js rules verify` 가 본다 --> |   | 빌드 시험, CI |
| 리뷰 전 검사 | `node .claude/scripts/factory/review-checks.js all`(시험 약화, 새 의존성 실재, 중복 코드) |   | /task-close, /slice-close, CI |
| 모듈 카탈로그 | `node .claude/scripts/factory/catalog.js check` |   | /task-close, CI |
| 계약 호환성 | `review-checks.js contracts`(oasdiff). 깨는 변경은 같은 PR 의 ADR 이 그 계약을 적을 때만. AsyncAPI 는 사람이 확인 |   | CI |
|   | <!-- 포매터, 린터, 타입 검사. 스택 팩(.claude/skills/stack-packs/<ID>/pack.md) 2절의 기계 검사를 이관한다. 팩토리 파일이 검사되지 않도록 도구 설정에서 .claude/ 를 제외한다(예: ruff 의 extend-exclude, ESLint 의 ignores) --> |   | <!-- 편집 후, /task-close, CI --> |

<!-- 「편집 후」에 실행하는 검사는 .factory/edit-checks.json 에 등록한다(/factory-config 참고). 편집마다 실행되므로 파일 하나를 즉시 처리하는 빠른 명령만 등록한다. Gradle, Maven 처럼 빌드 도구를 기동하는 명령은 /task-close 검사에 등록한다 -->

## 7. 참조 구현

<!-- 잘 작성된 대표 구현 하나. 첫 기능 슬라이스 완료 후 지정한다. 예: 「새 기능은 modules/order/ 의 구조를 따른다」 -->

-

## 관련 문서

- 시스템 구조: [system-architecture.md](system-architecture.md)
- 규칙의 결정 근거(ADR): [../decisions/](../decisions/)

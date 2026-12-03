# 스택 팩: java-spring

## 1. 적용 범위

Java 17 이상, Spring Boot 3, Spring Framework 6, Spring Data JPA(Hibernate), Gradle 또는 Maven. Kotlin 으로 작성한 Spring 은 이 묶음에 Kotlin 고유 점검을 추가한 프로젝트 묶음을 작성한다(스택 팩 스킬의 「다른 스택의 출발점」).

## 2. 기계 검사

리뷰어는 아래 검사가 이미 통과했다고 보고 같은 내용을 지적하지 않는다.

| 검사 | 도구 | 설정 |
|---|---|---|
| 모듈 경계 | ArchUnit 시험. 카탈로그에서 생성한다 | `node .claude/scripts/factory/catalog.js rules archunit --out src/test/java/<기준 패키지 경로>/ModuleBoundaryTest.java`. 카탈로그 수정 시 재생성한다. CI 의 catalog job 이 생성물과 카탈로그의 일치 여부를 검사한다 |
| 모듈 경계(대안) | Spring Modulith `ApplicationModules.of(App.class).verify()` | 모듈 패키지의 `package-info.java` 에 `@ApplicationModule(allowedDependencies = …)` 를 `catalog.js deps` 의 값으로 기록한다. ArchUnit 과 둘 중 하나만 쓴다 |
| 계약 호환 | oasdiff | CI 의 contracts job(`review-checks.js contracts`) |
| 보안 정적 분석 | Semgrep(CI sast job), SpotBugs + FindSecBugs | 아래 Gradle 설정 |
| 시험 약화, 새 의존성 | review-checks.js | CI 의 review-checks job, `/task-close` |
| N+1 | 쿼리 수 단언 시험(Hibernate statistics 나 datasource-proxy) | 목록 조회 API 의 통합 시험에서 쿼리 수 상한을 단언한다 |
| 의존성 잠금 | Gradle dependency locking | OSV-Scanner 가 잠금 파일을 읽는다 |

Gradle 설정 예(버전은 설정할 때 각 프로젝트의 최신 안정판을 확인해 고정한다).

```kotlin
plugins {
    id("com.github.spotbugs") version "<확인한 버전>"
}

dependencies {
    testImplementation("com.tngtech.archunit:archunit-junit5:<확인한 버전>")
    spotbugsPlugins("com.h3xstream.findsecbugs:findsecbugs-plugin:<확인한 버전>")
}

dependencyLocking {
    lockAllConfigurations()   // ./gradlew dependencies --write-locks 로 gradle.lockfile 을 만들어 커밋한다
}

spotbugs {
    ignoreFailures.set(false)
}
```

`application.yml` 기본값:

```yaml
spring:
  jpa:
    open-in-view: false   # 지연 로딩이 컨트롤러와 직렬화 단계에서 일어나는 것을 숨기지 않는다
```

## 3. 리뷰 점검표

### 트랜잭션

- 같은 클래스 안의 다른 메서드가 `@Transactional` 메서드를 호출하면 프록시를 거치지 않아 트랜잭션이 적용되지 않는다(자기 호출)
- 검사 예외(checked exception)는 기본으로 롤백하지 않고 커밋한다. 롤백해야 하면 `rollbackFor` 를 쓰거나 Spring 6.2 이상이면 전역 설정(`@EnableTransactionManagement(rollbackOn = ALL_EXCEPTIONS)`)을 쓴다
- 트랜잭션 안에서 외부 HTTP 호출이나 오래 걸리는 처리를 하지 않는다. 이벤트 발행은 커밋 뒤(`@TransactionalEventListener(phase = AFTER_COMMIT)`)에 처리한다
- 조회 전용 서비스 메서드는 `readOnly = true`. `REQUIRES_NEW` 를 남용하지 않는다
- 트랜잭션은 서비스 계층에 둔다. 컨트롤러와 저장소에 두지 않는다

### JPA

- 연관 컬렉션을 반복문에서 읽으면 N+1 이다. fetch join, `@EntityGraph`, batch size 가운데 하나로 해결한다
- 컨트롤러 응답과 요청에 엔티티를 쓰지 않고 DTO(record)를 쓴다. 양방향 연관의 직렬화 순환, 내부 필드 노출, 요청 값이 엔티티에 그대로 들어가는 것(대량 할당)을 방지한다
- 엔티티의 equals/hashCode 를 모든 필드로 만들지 않는다(지연 로딩과 영속성 상태 문제)

### 검증과 예외

- 요청 DTO 에 Bean Validation 제약을 두고 컨트롤러에서 `@Valid` 로 검증한다. 서비스 계층은 업무 불변식을 검사한다
- `@RestControllerAdvice` 로 예외를 계약 파일의 오류 응답 형식(RFC 9457 ProblemDetail 등)에 맞춘다. 스택 추적과 내부 메시지를 응답에 넣지 않는다
- 예외를 잡고 아무것도 하지 않는 곳이 없다

### 설정과 비밀값

- 비밀값은 `application-*.yml` 에 쓰지 않고 환경 변수로 받는다(`${DB_PASSWORD}`). 필요한 키는 `deploy/env.example` 에 이름만 둔다
- Actuator 는 헬스 체크(와 `commit` 필드) 밖의 엔드포인트를 공개하지 않는다
- 로그에 개인정보와 토큰을 기록하지 않는다

### 에이전트가 자주 틀리는 것

- `javax.*` 대신 `jakarta.*`(Spring Boot 3). Spring Boot 2 시절 설정 키와 `WebSecurityConfigurerAdapter` 같은 없어진 API
- 존재하지 않는 Spring 속성이나 메서드. 버전 문서에서 확인한다

## 4. 설계 대조

| 설계 결정 | 코드상 확인 위치 |
|---|---|
| 모듈 카탈로그의 모듈과 `code` | 모듈마다 패키지 하나. 다른 모듈의 internal 패키지를 import 하지 않는다(ArchUnit 이 차단한다) |
| 계약 파일의 오퍼레이션 | 컨트롤러의 경로, 메서드, 요청과 응답 필드, 오류 코드가 계약과 같다. `operationId` 와 핸들러 메서드 이름이 대응한다 |
| 계약 파일의 이벤트 | 발행하는 이벤트 클래스의 필드가 AsyncAPI 스키마와 같다. 구독은 카탈로그 `receives` 와 같다 |
| 데이터 소유 | 모듈은 자기 애그리거트의 테이블만 쓴다. 다른 모듈 테이블로 가는 외래 키와 조인이 없다 |
| 정책(권한, 상태 규칙) | 권한 확인이 서비스 진입점(또는 메서드 보안)에 있다. 상태 전이는 엔티티 메서드 하나로 모인다 |
| 인프라(환경 변수, 헬스 체크) | 새 환경 변수가 `security.md` 8.1 환경 변수와 비밀값과 `deploy/env.example` 에 있다. 헬스 체크가 `commit` 필드를 낸다 |

## 5. 공식 문서

| 주제 | 문서 | 확인 |
|---|---|---|
| 선언적 트랜잭션(자기 호출, 롤백 규칙) | https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html | 2026-11 |
| Spring Modulith 검증 | https://docs.spring.io/spring-modulith/reference/verification.html | 2026-11 |
| ArchUnit | https://www.archunit.org/userguide/html/000_Index.html | — |
| 검증(Bean Validation) | https://docs.spring.io/spring-framework/reference/core/validation/beanvalidation.html | — |
| 오류 응답(ProblemDetail) | https://docs.spring.io/spring-framework/reference/web/webmvc/mvc-ann-rest-exceptions.html | — |

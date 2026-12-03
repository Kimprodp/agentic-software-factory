---
description: 슬라이스 마감 — P3-8 슬라이스 통합(품질 게이트와 인수 기준 장부), P3-9 슬라이스 완료 판정, P3-10 슬라이스 마무리, PR
argument-hint: [옵션 — 예: "--strict", "--skip-qa"]
---

# /slice-close — 슬라이스 마감

당신(메인 AI)은 슬라이스 하나를 마감한다. 슬라이스 전체를 한 번에 검사하고(P3-8 슬라이스 통합), merge 여부를 판정하고(P3-9 슬라이스 완료 판정), 문서와 기록을 구현에 맞춘 뒤(P3-10 슬라이스 마무리) PR 을 생성한다. merge 는 사람이 한다.

```
P3-8  슬라이스 통합         인수 테스트 전체, 회귀(단위, 통합, 이미 통과하던 시나리오 E2E), 정적 검사와 모듈 경계 검사, 보안 검사(비밀값, 의존성 취약점, 워크플로), QA, 리뷰, 인수 기준 장부(인프라 슬라이스는 완료 상태)
P3-9  슬라이스 완료 판정(수준별)  merge 진행 / 수정 후 재시도 / 설계로
P3-10 슬라이스 마무리        기능 명세와 구현 대조, milestones, tasks, status 갱신, 작업 기록. merge 전에 슬라이스 브랜치에서 수행
그다음                     PR. merge 는 사람이 수행(A0, A1)
```

마무리를 merge 전에 수행하는 이유: 진행 문서(`docs/progress/`)와 기능 명세를 수정한 커밋이 슬라이스 PR 에 함께 포함되어야 merge 시점에 main 의 문서와 코드가 일치한다. merge 후에 따로 수정하면 base 에 직접 커밋하게 된다.

다른 커맨드와의 관계:
- `/task-close` 는 작업 하나를 닫고, 이 커맨드는 슬라이스 전체를 닫는다
- 내부에서 리뷰 관점(`@design-conformance-reviewer`, `@code-reviewer`, `@ai-code-reviewer`, 위협이 있으면 `@security-reviewer`)과 검증(`@review-verifier`), `@qa` 를 호출한다. 화면이 있으면 `/design-review` 를 제안한다
- 릴리스의 버전과 CHANGELOG 는 이 커맨드가 다루지 않는다. 배포 프로세스의 `/deploy-prepare` 가 다룬다

---

## 커맨드 규칙

> 말투, 승인 절차, 커밋과 푸시 규칙 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. base 브랜치 실행 금지: base 에 있으면 즉시 중단한다. merge 후 다음 작업은 `/project-status` 가 안내한다.
2. 단계별 실행 주체: 검사는 자동, 커밋과 푸시와 PR 은 승인 후, merge 는 사람이 한다. 자율 수준 A0, A1 에서는 사람이 merge 한다. A2 에서는 승인을 묻지 않고, P3-9 슬라이스 완료 판정이 "merge 진행" 이면 에이전트가 merge 한다(4.3).
3. 인수 기준 장부 완결: 인수 기준 장부가 모두 닫히지 않으면 merge 하지 않는다. 열린 기준이 있는 상태로 완료하려면 사람이 "열린 채 완료" 로 결정하고 이유를 기록한다.
4. merge 충돌 자동 해결 금지: 사용자가 해결한 뒤 다시 실행한다.
5. 통합 실패 상한: 통합 실패는 `limits.slice_integration`(기본 2회)까지 허용한다. 같은 슬라이스에서 판정이 "수정 후 재시도" 로 상한만큼 나왔으면, 그다음 실패에서는 수정하지 않고 중단해 사람이 결정한다. 횟수는 작업 기록의 판정 줄로 센다.
6. 스키마 변경 확인: 스키마 변경은 확인 없이 통과시키지 않는다. 되돌리는 방법이 없으면 차단한다.
7. 슬라이스 PR 안의 진행 문서 수정: 진행 문서는 슬라이스 PR 안에서 수정한다. 이 커맨드는 base 에 직접 커밋하지 않는다. 병렬 실행이면 공용 진행 문서(`milestones.md`, `tasks.md`, `status.md`)를 수정하지 않고 `.draft/slices/<슬라이스>/progress-update.md` 에 기록한다(`/slice-start` 규칙 8).
8. 재실행 안전성: 검사는 다시 실행하고 이미 끝난 행동은 건너뛴다.

전제 조건은 `.git` 존재다. GitHub PR 은 `gh` 가 있으면 자동으로 생성하고 없으면 URL 을 안내한다.

---

## Phase 0: 선행 확인

### 0.1 대상 확인

```bash
git branch --show-current
```

base 는 기본적으로 `main` 이고 없으면 `master` 다. 프로젝트가 다른 base 를 쓰면 `git symbolic-ref refs/remotes/origin/HEAD` 로 감지한다. 현재 base 에 있으면 즉시 중단한다.

자율 수준은 `.claude/rules/autonomy-levels.md` 의 "수준 결정 순서" 절에 따라 정한다.

| 브랜치 | 대상 |
|---|---|
| `feat/<슬라이스>`(인프라 슬라이스는 `infra/<슬라이스>`) | 해당 슬라이스. `docs/progress/milestones.md` 의 슬라이스 행에서 종류를 확인한다. 기능 슬라이스면 속한 기능과 연결한 인수 기준, 인프라 슬라이스면 완료 상태(`.draft/slices/<슬라이스>/infra.md`)를 확인 |
| 그 밖의 브랜치(예: `fix/<이름>`) | 슬라이스 밖의 변경(동작이 바뀌지 않는 수정). 인수 기준 장부와 슬라이스 행 갱신을 건너뛰고 나머지 검사와 PR 만 수행 |

슬라이스 브랜치 없이 작업해 브랜치 이름으로 슬라이스를 식별할 수 없으면 `milestones.md` 에서 상태가 진행인 슬라이스를 찾는다. 둘 이상이면 대상 슬라이스를 묻는다.

### 0.2 원격과 작업 트리

```bash
git remote -v
git status --short
```

- 원격이 없으면 푸시와 PR 단계를 건너뛴다고 알린다
- 커밋하지 않은 변경이 있으면 포함 여부를 묻는다. A2 에서는 이 슬라이스 범위의 변경이면 커밋하고, 범위 밖 변경이 섞였으면 중단한다
- 충돌 상태면 중단한다

### 0.3 남은 작업

`docs/progress/tasks.md` 에서 이 슬라이스의 `- [ ]` 남은 작업을 찾는다. 남은 작업이 있으면 처리 방식을 선택한다.
- 완료 후 진행: `/task-start` 로 이동
- 이월: 남은 작업은 tasks.md 에 두고 이 슬라이스에서 제외한다. 연결한 인수 기준이 해당 작업에 의존하면 장부에 "열림" 으로 유지된다. 이월하는 작업이 화면, 배포, 시나리오 E2E 실행 환경처럼 마일스톤 완료 조건이 의존하는 작업이면, 이 때문에 마일스톤 완료 판정에서 통과하지 못할 기준과 시나리오를 함께 제시하고 확인받는다

### 0.4 base 반영

```bash
git fetch origin <base>              # 원격이 있을 때
git merge --no-edit origin/<base>    # 원격이 없으면 git merge --no-edit <base>
```

충돌이 발생하면 충돌 파일을 제시하고 "해결 후 다시 실행" 을 안내한 뒤 중단한다.

`.draft/slices/<슬라이스>/work-record.md` 가 없으면 `.claude/templates/work-record-template.md` 로 생성한다. 있으면 이어서 작성한다.

---

## Phase 1: P3-8 슬라이스 통합

### 1.1 테스트 — 로컬 실행

슬라이스 통합의 테스트는 로컬에서 실행한다. CI(`ci.yml`)는 PR 과 base push 에서만 돌고 슬라이스 브랜치의 push 로는 시작되지 않으므로, 여기서는 CI 결과를 기다리지 않는다. CI 결과는 Phase 4 에서 PR 을 만든 뒤 확인하고, 통과해야 merge 한다.

로컬 러너를 감지해 실행한다.

| 감지 파일 | 명령 |
|---|---|
| `package.json` + `"test"` 스크립트 | `npm test` |
| `pom.xml` | `mvn test` |
| `build.gradle` / `build.gradle.kts` | `gradle test` |
| `pyproject.toml` | `pytest` |

테스트 전략(`docs/engineering/testing-strategy.md`)에 실행 명령이 있으면 그 명령을 우선한다.

서비스 목록(`docs/engineering/services.yaml`)이 있으면 실행 범위를 `node .claude/scripts/factory/services.js changed --base <base 브랜치>` 가 출력한 서비스(바뀐 서비스와 그 서비스에 의존하는 서비스)로 한정하고, 서비스 폴더마다 실행한다. CI 도 같은 기준으로 실행된다(`ci-services.yml`). 계약 파일의 하위 호환 검사는 PR 의 CI 가 하므로 Phase 4 에서 결과를 확인한다.

실행 범위는 이 슬라이스의 인수 테스트 전체와 전체 단위 테스트, 통합 테스트(회귀)다. 실패하면 이 브랜치가 원인인지 base 에서도 이미 실패하던 것인지 구분한다.

시나리오 E2E(`tests/e2e/*.feature`)는 회귀만 본다. 마일스톤 착수에서 쓴 시나리오는 마일스톤의 슬라이스가 모두 끝나야 통과하므로, 아직 통과한 적 없는 시나리오는 실패해도 차단하지 않는다. base 에서 통과하던 시나리오가 이 브랜치에서 실패하면 이 슬라이스가 유발한 회귀이므로 차단한다. 시나리오 전체의 통과는 마일스톤 마감의 P3-12 스테이징 검증에서 판정한다. 시나리오 E2E 를 실행할 환경(서버, 브라우저)이 없으면 「확인 못 함」으로 기록한다.

### 1.2 정적 검사와 모듈 경계 검사

`docs/engineering/conventions.md` 6절(강제 수단)의 검사를 모두 실행한다: 포매터, 린터, 타입 검사, 모듈 경계와 의존 방향 검사, 피트니스 함수. 설정이 아직 없으면 그 사실을 기록하고 다음 검사로 진행한다.

모듈 카탈로그가 있으면 `node .claude/scripts/factory/catalog.js check` 와 `node .claude/scripts/factory/catalog.js rules verify` 를 실행한다. `rules verify` 가 불일치를 내면 카탈로그를 수정한 뒤 경계 규칙 파일(ArchUnit 시험, dependency-cruiser 설정)을 다시 생성하지 않은 것이다. 생성 명령은 그 파일 첫 줄에 있다. 경계 규칙 파일이 아직 없고 스택 팩이 경계 시험을 정했으면(`.claude/skills/stack-packs/<ID>/pack.md` 2절) 그 사실을 기록한다.

### 1.3 보안 검사

CI 의 보안 검사(`ci.yml` 의 `security`)와 같은 검사다. 다른 검사와 달리 설정이나 도구가 없으면 건너뛰지 않고 실패로 판정한다.

| 검사 | 도구 | 차단 |
|---|---|---|
| 비밀값 | gitleaks(`<base>..HEAD` 의 커밋) | 검출되면 차단. 비밀값이 아니면 `.gitleaksignore` 에 지문과 이유 |
| 의존성 취약점 | OSV-Scanner(잠금 파일) | 알려진 취약점이 있으면 차단. 받아들이기로 한 것은 `osv-scanner.toml` 에 이유와 기한. 잠금 파일이 없으면 차단 |
| 워크플로 | actionlint, zizmor(`.github/workflows/`) | 문제가 있으면 차단. 의도한 예외는 그 줄에 `# zizmor: ignore[<검사>] 이유` |
| 정적 분석 | Semgrep(`ci.yml` 의 `sast` 와 같은 이미지와 규칙, 기준 커밋은 base) | 저장소 변수 `SAST_BLOCK` 이 true 면 이 슬라이스가 새로 들인 ERROR 등급 지적에서 차단. 아니면 기록. 결과(SARIF)는 1.4 의 보안 감사가 읽는다. 오탐은 그 줄에 `nosemgrep: <규칙 ID>` 와 이유 |

정적 분석은 Docker 가 있으면 `docker run --rm -v "$PWD:/src" -w /src $(node .claude/scripts/factory/security-tools.js semgrep-image) semgrep scan --config p/default --baseline-commit <base> --metrics=off --sarif --output=.draft/slices/<슬라이스>/semgrep.sarif` 로 실행한다(규칙은 저장소 변수 `SAST_CONFIG` 와 같게).
노트북에 도구가 있으면 여기서 실행한다. 도구가 없으면 「노트북 실행 안 함, PR 의 CI 보안 검사로 판정」을 기록하고, 4.3 에서 CI 의 `security` 검사가 통과해야 merge 한다.

### 1.3b 리뷰 전 검사

에이전트가 쓴 코드에서 기계로 판정할 수 있는 실수를 슬라이스 전체(`<base>..HEAD`)에서 찾는다. CI 의 `review-checks` 와 같은 검사다.

```bash
node .claude/scripts/factory/review-checks.js all --base <base> --head HEAD --out .draft/slices/<슬라이스>/review-checks.json
```

- 차단: 시험 파일 삭제, 새 건너뛰기·단독 실행 표시, 레지스트리에 없거나 확인하지 못한 새 의존성. 작업 마감에서 사람이 허용한 건너뛰기는 그 줄의 `review-checks: allow-skip <이유>` 로 보고로 낮아져 있다
- 보고: 단언 수와 시험 수 감소, 중복 코드, 새 의존성 목록. 결과 파일을 1.4 의 리뷰에 전달한다
- 계약 하위 호환(`review-checks.js contracts`)은 oasdiff 가 노트북에 있으면 여기서 돌리고, 없으면 PR 의 CI `contracts` 검사로 판정한다(4.3)

### 1.4 리뷰

관점을 나눠 나란히 리뷰하고, 별도 맥락의 검증자가 지적을 확인해 합친다. 관점을 나누면 더 많이 찾지만 오탐도 늘어나므로 검증 없이 쓰지 않는다. 작업마다 이미 받은 리뷰(`/task-close` 의 명세 준수와 코드 품질)는 반복하지 않는다. 슬라이스 단위에서만 보이는 것(작업 사이의 일관성, 설계 결정 준수, 에이전트 코드 특유의 실수, 보안)을 본다.

#### 리뷰 묶음

메인 AI 가 리뷰 묶음 폴더 `.draft/slices/<슬라이스>/review/integration/` 를 만든다. 리뷰 에이전트는 읽기만 하므로(Read, Grep, Glob) 필요한 것을 파일로 준다.

| 파일 | 생성 방법 |
|---|---|
| `files.txt` | `git diff --name-status <base>...HEAD` |
| `diff.patch` | `git diff <base>...HEAD` |
| `review-checks.json` | 1.3b 의 결과 |
| `checks.txt` | 1.1 시험, 1.2 정적 검사와 경계 검사(`catalog.js check`, `rules verify`), 1.3 보안 검사의 결과 요약. 실패한 것은 이름과 메시지 |
| `sast.sarif` | 1.3 의 정적 분석 결과(있을 때) |
| `context.md` | 슬라이스 이름과 기능 ID, 목표 성숙도(`roadmap.md` 의 이번 릴리스), 스택 팩 ID(`.factory/config.yaml` 의 `stack.packs`), tech-spec 경로, 관련 위협 ID |

구현 리포트와 구현 대화는 넣지 않는다.

#### 관점별 리뷰(나란히)

| 관점 | 에이전트 | 호출 조건 | 결과 파일 |
|---|---|---|---|
| 설계 준수 | `@design-conformance-reviewer` | 늘 | `review-design.md` |
| 코드 품질(슬라이스 범위) | `@code-reviewer` | 늘 | `review-code.md` |
| 에이전트 코드 | `@ai-code-reviewer` | 늘 | `review-ai-code.md` |
| 보안 | `@security-reviewer`(슬라이스 모드) | 아래 조건 가운데 하나 | `review-security.md` |

`@security-reviewer` 는 슬라이스의 위협으로 판단해 호출한다. 키워드는 보조 신호다.
- 기능 명세(`spec.md`)에 「보안」 절이 있다. P3-5 에서 슬라이스가 흐름도를 바꿔(새 신뢰 경계, 새 데이터 등급, 새 외부 연동, 새 권한, LLM 이나 도구 호출) 위협을 도출했다
- tech-spec 이나 작업이 보안 설계서(`security.md`)의 위협 ID 나 보안 결정을 가리킨다
- 정적 분석(1.3)이 이 슬라이스에서 새 지적을 냈다
- diff 가 인증, 인가, 세션, 비밀값, 결제, 파일 업로드, 외부 호출, 직렬화의 코드를 바꿨다(`auth`, `login`, `payment`, `token`, `oauth`, `api_key`, `password` 는 보조 신호)

노트북에서 정적 분석을 못 돌렸으면 4.3 에서 PR 의 CI 결과(`gh run download <실행 번호> -n sast`)를 받아 `sast.sarif` 로 두고 `@security-reviewer` 의 판정을 받은 뒤 merge 한다. `.factory/security-audit.json` 의 마지막 감사가 30일을 넘었으면 경고한다.

메인 AI 는 해당하는 관점의 에이전트를 한 응답에서 함께 호출하고(백그라운드 아님) 모두 끝나기를 기다린다. 에이전트마다 리뷰 묶음 폴더 경로와 모드(코드 품질은 범위 「슬라이스」, 보안은 슬라이스 모드)만 주고, 반환된 리포트를 표의 결과 파일로 저장한다.

#### 검증

`@review-verifier` 를 호출한다. 리뷰 묶음 폴더와 결과 파일들을 전달한다. 검증자는 지적마다 근거를 직접 열어 확인하고, 오탐을 기각하고, 같은 원인을 병합하고, 심각도를 공통 기준(`.claude/templates/review-findings.md`)으로 재산정한다. 결과는 `review-verified.md` 로 저장한다. P3-9 의 판정은 이 최종 지적으로 한다. 기각된 지적은 작업 기록의 리뷰 지적 표에 해결 칸 `기각` 으로 기록한다.

### 1.5 사용자 관점 QA

`--skip-qa` 가 아니면 `@qa` 를 호출한다. 슬라이스 행, `spec.md`, `screens.md`(있으면), 서버 주소를 전달한다. 코드는 전달하지 않는다. 화면이 있으면 브라우저 방식, 없으면 API 방식으로 진행한다.

- 서버가 실행 중이 아니면 실행할지 묻는다(A2 에서는 서버 실행 명령이 `run.allow` 에 있으면 실행하고, 없으면 확인 불가로 둔다). 서버를 실행하지 않으면 `@qa` 는 확인 불가로 반환하고, 장부의 해당 기준 근거에 "QA 확인 불가" 를 기록한다
- QA 실패는 테스트 실패와 같이 차단한다

diff 에 화면 영역(`.tsx`, `.jsx`, `.vue`, `.svelte`, `.dart`, CSS) 변경이 있으면 `/design-review`(시각 품질)를 제안한다. 승인하면 커맨드 파일을 Read 로 로드해 실행하고 복귀한다.

### 1.5b 화면 출하 조건 — 화면 포함 슬라이스

`screens.md` 에 이 슬라이스의 화면이 있거나 diff 에 화면 영역 변경이 있으면 다음을 확인한다. 서버 실행 방식은 1.5 와 같다.

- 접근성 자동 검사: 이 슬라이스가 생성하거나 변경한 화면의 주소(`screens.md` 의 경로)마다 `node .claude/scripts/qa/a11y.js <주소> ...` 를 실행한다. 검사 규칙은 axe-core 의 WCAG 2 A, AA 규칙이다. 영향도 critical, serious 위반은 차단하고, moderate, minor 는 기록한다. 서버가 실행 중이 아니어서 검사하지 못했으면 "확인 못 함" 으로 기록한다
- 상태별 표시: `screens.md` 의 상태별 표시(로딩 중, 데이터 없음, 오류, 권한 없음 등)마다 `@qa` 결과에 확인 근거가 있는지 확인한다. 근거가 없는 상태는 "확인 못 함" 으로 기록한다

"확인 못 함" 이 완료 판정에 영향을 주면 A2 에서는 중단한다(`autonomy-levels.md` 예외 10).

### 1.6 새 의존성과 아키텍처 변경

diff 에서 다음 변경이 보이면 관련 ADR 이 있는지 `docs/decisions/` 에서 찾는다. 없으면 `/decision` 을 권한다. `--strict` 면 차단한다.
- 의존성 파일(`package.json`, `pom.xml`, `build.gradle*`, `pyproject.toml`)의 의존성 추가
- `Dockerfile`, `docker-compose.yml` 신규 추가나 큰 변경
- 아키텍처 수준 디렉토리 신규 추가(`events/`, `workers/`, `queue/`, `sagas/`)

### 1.7 스키마 변경

마이그레이션 파일 추가, 엔티티의 컬럼 추가, 삭제, 타입 변경, 스키마 파일 변경이 보이면 확인한다.

```
스키마 변경이 감지되었습니다.

  <변경 내용 요약>

  1. docs/engineering/data-architecture.md 가 이 변경을 반영하고 있습니까?
  2. 이전 버전 앱이 새 스키마에서도 동작합니까? (배포 중이나 롤백 후)
  3. 기존 데이터는 어떻게 처리됩니까?
  4. 문제가 생기면 어떤 수단으로 복구합니까?
```

차단 조건:
- 이미 적용된 마이그레이션 파일 수정 → 새 파일로 바꾸도록 안내
- 컬럼 삭제, 이름 변경, 타입 변경을 한 번에 완료 → 확장, 이전, 축소 순서(expand-contract)로 나누도록 안내. `infrastructure.md` 의 배포 전략이 재생성이고 사용자가 다운타임을 감수하면 경고로 낮춘다
- 축소가 따르는 확장인데 스키마 변경 기록(`docs/engineering/schema-changes.md`)에 행이 없음 → 행 추가(상태 축소 대기). 축소 파일인데 기록의 해당 행에 축소 파일이 없음 → 축소 파일 기재(상태 축소 예정). 기록에 없는 축소는 운영 배포의 P4-7 에서 중단된다
- 축소 파일의 확장 파일이 아직 운영에 출시되지 않음(`git tag --list` 의 최신 운영 태그에 확장 파일이 없음) → 축소를 다음 릴리스로 미루도록 안내. 같은 릴리스에 확장과 축소가 함께 나가면 배포 중 이전 버전이 삭제된 구조를 참조한다
- 파괴적 변경인데 복구 수단 미확인
- `data-architecture.md` 미갱신 → 경고. `--strict` 면 차단

### 1.8 성능 회귀 (선택)

`.claude/state/perf-baseline.json` 이 있고 조회 경로나 API 핸들러가 변경되었으면 `/perf` 재측정을 제안한다.

### 1.9 범위와 명세

- 범위 초과 변경: 연결한 인수 기준과 `.draft/slices/<슬라이스>/tech-spec.md` 의 범위 밖 변경이 있으면 의도한 변경인지 한 번 확인한다
- 기능 명세 갱신: 사용자에게 보이는 동작이 바뀌었는데 `docs/product/features/<기능>/spec.md` 나 `screens.md` 가 그대로면 경고한다. 동작이 바뀌지 않는 작업이면 경고하지 않는다
- 정리 주기: `.claude/state/cleanup.json` 의 `last_cleanup.date`(마지막 정리 날짜)가 없거나 `.claude/settings.json` 의 `reminders.cleanup_interval_days`(기본 45일)를 넘었으면 `/cleanup` 을 권한다. 차단하지 않는다

### 1.10 인수 기준 장부

연결한 인수 기준마다 상태와 근거를 기록한다.

| 인수 기준 | 상태 | 근거 |
|---|---|---|
| AC-012-01 | 닫힘 | `BookmarkAcceptanceTest.ac_012_01` 통과 |
| AC-012-02 | 열림 | 테스트 실패: <요약> |

- 닫힘: 인수 테스트 통과
- 열림: 아직 통과하지 않음
- 열린 채 완료: 사람이 이유를 인지하고 완료하기로 결정함. 이유와 후속 작업을 기록한다

인프라 슬라이스는 인수 기준 대신 완료 상태 하나를 장부의 행으로 둔다. `infra.md` 의 확인 방법을 실행해 참이면 닫힘, 거짓이면 열림이다. 근거 칸에 실행한 확인과 결과를 기록한다. 확인 방법을 실행할 수 없으면(스테이징 미구성 등) 「확인 못 함」이고, A2 에서는 중단한다.
확인 시점이 merge 뒤나 출시 뒤인 완료 상태는 이 장부에서 판정하지 않고 「merge 뒤 확인」 또는 「출시 뒤 확인」으로 표시한다. 열림으로 세지 않으므로 「열린 채 완료」 결정이 필요하지 않다. 이 항목은 merge 뒤 다음 커맨드(`/slice-start` 0.0.1, `/milestone-close` Phase 0)와 출시 마감(`/deploy-close`)이 확인한다.

---

## Phase 2: P3-9 슬라이스 완료 판정 (수준별)

자율 수준 A0, A1 에서는 사람이 판정한다. 검사 결과와 장부를 한 화면으로 제시한다. A1 이면 사람이 결정한 뒤 섀도 기록을 작성한다(`autonomy-levels.md` 의 섀도 기록). 기록에는 장부의 열림과 「확인 못 함」 수를 `--open`, 최종 차단 지적 수를 `--blocking` 으로 전달한다. 「merge 뒤 확인」, 「출시 뒤 확인」 항목은 `--open` 에 포함하지 않는다. 판정 주체의 판정은 아래 A2 기준으로 정한다. A2 에서는 차단 조건이 없고 장부가 모두 닫혔으면 "merge 진행" 으로 판정하고, 그렇지 않으면 원인 작업이 분명할 때 "수정 후 재시도"(상한 이내), 그 밖에는 중단한다.

```
P3-9 슬라이스 완료 판정 — <슬라이스>

  테스트: ✅ / ❌ <요약>
  정적 검사, 경계 검사: ✅ / ❌
  보안 검사: ✅ / ❌ (비밀값, 의존성 취약점, 워크플로, 정적 분석. 노트북에서 못 돌렸으면 「CI 로 판정」)
  리뷰 전 검사: 차단 <n>, 보고 <n>
  리뷰(검증 뒤): 차단 <n>, 권고 <n>, 참고 <n> (기각 <n>) — 설계 준수, 코드 품질, 에이전트 코드, 보안(해당 시)
  QA: 통과 / 실패 / 확인 불가 / 생략(--skip-qa)
  화면 출하 조건: 접근성 차단 위반 <n>, 상태별 표시 확인 <n>/<N> / 해당 없음
  인수 기준 장부: 닫힘 <n>/<N>
  이전 판정: 수정 후 재시도 <k>회

  - merge 진행 → 마무리(P3-10) 후 PR 을 생성하고 merge 를 요청합니다
  - 수정 후 재시도 → <실패 원인 작업>으로 이동. /task-start 로 수정한 뒤 /slice-close 를 다시 실행
  - 설계로 → 작업 분해나 설계가 틀렸으면 /slice-plan, 아키텍처를 변경해야 하면 /design-start
```

- 차단 조건(리뷰 전 검사의 차단, 검증된 리뷰의 차단 지적 — 보안 관점의 차단 포함, 차단 대상 스키마 변경, 실패한 테스트, QA 실패, 접근성 차단 위반, 열린 인수 기준)이 있으면 "merge 진행" 을 제시하지 않는다. A2 에서는 확신도가 낮은 차단 지적을 권고로 낮춘다
- QA 가 확인 불가이거나 생략이면 차단하지 않지만, 판정하는 사람이 그 사실을 보고 결정한다
- 이전 "수정 후 재시도" 가 이미 상한에 도달했으면(규칙 5) "수정 후 재시도" 를 제시하지 않고 중단한다. 사람이 원인과 다음 행동(설계로, 범위 축소, 한 번 더 시도)을 결정하고, 그 결정을 작업 기록에 기록한다
- 판정과 이유를 작업 기록에 `판정: <날짜> <merge 진행 / 수정 후 재시도 / 설계로 / 멈춤> — <이유>` 한 줄로 기록한다

판정이 「merge 진행」이 아니면 다음을 기록하고 종료한다. Phase 3, 4 는 수행하지 않는다.

| 판정 | 작업 목록 | 진행 상태 |
|---|---|---|
| 수정 후 재시도 | `tasks.md` 의 이 슬라이스 절에 고칠 작업을 `- [ ] 수정: <원인과 고칠 곳>` 으로 추가한다. 원인 작업이 이미 있으면 그 항목을 `[ ]` 로 다시 연다 | `node .claude/scripts/factory/state.js set --step P3-9 --next /task-start --status ready` |
| 설계로(작업 분해나 슬라이스 설계) | 남은 작업을 그대로 둔다 | `node .claude/scripts/factory/state.js set --step P3-9 --next "/slice-plan <슬라이스>" --status ready` |
| 설계로(아키텍처 변경) | 남은 작업을 그대로 둔다 | `node .claude/scripts/factory/state.js stop --step P3-9 --next /design-start --reason "아키텍처 변경 필요: <이유>"`. 설계가 끝나면 바뀐 설계가 이 슬라이스에만 영향을 주면 `/slice-plan <슬라이스>` 로, 다른 슬라이스에도 영향을 주면 `/milestone-start` 로 슬라이스 계획을 다시 나눈다 |
| 멈춤 | — | `node .claude/scripts/factory/state.js stop --step P3-9 --next "/slice-close" --reason "<사람이 정할 것>"` |

---

## Phase 3: P3-10 슬라이스 마무리 — merge 전 슬라이스 브랜치에서 수행

판정이 "merge 진행" 일 때만 수행한다. 슬라이스 밖의 변경이면 3.1 과 3.5 만 수행한다.

### 3.1 기능 명세 대조

`docs/product/features/<기능>/spec.md` 와 `screens.md` 가 구현과 일치하는지 확인한다.
- 이번 슬라이스의 동작 규칙과 예외 처리가 실제 코드와 같은가
- 구현하지 않은 규칙이 명세에 기재되어 있지 않은가
- 화면의 상태별 표시가 실제 화면과 같은가

어긋나면 명세를 수정한다.

### 3.2 민감 영역 기록

슬라이스 이름이나 `spec.md` 에 `.claude/settings.json` 의 `reminders.security_sensitive_keywords` 가 있으면 `.factory/security-audit.json` 의 `sensitive_changes_since_last_audit` 에 `{ "date", "slice", "feature", "milestone" }` 로 기록한다. 이미 기록되어 있으면 건너뛴다.

### 3.3 진행 문서 갱신

이 슬라이스의 줄만 수정한다. 다른 슬라이스의 줄은 수정하지 않는다. 병렬 실행이면 아래 1~3 을 파일에 수정하지 않고, 수정할 내용(슬라이스 상태, 완료율 계산에 쓸 닫힌 인수 기준, tasks.md 의 완료 슬라이스 절, status.md 에 더할 구현 현황)을 `.draft/slices/<슬라이스>/progress-update.md` 에 기록한다. 원래 폴더의 다음 `/slice-start` 나 `/milestone-close` 가 한 번에 반영한다.

1. `docs/progress/milestones.md` — 이 슬라이스 상태를 완료로 변경하고 현재 절의 완료율 갱신. 이 내용은 PR 이 merge 되는 시점에 사실이 된다. merge 하지 않기로 하면 PR 과 함께 폐기된다
2. `docs/progress/tasks.md` — 마일스톤 인덱스의 이 슬라이스 줄을 (완료)로 변경하고, 슬라이스 하위 절을 "완료 슬라이스" 로 압축해 이동한다. 원본 항목을 그대로 이동하지 않는다

```markdown
### 슬라이스: <X> (완료: YYYY-MM-DD)

> 기능: [`features/<기능>/spec.md`](../product/features/<기능>/spec.md)
> ADR: `docs/decisions/` 의 `[feature: <기능 ID>]` 태그

<한 줄 요약 — 무엇을 만들었고 결과가 무엇인지. 성과와 미달 모두>

#### 단계
1. <단계명> — <짧은 설명> (`커밋해시`)

#### 코멘트
- 미진행 후속: <항목> — <어디로 넘겼는지>
```

   squash merge 를 쓰는 저장소면 커밋 해시가 main 에 남지 않으므로 단계마다 해시 대신 PR 번호를 기록한다(4.2 에서 PR 을 생성한 뒤 채운다).

3. `docs/progress/status.md` — 구현 현황을 현재 상태로 다시 작성한다
4. 이번 슬라이스에서 나온 결정 중 ADR 이 없는 결정이 있으면 `/decision` 을 권한다

### 3.4 작업 기록

`.draft/slices/<슬라이스>/work-record.md` 에 결과, 관찰, 에이전트 결정, 인수 기준 장부, 측정(소요 시간, 검사 실패 횟수, 리뷰 지적 수, 상한 도달 횟수)을 채운다. 슬라이스 통합의 리뷰(검증자가 확인한 최종 지적과 기각한 지적, `@qa`, `@ux-reviewer`)는 「리뷰 지적」 표에 작업을 「통합」 으로 해서 지적마다 한 줄로 기록한다. 리뷰 칸은 원래 관점(`design-conformance`, `code`, `ai-code`, `security`, `qa`)을, 유형 칸은 공통 유형(`.claude/templates/review-findings.md`)을 쓴다. merge 하기 직전에 해결 칸을 채운다: 그 지적을 고쳤으면 `고침`, 받아들이지 않았으면 `안 고침`, 검증자가 기각했으면 `기각`, 후속 작업으로 넘겼으면 `이월`. 작업 마감의 지적 줄도 이때 해결 칸을 확인한다. 마일스톤 보고서가 이 기록을 취합한다.

### 3.5 커밋

커밋하지 않은 변경을 커밋한다. 메시지를 제안하고 승인받는다. 공통 작업 규칙의 "공개될 수 있는 곳에는 사실만" 을 따른다. 예: `docs: <슬라이스> 기능 명세와 진행 문서 갱신`

---

## Phase 4: PR (A0, A1 은 사용자 승인 필요)

### 4.1 푸시

푸시 전에 CI 워크플로의 검사 명령 가운데 Phase 1 에서 실행하지 않은 것(형식 검사 등)을 실행하고 통과를 확인한다(공통 작업 규칙의 「푸시 전 검사와 푸시 후 확인」).

```
푸시 대상: origin/<현재 브랜치>

진행할까요?
```

### 4.2 PR 생성

`gh` 가 있으면 공통 작업 규칙의 「PR 생성」대로 `pr-meta.js create` 로 생성하며, 마일스톤은 이 슬라이스가 속한 마일스톤(`M<번호> <이름>`)을 지정한다. `gh` 가 없으면 PR URL 과 제목, 본문을 출력해 사용자가 생성하게 한다. 본문은 공통 작업 규칙의 "공개될 수 있는 곳에는 사실만" 을 따른다.

```
제목: <유형>(<모듈>): <끝까지 작동하는 동작>   기능 슬라이스는 feat, 인프라 슬라이스는 infra

슬라이스: <슬라이스 ID>

## 요약
<한두 줄>

## 변경
- <주요 변경 서너 줄>

## 인수 기준
| 인수 기준 | 상태 |
|---|---|
| AC-012-01 | 닫힘 |

## 확인
- 테스트, 정적 검사, 경계 검사, 보안 검사 결과
- QA 결과. 확인 불가나 생략이었으면 그대로 기재
- (해당 시) 아키텍처 점검, 보안 리뷰 결과
```

슬라이스의 기술 설계(`.draft/` 의 tech-spec)는 저장소에 올라가지 않는다. 주요 결정은 ADR 번호로 가리킨다. squash merge 저장소면 tasks.md 에 PR 번호를 채워 커밋하고 다시 푸시한다.

### 4.3 PR 의 CI 확인

CI 가 있으면(`.github/workflows/ci.yml` 등) PR 을 만든 뒤 PR 의 검사가 끝나기를 기다린다: `gh pr checks <PR 번호> --watch`. 설정 `repo.work_ci` 가 `false` 이면 CI 에 보안 검사, 정적 분석, 리뷰 전 검사, 카탈로그, 계약 검사가 없으므로, 1.2~1.3b 와 계약 검사 가운데 노트북에서 실행하지 못한 것이 있으면 merge 하지 않고 사람에게 이관한다. PR 에 검사가 하나도 붙지 않으면(「no checks reported」) CI 가 없는 것으로 본다. 이때 보안 검사(1.3)를 노트북에서 실행하지 못했으면 merge 하지 않고 사람에게 이관한다. 보안 검사는 실패가 기본이다.

- 모두 통과: merge 로 진행한다
- 실패: merge 하지 않는다. 실패한 검사의 로그(`gh run view <실행 번호> --log-failed`)를 보고, 이 브랜치가 원인이면 P3-9 를 "수정 후 재시도" 로 다시 판정한다(원인 작업을 지정해 Phase 2). base 에서도 실패하는 검사면 사람에게 이관한다
- 계약 하위 호환 검사(`contracts`)가 실패하면 차단한다. 필드 추가로 변경하고(확장) 삭제는 다음 릴리스로 미룬다. 호환을 반드시 포기해야 하면 그 계약 파일 이름을 적은 ADR 을 같은 PR 에 포함한다(`/decision`). 사람이 확인하는 결정이다
- 리뷰 전 검사(`review-checks`), 카탈로그(`catalog`)가 실패하면 1.3b, 1.2 와 같은 이유이므로 그 절대로 처리한다

원격이 없으면 이 절을 건너뛴다. 이때는 Phase 1 의 로컬 실행 결과가 판정 근거이고, 보안 검사(1.3)를 로컬에서 실행하지 못했으면 merge 하지 않는다.

### 4.4 merge

병렬 실행(`/factory-run parallel`)이면 merge 하지 않는다. 원격이 있으면 PR 까지 생성하고(CI 확인은 조정자가 merge 직전에 한다), `node .claude/scripts/factory/state.js stop --step P3-9 --next <남은 슬라이스가 있으면 /slice-start, 없으면 /milestone-close> --reason "병렬 merge 대기"` 로 중단한다. merge 는 조정자가 원래 작업 폴더에서 수행한다.

A0, A1 에서는 사람이 PR 을 검토하고 merge 한다. A2 에서는 P3-9 슬라이스 완료 판정이 "merge 진행" 이고 4.3 의 CI 가 통과했으면 에이전트가 merge 한다. 원격과 `gh` 가 있으면 `gh pr merge --merge --delete-branch`, 원격이 없으면 base 로 이동해 `git merge --no-ff <슬라이스 브랜치>` 를 실행한다. 원격은 있는데 `gh` 가 없으면 merge 하지 않고 「PR merge 대기」로 중단한다(로컬에서 merge 하면 원격 base 와 갈라진다). base 의 보호 규칙 때문에 merge 가 거부되면 중단하고 사람에게 이관한다.

merge 뒤 확인 항목이 있는 인프라 슬라이스는 슬라이스 PR 의 진행 문서에서 슬라이스 상태를 완료 대신 「merge 뒤 확인」으로 기록한다(3.1). merge 뒤 다음 커맨드가 확인하고 완료로 변경한다.

merge 후 진행 상태를 기록한다. 남은 슬라이스가 있으면 `node .claude/scripts/factory/state.js set --step P3-10 --next /slice-start --status ready`, 없으면 `--next /milestone-close`. A0, A1 이어서 사람의 merge 를 기다리면 `node .claude/scripts/factory/state.js stop --step P3-9 --next <남은 슬라이스가 있으면 /slice-start, 없으면 /milestone-close> --reason "PR merge 대기"`. 사람은 merge 한 뒤 `node .claude/scripts/factory/state.js set --status ready` 로 되돌린다. 개발 서버로 자동 배포되는 프로젝트면(`infrastructure.md`) merge 후 스모크 확인을 안내한다.

```
✅ 슬라이스 마감 — <슬라이스> (PR #<번호>)

인수 기준: 닫힘 <n>/<N>

PR merge 후:
- 남은 슬라이스가 있는 경우: /slice-start
- 마일스톤의 슬라이스가 모두 끝난 경우: /milestone-close
```

---

## 재실행

- 검사(Phase 1)는 모두 다시 실행한다
- 마무리(Phase 3)는 이미 갱신된 문서를 다시 수정하지 않는다
- 커밋과 푸시가 이미 완료되었으면 건너뛴다. PR 이 이미 있으면 본문을 갱신한다

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| base 브랜치에서 실행 | 즉시 중단. merge 후 다음 작업은 `/project-status` |
| 진행 중 슬라이스가 둘 이상인데 브랜치로 식별 불가 | 대상 슬라이스 확인 |
| merge 충돌 | 충돌 파일을 제시하고 해결 후 재실행 안내 |
| 원격 없음 | base 반영은 로컬 base 로 수행, 푸시와 PR 은 생략 |
| PR 의 CI 실패 | merge 하지 않음. 이 브랜치가 원인이면 "수정 후 재시도", base 에서도 실패하면 사람에게 이관 |
| 테스트 실패 | 이 브랜치가 원인이면 차단. 원인 작업을 지정해 Phase 2 "수정 후 재시도" |
| 로컬 테스트 러너와 CI 모두 없음 | 경고하고 진행. 장부는 수동 확인 근거로 채움 |
| 인수 테스트가 없는 슬라이스 | 측정 가능한 완료 기준으로 장부를 채우고 "인수 테스트 없음" 기록 |
| 검증된 리뷰의 차단 지적(관점 무관) | 차단 |
| 리뷰 전 검사의 차단(시험 삭제·건너뛰기, 없는 패키지) | 차단 |
| 열린 인수 기준 잔존 | merge 하지 않음. 사람이 "열린 채 완료" 로 결정하면 이유와 후속 작업을 기록하고 진행 |
| "수정 후 재시도" 가 이미 상한에 도달 | 수정하지 않고 중단. 사람이 결정하고 그 결정을 작업 기록에 기록 |
| 적용된 마이그레이션 파일 수정 | 차단. 새 마이그레이션으로 대체 |
| 파괴적 스키마 변경을 한 번에 완료 | 차단. 확장, 이전, 축소 순서로 분리 |
| `gh` 없음 | PR URL, 제목, 본문을 출력하고 수동 생성 안내 |

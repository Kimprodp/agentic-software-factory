---
description: 배포 준비 — 설계가 정한 배포 방식대로 환경(dev, staging, prod)과 CI/CD, DB 마이그레이션 절차를 구성하고 첫 배포와 롤백 리허설까지 진행한다
argument-hint: [환경 — dev / staging / prod. 생략하면 아직 구성하지 않은 가장 앞 환경]
---

# /deploy-setup — 배포 준비

당신(메인 AI)은 설계(P2-16 배치 설계)에서 정의한 배포 대상, 배포 전략, 브랜치와 환경, 배포 후 관찰 방식에 따라 환경 하나를 실제로 구성한다. 산출물은 해당 환경의 계정과 서비스, 배포에 필요한 파일, `docs/engineering/operations.md` 의 운영 절차(8절), 그리고 1회 이상 성공한 배포와 롤백이다. 배포 대상과 배포 전략은 이 커맨드에서 재결정하지 않는다.

배포는 설계 문서만으로 완료되지 않으므로 별도 커맨드로 분리한다. 계정, 결제, 시크릿, 권한처럼 사람만 수행할 수 있는 작업이 포함되며, 한 번의 잘못된 배포로 운영 데이터가 손상될 수 있다. 환경별로 필요한 시점도 다르다. 설계 단계에 모든 환경을 생성하면 사용하지 않는 운영 서버의 비용이 개발 기간 내내 발생한다.

사용 시점은 팩토리가 마일스톤 계획에 인프라 슬라이스로 배치한 시점이다.

| 인자 | 시점 | 구성 대상 |
|---|---|---|
| `dev` | 첫 마일스톤의 워킹 스켈레톤 슬라이스 | CI(`ci.yml`), 이미지 저장소, 개발 환경과 자동 배포(`deploy-dev.yml`), 이미지 정리(`image-cleanup.yml`) |
| `staging` | 첫 마일스톤. 개발 환경 다음 인프라 슬라이스로, 첫 마일스톤 마감 전에 완료. 목표 성숙도가 낮아 설계가 스테이징 하나로 개발을 겸하도록 정의했으면 `dev` 대신 | 스테이징 환경과 수동 배포(`deploy-staging.yml`). 운영과 같은 구성과 배포 전략 |
| `prod` | 출시할 릴리스의 마지막 마일스톤 | 운영 환경, 운영 배포와 롤백(`deploy-production.yml`, `rollback-production.yml`), 운영 러너 |

목표 성숙도 상향으로 설계가 배포 방식을 변경하면(재설계 진단) 변경된 환경마다 다시 실행한다.

다른 커맨드와의 관계는 다음과 같다.
- `/design-start`: 배포 대상, 배포 전략, 브랜치와 환경, 배포 후 관찰 방식을 결정한다(P2-16 배치 설계). 이 커맨드는 해당 결정을 실제 서비스, 파이프라인, 절차로 구현한다
- `/slice-close`: 슬라이스 하나를 PR 로 제출한다. `/milestone-close`: 스테이징에 배포하여 검증한다. 배포 파이프라인은 이 커맨드가 구성한 것을 사용한다

---

## 커맨드 규칙

> 어조, 승인 절차, 초안과 확정 구분 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 사람만 수행할 수 있는 작업만 사람에게 전달한다. 계정 생성, 결제 수단 등록, 약관 동의, 조직 권한 승인, 도메인 구매, 브라우저 로그인은 사람이 수행한다. 그 밖의 설정, 파일 생성, 배포 명령은 CLI 로 직접 수행한다.
2. 시크릿 값을 대화로 받지 않으며, 사용자에게 키 입력을 대화로 요청하지 않는다. 사용자가 `! gh secret set <이름>` 처럼 직접 입력하도록 안내하고, 무작위로 생성해도 되는 값은 화면에 출력하지 않고 즉시 등록한다(`openssl rand -base64 32 | gh secret set JWT_SECRET`). 시크릿을 파일에 기록하거나 커밋하지 않는다.
3. CLI 를 우선하며 화면 제어는 최후 수단으로 사용한다. CLI 나 API 가 없는 작업에만 화면 제어 도구(computer use)를 제안한다. 화면 제어 사용 시 단계마다 조작 대상을 안내하고 확인을 받으며, 결제, 권한 부여, 삭제 버튼은 사용자가 직접 조작한다.
4. 운영 환경에 영향을 주는 명령은 실행 전에 제시한다. 운영 배포, 운영 DB 마이그레이션, 리소스 삭제, DNS 변경은 명령을 제시하고 승인받은 뒤 실행한다.
5. 요금과 한도는 임의로 기재하지 않는다. 구성 전에 설계가 기록한 요금제를 공식 가격 페이지에서 재확인하고 확인 날짜를 기록한다. 확인할 수 없으면 "확인 필요" 로 기재한다.
6. 설계 결정을 변경하지 않는다. 구성 중 설계와 다른 사실(요금제나 한도 변경, 회사 계정에서 사용할 수 없는 서비스, 배포 대상 내부에서 DB 변경을 실행할 방법 부재)을 발견하면 중단하고 사람에게 알린다. 결정 변경이 확정되면 `infrastructure.md` 와 `[infra]` ADR 을 `system-architecture` 스킬의 결정 제시 형식(권장, 근거, 얻는 것, 잃는 것, 다른 안, 재검토 조건)으로 수정한 뒤 진행한다.
7. 지원하지 않는 상황은 먼저 알린다. 이 커맨드가 지원하지 않는 제공 형태(컨테이너가 아닌 설치 프로그램, 장비 내장형, 클라이언트 배포형의 스토어 제출과 코드 서명 등)를 발견하면 그 사실을 먼저 알리고, 사용자와 해결한 뒤 `.factory/factory-proposals.md` 에 개선 제안으로 기록한다.
8. 러너가 운영 DB 에 직접 접속하도록 구성하지 않는다. 운영 DB 의 백업과 DB 변경 적용은 배포 대상 내부에서 실행한다(`deploy/platform.sh` 의 `platform_backup`, `platform_migrate`). DB 를 러너에 개방해야만 하는 상황이면 규칙 6 에 따라 중단한다.

---

## Phase 0: 선행 확인

1. `docs/engineering/system-architecture.md` 확인. 없으면 `/kickoff` 또는 `/design-start` 안내 후 중단.
2. 맥락 로드: `docs/engineering/system-architecture.md`(기술 스택, 실행 단위), `docs/engineering/infrastructure.md`(배포 환경, 제공 형태별 배포 구성, 배포 전략), `docs/engineering/operations.md`(운영 절차), `docs/engineering/security.md`(환경 변수와 비밀값), `docs/engineering/data-architecture.md`(스키마 변경), `docs/progress/milestones.md`, `docs/decisions/` 의 `[infra]` ADR, `docs/engineering/conventions.md`, `docs/engineering/testing-strategy.md`.
3. 구성할 환경을 결정한다. 인자가 있으면 해당 환경, 없으면 `infrastructure.md` 2절의 환경 가운데 아직 구성하지 않은 가장 앞 환경이다(GitHub environment 가 없거나 배포 워크플로가 없는 환경).
   - 이 환경을 처음 구성 → Phase 1 부터
   - 이미 구성한 환경 → 재실행. 변경 사항(목표 성숙도 상향으로 변경된 배포 방식, 배포 대상 이전, 문제 발생)을 확인하고 해당 Phase 만 수행한다
4. 로컬 도구 확인. 없는 도구는 목록으로 제시하고 설치 명령을 제안한다.

   ```bash
   git --version; gh --version; docker --version
   # 배포 대상에 맞춰: railway --version / flyctl version / vercel --version / aws --version ...
   ```

5. 기존 파일 확인: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.env.example`, `.github/workflows/`, `deploy/`, 플랫폼 설정 파일(`railway.toml`, `render.yaml`, `fly.toml`, `vercel.json`).
6. `.draft/deploy-setup/progress.md` 생성.

---

## Phase 1: 설계 결정 확인

`infrastructure.md` 에서 설계가 정의한 배포 방식을 확인한다. 기준은 `.claude/skills/system-architecture/deployment.md` 에 정의된다.

| 확인 항목 | 위치 |
|---|---|
| 배포 대상(실행 환경, 관리형 DB) | 1절, 배포 다이어그램 |
| 환경, 환경별 구성과 서버 수 | 2절 |
| 제공 형태별 배포 구성 | 3.1 |
| 브랜치와 출시 경로 | 3.3 |
| 배포 작업의 러너 | 3.4 |
| 배포 전략, 스테이징 적용, 배포 후 관찰 방식과 롤백 기준 | 3.5 |
| 헬스 체크 | 3.6 |
| 네트워크 | 4절 |
| 요금제와 한도 | 7절 |
| 백업과 복구 목표 | `operations.md` 8.5, `architecture-drivers.md` 3절 품질 목표 |

누락된 항목은 이 커맨드에서 결정하지 않는다. 설계를 먼저 보완하도록(`/design-start` 의 P2-16 배치 설계, 이미 출시했으면 `/release-start` 의 재설계) 안내하고 종료한다.

확인한 결정을 한 화면으로 요약하여 제시하고, 이번 환경에서 구성할 범위(서비스, 서버 수, 배포 방식, 워크플로)를 확인받는다.

---

## Phase 2: 구성에 필요한 사실 확인

설계 결정을 실제로 구성하는 데 필요한 사실만 확인한다. 자료에 답이 있는 항목은 채운 뒤 확인만 받으며, 답이 없는 항목만 **한 번에** 질의한다.

| 확인 항목 | 필요 이유 |
|---|---|
| 보유 계정 | GitHub 조직, 회사 클라우드 계정, 사내 서버. 설계의 배포 대상을 이 계정으로 사용할 수 있는지 |
| 요금제와 한도의 현재 값 | 설계가 기록한 값과 달라졌는지(규칙 5) |
| 도메인 | 필요 여부, 보유 여부 |
| 배포 대상 안의 일회성 실행 방법 | 운영 DB 백업과 DB 변경을 배포 대상 안에서 실행할 명령(서버의 일회성 컨테이너, Kubernetes Job, 클라우드 작업 실행, 관리형 DB 스냅샷) |
| 스테이징 시험 계정(staging) | 인수 테스트와 시나리오 E2E 가 스테이징에 로그인할 계정 |
| 저장소 요금제 | `node .claude/scripts/factory/security-audit.js plan` 으로 확인한다(main 브랜치 보호 조회의 응답으로 판정). `.factory/config.yaml` 의 `github.plan` 과 다르면 알리고, 사람이 확인하면 설정을 수정. 비어 있으면 확인한 값을 기입. `free` 면 자율 수준 상한(`.claude/rules/autonomy-levels.md`)이 적용되고 브랜치 보호를 사용할 수 없다는 사실을 안내. 요금제는 중단 사유가 아님 |

설계와 다른 사실이 확인되면 규칙 6 에 따라 중단한다. GitHub 기능의 사용 가능 여부는 문서가 아니라 API 응답으로 판정한다(예: environment 생성, 배포 브랜치 제한 등록의 응답). 결과를 `.draft/deploy-setup/facts.md` 에 저장한다.

---

## Phase 3: 환경 구성 계획

이번 환경의 구성 대상을 결정한다.

| 항목 | dev | staging | prod |
|---|---|---|---|
| GitHub environment | `development` | `staging` | `production` |
| 배포 워크플로 | `deploy-dev.yml`(main merge 시 자동) | `deploy-staging.yml`(커밋 입력 수동) | `deploy-production.yml`(릴리스 PR merge), `rollback-production.yml` |
| 설정 파일 | `deploy/deploy.dev.env`(STRATEGY=recreate, 헬스 체크 주소) | `deploy/deploy.staging.env`(헬스 체크 주소. 배포 방식은 운영과 동일하게 유지) | `deploy/deploy.env` |
| 서버 수 | 최소 | 배포 전략을 시험할 수 있는 최소 수(롤링, 블루-그린이면 두 대) | 설계의 목표 구성 |
| 배포 작업의 러너 | `infrastructure.md` 의 「배포 작업의 러너」 결정 | 같음 | 같음 |
| 배포 대상 서버(VM 일 때) | 서버 기본 설정(`infra/ansible/server.yml`), 배포 계정과 배포 입구(`deploy/server/`) | 같음 | 같음. 운영 서버의 기본 설정은 스테이징에 먼저 적용하고 사람이 점검 결과를 승인한 뒤 적용 |
| 스테이징 대상 시험 | — | `staging-test.yml`, `deploy/staging-test.sh`, `deploy/staging-test.env`, `staging-test` environment | — |
| 함께 구성 | `ci.yml`, 이미지 저장소, `image-cleanup.yml`, `.github/dependabot.yml`, `.github/CODEOWNERS` | — | 운영 러너(`issue-handle.yml`, `deploy-prepare.yml`, 정기 작업), 운영 DB 백업, 주간 보안 점검(`security-weekly.yml`)과 저장소 설정 기준선 |

environment 마다 같은 이름으로 변수와 비밀값을 등록한다(예: 변수 `SERVER`, `DOMAIN`, 비밀값 `DEPLOY_TOKEN`). 워크플로는 지정한 environment 의 값만 읽으므로 같은 스크립트가 환경별로 다른 대상에 배포한다. 목록을 `.draft/deploy-setup/env.md` 에 저장한다.

`staging`, `production` environment 는 배포 브랜치를 `main` 하나로 제한한다(Deployment branches and tags: Selected branches, `main`). 해당 environment 의 비밀값을 읽는 작업은 모두 `main` 에서 시작한다: 스테이징 배포, 초동 조치, 롤백은 `main` 에서 수동 실행, 운영 배포는 `main` 의 push(릴리스 PR merge). 따라서 다른 브랜치에서 워크플로를 수정해도 운영과 스테이징 비밀값은 노출되지 않는다.

배포 작업의 러너가 GitHub 제공 러너가 아니면(설계의 「배포 작업의 러너」), 배포 전용 러너 VM 을 `deploy/runner/` 로 구성하고(운영 준비 안내서 8절) 해당 러너의 라벨을 저장소 변수 `DEPLOY_RUNNER` 에 등록한다(`gh variable set DEPLOY_RUNNER --body <라벨>`). 배포 대상에 접근하는 작업(배포, 롤백, 초동 조치, 백업 복구 훈련, 서버 설정 점검)만 이 변수의 러너에서 실행되며, 빌드, 시험, 에이전트 작업은 항상 GitHub 제공 러너에서 실행된다. 운영 서버에는 러너를 설치하지 않는다(이유와 배포 전용 러너 VM 구성은 `system-architecture` 스킬의 `deployment.md` 「배포 작업의 러너」). 배포 대상이 VM 이면 러너는 배포 대상의 배포 입구(`deploy/server/deploy-entry.sh`)만 SSH 로 호출한다. `platform.sh` 의 함수를 `entry` 로 작성하고, environment 마다 변수 `DEPLOY_HOST`(서버 주소), `DEPLOY_KNOWN_HOSTS`(서버 호스트 키)와 비밀값 `DEPLOY_TOKEN`(배포 계정의 SSH 개인 키)을 등록한다. 러너의 작업 컨테이너는 Docker 기본 네트워크에서 러너 VM 주소로 접속하므로, 배포 키의 접속 허용 주소(`setup-target.sh` 의 세 번째 인자)는 러너 VM 주소 하나로 둔다. 배포 러너는 헬스 체크 주소를 직접 호출하므로, 배포 대상의 방화벽이 앱 포트를 제한하면 러너 VM 주소를 허용 대상에 포함한다.

스테이징 대상 시험(인수 테스트, 시나리오 E2E, 부하, 스모크)은 AI 가 개입하지 않는 `staging-test.yml` 이 실행한다. 마일스톤 마감과 릴리스 검증의 세션은 `node .claude/scripts/factory/staging-run.js run` 으로 실행을 요청하고 결과만 확인한다. 따라서 스테이징 시험 계정을 AI 세션에 제공하지 않으며, 스테이징이 사내망에 있어도 GitHub 제공 러너의 세션이 시험할 수 있다. 스테이징이 인터넷에서 접근 불가하면 스테이징에 접근 가능한 시험 전용 러너를 두고 해당 라벨을 저장소 변수 `STAGING_TEST_RUNNER` 에 등록한다. 시험 러너는 의존성을 설치하고 시험 코드를 실행하므로 배포 러너(`DEPLOY_RUNNER`)와 같은 러너를 사용하지 않는다.

---

## Phase 4: CI/CD 파이프라인 설계

`operations-template.md` 8.1 CI/CD 파이프라인의 단계표를 이 프로젝트에 맞게 채운다. 이번 릴리스의 목표 성숙도에 없는 단계는 제외한다. 목표 성숙도는 `docs/product/roadmap.md` 에서 확인한다.

| 목표 성숙도 | 파이프라인 |
|---|---|
| L1(PoC) | 빌드, 테스트. 배포는 수동 명령 |
| MVP1, MVP2 | 빌드, 정적 분석, 테스트, 모듈 카탈로그 검사(`catalog.js check` 와 생성한 경계 규칙의 `catalog.js rules verify`, 카탈로그가 있을 때), 계약 호환성 검사(계약 파일이 있을 때. `review-checks.js contracts` 가 OpenAPI 파일을 변경 전과 oasdiff 로 비교하고, AsyncAPI 파일은 사람이 확인), 리뷰 전 검사(`review-checks.js all`: 시험 약화, 새 의존성 실재, 중복 코드), 마이그레이션 검증, 이미지 빌드, 개발 환경 자동 배포, 스모크 테스트, 스테이징 수동 배포, 운영은 릴리스 PR merge 로 배포 |
| MMP 이상 | MVP1, MVP2 의 단계에 운영 배포 후 관찰(설계의 배포 후 관찰 방식), 보안 스캔 |

준수 원칙:

- 한 번 빌드하여 승격한다: main merge 와 `hotfix/`, `patch/` push 시 `ci.yml` 이 이미지를 커밋 SHA 로 태깅하여 한 번 생성한다. 개발, 스테이징, 운영은 해당 이미지를 가져와 배포하며 다시 빌드하지 않는다.
- 자동으로 변경되는 환경은 개발 환경뿐이다: 스테이징은 커밋을 입력하여 실행할 때만, 운영은 릴리스 PR 을 merge 할 때만 변경된다.
- 마이그레이션은 앱 배포의 선행 단계다: 마이그레이션이 실패하면 앱 배포가 진행되지 않도록 단계를 연결한다. 마이그레이션은 배포 대상 내부에서 해당 커밋의 이미지로 실행한다(규칙 8).
- 스테이징과 운영은 같은 스크립트와 같은 배포 전략을 사용한다: 차이는 `deploy/deploy.<환경>.env` 의 값과 GitHub environment 의 접속 정보뿐이다.
- 운영 배포는 릴리스 PR 의 merge 로 시작한다: 배포 워크플로는 merge 이벤트로 실행되어 반영 전 백업(P4-6), DB 변경 반영(P4-7), 운영 배포(P4-8)를 수행한다. AI 가 관여하지 않는 스크립트이며, 운영 접속 정보는 운영 배포와 롤백 워크플로에만 부여한다. 브랜치 보호로 릴리스 PR 은 사람만 merge 하도록 설정한다. 데이터 손실 가능성이 있는 DB 변경을 발견하면 반영하지 않고 중단한다.
- 배포한 커밋은 GitHub 배포 기록(Deployments)에 기록한다: 환경에서 현재 실행 중인 커밋은 이 기록과 헬스 체크 응답의 `commit` 으로 확인한다.
- `/kickoff` 이 생성한 CI 워크플로가 있으면 새로 생성하지 않고 수정하여 사용한다.

단계표 초안을 `.draft/deploy-setup/pipeline.md` 에 저장한다.

---

## Phase 5: DB 마이그레이션 절차

`docs/engineering/data-architecture.md` 의 스키마 변경과 기술 스택의 마이그레이션 도구를 확인하여 `operations-template.md` 8.4 DB 마이그레이션을 작성한다. 도구가 결정되지 않았으면 스택에 맞추어 제안한다(Spring 이면 Flyway, Python 이면 Alembic, Node 에서 Prisma 를 사용하면 Prisma Migrate).

결정 항목:

| 항목 | 기준 |
|---|---|
| 적용 시점 | 앱 배포 전, 배포 대상 내부에서 해당 커밋의 이미지로 1회 실행(`platform_migrate`). 인스턴스 하나에 재생성 전략이면 앱 시작 시 적용도 허용 |
| 실행 명령 | `deploy/platform.sh` 의 `platform_migrate`(예: 서버에서 `docker run --rm <이미지> flyway migrate`, Kubernetes Job, ECS 일회성 작업) |
| 파괴적 변경 규칙 | 설계가 두 버전이 함께 실행되는 전략을 선택했으면 확장-이관-축소 필수. 축소가 따르는 확장과 축소는 스키마 변경 기록(`docs/engineering/schema-changes.md`)에 기록 |
| CI 검증 | 빈 DB 에 전체 적용. Testcontainers 같은 실제 DB 사용 |
| 큰 테이블 | 사용하는 DB 에 맞춘 인덱스 추가, 데이터 채우기, 락 타임아웃 방법 |
| 실패 복구 | 사용하는 DB 의 DDL 트랜잭션 지원 여부 확인, 부분 적용 시의 복구 명령 |
| 롤백 | 후속 변경으로 보정하는 방식이 기본. 백업 시점과 복구 절차 |

**`docs/engineering/conventions.md` 에 포함할 규칙을 추출한다.** 적용된 마이그레이션 파일 수정 금지, 파일 이름 규칙, 파괴적 변경 순서, 스키마 변경 기록 갱신(축소가 따르는 확장과 축소를 작성할 때). 코드를 작성할 때마다 준수해야 하는 규칙이므로 배포 문서에만 두면 준수되지 않는다.

---

## Phase 6: 파일 초안 생성

`.draft/deploy-setup/files/` 에 생성한다. 이미 있는 파일은 새로 작성하지 않고 변경할 부분만 diff 로 제시한다.

`repo.work_ci` 가 `false` 이면(두 저장소의 소유자가 다를 때) 작업 저장소를 CI 와 연결하지 않는다. 운영과 개선의 러너 워크플로처럼 팩토리 도구를 호출하는 워크플로는 생성하지 않는다. 워크플로는 `.github/workflows/` 에 직접 작성하여 제품 저장소에 커밋하고 `workflow-split.js` 를 사용하지 않는다. CI 에서는 팩토리 도구(`.claude/scripts/factory/`)를 호출하는 작업(`security`, `sast`, `review-checks`, `catalog`, `contracts`)을 제외하고, `image` 작업의 도구 설치는 공식 액션(anchore/scan-action, anchore/sbom-action, sigstore/cosign-installer)으로 대체한다. 제외한 검사는 `/task-close` 와 `/slice-close` 가 노트북에서 실행한다.

분리 저장소 구성(`repo.layout: split`)이고 `repo.work_ci` 가 `false` 가 아니면 아래 표의 `.github/workflows/<이름>.yml` 을 원본 폴더 `.factory/workflows/<이름>.yml`(작업 저장소)에 작성하고 `node .claude/scripts/factory/workflow-split.js sync` 를 실행한다. 제품 저장소에는 호출 파일 `.github/workflows/<이름>.yml`, 작업 저장소에는 재사용 워크플로 `.github/workflows/<이름>-impl.yml` 이 생성된다. 원본을 편집하면 편집 후 검사 훅이 다시 생성한다. `.github/CODEOWNERS` 는 제품 저장소에 두지 않고 작업 저장소의 경로 보호는 작업 저장소 설정으로 한다. `dependabot.yml` 은 제품 저장소에 두고 팩토리 런타임(`/.claude`) 항목은 넣지 않는다(팩토리 런타임은 팩토리 업데이트로 갱신한다).

| 파일 | 내용 |
|---|---|
| `Dockerfile` | 멀티 스테이지 빌드(빌드용 단계에서 산출물을 생성하고 실행용 단계에는 산출물만 복사), 루트가 아닌 사용자로 실행, 헬스 체크. 베이스 이미지는 다이제스트로 고정(`FROM eclipse-temurin:21-jre@sha256:…`. 새 다이제스트는 Dependabot 의 docker 갱신으로 수신). `ARG GIT_COMMIT` 과 `ENV GIT_COMMIT=$GIT_COMMIT` 으로 이미지에 커밋을 기록. 실행용 단계에 시험 코드와 문서가 포함되지 않도록 구성 |
| `.dockerignore` | `.claude/templates/dockerignore` 기반. 비밀값과 키 파일(`.env`, `*.pem` 등), `.git`, `.github`, `.claude`, 빌드 산출물, `tests/`, `docs/` 제외. 이미지에 포함된 비밀값은 이미지에 접근 가능한 모든 사람에게 노출 |
| `.npmrc` | npm 을 사용할 때. `.claude/templates/npmrc` 기반. 공개 7일 미만 버전 거부(`min-release-age`), 설치 스크립트 비활성화(`ignore-scripts`). 설치 스크립트가 반드시 필요한 패키지는 설치 후 `npm rebuild <패키지>` 로 해당 패키지만 실행하고 사유를 `conventions.md` 에 기재 |
| `deploy/verify-image.sh` | 첫 배포 환경 개설 시. `.claude/templates/deploy/` 를 그대로 복사. 배포 워크플로가 배포 전에 이미지의 서명을 확인(저장소 변수 `IMAGE_SIGNING`: `attest` 기본, `cosign`). 확인 실패 시 배포하지 않음 |
| `deploy/cosign.pub` | `IMAGE_SIGNING=cosign` 일 때. 서명 키 쌍의 공개 키(7.1 의 키 생성) |
| `docker-compose.yml` | 로컬에서 앱과 DB 동시 실행 |
| `.env.example` | 로컬 실행의 환경 변수 이름과 형식. 값은 예시로만 기재 |
| `deploy/env.example` | `.claude/templates/deploy/env.example` 기반. 서버의 앱 환경 파일에 들어갈 키 목록. 값은 기재하지 않고, 키마다 설명과 값의 위치(비밀값이면 비밀값 이름과 environment, 아니면 environment 변수 이름)를 기재. 이 커맨드가 비밀값이나 변수를 등록할 때마다 이 파일을 함께 갱신 |
| `.github/CODEOWNERS` | 첫 배포 환경 개설 시. `.claude/templates/github/CODEOWNERS` 기반. `@OWNER` 를 `.factory/config.yaml` 의 `code_owners` 로 치환. 비어 있으면 질의. 워크플로, 에이전트 지침, 배포 스크립트를 변경하는 PR 은 이 사람의 승인이 있어야 merge 됨 |
| `.github/workflows/ci.yml` | dev 때. `.claude/templates/workflows/ci.yml` 기반. Phase 4 단계표의 빌드와 시험을 작성. PR 이면 판정만, main 에 push 되면 커밋 태그 이미지를 생성하여 이미지 저장소에 등록. `hotfix/`, `patch/` push 도 이미지만 생성. 릴리스 PR 이 문서 외 파일을 변경하면 실패. 서비스 목록(`docs/engineering/services.yaml`)이 있으면 `ci-services.yml` 기반으로 변경된 서비스만 빌드, 시험, 이미지 생성하고 계약 하위 호환을 검사 |
| `.github/workflows/deploy-dev.yml` | dev 때. 템플릿을 그대로 복사. main 의 `ci.yml` 실행이 성공하면 해당 커밋의 이미지를 개발 환경에 배포 |
| `.github/workflows/deploy-staging.yml` | staging 때. 템플릿을 그대로 복사. 커밋을 입력하여 실행하면 해당 커밋의 이미지를 스테이징에 배포. 용도(`purpose`)와 검증 대상(`ref`)을 받아 스테이징 점유 주체를 배포 기록에 기록. 우선순위는 핫픽스, 패치, 정규 출시 검증, 마일스톤 검증 순이며 검증을 마친 커맨드가 점유를 해제 |
| `.github/workflows/image-cleanup.yml` | dev 때. 템플릿 기반. 매주 이미지 저장소 정리(출시 버전과 실행 중 이미지 보관, 나머지는 최근 30개). 서비스가 여럿이면 `PACKAGES` 에 이미지 이름 나열 |
| `.github/workflows/deploy-production.yml` | `.claude/templates/workflows/deploy-production.yml` 기반. `main` 의 push 로 시작하며, `detect` 작업은 해당 커밋이 릴리스 PR(브랜치 `release/v<버전>`)의 merge 인 경우에만 배포 작업을 계속 진행. 릴리스 기록의 `image` 를 읽어 P4-6 반영 전 백업, P4-7 DB 변경 점검과 반영, 버전 태그, P4-8 운영 배포, P4-9 배포 후 관찰(`deploy/observe.sh`), 릴리스 노트와 설치 패키지 게시를 수행하고, 이어서 운영 러너로 `/deploy-close`(P4-10, P4-11) 호출. 데이터 손실 가능성이 있는 DB 변경이면 중단하고, 사람이 확인한 뒤 수동 실행으로 재실행. base 브랜치가 `main` 이 아니면 `branches` 수정. 배포 후 관찰에 사용할 읽기 전용 모니터링 토큰은 저장소 비밀값 `MONITORING_TOKEN` 으로 등록 |
| `.github/workflows/rollback-production.yml` | `.claude/templates/workflows/rollback-production.yml` 기반. 장애 대응의 P5-4 초동 조치 판정이나 출시 마감의 P4-10 롤백 판정에서 사람이 실행. 장애 이슈나 릴리스 PR 번호를 입력하면 결과를 해당 이슈나 PR 에 기록하고 대기 중인 다음 커맨드 호출 |
| `.github/workflows/incident-action.yml` | 운영 환경 개설 시. `.claude/templates/workflows/incident-action.yml` 을 그대로 복사. 장애 대응의 P5-4 에서 사람이 조치(restart, scale, flag-off, maintenance)와 값, 장애 이슈 번호로 실행. `production` environment 에서 `deploy/platform.sh` 의 초동 조치 함수를 호출하고, 결과를 이슈에 기록한 뒤 장애 대응 에이전트를 다시 호출하여 서비스 정상화를 확인. AI 미개입 |
| `.github/workflows/incident-watch.yml` | 운영 환경 개설 시. `.claude/templates/workflows/incident-watch.yml` 을 그대로 복사. 15분마다 `상태: 장애 대응 중` 인 이슈 가운데 사람이 `/watch` 로 지정한 확인 시각이 지난 이슈의 장애 대응 에이전트를 호출. 비활성화 상태로 유지(`gh workflow disable incident-watch.yml`). 사람이 `/watch` 를 입력하면 이슈 처리 워크플로가 활성화하며, 감시 대상 장애가 없어지면 스스로 비활성화. AI 미개입 |
| `deploy/deploy.sh`, `deploy/rollback.sh`, `deploy/lib.sh` | `.claude/templates/deploy/` 를 그대로 복사. 수정하지 않음. Phase 3 의 배포 방식에 따라 배포와 롤백 순서를 수행하고, 헬스 체크를 통과해야 성공으로 처리. 카나리면 단계별 지표 확인과 자동 롤백 또는 사람 판정 대기 |
| `deploy/deploy.env` | 운영 기준 설정. 배포 방식(`STRATEGY`), 헬스 체크 주소와 대기 시간, 블루-그린의 환경별 헬스 체크 주소, 카나리의 단계별 비율, 관찰 시간, 자동 롤백 여부(`CANARY_AUTO_ROLLBACK`, 기본 0). 비밀값은 포함하지 않음 |
| `deploy/deploy.dev.env`, `deploy/deploy.staging.env` | 해당 환경에서 다른 값만 기재. 개발은 `STRATEGY=recreate` 와 헬스 체크 주소, 스테이징은 헬스 체크 주소만(배포 방식은 운영과 동일) |
| `deploy/retag.sh` | 서비스 목록이 있을 때. `.claude/templates/deploy/` 를 그대로 복사. 출시 시 서비스마다 마지막 변경 커밋의 이미지에 출시 빌드 커밋 태그를 추가. CI 는 main merge 마다 변경된 서비스의 이미지를 merge 커밋 태그로 빌드하여 푸시해야 함 |
| `deploy/platform.sh` | 배포 플랫폼의 명령. 대상 환경은 `DEPLOY_ENV`(dev, staging, production)이고 접속 정보는 그 environment 의 값. 서비스 목록이 있으면 함수가 서비스마다 호출되며 대상은 환경 변수 `SERVICE`. 배포 방식에 필요한 함수(재생성과 롤링은 `platform_deploy`, 블루-그린은 환경 조회와 배포, 트래픽 전환, 카나리는 카나리 배포, 비율 조정, 전체 전환, 중단)와 모든 방식에 필요한 `platform_migrate`(배포 대상 내부에서 마이그레이션), `platform_backup`(배포 대상 내부에서 DB 백업)을 작성. 운영 DB 가 없거나 아직 실제 데이터를 받지 않아 백업할 대상이 없으면 `platform_backup` 대신 `deploy.env` 의 `BACKUP_SKIP_REASON` 에 사유를 기재하고 그 결정과 재검토 조건을 ADR 로 기록. 운영 환경 개설 시 `operations.md` 경보별 조치 표의 초동 조치 워크플로 칸에 기재된 조치의 함수(`platform_restart`, `platform_scale`, `platform_flag_off`, `platform_maintenance`)를 작성. 컨테이너에 `APP_VERSION` 을 전달. 작성하지 않은 함수는 실패하므로 설정 전에는 아무것도 배포되지 않음 |
| `deploy/observe.sh` | `.claude/templates/deploy/` 를 그대로 복사. 수정하지 않음. P4-9 배포 후 관찰. `deploy.env` 의 `SMOKE_CMD`(운영 주소에 조회 위주의 스모크 시험), `METRIC_CMD`(구간의 지표 값 하나를 출력하는 명령. 모니터링 API 를 `MONITORING_TOKEN` 으로 호출), `METRIC_MAX_RATIO`, `OBSERVE_MINUTES` 를 작성. 배포 대상이 관찰 기능을 제공하면(설계에서 선택) `OBSERVE_MINUTES=0` |
| `deploy/canary-check.sh` | 카나리일 때만. 새 버전과 기존 버전의 지표를 모니터링 도구에서 조회하여 롤백 기준과 비교. 기준 이내 0, 초과 1, 확인 불가 그 외 |
| `deploy/backup.sh`, `deploy/migrate.sh` | `.claude/templates/deploy/` 기반. `backup.sh` 와 `migrate.sh apply` 는 `platform.sh` 의 `platform_backup`, `platform_migrate` 를 호출하여 배포 대상 내부에서 실행하므로 수정하지 않음. `migrate.sh check` 는 변경된 마이그레이션에서 데이터 손실 가능성이 있는 변경(DROP, TRUNCATE, 타입 변경 등)을 탐지하고, 스키마 변경 기록에 없는 축소면 배포 중단. `classify`, `rollback-check` 는 릴리스의 DB 변경 분류와 롤백 가능 여부 판정. `MIGRATIONS_DIR` 을 이 프로젝트의 폴더로, `DESTRUCTIVE` 와 `DATA_MIGRATION` 패턴을 이 프로젝트의 마이그레이션 도구에 맞게 수정 |
| `deploy/package/`, `deploy/package.env`, `deploy/install/` | 설치형이나 폐쇄망 제공 형태일 때. `deploy/package/` 는 `.claude/templates/deploy/package/` 를 그대로 복사(패키지 조립 `build.sh`, 설치 검증 `verify.sh`, 고객 서버용 설치, 업그레이드, 되돌리기, 진단 수집 스크립트). `package.env` 에 제품 이름, 포함 이미지, 최소 사양과 포트, 컨테이너 안의 헬스 체크와 DB 변경, 백업, 복원 명령, 필수 설정, 업그레이드를 지원하는 가장 낮은 버전(`UPGRADE_FROM_MIN`) 작성. `install/docker-compose.yml` 은 고객 서버의 실행 구성(이미지 태그 자리에 `${IMAGE_TAG}`), `install/.env.example` 은 고객이 채울 설정, `install/verify.env` 는 설치 검증용 가짜 값. 이미지는 설치형과 폐쇄망 모두 패키지에 포함되므로 고객별 이미지 저장소 접속 정보를 두지 않음. 폐쇄망이면 외부 주소(CDN, 외부 API, 사용 통계)에 접속하지 않도록 구성 |
| `docs/guides/install.md` | 설치형이나 폐쇄망 제공 형태일 때. `.claude/templates/install-guide-template.md` 기반. 요구 사양, 설치, 업그레이드, 되돌리기, 진단 수집, 폐쇄망 반입 절차 |
| `docs/engineering/schema-changes.md` | `.claude/templates/schema-changes-template.md` 기반. 확장-축소 진행 표. DB 가 있는 프로젝트만 |
| `.factory/config.yaml` 의 `ops.network.allowed` | 운영 러너 구성 시. 수정 세션의 빌드와 테스트가 사용하는 패키지 저장소, 원인 분석이 호출하는 스테이징과 모니터링 API 의 주소. 에이전트의 명령은 이 주소와 GitHub 에만 접근 |
| `.github/workflows/issue-handle.yml` | 운영 환경(`prod`) 개설 시. `.claude/templates/workflows/issue-handle.yml` 기반. 운영 프로세스(P5)의 러너. 이슈에 이벤트가 발생할 때마다 운영 커맨드 하나를 호출. `fix` 작업에 ci.yml 과 같은 빌드와 테스트 준비 단계를 추가하고, 원인 분석에 사용할 읽기 전용 토큰(모니터링, 오류 추적)이 있으면 `read` 작업의 환경 변수에 추가. 운영 접속 정보는 포함하지 않음. 활성화 상태로 유지. 첫 출시 전에는 이슈 사건을 처리하지 않고 릴리스 PR 의 롤백 판정 답변만 처리 |
| `.github/workflows/deploy-prepare.yml` | 운영 환경 개설 시. `.claude/templates/workflows/deploy-prepare.yml` 기반. `출시: 핫픽스` 수정 PR 이 merge 되면 즉시, 패치는 예약 시각에 `/deploy-prepare` 호출. 정규 릴리스는 사람이 수동 실행. 패치 예약은 비활성화 상태로 유지하며, `operations.md` 에 패치 주기가 있으면(정규 릴리스 주기가 2주를 초과하면 매주) schedule 의 주석을 해제하고 cron 을 해당 주기로 수정. `prepare` 작업에 ci.yml 과 같은 빌드와 테스트 준비 단계 추가. 스테이징 대상 시험은 `staging-test.yml` 이 수행하므로 시험 계정을 이 작업에 포함하지 않음. 스테이징이 인터넷에서 접근 가능하면 헬스 체크 확인용으로 스테이징 주소를 `ops.network.allowed` 에 추가 |
| `.github/workflows/daily-report.yml` | `.claude/templates/workflows/daily-report.yml` 기반. 일일 알림(지난 하루의 변경, 사람의 판단을 기다리는 항목, 실패한 워크플로). 알림 시각(operations.md)에 맞춰 cron 수정 |
| `.github/workflows/restore-drill.yml`, `deploy/restore-drill.sh`, `deploy/drill.env` | 운영 환경 개설 시, `operations.md` 의 정기 작업에 백업 복구 훈련이 있는 경우. `restore-drill.sh` 는 `.claude/templates/deploy/` 를 그대로 복사(수정하지 않음). `drill.env` 에 복구 시점 목표와 복구 시간 목표(`operations.md` 8.5 백업과 복구와 동일), 최신 백업 조회, 러너 내부 임시 저장소로 복원, 무결성 확인 명령 작성. 워크플로의 `drill` 환경에 백업 저장소를 읽는 비밀값만 등록(운영 저장소 접속 정보는 등록하지 않음). 첫 출시 전까지 비활성화 |
| `.github/workflows/factory-improve.yml` | 운영 환경 개설 시. `.claude/templates/workflows/factory-improve.yml` 기반. 매월과 SEV1 장애 뒤 개선 진단(개선 진단 에이전트, `/factory-improve`). 개선안은 PR 로 제출되고 사람이 댓글로 판정. 첫 출시 전까지 비활성화 |
| `.github/workflows/capacity-review.yml` | 운영 환경 개설 시. `.claude/templates/workflows/capacity-review.yml` 기반. 매월 용량 검토(용량 검토 에이전트, `/capacity-review`). 모니터링 읽기 전용 토큰을 등록. 첫 출시 전까지 비활성화 |
| `.github/workflows/dependabot-automerge.yml` | `dependabot.yml` 과 함께. `.claude/templates/workflows/dependabot-automerge.yml` 을 그대로 복사. `.factory/config.yaml` 의 `ops.dependency_automerge` 가 off 면 동작하지 않음. 활성화하려면 저장소 설정에서 자동 merge 를 허용하고, main 의 브랜치 보호에 CI 를 필수 검사로 지정 |
| `.github/dependabot.yml` | 첫 배포 환경 개설 시. `.claude/templates/github/dependabot.yml` 기반. 주간 라이브러리 업데이트 PR. 이 프로젝트의 패키지 관리자에 맞춰 수정 |
| `.github/ISSUE_TEMPLATE/bug.yml`, `feature.yml`, `config.yml` | 운영 환경 개설 시. `.claude/templates/issue-forms/` 기반. 사람이 이슈를 작성할 때의 신고 양식(재현 순서, 기대한 동작, 환경). 보안 취약점은 비공개 신고로 안내 |
| 플랫폼 설정 | 배포 대상이 요구하는 파일 (`railway.toml`, `render.yaml`, `fly.toml`, `vercel.json` 등) |
| 헬스 체크 엔드포인트 | 없으면 추가. 프레임워크 기본 기능이 있으면 기본 기능 사용. 응답에 상태와 함께 `version`(환경 변수 `APP_VERSION`), `commit`(환경 변수 `GIT_COMMIT`)을 포함 |
| `docs/engineering/operations.md` 8절 운영 절차 초안 | `.claude/templates/operations-template.md` 기준. 환경 변수와 비밀값은 `security.md` 8.1(`.claude/templates/security-template.md` 기준) |
| `deploy/runner/` | 배포 작업의 러너가 배포 전용 러너 VM 일 때. `.claude/templates/deploy/runner/` 를 그대로 복사(러너 이미지 `Dockerfile`, 작업마다 새 컨테이너를 기동하는 `runner-loop.sh`, 일회용 등록 정보를 수신하는 `jit.js`, systemd 단위, `runner.env.example`). `runner.env` 는 VM 에만 두며 커밋하지 않음(`.gitignore` 에 `deploy/runner/runner.env` 추가) |
| `deploy/server/` | 배포 대상이 VM 일 때. `.claude/templates/deploy/server/` 기반. 배포 입구 `deploy-entry.sh`(그대로 복사), 서버 준비 `setup-target.sh`(그대로 복사), 서버의 실행 구성 `compose.yml`(서비스, 포트, 헬스 체크, DB 를 이 프로젝트에 맞게 수정. 보안 기본값은 유지), `entry.env.example`(서비스, 이미지, DB 변경 명령, 백업 명령) |
| `infra/ansible/` | 배포 대상이 VM 이고 팩토리 운영 주체가 서버를 관리하는 경우. `.claude/templates/infra/ansible/` 기반. 서버 기본 설정 플레이북 `server.yml`(개방 포트, SSH 허용 주소), `inventory.ini`(환경별 서버 주소와 관리 계정), 노트북 점검 `check.sh`(그대로 복사). 회사 인프라 부서가 서버를 관리하면 생성하지 않고, 플레이북의 항목을 점검표로 해당 부서에 확인받음 |
| `.github/workflows/staging-test.yml`, `deploy/staging-test.sh`, `deploy/staging-test.env` | staging 때. `staging-test.yml` 과 `staging-test.sh` 는 그대로 복사. `staging-test.env` 에 `testing-strategy.md` 의 실행 명령(인수 테스트, 시나리오 E2E, 부하, 스모크, 원인 분석용 조회)을 작성. 워크플로의 「시험」 앞에 ci.yml 과 같은 시험 준비 단계를 추가 |
| `.github/workflows/security-weekly.yml` | 운영 환경 개설 시. `.claude/templates/workflows/security-weekly.yml` 을 그대로 복사. 주간 보안 점검(비밀값 전체 기록, 운영 이미지 재검사, 서버 설정 점검, 저장소 설정과 기준선 비교). 첫 출시 전까지 비활성화 |
| `.github/workflows/security-review.yml` | 선택. 사람이 AI 보안 리뷰 사용을 결정한 경우에만. `.claude/templates/workflows/security-review.yml` 을 그대로 복사. 저장소 멤버의 PR 에 참고용 코멘트를 작성. 필수 검사로 지정하지 않음 |

`.gitignore` 에 `.env` 가 포함되어 있는지 확인한다.

파일 목록과 diff 를 제시하고 승인받은 뒤 프로젝트에 반영한다.

---

## Phase 7: 사람의 작업과 CLI 실행

사람이 GitHub 와 메신저에서 수행할 설정의 화면 경로와 이유는 팩토리 저장소의 운영 준비 안내서(`docs/guides/operations-setup.md`)에 정의된다. 체크리스트를 제시할 때 해당 절(1 GitHub environment, 2 저장소 비밀값, 3 GitHub App, 4 메신저, 5 브랜치 보호와 저장소 설정, 6 워크플로 켜기와 끄기, 7 확인)을 함께 안내한다.

### 7.1 사람의 작업 체크리스트

배포 대상에 맞추어 사람이 수행해야 하는 작업만 선별하여 제시하며, 작업이 완료될 때마다 알려 줄 것을 요청한다.

```
직접 진행이 필요한 작업

[ ] 1. <서비스> 계정 생성 — <가입 주소>
[ ] 2. 결제 수단 등록 (무료 요금제면 생략)
[ ] 3. CLI 로그인 — 프롬프트에 입력: ! <cli> login
       브라우저가 열리면 승인해 주십시오
[ ] 4. GitHub 저장소 연결 권한 승인 — <화면 위치>
[ ] 5. GitHub 저장소 설정 > Environments 에서 이번 환경 생성(development / staging / production)
       접속 정보는 환경마다 별도로 등록합니다. 해당 환경을 지정한 워크플로만 읽습니다
       staging, production 은 Deployment branches and tags 를 Selected branches 로 변경하고 main 만 추가합니다
       (다른 브랜치에서 수정한 워크플로가 운영 비밀값을 읽지 못하도록 합니다)
[ ] 6. 이번 환경의 비밀값 입력 — 프롬프트에 하나씩 입력(<환경> 은 development / staging / production):
       ! gh secret set DEPLOY_TOKEN --env <환경>
       DB 접속 정보는 러너에 두지 않고 배포 대상의 설정에 둡니다
       입력한 값은 화면에 표시되지 않습니다
[ ] 7. 저장소 시크릿 입력(모든 워크플로가 사용):
       ! gh secret set CLAUDE_CODE_OAUTH_TOKEN        운영 러너의 Claude 인증. 값은 ! claude setup-token 으로 발급
       ! gh secret set MONITORING_TOKEN               (운영 환경, 선택) 배포 후 관찰과 원인 분석이 지표를 읽는 읽기 전용 모니터링 토큰.
                                                      없으면 배포 후 관찰은 스모크 시험만 하고 지표는 「확인 못 함」
       알림 채널의 비밀값은 7.2, GitHub App 의 비밀값은 7.3 에서 등록합니다
[ ] 8. base 브랜치 보호: PR 을 거쳐야 merge, 필수 검사로 ci 의 build, security, sast, review-checks, catalog, contracts, release-pr 지정(서비스가 여럿이면 detect, test 등 ci-services.yml 의 job),
       Require review from Code Owners 켜기(.github/CODEOWNERS 의 경로를 변경하는 PR 은 해당 담당자가 승인), 릴리스 PR 은 사람이 리뷰하고 merge
       github.plan 이 free 면 이 항목을 건너뜁니다. 비공개 Free 저장소는 브랜치 보호를 사용할 수 없으며, 자율 수준 상한(개발 A1, 운영 수정 A0)이 이를 대신합니다
[ ] 9. 저장소 설정 > Actions > General 에서 "Allow GitHub Actions to create and approve pull requests" 는 비활성화 상태로 유지합니다
       러너의 PR 은 GitHub App 토큰으로 생성하므로 불필요하며, 활성화하면 워크플로가 기본 토큰으로 PR 을 생성하고 승인할 수 있어 리뷰를 우회할 경로가 생깁니다
[ ] 10. (운영 환경) 저장소 설정 > Code security 에서 Private vulnerability reporting 활성화
[ ] 11. 저장소 설정 > Code security 에서 Dependabot alerts 와 Dependabot security updates 활성화
[ ] 12. 이미지 서명 방식: 저장소 변수 IMAGE_SIGNING 을 비워 두면 GitHub 빌드 출처 증명(attest)을 사용합니다.
       비공개 저장소에서 요금제가 출처 증명을 지원하지 않아 CI 의 서명 단계가 실패하면 cosign 으로 변경합니다:
       ! gh variable set IMAGE_SIGNING --body cosign
       ! cosign generate-key-pair      (cosign.key, cosign.pub 생성. 암호를 지정합니다)
       ! gh secret set COSIGN_PRIVATE_KEY < cosign.key
       ! gh secret set COSIGN_PASSWORD
       cosign.pub 는 deploy/cosign.pub 로 커밋하고, cosign.key 는 삭제합니다(비밀값에만 보관합니다)
[ ] 13. 정적 분석(sast)은 처음에 기록만 합니다. 첫 마일스톤에서 지적을 정리한 뒤 차단으로 변경합니다:
       ! gh variable set SAST_BLOCK --body true
[ ] 14. (배포 전용 러너 VM 일 때) 운영 준비 안내서 8절에 따라 러너 VM 을 준비하고 deploy/runner 를 설치합니다
[ ] 15. (배포 대상이 VM 일 때) 서버 관리자가 서버에서 배포 계정과 배포 입구를 생성합니다:
       ! ssh-keygen -t ed25519 -f deploy_key -C deploy-<환경> -N ""      (노트북에서. 환경마다 따로)
       서버에서: sudo bash deploy/server/setup-target.sh <앱> deploy_key.pub <러너 VM 주소>
       ! gh secret set DEPLOY_TOKEN --env <환경> < deploy_key            (개인 키는 이 비밀값에만 보관하고 삭제합니다)
       ! gh variable set DEPLOY_HOST --env <환경> --body <서버 주소>
       ! ssh-keyscan -t ed25519 <서버 주소> 의 결과를 서버 콘솔의 지문(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub)과 대조한 뒤
         gh variable set DEPLOY_KNOWN_HOSTS --env <환경> --body "<그 한 줄>"
[ ] 16. (팩토리 운영 주체가 서버를 관리할 때) 서버 기본 설정 적용과 주간 점검:
       관리 계정 키로 ! ansible-playbook -i infra/ansible/inventory.ini infra/ansible/server.yml --limit <환경> --check --diff 로 먼저 확인한 뒤 적용합니다
       관리 계정 키를 러너에 두지 않으면 노트북에서 ! bash infra/ansible/check.sh 로 점검합니다(점검 날짜를 INFRA_LAST_CHECK 에 기록.
       주간 보안 점검은 그 날짜가 security.drift_remind_days(기본 90일)를 경과하면 알립니다)
       주간 점검을 활성화하려면 environment infra 를 생성하고(main 만 허용) 관리 계정 키와 호스트 키를 등록합니다:
       ! gh secret set INFRA_SSH_KEY --env infra    ! gh variable set INFRA_KNOWN_HOSTS --env infra --body "<known_hosts 줄들>"
       ! gh variable set INFRA_DRIFT --body true
[ ] 17. (staging) environment staging-test 를 생성하고(main 만 허용) 스테이징 주소와 시험 계정을 등록합니다:
       ! gh variable set STAGING_URL --env staging-test --body <스테이징 주소>
       ! gh variable set STAGING_HEALTH_URL --env staging-test --body <스테이징 헬스 체크 주소>
       시험 계정 비밀값은 ! gh secret set <이름> --env staging-test 로 등록하고 staging-test.yml 의 「시험」 env 에 추가합니다
       스테이징이 인터넷에서 접근 불가하면 시험 전용 러너를 두고 ! gh variable set STAGING_TEST_RUNNER --body <라벨>
[ ] 18. (선택) AI 보안 리뷰를 사용하면: ! gh secret set ANTHROPIC_API_KEY (사용 한도를 건 키), ! gh variable set AI_SECURITY_REVIEW --body true

나머지는 제가 CLI 로 진행합니다.
```

### 7.2 알림 채널(메신저)

메신저는 출시 전에는 선택 사항이며 운영 환경부터 필수이다. 출시 전 알림은 대부분 일일 리포트(에이전트가 merge 한 변경, 실패한 워크플로)이므로 출시 전 자율 수준이 A2 일 때만 필요하다.

| 조건 | dev, staging | prod |
|---|---|---|
| 자율 수준 A1 이하(`github.plan` 이 `free` 면 항상 해당) | 질문하지 않음 | 메신저 선택과 모든 채널 연결(필수) |
| 자율 수준 A2 | dev 에서 메신저 선택과 일일 리포트, 배포 채널 연결 권장. 연결하지 않으면 일일 리포트는 GitHub 실행 기록에만 기록 | 나머지 채널 연결(필수) |

제품 하나에 서버(Discord) 나 워크스페이스(Slack) 하나를 둔다. 메신저는 `.factory/config.yaml` 의 `notify.messenger` 에 기재한다.

| 채널 | 종류 | 개설 시점 | 비밀값 |
|---|---|---|---|
| 일일-리포트 | 일반 채널 | dev(A2) 또는 prod | `FACTORY_CH_DAILY` |
| 배포 | Discord 는 포럼 채널, Slack 은 일반 채널(버전마다 스레드) | dev(A2) 또는 prod | `FACTORY_CH_DEPLOYS` |
| 긴급 | 일반 채널. 휴대폰 알림 활성화 | prod | `FACTORY_CH_URGENT` |
| 이슈 | Discord 는 포럼 채널, Slack 은 일반 채널(이슈마다 스레드) | prod | `FACTORY_CH_ISSUES` |
| 인프라-용량-점검, 팩토리-개선, 백업-복구-훈련 | 일반 채널 | prod | `FACTORY_CH_CAPACITY`, `FACTORY_CH_IMPROVE`, `FACTORY_CH_DRILL` |

```
알림 채널 설정 — Discord

[ ] 1. 제품의 서버를 생성하고 위 표의 채널을 생성합니다. 이슈와 배포는 「포럼」 채널로 생성합니다
[ ] 2. 채널마다 채널 설정 > 연동 > 웹후크 > 새 웹후크 를 생성하고 「웹후크 URL 복사」
[ ] 3. 채널마다 비밀값으로 등록합니다:  ! gh secret set FACTORY_CH_DAILY  (URL 입력)
[ ] 4. (선택) 포럼 채널에 태그(종류, 심각도, 출시 종류)를 생성하고 태그 ID 를 알려 주십시오. notify.discord_tags 에 기재합니다
[ ] 5. 담당자(장애, 분류, 수정, 출시, 답변)의 Discord 사용자 ID 를 알려 주십시오(사용자 설정 > 고급 > 개발자 모드 켜고 프로필에서 ID 복사)

알림 채널 설정 — Slack

[ ] 1. 제품의 워크스페이스에 위 표의 채널을 생성합니다
[ ] 2. api.slack.com/apps 에서 앱을 생성하고 봇 권한 chat:write, chat:write.customize 를 부여합니다. 워크스페이스에 설치합니다
[ ] 3. 봇 토큰(xoxb-)을 등록합니다:  ! gh secret set FACTORY_SLACK_TOKEN
[ ] 4. 채널마다 앱을 초대하고(/invite @앱이름) 채널 ID 를 비밀값으로 등록합니다:  ! gh secret set FACTORY_CH_DAILY
[ ] 5. 담당자의 Slack 멤버 ID 를 알려 주십시오(프로필 > 더보기 > 멤버 ID 복사)
```

담당자 ID 는 `.factory/config.yaml` 의 `notify.owners` 에 기재한다. 등록한 뒤 `node .claude/scripts/factory/messenger.js check` 로 누락된 비밀값을 확인하고, `messenger.js send --channel daily --level report --type 시험 --summary 연결 확인` 으로 시험 글을 전송한다. 메신저를 지정하지 않으면 `FACTORY_WEBHOOK_URL`(긴급은 `FACTORY_URGENT_WEBHOOK_URL`) 웹훅 하나로 전송한다.

Claude Code 의 채널 기능(Claude Code Channels)으로 메신저에서 노트북의 세션과 대화할 수도 있다. 운영 알림에는 필요하지 않으므로 사람이 원할 때만 별도로 설정한다.

### 7.3 GitHub App (prod. 분리 저장소 구성이면 dev)

분리 저장소 구성(`repo.layout: split`)에서는 CI 를 포함한 모든 워크플로가 작업 저장소의 재사용 워크플로로 실행되고, 러너가 App 토큰으로 작업 저장소를 받는다. 따라서 첫 `/deploy-setup`(dev)에서 App 을 만들고 제품 저장소와 작업 저장소에 함께 설치한다.

GitHub App 은 운영 러너가 이슈, PR, push 에 사용하는 토큰을 발급한다. 기본 토큰(GITHUB_TOKEN)으로 생성한 이슈, PR, merge, push 는 다른 워크플로를 시작하지 않는다. 따라서 러너가 생성한 PR 에 CI 가 실행되지 않고, 러너가 merge 한 수정 PR 이 출시 대기로 전환되지 않으며, 에이전트가 생성한 이슈가 분류되지 않는다. 앱 토큰을 사용하면 사람이 수행한 것과 같이 워크플로가 시작되며, 알림과 댓글에도 앱의 이름과 아이콘이 표시된다.

```
GitHub App 생성 — 사람이 수행합니다

[ ] 1. GitHub > Settings > Developer settings > GitHub Apps > New GitHub App
       (조직 저장소면 조직 Settings > Developer settings 에서)
[ ] 2. 이름(예: <제품명>-factory)과 아이콘을 지정합니다. 알림과 댓글에 이 이름이 표시됩니다
       Homepage URL 은 저장소 주소, Webhook 의 Active 는 끕니다
[ ] 3. Repository permissions:
         Contents: Read and write
         Issues: Read and write
         Pull requests: Read and write
         Actions: Read and write
         Workflows: 부여하지 않음(No access). 에이전트가 워크플로 파일을 변경하여 push 하지 못하도록 합니다
         Administration: Read-only. 주간 보안 점검이 러너, 배포 키, 보호 규칙, 환경, 웹훅을 조회하여 기준선과 비교합니다
         Metadata: Read-only(자동)
       Where can this GitHub App be installed: Only on this account
[ ] 4. Create GitHub App 뒤 App ID 를 확인하고, Private keys 에서 Generate a private key 로 키 파일(.pem)을 내려받습니다
       키 파일은 생성 시 한 번만 내려받을 수 있습니다. 분실하면 새 키를 생성하고, 키가 여럿이면 화면의 SHA256 지문으로 사용하지 않는 키를 식별하여 삭제합니다
[ ] 5. Install App 에서 이 저장소에만 설치합니다(Only select repositories). 분리 저장소 구성이면 작업 저장소도 함께 선택합니다
[ ] 6. 비밀값으로 등록합니다:
       ! gh secret set FACTORY_APP_ID                 App ID 숫자
       ! gh secret set FACTORY_APP_PRIVATE_KEY < <받은 .pem 파일 경로>
[ ] 7. Dependabot 자동 merge(ops.dependency_automerge)를 활성화하려면 같은 두 값을 Dependabot 비밀값에도 등록합니다:
       ! gh secret set FACTORY_APP_ID --app dependabot
       ! gh secret set FACTORY_APP_PRIVATE_KEY --app dependabot < <받은 .pem 파일 경로>
[ ] 8. 내려받은 .pem 파일은 비밀값에 등록한 뒤 삭제합니다

  화면 경로: 운영 준비 안내서 3절
```

워크플로는 작업마다 `actions/create-github-app-token` 으로 유효 기간 1시간의 토큰을 발급하며, 작업에 필요한 권한만 부여한다. 수정 작업의 토큰에는 이슈 권한을 부여하지 않는다. 앱이 작성한 댓글은 `<앱 이름>[bot]` 으로 표시되며, 러너는 이 이름의 댓글만 대기 표시와 분석 결과로 인식한다.

### 7.4 CLI 로 진행

사람의 작업이 완료되면 순서대로 실행하고 결과를 한 줄씩 보고한다.

1. 로그인 상태 확인 (`gh auth status`, `<cli> whoami`)
2. 프로젝트와 서비스 생성
3. DB 생성과 접속 정보 연결 (접속 문자열은 플랫폼 변수로 연결하고 출력하지 않는다)
4. 환경 변수 등록 (시크릿이 아닌 것). GitHub environment 변수: `gh variable set SERVER --env <환경> --body <값>`
5. 무작위 생성 시크릿 등록 (출력하지 않고 파이프로)
6. CI 시크릿 등록 확인 (`gh secret list`, `gh secret list --env <환경>`)
7. 도메인 연결 (있으면)
8. 운영 환경 개설 시: 이슈 라벨을 생성한다(`node .claude/scripts/factory/labels.js sync`). `factory-improve.yml`, `capacity-review.yml`, `restore-drill.yml`, `security-weekly.yml` 을 등록한 뒤 첫 출시 전까지 비활성화한다(`gh workflow disable factory-improve.yml`, `gh workflow disable capacity-review.yml`, `gh workflow disable restore-drill.yml`, `gh workflow disable security-weekly.yml`). `incident-watch.yml` 은 비활성화 상태로 유지한다(`gh workflow disable incident-watch.yml`). 사람이 `/watch` 를 입력하면 이슈 처리 워크플로가 활성화한다. GitHub App 비밀값(`FACTORY_APP_ID`, `FACTORY_APP_PRIVATE_KEY`)과 긴급, 이슈 채널 비밀값이 있는지 `gh secret list` 와 `messenger.js check` 로 확인한다. 비활성화한 워크플로는 첫 출시의 P4-11 출시 마감(`/deploy-close`)이 활성화한다. `issue-handle.yml` 은 첫 출시의 롤백 판정 답변을 처리해야 하므로 활성화 상태로 유지한다

CLI 로 수행할 수 없는 설정이 남으면 규칙 3 을 따른다.

---

## Phase 8: 첫 배포와 리허설

1. 로컬에서 `docker compose up` 으로 앱과 DB 가 실행되고 헬스 체크가 통과하는지 확인한다.
2. PR 을 생성하여 파이프라인이 실행되는지 확인한다. 실패하면 로그를 분석하여 수정한다.
3. 이번 환경에 배포하고 헬스 체크와 스모크 테스트를 확인한다. 헬스 체크 응답의 `commit` 이 배포한 커밋과 같은지, GitHub 배포 기록에 해당 커밋이 성공으로 기록되었는지 확인한다.
   - dev: PR 을 merge 하여 `ci.yml` 과 `deploy-dev.yml` 이 순서대로 실행되는지 확인한다
   - staging: `gh workflow run deploy-staging.yml -f commit=<커밋>` 으로 실행한다. 운영과 같은 배포 방식으로 교체되는지 확인한다
   - prod: 명령을 제시하고 승인받은 뒤 진행한다
4. **롤백을 1회 이상 실행한다.** 이전 버전으로 되돌리고 새 버전을 다시 배포한다. 실행 이력이 없는 롤백은 장애 시 동작을 보장할 수 없다.
   - 헬스 체크가 실패를 탐지하는지 확인한다. 헬스 체크가 실패하는 버전(예: 기동 시 종료하는 설정)으로 배포하여 `deploy.sh` 가 실패로 종료되는지 확인한다
   - 카나리면 `canary-check.sh` 가 지표를 조회하여 기준 이내와 초과를 구분하는지 확인한다
   - `migrate.sh apply` 와 `backup.sh` 가 배포 대상 내부에서 실행되는지 확인한다
   - 배포 입구를 사용하면 형식에 맞지 않는 명령이 거부되는지 확인한다(예: `entry deploy app latest 1.0.0` 이 「다이제스트 형식이 아니다」로 종료되어야 한다)
5. 서버 설치형이나 폐쇄망이면 `bash deploy/package/verify.sh <현재 버전> <커밋>` 으로 새 설치와 폐쇄망 설치를 시험한다. 고객 서버와 같은 운영체제의 깨끗한 VM 에 안내서(`docs/guides/install.md`)만 참조하여 1회 설치한다. 안내서에서 누락된 절차가 이 과정에서 확인된다

6. 운영 환경이면 저장소 보안 설정의 기준선을 생성한다: `node .claude/scripts/factory/security-audit.js baseline`(관리 설정 읽기 권한의 토큰으로). 셀프호스티드 러너, 배포 키, 보호 규칙, 환경이 의도대로인지 사람이 확인한 뒤 `.factory/security-baseline.json` 을 커밋한다. 주간 보안 점검은 이 기준선과 비교한다. 설정을 의도적으로 변경하면 기준선을 다시 생성하여 커밋한다

리허설 날짜를 `docs/engineering/operations.md` 상단의 「마지막 배포 리허설」에 기록한다.

---

## Phase 9: 문서 확정

1. `docs/engineering/infrastructure.md` 와 `docs/engineering/operations.md` 8절 운영 절차 확정. `infrastructure.md` 1절 개요가 실제 구성과 일치하는지 재확인한다.
2. `docs/engineering/infrastructure.md` 배포 다이어그램이 실제 구성과 다르면 수정한다.
3. `docs/engineering/data-architecture.md` 7절 스키마 변경을 `operations.md` 8.4 DB 마이그레이션과 일치시킨다.
4. `docs/decisions/` 에 ADR 파일을 생성한다. 태그는 `[infra]`. 마이그레이션 적용 방법과, 규칙 6 에 따라 설계 결정을 변경했으면 해당 결정마다 한 건. 배포 대상과 배포 전략의 ADR 은 설계(P2-16 배치 설계)에서 기록한다.
5. `AGENTS.md` 의 기술 스택 배포 항목과 `docs/engineering/conventions.md`(Phase 5 에서 추출한 규칙)를 갱신한다.
6. 템플릿에서 만든 파일(배포 스크립트, 워크플로, 서버와 러너 구성)을 설치 기록에 등록한다: `node .claude/scripts/factory/factory-update.js scan`. 설치 기록(`.factory/installed-templates.json`)에는 파일마다 원본 템플릿, 설치 버전, 처리 방식(그대로 복사한 파일은 copy, 제품에 맞게 수정한 파일은 base)이 기록되며, `/factory-update` 가 새 팩토리 버전을 반영할 때 사용한다. 그대로 복사한 템플릿을 제품에 맞게 수정했으면 해당 항목의 `mode` 를 `base` 로 변경한다.

```
✅ 배포 준비 완료 — <환경>

배포 대상: <서비스>
배포 전략: <전략>
파이프라인: <단계 수>단계, 운영 배포는 <트리거>
DB 마이그레이션: <도구>, <적용 시점>
롤백 리허설: 성공 (<YYYY-MM-DD>)

직접 진행하신 작업: <체크리스트 요약>

문서:
- docs/engineering/operations.md 운영 절차
- docs/engineering/infrastructure.md 배포 다이어그램 <갱신 / 유지>
- docs/decisions/ ADR N건

다음 단계:
- 슬라이스 PR 제출: /slice-close
- 다음 환경 구성: /deploy-setup staging, /deploy-setup prod
```

---

## 재실행

| 재실행 사유 | 수행 Phase |
|---|---|
| 새 환경 추가 | 1 (변경 사항만), 2, 3, 6, 7, 8, 9 |
| 설계의 배포 방식 변경(목표 성숙도 상향) | 1 부터. 변경된 결정이 적용되는 환경마다 |
| 배포 대상 이전 | 1 부터. 설계가 이전을 결정한 뒤. 데이터 이전 계획 별도 수립 |
| 배포나 마이그레이션 사고 | 원인 확인 후 `operations.md` 8.3 롤백 절차나 8.4 DB 마이그레이션에 상황 추가. 절차에 오류가 있으면 해당 Phase |

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| `system-architecture.md` 없음 | `/kickoff` 안내 후 중단 |
| 설계에 배포 방식이 없음 | `/design-start` 의 P2-16 배치 설계(출시 뒤면 `/release-start` 의 재설계)로 보완하도록 안내 후 중단 |
| 설계와 다른 사실 발견 | 규칙 6. 중단하고 사람에게 알림 |
| 사용자가 키를 대화에 입력함 | 해당 값 사용 금지. 노출된 것으로 간주하여 교체를 권고하고 규칙 2 의 방식으로 재등록 안내 |
| CLI 로그인 실패 | 사용자가 `! <cli> login` 을 직접 실행하도록 안내. 토큰 방식이면 토큰도 사용자가 직접 입력 |
| 무료 요금제로 요구 충족 불가 | 한도와 필요량을 비교하여 제시하고 유료 요금제나 다른 대상 제안 |
| 사내 규정으로 외부 배포가 불가하고 사내 인프라 절차가 불명확함 | 인프라 담당 부서에 요청할 내용(필요한 서버 사양, 포트, 접근 경로, DB)을 문서로 작성하여 제공 |
| 파이프라인이 반복 실패 | 로컬에서 같은 명령으로 재현 후 수정. 3회를 초과하여 실패하면 `/issue-analyze` |
| 마이그레이션이 운영에서 실패 | 앱 배포 중단 후 `operations.md` 8.4 의 마이그레이션 실패 대응 수행. 절차가 없으면 사용자와 복구한 뒤 해당 절에 추가 |
| 이 커맨드가 지원하지 않는 제공 형태 | 규칙 7 |

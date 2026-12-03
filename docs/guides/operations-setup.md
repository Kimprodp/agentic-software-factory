# 운영 준비 안내서

운영 러너(GitHub Actions 에서 실행되는 이슈 처리, 출시 준비, 배포, 일일 리포트, 개선 진단)가 동작하려면 사람이 GitHub 와 메신저에서 사전 설정을 완료해야 한다. `/deploy-setup` 은 환경을 구성할 때 이 안내서의 절을 순서대로 안내하며, 구성이 끝나면 누락된 설정을 확인한다.

| 절 | 설정 내용 | 설정 시점 |
|---|---|---|
| [1. GitHub environment](#1-github-environment) | 환경별 접속 정보를 보관할 environment 생성 | `/deploy-setup dev`, `staging`, `prod` 마다 해당 환경 |
| [2. 저장소 비밀값](#2-저장소-비밀값) | 모든 워크플로가 사용하는 비밀값 입력 | `/deploy-setup dev` |
| [3. GitHub App](#3-github-app) | 러너가 이슈, PR, push 에 사용하는 앱의 생성과 설치 | `/deploy-setup prod` |
| [4. 메신저](#4-메신저) | 알림 채널 생성과 연결 | `prod`. 출시 전 자율 수준이 A2 이면 `dev` 에서 일일-리포트와 배포 채널을 먼저 구성 |
| [5. 브랜치 보호와 저장소 설정](#5-브랜치-보호와-저장소-설정) | main 보호, 필수 검사, Actions 와 보안 설정 | `/deploy-setup dev` |
| [6. 워크플로 켜기와 끄기](#6-워크플로-켜기와-끄기) | 첫 출시 전까지 비활성화할 워크플로 | `/deploy-setup prod` |
| [7. 확인](#7-확인) | 누락된 비밀값과 연결 상태 확인 | 각 절의 설정 완료 후 |
| [8. 배포 전용 러너 VM](#8-배포-전용-러너-vm) | 사내 서버 배포 시 배포 작업을 실행할 러너 | 설계의 「배포 작업의 러너」가 배포 전용 러너 VM 일 때, 해당 환경의 `/deploy-setup` |
| [9. 배포 대상 서버](#9-배포-대상-서버) | 서버 기본 설정, 배포 계정과 배포 입구 | 배포 대상이 VM 일 때, 해당 환경의 `/deploy-setup` |
| [10. 스테이징 대상 시험](#10-스테이징-대상-시험) | 스테이징 시험을 실행할 environment 와 러너 | `/deploy-setup staging` |
| [11. 주간 보안 점검](#11-주간-보안-점검) | 저장소 설정 기준선, 서버 설정 점검 | `/deploy-setup prod` |
| [12. AI 보안 리뷰(선택)](#12-ai-보안-리뷰선택) | 멤버 PR 에 대한 참고용 AI 보안 리뷰 | 사람이 사용을 결정한 경우 |

비밀값은 터미널의 Claude Code 프롬프트에서 `! gh secret set <이름>` 으로 입력한다. 이 방식으로 값을 붙여 넣으면 값이 화면과 대화 기록에 기록되지 않는다. GitHub 화면에서도 입력할 수 있다: 저장소 Settings > Secrets and variables > Actions > New repository secret.

## 1. GitHub environment

접속 정보는 환경별로 분리해 보관한다. 워크플로의 job 은 지정된 environment 의 값만 읽으므로, 같은 배포 스크립트가 환경마다 다른 대상에 배포한다.

1. 저장소 Settings > Environments > New environment
2. 이름을 `development`, `staging`, `production` 중 대상 환경으로 지정하고 Configure environment
3. Environment secrets 에 배포 대상의 토큰을 입력한다. 터미널에서는 `! gh secret set DEPLOY_TOKEN --env <환경>`
4. Environment variables 에 비밀이 아닌 값(서버 주소, 도메인)을 입력한다. `/deploy-setup` 이 `gh variable set <이름> --env <환경> --body <값>` 으로 입력한다
5. `staging`, `production` 은 Deployment branches and tags 를 Selected branches and tags 로 변경하고 `main` 만 추가한다. 두 environment 의 비밀값을 읽는 작업은 모두 `main` 에서 시작한다(스테이징 배포, 초동 조치, 롤백은 `main` 에서 수동 실행, 운영 배포는 `main` 의 push). 따라서 다른 브랜치에서 워크플로를 수정해 실행해도 운영과 스테이징 비밀값을 읽을 수 없다

DB 접속 정보는 러너가 아닌 배포 대상의 설정에 보관한다. 운영 반영의 승인은 릴리스 PR 의 merge 로 이루어지므로 `production` 에는 Required reviewers 를 설정하지 않는다.

## 2. 저장소 비밀값

| 이름 | 용도 | 입력 절 |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | 에이전트 세션의 Claude 인증. 값은 `! claude setup-token` 으로 발급 | 2 |
| `MONITORING_TOKEN` | (선택) 배포 후 관찰과 원인 분석이 지표 조회에 사용하는 읽기 전용 토큰. 미설정 시 배포 후 관찰은 스모크 시험만 수행 | 2 |
| `FACTORY_APP_ID`, `FACTORY_APP_PRIVATE_KEY` | 팩토리 GitHub App | 3 |
| `FACTORY_CH_<채널>` | 알림 채널. Discord 는 웹훅 주소, Slack 은 채널 ID | 4 |
| `FACTORY_SLACK_TOKEN` | Slack 봇 토큰 | 4 |
| `FACTORY_WEBHOOK_URL`, `FACTORY_URGENT_WEBHOOK_URL` | 메신저 미지정 시 모든 알림의 발송 웹훅(긴급 알림은 후자) | 4 |
| `COSIGN_PRIVATE_KEY`, `COSIGN_PASSWORD` | (저장소 변수 `IMAGE_SIGNING` 이 cosign 일 때) 이미지 서명 키와 암호 | 5 |
| `ANTHROPIC_API_KEY` | (선택) AI 보안 리뷰(`security-review.yml`)의 Claude API 키. 사용 한도 설정 필수 | 12 |

저장소 변수(Settings > Secrets and variables > Actions > Variables)도 사용한다.

| 이름 | 의미 | 기본값 |
|---|---|---|
| `IMAGE_SIGNING` | 이미지 서명 방식. `attest`(GitHub 빌드 출처 증명) 또는 `cosign`(키 서명). 배포 워크플로는 이 방식으로 서명이 확인된 이미지만 배포 | 미설정 시 `attest` |
| `SAST_BLOCK` | `true` 이면 정적 분석(`sast`)이 해당 변경의 ERROR 등급 지적에서 실패 | 미설정 시 기록만 수행 |
| `SAST_CONFIG` | 정적 분석 규칙(여러 개는 공백으로 구분) | `p/default` |
| `CLAUDE_CODE_VERSION` | 러너에 설치할 Claude Code 버전 | 팩토리 지정 버전 |
| `DEPLOY_RUNNER` | 배포 작업을 실행할 러너 라벨(8절) | GitHub 제공 러너 |
| `STAGING_TEST_RUNNER` | 스테이징 대상 시험을 실행할 러너 라벨(10절). 배포 러너와 별도의 러너 | GitHub 제공 러너 |
| `INFRA_DRIFT` | `true` 이면 주간 보안 점검이 서버 설정을 점검(11절) | 비활성 |
| `AI_SECURITY_REVIEW` | `true` 이면 멤버 PR 에 AI 보안 리뷰 코멘트 작성(12절) | 비활성 |

## 3. GitHub App

팩토리 GitHub App 은 러너가 이슈, PR, 댓글, push 에 사용하는 토큰을 발급한다. 기본 토큰(`GITHUB_TOKEN`)으로 생성한 이슈, PR, merge, push 는 다른 워크플로를 시작하지 않는다. 앱 토큰을 사용하면 러너가 생성한 PR 에서 CI 가 실행되고, 에이전트가 생성한 이슈가 분류되며, merge 가 개발 환경 배포를 시작한다. 알림과 댓글에는 앱의 이름과 아이콘이 표시된다.

1. GitHub 오른쪽 위 프로필 > Settings > Developer settings > GitHub Apps > New GitHub App. 조직 저장소이면 조직의 Settings > Developer settings 에서 생성한다
2. GitHub App name 에 이름(예: `<제품명>-factory`)을 입력한다. Homepage URL 은 저장소 주소다. Webhook 의 Active 는 해제한다
3. Repository permissions 를 지정한다

   | 권한 | 값 |
   |---|---|
   | Contents | Read and write |
   | Issues | Read and write |
   | Pull requests | Read and write |
   | Actions | Read and write |
   | Workflows | 미부여(No access) |
   | Administration | Read-only |
   | Metadata | Read-only(자동) |

   Administration 읽기 권한은 주간 보안 점검이 셀프호스티드 러너, 배포 키, 보호 규칙, 환경, 웹훅을 읽어 기준선과 비교하는 용도로만 사용한다(11절). 쓰기 권한은 부여하지 않는다

   Workflows 권한이 없으면 GitHub 는 앱 토큰으로 워크플로 파일(`.github/workflows/`)을 변경하는 push 를 거부한다. 워크플로 파일은 러너가 실행할 명령과 전달받을 비밀값을 정의하므로, 에이전트가 오도되더라도 워크플로를 변경할 수 없도록 권한을 제한한다. 워크플로 수정은 사람이 PR 로 수행한다(5절의 CODEOWNERS)

4. Where can this GitHub App be installed 는 Only on this account. Create GitHub App
5. 생성한 앱 화면에서 App ID 를 확인하고, Private keys > Generate a private key 로 키 파일(`.pem`)을 내려받는다. 키 파일은 생성 시 한 번만 내려받을 수 있다. 분실하면 새 키를 생성하고 사용하지 않는 키는 Delete 로 삭제한다. 키가 여러 개이면 화면의 SHA256 지문과 내려받은 파일의 지문을 대조해 삭제할 키를 결정한다

   ```
   openssl rsa -in <받은 .pem 경로> -pubout -outform DER | openssl sha256 -binary | openssl base64
   ```
6. 왼쪽 Install App > Install > Only select repositories 에서 해당 저장소만 선택한다
7. 비밀값을 입력한다

   ```
   ! gh secret set FACTORY_APP_ID                              App ID 숫자
   ! gh secret set FACTORY_APP_PRIVATE_KEY < <받은 .pem 경로>
   ```

8. Dependabot 자동 merge(`ops.dependency_automerge`)를 활성화하려면 같은 두 값을 Dependabot 비밀값에도 입력한다. Dependabot 이 생성한 PR 의 워크플로는 저장소 비밀값이 아니라 Dependabot 비밀값을 읽는다

   ```
   ! gh secret set FACTORY_APP_ID --app dependabot
   ! gh secret set FACTORY_APP_PRIVATE_KEY --app dependabot < <받은 .pem 경로>
   ```

   화면에서는 Settings > Secrets and variables > Dependabot > New repository secret
9. 내려받은 `.pem` 파일은 비밀값 입력 후 삭제한다

워크플로는 job 마다 `actions/create-github-app-token` 으로 유효 시간 1시간의 토큰을 발급하며, 해당 job 에 필요한 권한만 부여한다. 앱이 작성한 댓글은 `<앱 이름>[bot]` 으로 표시되며, 러너는 이 이름의 댓글만 대기 표시와 분석 결과로 인식한다.

## 4. 메신저

제품 하나에 Discord 서버 또는 Slack 워크스페이스 하나를 할당한다. 메신저 종류는 `.factory/config.yaml` 의 `notify.messenger` 에 `discord` 또는 `slack` 으로 지정한다.

| 채널 | 종류 | 개설 시점 | 비밀값 |
|---|---|---|---|
| 일일-리포트 | 일반 채널 | dev(A2) 또는 prod | `FACTORY_CH_DAILY` |
| 배포 | Discord 는 포럼 채널, Slack 은 일반 채널. 버전마다 스레드 | dev(A2) 또는 prod | `FACTORY_CH_DEPLOYS` |
| 긴급 | 일반 채널. 휴대폰 알림 활성화 | prod | `FACTORY_CH_URGENT` |
| 이슈 | Discord 는 포럼 채널, Slack 은 일반 채널. 이슈마다 스레드 | prod | `FACTORY_CH_ISSUES` |
| 인프라-용량-점검 | 일반 채널 | prod | `FACTORY_CH_CAPACITY` |
| 팩토리-개선 | 일반 채널. 개선 진단과 개선 반영 결과 | prod | `FACTORY_CH_IMPROVE` |
| 백업-복구-훈련 | 일반 채널 | prod | `FACTORY_CH_DRILL` |

### Discord

1. 제품의 서버를 생성하고 위 표의 채널을 생성한다. 이슈와 배포 채널은 채널 만들기에서 「포럼」 을 선택한다
2. 채널마다 채널 편집(톱니) > 연동 > 웹후크 > 새 웹후크 > 웹후크 URL 복사
3. 채널마다 비밀값으로 입력한다: `! gh secret set FACTORY_CH_DAILY` 실행 후 URL 을 붙여 넣는다
4. (선택) 포럼 채널에 태그(종류, 심각도, 출시 종류)를 생성하면 스레드에 태그가 적용된다. 태그 ID 는 `.factory/config.yaml` 의 `notify.discord_tags` 에 `{ 이름: ID }` 형식으로 기재한다. 태그 ID 는 Discord 봇 토큰으로 `GET https://discord.com/api/v10/channels/<포럼 채널 ID>` 를 호출해 응답의 `available_tags` 에서 확인한다. 태그를 사용하지 않으면 비워 둔다
5. 담당자의 사용자 ID 를 수집한다: 사용자 설정 > 고급 > 개발자 모드를 활성화하고, 해당 사람의 프로필에서 사용자 ID 복사

### Slack

1. 제품의 워크스페이스에 위 표의 채널을 생성한다
2. api.slack.com/apps > Create New App > From scratch. OAuth & Permissions > Bot Token Scopes 에 `chat:write`, `chat:write.customize` 를 추가하고 Install to Workspace
3. Bot User OAuth Token(`xoxb-` 로 시작)을 입력한다: `! gh secret set FACTORY_SLACK_TOKEN`
4. 채널마다 `/invite @<앱 이름>` 으로 앱을 초대한다. 채널 이름 클릭 > 정보 맨 아래의 채널 ID 를 복사해 비밀값으로 입력한다: `! gh secret set FACTORY_CH_DAILY`
5. 담당자의 멤버 ID 를 수집한다: 프로필 > 더보기(⋮) > 멤버 ID 복사

### 담당자

담당자 ID 는 `.factory/config.yaml` 의 `notify.owners` 에 역할(incident 장애, triage 분류, fix 수정, release 출시, reply 답변)별로 기재한다. 요청과 긴급 알림은 해당 역할의 담당자를 호출한다.

## 5. 브랜치 보호와 저장소 설정

1. Settings > Branches > Add branch protection rule(또는 Settings > Rules > Rulesets). Branch name pattern 은 `main`
   - Require a pull request before merging
   - Require status checks to pass: `build`, `security`, `sast`, `review-checks`, `catalog`, `contracts`, `release-pr`(`ci.yml` 의 job. 한 번 실행된 뒤에 목록에 표시됨)
     - `security`: 비밀값, 의존성 취약점, 워크플로를 검사하며, 도구나 잠금 파일이 없으면 실패한다
     - `sast`: 정적 분석이다. 저장소 변수 `SAST_BLOCK` 이 true 가 되기 전에는 지적을 기록만 하며, 도구가 실행되지 못한 경우에만 실패한다
     - `review-checks`: 시험 약화(시험 삭제, 건너뛰기)와 레지스트리에 없는 새 의존성에서 실패한다
     - `catalog`: 모듈 카탈로그 규칙과, 카탈로그에서 생성한 경계 규칙 파일과 카탈로그의 일치 여부를 검사한다
     - `contracts`: OpenAPI 계약의 하위 호환성을 검사한다. `catalog` 와 `contracts` 는 카탈로그나 계약이 아직 없으면 통과한다
     - `release-pr`: 릴리스 PR 이 아니면 건너뛰며, 건너뛴 검사는 통과로 처리된다
   - Require review from Code Owners. `.github/CODEOWNERS` 의 경로(`.github/`, `.claude/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, `deploy/`)를 변경하는 PR 은 지정된 담당자의 승인이 있어야 merge 된다. 담당자는 `.factory/config.yaml` 의 `code_owners` 에 정의된다
2. Settings > Actions > General > Workflow permissions 의 Allow GitHub Actions to create and approve pull requests 는 해제 상태로 유지한다. 러너의 PR 은 GitHub App 토큰으로 생성하므로 이 설정이 필요하지 않으며, 활성화하면 워크플로가 기본 토큰으로 PR 을 생성하고 승인할 수 있어 리뷰를 우회하는 경로가 생긴다
3. Settings > Code security 에서 Dependabot alerts, Dependabot security updates, Private vulnerability reporting(운영 환경)을 활성화한다
4. 이미지 서명. `IMAGE_SIGNING` 을 비워 두면 CI 가 GitHub 빌드 출처 증명을 적용한다. 비공개 저장소의 요금제가 출처 증명을 지원하지 않으면 CI 의 「서명(GitHub 빌드 출처 증명)」 단계가 실패한다(요금제별 지원 범위는 확인되지 않았다). 이 경우 키 서명으로 전환한다
   ```
   gh variable set IMAGE_SIGNING --body cosign
   cosign generate-key-pair           # cosign.key, cosign.pub. 암호를 정한다
   gh secret set COSIGN_PRIVATE_KEY < cosign.key
   gh secret set COSIGN_PASSWORD
   ```
   `cosign.pub` 는 `deploy/cosign.pub` 로 커밋하고 `cosign.key` 는 삭제한다. 비공개 저장소의 이름이 공개되지 않도록 서명은 공개 투명성 로그에 기록하지 않는다
5. 정적 분석은 처음에는 기록만 수행한다. 첫 마일스톤에서 기존 지적을 정리한 뒤(수정하거나, 오탐은 해당 줄에 `nosemgrep: <규칙 ID>` 와 사유를 기재) `gh variable set SAST_BLOCK --body true` 로 차단을 활성화한다

개인 계정 Free 의 비공개 저장소에서는 브랜치 보호와 규칙 집합(rulesets)을 사용할 수 없다. environment, environment 비밀값, 배포 브랜치 제한은 사용할 수 있다. 이 경우 설정의 `github.plan` 을 `free` 로 지정하면 자율 수준 상한(개발 A1, 운영 수정 A0)이 적용되어, 사람이 아닌 주체가 main 을 변경하는 자동화가 허용되지 않는다. 주간 보안 점검은 PR 을 거치지 않은 main 커밋을 알린다. 유료 요금제로 전환하면 이 절의 설정을 적용하고 `/factory-config` 로 `github.plan` 을 `paid` 로 변경한다.

## 6. 워크플로 켜기와 끄기

`/deploy-setup prod` 는 워크플로를 등록한 뒤 아래 상태로 설정한다. 운영 프로세스는 첫 출시 이후에 시작된다.

| 워크플로 | 첫 출시 전 상태 | 활성화 주체 |
|---|---|---|
| `issue-handle.yml` | 활성. 첫 출시의 롤백 판정 응답 처리 | — |
| `factory-improve.yml`, `capacity-review.yml`, `restore-drill.yml`, `security-weekly.yml` | 비활성 | 첫 출시의 P4-11 출시 마감(`/deploy-close`) |
| `incident-watch.yml` | 비활성 | 사람이 장애 이슈에 `/watch` 를 작성하면 이슈 처리 워크플로가 활성화하고, 관찰 중인 장애가 없으면 비활성화 |

수동 전환 명령: `gh workflow disable <파일>`, `gh workflow enable <파일>`. 화면에서는 Actions > 워크플로 선택 > 오른쪽 위 ⋯ > Disable workflow.

## 7. 확인

```
gh secret list                                        저장소 비밀값
gh secret list --env production                       환경 비밀값
gh secret list --app dependabot                       Dependabot 비밀값(자동 merge 를 켰을 때)
node .claude/scripts/factory/messenger.js check       빠진 채널 비밀값
node .claude/scripts/factory/messenger.js send --channel daily --level report --type 시험 --summary 연결 확인
node .claude/scripts/factory/labels.js sync           이슈 라벨 생성(운영 환경을 열 때)
```

러너의 Claude Code 는 팩토리가 지정한 버전으로 설치된다(`.claude/scripts/factory/claude-code.js`). 팩토리의 새 버전을 기다리지 않고 변경하려면 저장소 변수에 정확한 버전을 지정한다: `gh variable set CLAUDE_CODE_VERSION --body <버전>`.

## 8. 배포 전용 러너 VM

배포 대상이 인터넷에서 접근할 수 없는 위치(사내 서버, 비공개 서브넷)에 있으면 GitHub 제공 러너는 배포 대상에 접속할 수 없다. 이 경우 배포 작업(배포, 롤백, 초동 조치, 백업 복구 훈련, 서버 설정 점검)만 사내의 배포 전용 러너 VM 에서 실행한다. 빌드, 시험, 에이전트 작업은 계속 GitHub 제공 러너에서 실행된다. 운영 서버에는 러너를 설치하지 않는다(사유: `.claude/skills/system-architecture/deployment.md` 7절).

러너는 작업마다 새 컨테이너로 기동되며 작업이 끝나면 삭제된다(`deploy/runner/`). VM 에는 등록 자격 증명만 보관되며, 컨테이너에는 일회용 등록 정보만 전달된다.

1. 운영 서버와 별도의 VM 을 준비한다(Ubuntu, Docker, Node 20 이상). 이 VM 의 외부 연결은 GitHub(`github.com`, `api.github.com`, `*.actions.githubusercontent.com`, `objects.githubusercontent.com`), 이미지 저장소(`ghcr.io`, `pkg-containers.githubusercontent.com`), 배포 대상의 SSH 로만 허용한다
2. 러너 관리 계정을 생성한다: `sudo useradd -m -G docker deploy-runner`, `sudo install -d -o deploy-runner -m 700 /opt/deploy-runner`. 저장소의 `deploy/runner/` 파일을 `/opt/deploy-runner/` 에 복사한다
3. 러너 이미지를 빌드한다: `docker build -t deploy-runner:2.338.2 /opt/deploy-runner`
4. 등록 자격 증명을 결정한다
   - 조직 저장소(권장): 조직 Settings > Developer settings > GitHub Apps 에서 러너 관리용 앱을 생성하고, Organization permissions 중 Self-hosted runners 만 Read and write 로 부여한다. 앱을 조직에 설치하고 비밀 키를 `/etc/deploy-runner/app.pem`(소유자 deploy-runner, 권한 600)에 저장한다. 조직 Settings > Actions > Runner groups 에서 해당 저장소 전용 그룹을 생성하고 그룹 번호를 기록한다
   - 개인 저장소와 시운전: 저장소 관리 권한이 있는 사람의 토큰(`gh auth token`)을 사용한다. 저장소 수준의 러너 등록은 저장소 관리 권한을 요구하므로 운영 환경에는 사용하지 않는다
5. `runner.env.example` 을 `/opt/deploy-runner/runner.env`(권한 600)로 복사해 러너 이미지, 저장소 또는 조직, 라벨(`deploy-<제품명>`), 러너 그룹 번호, 자격 증명을 기재한다
6. 시험 실행한다: `sudo -u deploy-runner RUNNER_ONCE=1 bash /opt/deploy-runner/runner-loop.sh`. 저장소 Settings > Actions > Runners 에 러너가 표시되면 Ctrl+C 로 종료한다. 등록 정보는 작업을 받지 않아도 유지되므로 화면에서 삭제한다
7. systemd 서비스로 상시 실행한다: `sudo cp /opt/deploy-runner/deploy-runner.service /etc/systemd/system/`, `sudo systemctl enable --now deploy-runner`
8. 저장소 변수에 라벨을 지정한다: `gh variable set DEPLOY_RUNNER --body deploy-<제품명>`. 배포 작업만 이 러너에 할당된다

## 9. 배포 대상 서버

배포 대상이 VM 이면 서버 기본 설정과 배포 입구를 구성한다.

서버 기본 설정(제품 팀이 서버를 관리하는 경우): `infra/ansible/server.yml` 은 SSH 키 로그인만 허용하고 root 로그인을 차단하며, 방화벽에서 필요한 포트만 개방하고 자동 보안 업데이트와 Docker 를 설치한다. 관리 계정 키로 점검 모드를 먼저 실행한 뒤 적용한다.

```
ansible-playbook -i infra/ansible/inventory.ini infra/ansible/server.yml --limit staging --check --diff
ansible-playbook -i infra/ansible/inventory.ini infra/ansible/server.yml --limit staging
```

운영 서버는 스테이징에 먼저 적용하고, 사람이 점검 결과를 검토해 승인한 뒤 적용한다. 회사 인프라 부서가 서버를 관리하면 플레이북을 적용하지 않고 플레이북의 항목을 점검표로 확인받는다.

배포 계정과 배포 입구: 배포 러너는 서버의 배포 계정(`deploy`)으로 SSH 접속하며, 배포 키로는 배포 입구(`deploy-entry.sh`)만 실행할 수 있다.

1. 노트북에서 환경마다 배포 키를 생성한다: `ssh-keygen -t ed25519 -f deploy_key -C deploy-<환경> -N ""`
2. 서버 관리자가 서버에서 `sudo bash deploy/server/setup-target.sh <앱> deploy_key.pub <러너 VM 주소>` 를 실행한다. 실행 결과로 배포 계정, `/opt/<앱>/` 의 배포 입구와 설정, 키의 실행 제한(forced command, 포트와 에이전트 전달 금지, 러너 VM 주소에서만 접속 허용)이 생성된다
3. 서버의 `/opt/<앱>/entry.env` 와 `compose.yml` 에 서비스, 이미지, DB 변경 명령, 백업 명령을 기재한다
4. 개인 키를 environment 비밀값에 입력한 뒤 삭제한다: `! gh secret set DEPLOY_TOKEN --env <환경> < deploy_key`
5. 서버 주소와 호스트 키를 environment 변수에 입력한다. 호스트 키는 `ssh-keyscan -t ed25519 <서버>` 결과를 서버 콘솔의 지문(`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`)과 대조한 뒤 입력한다

   ```
   ! gh variable set DEPLOY_HOST --env <환경> --body <서버 주소>
   ! gh variable set DEPLOY_KNOWN_HOSTS --env <환경> --body "<ssh-keyscan 결과 한 줄>"
   ```

6. 앱 환경 파일의 값(DB 비밀번호 등)은 배포 입구의 env 동작으로 입력한다. 허용되는 키는 서버 `entry.env` 의 `ENV_KEYS` 에 정의된다

## 10. 스테이징 대상 시험

마일스톤 마감과 릴리스 검증의 스테이징 시험은 AI 를 사용하지 않는 `staging-test.yml` 이 실행하며, 세션은 결과만 읽는다.

1. 저장소 Settings > Environments 에서 `staging-test` 를 생성하고 배포 브랜치를 `main` 으로 제한한다
2. 스테이징 주소를 입력한다: `gh variable set STAGING_URL --env staging-test --body <주소>`, `gh variable set STAGING_HEALTH_URL --env staging-test --body <헬스 체크 주소>`
3. 시험 계정이 필요하면 `! gh secret set <이름> --env staging-test` 로 입력하고 `staging-test.yml` 의 「시험」 단계 env 에 추가한다. 운영 접속 정보는 입력하지 않는다
4. 스테이징이 인터넷에서 접근할 수 없는 위치에 있으면 스테이징에 접근 가능한 시험 전용 러너를 8절과 같은 방식(별도 라벨, 예: `staging-test-<제품명>`)으로 구성하고 `gh variable set STAGING_TEST_RUNNER --body <라벨>` 을 실행한다. 시험 러너는 의존성을 설치하고 시험 코드를 실행하므로 배포 러너와 같은 러너를 사용하지 않는다

## 11. 주간 보안 점검

`security-weekly.yml` 은 매주 비밀값 전체 이력 검사, 운영 이미지 재검사, 서버 설정 점검, 저장소 설정 점검을 수행하고 결과를 일일-리포트 채널에 알린다. 이 워크플로는 첫 출시의 출시 마감에서 활성화된다.

1. 저장소 설정 기준선을 생성한다: 관리 설정을 읽을 수 있는 토큰으로 `node .claude/scripts/factory/security-audit.js baseline` 을 실행한다. 셀프호스티드 러너, 배포 키, 보호 규칙, 환경, 웹훅이 의도한 상태인지 확인하고 `.factory/security-baseline.json` 을 커밋한다. 설정을 의도적으로 변경하면 기준선을 다시 생성해 커밋한다
2. 서버 설정 점검을 활성화하려면 environment `infra` 를 생성하고(`main` 만 허용) 관리 계정 키와 호스트 키를 입력한다: `! gh secret set INFRA_SSH_KEY --env infra`, `gh variable set INFRA_KNOWN_HOSTS --env infra --body "<known_hosts 줄들>"`, `gh variable set INFRA_DRIFT --body true`. 서버 설정 점검은 배포 러너에서 실행된다
3. 관리 계정 키를 러너에 보관하지 않기로 결정했으면(`INFRA_DRIFT` 비활성) 노트북에서 점검한다: `bash infra/ansible/check.sh`. 이 명령은 `--check --diff` 로 서버와 코드의 차이를 표시하고, 점검 날짜를 저장소 변수 `INFRA_LAST_CHECK` 에 기록한다. 주간 보안 점검은 이 날짜가 `security.drift_remind_days`(기본 90일)보다 오래되면 일일-리포트 채널에 점검 명령과 함께 알린다

## 12. AI 보안 리뷰(선택)

`security-review.yml` 은 저장소 멤버가 같은 저장소의 브랜치에서 올린 PR 에 Claude 의 보안 리뷰를 참고용 코멘트로 작성한다. 필수 검사로 지정하지 않는다. 이 액션은 프롬프트 인젝션 대응이 되어 있지 않으므로 외부 기여자의 PR 에는 실행되지 않는다.

1. 사용 한도를 설정한 Anthropic API 키를 입력한다: `! gh secret set ANTHROPIC_API_KEY`
2. 활성화한다: `gh variable set AI_SECURITY_REVIEW --body true`

관련 문서: [운영 프로세스](../processes/operations.md), [설정](../reference/configuration.md), [설치와 업데이트](install-and-update.md).

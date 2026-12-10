# 설정

팩토리 설정은 프로젝트 설정(`.factory/`)과 Claude Code 설정(`.claude/`)으로 구분된다. 프로젝트 설정은 설계 프로세스의 P2-24 팩토리 설정에서 생성되며, 이후 `/factory-config` 로 변경한다. `/factory-config` 는 변경되는 줄을 제시하고 승인을 받은 뒤 값만 수정한다.

## `.factory/config.yaml`

템플릿은 `.claude/templates/factory-config.yaml` 이며, 아래 표에 없는 키는 사용되지 않는다.

| 키 | 정의 | 허용 값 |
|---|---|---|
| `level.default` | 개발 프로세스의 자율 수준 기본값 | `A0`, `A1`, `A2` |
| `level.ask_each_milestone` | 마일스톤별 자율 수준 확인 여부 | `true`, `false` |
| `level.by_step` | 단계별 자율 수준 | P3-3 ~ P3-13 의 단계 코드와 `A0` ~ `A2`. 예: `{ P3-7: A2, P3-9: A1 }` |
| `github.assignee` | PR 의 담당자(GitHub 아이디). `pr-meta.js` 가 모든 PR 에 지정 | 아이디. 빈 값이면 `code_owners` 의 첫 사용자 |
| `github.areas` | 영역 라벨(BE, FE)의 경로 규칙 | `{ FE: ["^web/"], BE: ["^api/"] }` 처럼 라벨별 정규식 목록. 빈 값이면 기본 규칙 |
| `repo.layout` | 저장소 구성. [문서 체계](../concepts/documents.md)의 저장소 구성 | `single`(단일 저장소 구성, 기본), `split`(분리 저장소 구성) |
| `repo.work_repo` | 분리 저장소 구성의 작업 저장소. 제품 저장소와 소유자가 같아야 함 | `owner/name`. 기본 이름 제안: `<제품>-ops` |
| `repo.work_ci` | 분리 저장소 구성에서 작업 저장소를 CI 와 연결하는지. 두 저장소의 소유자가 다르면 `false` 로 두며, 워크플로를 `.github/workflows/` 에 직접 두고 팩토리 도구를 쓰는 검사는 노트북의 작업 마감과 슬라이스 마감에서 실행 | `true`(기본), `false` |
| `repo.product_paths` | 분리 저장소 구성에서 작업 저장소 경로(`docs/` 등) 안에 있지만 제품 저장소에 둘 파일과 폴더. 바꾼 뒤 `repo-layout.js excludes` 실행 | 경로 목록. 끝이 `/` 이면 폴더. 예: `[docs/product/prd.md, docs/product/features/]` |
| `repo.base` | 제품 저장소의 기본 브랜치. `repo-layout.js sync` 가 merge 여부를 판단 | 브랜치 이름. 기본 `main` |
| `github.plan` | 저장소 요금제. `free` 면 자율 수준 상한(개발 A1, 운영 수정 A0) | `free`(개인 계정 Free 의 비공개 저장소), `paid`(Pro, Team 이상이거나 공개 저장소), 빈 값(상한 없음, `/deploy-setup` 이 확인해 채움) |
| `run.max_commands` | `/factory-run` 1회 실행의 연속 커맨드 수 상한 | 1 ~ 100 |
| `run.allow` | 무인 세션의 추가 허용 명령 | `Bash(<명령>:*)` 형식의 목록. 예: `["Bash(./gradlew:*)", "Bash(pytest:*)"]` |
| `run.deny` | 기본 금지 목록의 추가 금지 명령 | `run.allow` 와 같은 형식 |
| `run.after_command` | 커맨드 종료 후 실행할 명령(bash) | 셸 명령 목록 |
| `run.command_timeout_minutes` | 커맨드 1개의 실행 시간 상한 | 10 ~ 600 |
| `run.parallel` | 병렬 실행할 슬라이스 수 상한. 1 이면 병렬 실행 해제 | 1 ~ 4 |
| `run.budget_usd` | 마일스톤 하나의 실행 비용 상한(달러). 실행 기록의 비용 누적이 상한에 이르면 실행기가 다음 커맨드를 시작하지 않고 중단 | 0(상한 없음, 기본값) 또는 양수 |
| `run.env_allow` | 무인 세션에 추가로 전달할 환경 변수 이름. 기본적으로 셸, 언어 도구, git 과 gh, 프록시, Claude 인증 변수만 전달하며 그 밖의 값(비밀값 등)은 전달하지 않음 | 이름이나 정규식 목록. 예: `["SPRING_PROFILES_ACTIVE"]` |
| `run.sandbox` | 무인 세션의 셸 명령을 Claude Code 샌드박스 안에서 실행(홈의 클라우드 인증 파일 읽기 금지, 외부 주소 제한). Windows 는 Claude Code 샌드박스를 지원하지 않으므로 알림 후 비활성 상태로 실행. 무인 실행은 분리된 환경(WSL2, devcontainer, 샌드박스)에서 실행하기를 권장 | `true`, `false`(기본) |
| `run.network.allowed` | `run.sandbox: true` 일 때 추가로 허용할 외부 주소. GitHub, 주요 패키지 저장소, localhost 는 항상 허용 | 주소 목록 |
| `notify.desktop` | 무인 실행 중단, 종료 시 데스크톱 알림 | `true`, `false` |
| `notify.webhook_env` | 웹훅 주소를 저장한 환경 변수 이름. 주소는 비밀값이므로 설정에 기록하지 않음 | 환경 변수 이름 |
| `notify.idle_minutes` | 커맨드 실행 시간이 이 값을 초과하면 1회 알림 | 0(해제) ~ 600 |
| `notify.messenger` | 운영 알림 메신저 | `discord`, `slack`. 비우면 `FACTORY_WEBHOOK_URL` 웹훅 하나 |
| `notify.product` | 알림 제목의 제품명 | 문자열. 비우면 저장소 이름 |
| `notify.channels.<채널>` | 채널(issues, deploys, urgent, daily, capacity, improve, drill)마다 비밀값 이름. Discord 는 웹훅 주소, Slack 은 채널 ID | 기본 `FACTORY_CH_<채널>` |
| `notify.slack_token_env` | Slack 봇 토큰의 비밀값 이름 | 기본 `FACTORY_SLACK_TOKEN` |
| `notify.owners.<담당>` | 요청과 긴급 알림에서 호출할 담당자(incident, triage, fix, release, reply) | Discord 사용자 ID 나 Slack 멤버 ID 목록 |
| `notify.discord_tags` | Discord 포럼 스레드 태그 이름과 ID | `{ 이름: ID }` |
| `ops.fix_level` | 운영 수정 작업의 심각도별 자율 수준. A0 은 러너에서 분석만, A1 은 수정 전 사람 승인, A2 는 즉시 수정과 merge | `SEV1` ~ `SEV4` 별 `A0`, `A1`, `A2`. A2 는 SEV3, SEV4 만(SEV1, SEV2 는 `A1` 이 상한). `github.plan` 이 `free` 면 모두 `A0`. `A3`, `A4` 는 `A2` 로 읽고 알림, 그 밖의 값은 오류 |
| `ops.timezone` | 사람이 `/watch 14:00` 형식으로 지정한 시각의 시간대 | `+09:00`(기본값) |
| `ops.allow` | 운영 러너의 분석, 확인, 문서 세션의 추가 허용 명령 | `run.allow` 와 같은 형식 |
| `ops.network.restrict` | 운영 러너에서 에이전트가 실행하는 명령의 외부 네트워크 제한 | `true`(기본값), `false` |
| `ops.network.allowed` | 제한 시 추가 허용 주소. GitHub 는 항상 허용 | 주소 목록. 예: `[registry.npmjs.org, staging.example.com]` |
| `ops.budget_usd` | 이슈 하나의 에이전트 실행 비용 상한(달러). 이슈의 비용 댓글에 누계하며, 상한에 이르면 다음 세션을 시작하지 않고 「사람 판단 필요」 로 전환 | 0(상한 없음, 기본값) 또는 양수 |
| `ops.dependency_automerge` | Dependabot 업데이트 PR 의 자동 merge 범위. 주 버전 업데이트는 항상 사람이 검토. 공급망 검사가 보류를 내면 자동 merge 하지 않음 | `off`(기본값), `patch`, `minor` |
| `security.drift_remind_days` | 서버 설정 점검을 노트북에서 수행하는 프로젝트(`INFRA_DRIFT` 비활성, `infra/ansible/server.yml` 있음)에서, 마지막 점검(저장소 변수 `INFRA_LAST_CHECK`, `infra/ansible/check.sh` 가 기록)이 이 일수보다 오래되면 주간 보안 점검이 실행할 명령과 함께 알림 | 일수(기본값 90) |
| `security.review_suggest_ratio`, `security.review_suggest_min_prs` | 개선 진단: 기간 내 merge 된 PR 이 `min_prs` 이상이고 그 가운데 팩토리 밖에서 생성된 PR(작성자가 봇이 아니고 팩토리 브랜치가 아님)의 비율이 `ratio` 이상이면 「AI 보안 리뷰 켜기」 개선안 | 비율(기본값 0.2), 건수(기본값 5) |
| `security.review_suggest_security_defects` | 개선 진단: 출시 후 발견된 보안 결함 가운데 팩토리 밖 PR 에서 유입된 결함이 이 수 이상이면 「AI 보안 리뷰 켜기」 개선안 | 건수(기본값 1) |
| `stack.packs` | 리뷰 에이전트가 로드할 스택 팩. P2-11 기술 스택 선정에서 선택하고 P2-24 에서 기재. 팩토리 묶음(`.claude/skills/stack-packs/<ID>/`)과 프로젝트 묶음(`.factory/stack-packs/<ID>/`)에서 검색하며, ID 가 같으면 프로젝트 묶음을 사용 | ID 목록. 예: `[java-spring, react-typescript]` |
| `review.private_packages` | 리뷰 전 검사(`review-checks.js deps`)의 레지스트리 실재 확인과 이름 유사성 검사에서 제외할 사내 패키지 | 이름 정규식 목록. 예: `["^@acme/", "^com\.acme:"]` |
| `exceptions_extra` | 자율 수준과 무관한 추가 중단 조건 | 문장 목록. 예: `["결제 모듈 변경"]` |
| `code_owners` | 워크플로, 에이전트 지침, 배포 스크립트를 변경하는 PR 의 승인자. `.github/CODEOWNERS` 에 반영 | GitHub `@아이디` 나 `@조직/팀` 의 목록 |
| `factory_feedback_repo` | 팩토리 결함 보고의 대상 저장소. 결함은 `.factory/factory-proposals.md` 에 수집되며, 노트북의 `/factory-improve report` 가 사람의 확인 후 이슈로 등록 | `owner/repo`. 예: `Kimprodp/sw-factory` |
| `limits.fix_loop` | 작업 검사 실패의 수정 횟수 상한 | 1 ~ 5(기본값 3) |
| `limits.review_loop` | 작업 리뷰 차단 지적의 수정 횟수 상한 | 1 ~ 5(기본값 2) |
| `limits.doc_review` | 문서 검토 차단 지적의 반영 횟수 상한 | 1 ~ 5(기본값 2) |
| `limits.ops_reanalyze` | 운영 수정에서 재현 시험 작성 실패로 원인 분석을 재수행하는 횟수 상한 | 0 ~ 3(기본값 1) |
| `limits.slice_integration` | 슬라이스 통합 실패의 수정 횟수 상한 | 1 ~ 5(기본값 2) |
| `limits.milestone_retry` | 마일스톤 미통과에 따른 슬라이스 추가 횟수 상한 | 1 ~ 5(기본값 1) |

### 반복 상한

| 상한 | 계수 기준 | 초기화 시점 |
|---|---|---|
| `fix_loop` | `/task-close` 에서 작업 검사(정적 검사, 단위 테스트와 통합 테스트, 인수 테스트)가 실패해 수정 후 재검사한 경우. 포매터의 자동 수정은 제외 | 다음 작업으로 전환 시 |
| `review_loop` | 명세 준수 리뷰 또는 코드 품질 리뷰의 차단 지적을 수정 후 재리뷰한 경우. 두 리뷰가 공유 | 다음 작업으로 전환 시 |
| `doc_review` | 문서 검토의 차단 지적을 반영 후 재검토한 경우 | 해당 문서 확정 시 |
| `slice_integration` | 슬라이스 완료 판정이 「수정 후 재판정」으로 나와 수정 후 재검사한 경우 | 슬라이스 merge 시 |
| `milestone_retry` | 마일스톤 완료 판정 미통과로 슬라이스를 추가하고 재판정한 경우. 기획 또는 설계 문제로 판정되면 계수하지 않고 즉시 사람에게 전달 | 마일스톤 마감 시 |

모든 상한에 공통으로, 수정 후에도 같은 검사가 같은 원인으로 2회 연속 실패하면 남은 횟수와 관계없이 실행을 중단한다.

## GitHub 저장소 변수와 environment 변수

워크플로가 읽는 값이며, 비밀이 아니므로 `gh variable set` 으로 설정한다. 비밀값과 입력 절차는 [운영 준비 안내서](../guides/operations-setup.md) 2절을 참조한다.

| 이름 | 범위 | 의미 |
|---|---|---|
| `DEPLOY_RUNNER` | 저장소 | 배포 작업을 실행할 러너 라벨. 미설정 시 GitHub 제공 러너 |
| `STAGING_TEST_RUNNER` | 저장소 | 스테이징 대상 시험을 실행할 러너 라벨. 배포 러너와 별도의 러너. 미설정 시 GitHub 제공 러너 |
| `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS` | environment(개발, 스테이징, 운영) | 배포 입구로 SSH 배포할 때 서버 주소와 서버 호스트 키 |
| `STAGING_URL`, `STAGING_HEALTH_URL` | environment `staging-test` | 스테이징 대상 시험의 시험 주소와 헬스 체크 주소 |
| `INFRA_DRIFT` | 저장소 | `true` 면 주간 보안 점검이 서버 설정을 점검. `INFRA_KNOWN_HOSTS` 는 environment `infra` |
| `INFRA_LAST_CHECK` | 저장소 | 노트북의 서버 설정 점검(`infra/ansible/check.sh`)이 기록하는 마지막 점검 날짜(YYYY-MM-DD). 사람이 수정하지 않음 |
| `IMAGE_SIGNING` | 저장소 | 이미지 서명 방식. `attest`(기본), `cosign` |
| `SAST_BLOCK`, `SAST_CONFIG` | 저장소 | 정적 분석의 차단 여부와 규칙 |
| `CLAUDE_CODE_VERSION` | 저장소 | 러너에 설치할 Claude Code 버전 |
| `AI_SECURITY_REVIEW` | 저장소 | `true` 면 멤버 PR 에 AI 보안 리뷰 코멘트(선택) |

## `.factory/edit-checks.json`

파일 편집 시마다 `post-edit.js` 훅이 등록된 검사를 실행한다. 자동 수정 명령(`fix: true`)은 실패 시 알림만 표시하고, 검사 명령(`fix: false`)은 실패 시 출력을 에이전트에 반환해 즉시 수정하게 한다.

```json
{
  "checks": [
    { "match": "**/*.py", "run": "ruff format {file}", "fix": true },
    { "match": "src/**/*.ts", "run": "npx eslint {file}", "fix": false }
  ]
}
```

| 키 | 정의 |
|---|---|
| `match` | 프로젝트 루트 기준 경로 패턴. `**` 는 여러 단계의 폴더, `*` 는 한 단계 안의 문자열 |
| `run` | 실행할 명령. `{file}` 은 편집된 파일 경로로 치환 |
| `fix` | `true` 는 자동 수정 명령, `false` 는 검사 명령(기본값) |
| `timeout` | 초 단위 실행 시간 상한(기본값 30) |

편집마다 실행되므로 단일 파일을 직접 처리하는 도구(Prettier, Ruff, ESLint 등)만 등록한다. 빌드 도구 전체를 실행하는 명령과 전체 테스트는 `/task-close` 의 검사에서 수행한다.

## `.claude/settings.json`

| 키 | 기본값 | 정의 |
|---|---|---|
| `enableAllProjectMcpServers` | `false` | 프로젝트 MCP 서버(`.mcp.json`)의 자동 승인 해제. 서버마다 사람이 승인하며, `.mcp.json` 변경은 PR 로 리뷰. 무인 실행은 MCP 서버를 읽지 않음(`--strict-mcp-config`) |
| `reminders.security_audit_interval_days` | `30` | 보안 감사 권장 주기. 초과 시 경고 |
| `reminders.cleanup_interval_days` | `45` | 기술 부채 점검 권장 주기 |
| `reminders.security_sensitive_keywords` | 인증, 결제 관련어 | 민감 영역 감지 키워드 |

## `.claude/skill-rules.json`

프롬프트에 지정 키워드가 포함되면 관련 커맨드 힌트를 주입한다. 키워드와 힌트는 프로젝트에 맞게 조정한다.

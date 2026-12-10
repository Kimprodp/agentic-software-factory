---
description: 팩토리 설정 조회와 변경 — .factory/config.yaml 의 자율 수준, 반복 상한, 착수 시 질문 여부 등
argument-hint: [변경 내용 — 예: "작업 검사 실패 상한 4회", "자율 수준 A1" / 생략하면 조회만]
---

# /factory-config — 팩토리 설정

당신(메인 AI)은 `.factory/config.yaml` 과 편집 후 검사(`.factory/edit-checks.json`)를 제시하고, 사람이 원하면 값을 변경한다. 두 파일은 문서가 아니라 커맨드가 읽는 설정값이다. 최초에는 설계 프로세스의 P2-24 팩토리 설정이 생성하며, 이후에는 `/factory-config` 로 수정한다.

---

## 커맨드 규칙

> 말투, 승인 절차 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. Phase 1 의 표에 있는 키만 변경한다. 표에 없는 키를 새로 생성하지 않는다.
2. 허용 범위를 벗어난 값은 수용하지 않으며, 이유와 허용 범위를 안내한다.
3. 주석을 유지하며 값만 변경한다. 파일을 새로 작성하지 않는다.
4. 변경 전에 변경되는 줄을 제시하고 승인받는다.

---

## Phase 0: 파일 확인

`.factory/config.yaml` 을 Read 한다.

- 파일이 없으면 `.claude/templates/factory-config.yaml` 로 생성할지 확인한다. 승인하면 복사한다. 설계를 아직 수행하지 않았으면 `/design-start` 의 P2-24 팩토리 설정에서 함께 결정하는 것이 적절하다고 안내한다
- 템플릿에는 있으나 파일에 없는 키가 있으면 기본값으로 추가할지 확인한다

---

## Phase 1: 조회

현재 값을 표로 제시한다. 인자가 없으면 Phase 1 에서 종료한다.

| 키 | 현재 값 | 정의 | 허용 값 | 사용처 |
|---|---|---|---|---|
| `level.default` | | 개발 프로세스의 자율 수준 기본값 | `A0`, `A1`, `A2` (A3 이상 미지원) | `/milestone-start` P3-1 이 마일스톤마다 `milestones.md` 현재 절에 옮겨 기재하는 값. `/task-start`, `/task-close`, `/slice-close`, `/milestone-close` 가 해당 값을 읽음 |
| `level.ask_each_milestone` | | 마일스톤마다 수준 질문 여부 | `true`, `false` | `/milestone-start` P3-1 |
| `level.by_step` | | 단계별 개별 수준 | P3-3 ~ P3-13 의 단계 코드와 `A0`~`A2`. 예: `{ P3-7: A2, P3-9: A1 }`. P3-1, P3-16 은 항상 사람이 수행하므로 제외 | `.claude/rules/autonomy-levels.md` |
| `run.max_commands` | | `/factory-run` 한 번에 연속 호출할 커맨드 수 | 1~100 | `/factory-run` |
| `run.allow` | | 무인 세션에 추가로 허용할 명령 | `Bash(<명령>:*)` 형식의 목록. `:*` 는 단어 단위로 앞부분이 같을 때만 일치(`Bash(pytest:*)` 는 `pytest tests/` 와 일치). 경로 중간까지 이어지는 앞부분은 `*` 로 표기(`Bash(node scripts/*)`) | `/factory-run` |
| `run.deny` | | 기본 금지 목록에 추가할 명령 | `run.allow` 와 같은 형식 | `/factory-run` |
| `run.after_command` | | 커맨드마다 종료 후 실행할 명령. bash 로 실행 | 셸 명령 목록 | `/factory-run` |
| `run.command_timeout_minutes` | | 커맨드 하나의 시간 상한 | 10~600 | `/factory-run` |
| `run.budget_usd` | | 마일스톤 하나의 실행 비용 상한(달러). 실행 기록(`.factory/run-log.jsonl`)의 `cost_usd` 를 진행 중인 마일스톤 기준으로 누적해 상한에 이르면 실행기가 다음 커맨드를 시작하지 않고 중단하며 알림. 비용은 Claude Code 가 보고한 API 사용 금액이며, 구독 요금제로 쓰면 실제 청구와 다를 수 있음 | 0(상한 없음, 기본) 또는 양수. 정할 때 `node .claude/scripts/factory/run.js cost` 로 지난 마일스톤의 비용을 제시 | `/factory-run`(`run.js`) |
| `run.sandbox` | | 무인 세션의 셸 명령을 Claude Code 샌드박스 안에서 실행. 무인 실행은 개발 PC 의 다른 자료와 분리된 환경(WSL2, devcontainer, 샌드박스)에서 실행하기를 권장 | `true`, `false`(기본). Linux, macOS, WSL2 에서 동작하며 네이티브 Windows 는 미지원 | `/factory-run`(`run.js`) |
| `run.parallel` | | 동시에 실행할 슬라이스의 최대 수. 1 이면 병렬 실행 해제. 슬라이스마다 무인 세션과 테스트가 함께 실행되어 메모리와 사용량이 비례하여 증가 | 1~4 | `/factory-run parallel` |
| `notify.desktop` | | 무인 실행이 중단되거나 종료될 때 데스크톱 알림 | `true`, `false` | `/factory-run` |
| `notify.webhook_env` | | 웹훅 주소를 저장한 환경 변수 이름. 주소는 비밀값이므로 설정에 기재하지 않고 환경 변수로 관리 | 환경 변수 이름 | `/factory-run` |
| `notify.idle_minutes` | | 커맨드 하나의 실행 시간이 이 값을 초과하면 1회 알림 | 0(해제) ~ 600 | `/factory-run` |
| `ops.fix_level` | | 운영 수정 작업의 심각도별 자율 수준. A0 은 러너에서 분석만 수행하고 수정은 노트북, A1 은 수정 전에 사람 승인, A2 는 즉시 수정하고 merge | `SEV1`~`SEV4` 마다 `A0`, `A1`, `A2`(기본 모두 `A1`). A2 는 SEV3, SEV4 만이고 SEV1, SEV2 는 `A1` 이 상한. `A3`, `A4` 는 `A2` 로 해석하고 이슈에 알림. 그 밖의 값은 오류로 처리되어 운영 러너가 세션을 시작하지 않으므로 이 커맨드에서 수용하지 않음 | `ops-run.js`, `/issue-analyze`, `/issue-fix` |
| `notify.messenger` | | 운영 알림을 전송할 메신저 | `discord`, `slack`, 비우면 웹훅 하나(`FACTORY_WEBHOOK_URL`) | `messenger.js` |
| `notify.product` | | 알림 제목의 제품명 | 문자열, 비우면 저장소 이름 | `messenger.js` |
| `notify.channels.<채널>` | | 채널(issues, deploys, urgent, daily, capacity, improve, drill)마다 비밀값 이름. Discord 는 웹훅 주소, Slack 은 채널 ID 를 저장 | 비밀값 이름(기본 `FACTORY_CH_<채널>`) | `messenger.js`, 운영 워크플로 |
| `notify.owners.<담당>` | | 요청과 긴급 알림에서 호출할 담당자(incident, triage, fix, release, reply) | Discord 사용자 ID 나 Slack 멤버 ID 목록 | `messenger.js` |
| `notify.discord_tags` | | Discord 포럼 스레드에 적용할 태그 이름과 ID(종류, 심각도, 출시 종류) | `{ 이름: ID }` | `messenger.js` |
| `ops.timezone` | | 사람이 `/watch 14:00` 처럼 시각을 입력할 때 적용하는 시간대 | `+09:00`(기본) 형식 | `ops-route.js` |
| `ops.allow` | | 운영 러너의 분석, 확인, 문서 세션에 추가로 허용할 명령(스테이징 요청, 모니터링 조회) | `run.allow` 와 같은 형식 | `ops-run.js` |
| `ops.network.restrict` | | 운영 러너에서 에이전트가 실행하는 명령의 외부 네트워크 제한 | `true`(기본), `false` | `ops-run.js`(Claude Code 샌드박스) |
| `ops.network.allowed` | | 제한 시 추가로 허용할 주소. GitHub 는 항상 허용 | 주소 목록. 예: `[registry.npmjs.org, staging.example.com]`. 포트를 지정하면 해당 포트만 허용 | `ops-run.js` |
| `ops.budget_usd` | | 이슈 하나의 에이전트 실행 비용 상한(달러). 슈퍼바이저가 세션마다 비용을 이슈의 비용 댓글에 누계하고, 디스패처가 누계가 상한에 이르면 세션을 시작하지 않고 `상태: 사람 판단 필요` 로 전환. 남은 금액은 다음 세션의 상한(`--max-budget-usd`)으로 전달 | 0(상한 없음, 기본) 또는 양수 | `ops-route.js`, `ops-run.js` |
| `ops.dependency_automerge` | | Dependabot 업데이트 PR 의 자동 merge | `off`(기본), `patch`(수정 버전만), `minor`(부 버전까지). 주 버전 업데이트는 항상 사람이 검토. 브랜치 보호의 필수 검사가 모두 통과해야 merge 됨. 에이전트 설정 파일 변경, 새 하위 의존성, 새 설치 스크립트가 있으면 공급망 검사가 보류 | `.github/workflows/dependabot-automerge.yml` |
| `exceptions_extra` | | 수준과 관계없이 중단할 지점 | 문장 목록 | `.claude/rules/autonomy-levels.md` |
| `code_owners` | | 워크플로(`.github/`), 에이전트 지침(`.claude/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`), 배포 스크립트(`deploy/`)를 변경하는 PR 을 승인할 사람. `/deploy-setup` 이 `.github/CODEOWNERS` 에 기록 | GitHub `@아이디` 나 `@조직/팀` 의 목록 | `/deploy-setup` |
| `factory_feedback_repo` | | 팩토리 결함 보고를 전송할 저장소. 결함은 항상 `.factory/factory-proposals.md` 에 누적되며, 노트북에서 `/factory-improve report` 가 사람의 확인을 받아 이 저장소에 이슈로 등록. 운영 러너는 전송하지 않음 | `owner/repo`. 예: `Kimprodp/sw-factory` | `/factory-improve report` |
| `limits.fix_loop` | | 작업 검사 실패의 수정 횟수 | 1~5 | `/task-close`, `@implementer` |
| `limits.review_loop` | | 작업 리뷰 차단 지적의 수정 횟수 | 1~5 | `/task-close` |
| `limits.doc_review` | | 문서 검토 차단 지적의 반영 횟수 | 1~5 | `/plan-start`, `/design-start`, `/slice-start`, `/slice-plan` |
| `limits.slice_integration` | | 슬라이스 통합 실패의 수정 횟수 | 1~5 | `/slice-close` |
| `limits.milestone_retry` | | 마일스톤 미통과로 인한 슬라이스 추가 횟수 | 1~5 | `/milestone-close` |
| `limits.ops_reanalyze` | | 운영 수정에서 재현 시험을 작성하지 못해 원인 분석을 재수행하는 횟수. 초과하면 `상태: 사람 판단 필요` | 0~3(기본 1) | `ops-route.js`, `/issue-fix` |

반복 상한의 정의와 계수 방법:

| 상한 | 계수 조건 | 초기화 시점 |
|---|---|---|
| `fix_loop` | `/task-close` 에서 작업의 검사(정적 검사, 단위 테스트와 통합 테스트, 인수 테스트)가 실패하여 수정한 뒤 재검사한 경우. 포매터의 자동 수정은 제외. `@implementer` 가 한 번 호출된 동안 스스로 수정하는 시도도 이 값을 상한으로 사용하되 별도로 계수 | 다음 작업으로 전환 시 |
| `review_loop` | 리뷰 1(명세 준수)이나 리뷰 2(코드 품질)의 차단 지적을 수정한 뒤 재리뷰받은 경우. 두 리뷰가 공유. 수정 중 발생한 검사 실패도 포함. 권고는 제외 | 다음 작업으로 전환 시 |
| `doc_review` | 문서 검토의 차단 지적을 반영하고 재검토받은 경우 | 해당 문서의 확정 시 |
| `slice_integration` | 슬라이스 완료 판정이 "수정 후 재시도" 로 나와 수정한 뒤 통합 검사를 재수행한 경우 | 슬라이스 merge 시 |
| `milestone_retry` | 마일스톤 완료 판정을 통과하지 못해 슬라이스를 추가하고 재판정한 경우. 기획이나 설계 문제로 판정되면 계수하지 않고 즉시 사람에게 전달 | 마일스톤 마감 시 |

모든 상한에 공통으로, 수정 후에도 같은 검사가 같은 이유로 두 번 연속 실패하면 잔여 횟수와 관계없이 중단한다.

---

## Phase 2: 변경

1. 인자나 대화에서 변경할 키와 값을 결정한다. 자연어면 표의 키로 변환하여 확인한다. 예: "리뷰 반복 3회로" → `limits.review_loop: 3`
2. 허용 값인지 확인한다. 허용 값이 아니면 이유와 허용 범위를 안내하고 재질의한다
3. 변경되는 줄을 제시한다

```
.factory/config.yaml

  limits:
-   review_loop: 2
+   review_loop: 3

반영하시겠습니까?
```

4. 승인하면 해당 줄의 값만 수정한다. 주석과 나머지 줄은 유지한다
5. 커밋을 제안한다. 진행 중인 슬라이스 브랜치에 있으면 그 브랜치에, 아니면 base 에 커밋한다. 메시지는 사실만 작성한다. 예: `chore: 팩토리 설정 review_loop 3회로`

- 저장소 구성(`repo.layout`) 변경 시: 단일 저장소 구성에서 분리 저장소 구성으로 변경하면 다음 순서로 진행하고 단계마다 확인받는다. ① 작업 저장소 생성과 재사용 워크플로 접근 허용(`/design-start` 7.4 의 1번) ② `repo-layout.js init --repo <작업 저장소>` ③ `.github/workflows/` 의 워크플로를 `.factory/workflows/` 로 복사하고 `workflow-split.js sync` ④ 작업 저장소에 첫 커밋과 푸시(`repo-layout.js work add`, `work commit`, `work push`) ⑤ 제품 저장소에서 작업 저장소 경로를 추적 해제(`git rm -r --cached .claude .factory docs AGENTS.md CLAUDE.md`)하고 생성된 호출 파일과 함께 커밋 ⑥ GitHub App 을 작업 저장소에도 설치. 제품 저장소의 이전 커밋 이력에는 팩토리 파일이 남으며, 이력에서도 제거하려면 이력 재작성이 필요하므로 사람이 판단한다. 분리에서 단일로 변경하면 작업 저장소 경로를 제품 저장소에 추가하고, `.factory/workflows/` 원본을 `.github/workflows/` 로 옮겨 `-impl.yml` 을 삭제한다
- 저장소 요금제(`github.plan`) 변경 시: 반영 전에 `node .claude/scripts/factory/security-audit.js plan` 으로 실제 요금제를 확인하여 값과의 일치 여부를 제시한다. `free` 에서 `paid` 로 변경하면 반영 후 브랜치 보호 설정(운영 준비 안내서 5절, `/deploy-setup` 체크리스트 8번)을 안내하고, 자율 수준 상한이 해제되어 `level.default` 와 `ops.fix_level` 을 상향할 수 있다고 알린다. 운영 중이면 주간 보안 점검의 저장소 설정 기준선을 다시 생성하도록 안내한다(`security-audit.js baseline`). `paid` 에서 `free` 로 변경하면 상한이 적용되어 A2 단계는 A1, 운영 수정은 A0 으로 진행된다고 알린다.
- 단계의 A2 상향 시: `level.default` 나 `level.by_step` 으로 단계를 A2 로 상향하면, 반영 전에 해당 단계마다 `node .claude/scripts/factory/shadow.js ready --step <단계>` 를 실행하여 결과를 제시한다. 근거가 부족해도 차단하지 않으며, 부족한 근거를 안내하고 사람이 결정한다.
- 진행 중인 작업에 미치는 영향: 변경한 값은 다음에 그 값을 읽는 커맨드부터 적용된다. `level.default` 를 변경할 때 진행 중인 마일스톤이 있으면, 해당 마일스톤의 수준(`milestones.md` 현재 절)도 변경할지 함께 확인한다. 변경하지 않으면 다음 마일스톤부터 적용된다. 이미 계수한 횟수는 그대로 누적된다. 예를 들어 작업 하나에서 이미 3회 수정한 상태에서 `fix_loop` 를 4 로 상향하면 1회 더 수정할 수 있다.

---

## 편집 후 검사 — `.factory/edit-checks.json`

파일을 수정할 때마다 `.claude/hooks/post-edit.js` 훅이 `.factory/edit-checks.json` 에 등록된 검사를 실행한다. 포매터처럼 자동으로 수정하는 명령(`fix: true`)은 실패해도 알림만 수행하며, 린터처럼 검사하는 명령(`fix: false`)은 실패하면 출력을 에이전트에게 반환하여 즉시 수정하도록 한다. 포매터의 수정은 반복 상한에 포함하지 않는다.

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
| `run` | 실행할 명령. `{file}` 은 수정된 파일 경로로 치환 |
| `fix` | `true` 는 자동 수정 명령, `false` 는 검사 전용 명령(기본) |
| `timeout` | 초 단위 시간 상한(기본 30). 편집마다 실행되므로 빠른 명령만 등록. 전체 빌드와 전체 테스트는 제외 |

빌드 도구를 편집마다 실행하지 않는다. Gradle 이나 Maven 을 호출하는 명령은 파일 하나를 수정할 때마다 빌드 도구 전체(JVM)를 실행하므로 느리고 메모리 사용량이 크다. 파일 하나를 직접 처리하는 실행 파일(Prettier, Ruff, ESLint, google-java-format 의 독립 실행 jar 등)을 사용한다. 해당 도구가 없는 언어는 편집 후 검사에 등록하지 않고 `/task-close` 의 정적 검사(1.2)에 위임한다.

- 등록 대상은 `conventions.md` 6절(강제 수단)에서 "실행 시점" 이 편집 후인 규칙이다. 워킹 스켈레톤 슬라이스에서 도구 설정을 구성할 때 함께 등록한다
- 변경 방법은 Phase 2 와 같다. 변경되는 줄을 제시하고 승인받은 뒤 수정한다
- 파일이 없으면 민감 파일 알림만 실행된다

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| `.factory/config.yaml` 없음 | 템플릿으로 생성할지 질문 |
| 파일을 YAML 로 읽을 수 없음 | 손상된 줄을 제시하고 수정할지 질문. 추측으로 재작성하지 않음 |
| 표에 없는 키 | 변경하지 않음. 표의 키 가운데 가장 가까운 키를 제안 |
| 허용 범위 밖의 값 | 수용하지 않음. 허용 범위를 안내 |
| `level.default` 나 `level.by_step` 에 A3 이상 | 미지원임을 알리고 A2 까지만 수용 |
| `run.allow` 에 금지 목록과 겹치는 명령 | 수용하지 않음. 금지 목록 우선 |
| 파일에 없는 템플릿 키 존재 | 기본값으로 추가할지 질문 |

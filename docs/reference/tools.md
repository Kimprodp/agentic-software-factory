# 도구

팩토리 도구는 커맨드가 호출하거나 사람이 직접 실행하는 스크립트와 플러그인이다. 스크립트는 `.claude/scripts/` 에 위치하며 Node.js 로 실행한다.

## 진행 대시보드

`.claude/skills/factory-dashboard/` 는 Claude Code 모드(mods, Claude Code 2.1.287 이상) 기반 플러그인이다. 설치와 함께 활성화되며, 폴더 신뢰 승인 후 로드된다. `.factory/run-state.json` 을 수 초 간격으로 읽기만 하며 파일을 수정하지 않는다.

- 입력창 상단 표시: 진행 위치(마일스톤, 슬라이스, 작업, 단계, 자율 수준)와 현재 상태. 중단 시 경고 색상과 버튼(중단 사유 확인, 대시보드 열기) 표시
- `/factory-dashboard` 패널: 진행(위치, 상태, 최근 이력), 실행 기록(`.factory/run-log.jsonl`), 설정(`.factory/config.yaml`)
- 지원 환경: 터미널과 Desktop 앱. VS Code 는 패널만 지원하며, 무인 실행(`claude -p`)과 클라우드 세션에서는 표시하지 않음

## 모듈 카탈로그 검사

`.claude/scripts/factory/catalog.js` 는 모듈 카탈로그의 기준 문서(`docs/engineering/module-catalog.yaml`, `contracts/`)로부터 열람용 카탈로그와 기능 구성도(`module-catalog.md`)를 생성하고 규칙 위반을 검사한다. `--draft` 를 지정하면 설계 초안(`.draft/design/final/`)을 대상으로 하며, 초안에 없는 문서는 확정본을 읽는다. 기준 문서가 없으면 종료 코드 1 을 반환한다.

검사 항목:

- 이름 규칙
- 의존 방향과 순환 의존
- 이벤트 발행과 구독의 대응
- 기능별 담당 모듈의 유일성
- 데이터 모델의 소유와 사본
- 이벤트 스토밍 컨텍스트와 모듈의 대응
- 처리 흐름에 사용한 이름
- 수명주기와 마일스톤의 관련 모듈

실행 시점은 P2-8 모듈 구성 정의, P2-10 인터페이스 설계, P2-12 실행 구성 정의, P2-25 설계 검토, P3-6 슬라이스 설계, 작업 마감 검사다.

```bash
node .claude/scripts/factory/catalog.js          # 카탈로그 생성과 검사
node .claude/scripts/factory/catalog.js check    # 검사만 실행. 위반 시 종료 코드 1
node .claude/scripts/factory/catalog.js deps     # 모듈별 동기 호출 허용 대상을 JSON 으로 출력(코드 경계 검사 설정용)
node .claude/scripts/factory/catalog.js check --draft  # 설계 중인 초안(.draft/design/final/) 검사
```

코드 경계 검사 설정은 모듈 카탈로그로부터 생성되는 생성물이다. `rules` 는 카탈로그의 의존(calls 와, 구독하는 이벤트의 발행 모듈)으로부터 경계 규칙을 생성한다. 생성한 파일의 머리에는 생성 명령이 기재되며, CI 의 `rules verify` 가 규칙을 재생성해 비교하므로 카탈로그를 수정한 뒤 재생성하지 않으면 CI 가 실패한다.

```bash
node .claude/scripts/factory/catalog.js rules archunit --out src/test/java/com/acme/ModuleBoundaryTest.java   # 자바, 코틀린 모듈의 ArchUnit 시험
node .claude/scripts/factory/catalog.js rules depcruise --out .dependency-cruiser.cjs                          # Node 등 자바가 아닌 모듈의 dependency-cruiser 설정
node .claude/scripts/factory/catalog.js rules pytest --open core --out tests/architecture/test_module_boundaries.py   # 파이썬 모듈의 pytest 경계 시험. --open 은 하위 모듈 import 를 허용할 공통 기반 모듈
node .claude/scripts/factory/catalog.js rules verify                                                           # 생성물이 카탈로그와 같은지(CI)
```

## 리뷰 전 검사

`.claude/scripts/factory/review-checks.js` 는 에이전트가 작성한 코드에서 기계로 판정 가능한 실수를 탐지한다. 리뷰 에이전트는 탐지 결과를 입력으로 받으며 같은 내용을 중복 지적하지 않는다. 차단은 판정이 결정적이고 오탐이 적은 항목에만 적용한다.

| 하위 명령 | 탐지 대상 | 판정 |
|---|---|---|
| `tests` | 시험 파일 삭제, 새로 추가된 건너뛰기와 단독 실행 표시(`@Disabled`, `it.skip`, `xit`, `.only`, `@pytest.mark.skip` 등) | 차단. 해당 줄에 `review-checks: allow-skip <이유>` 가 있으면 보고 |
| | 단언 수, 시험 수 감소. 작업 파일 범위 밖의 기존 시험 수정 | 보고 |
| `deps` | 의존성 파일(package.json, Gradle, pom.xml, requirements*.txt, pyproject.toml, go.mod, Cargo.toml)에 새로 추가된 패키지와 레지스트리(npm, Maven Central, PyPI, Go 모듈 프록시, crates.io) 실재 여부 | 존재하지 않는 패키지와 확인 불가는 차단(`--offline` 이면 보고). 생성 후 30일 미만의 패키지(npm, PyPI, crates.io)는 보고. 사내 패키지는 `review.private_packages` 로 제외 |
| | 유명 패키지(`.claude/factory/popular-packages.json`)와 이름이 비슷한 패키지(편집 거리 1~2. 이름 바꿔치기, Typosquatting 의심), 유명 artifact 를 비슷한 그룹 ID 로 배포한 Maven 패키지, 유명 그룹 ID 접두사와 비슷한 그룹 | 보고 |
| `supply` | 에이전트 설정 파일(`.claude/settings*.json`, `.claude/hooks/`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `.vscode/`, `.cursor/`) 변경, 잠금 파일(package-lock.json, pnpm-lock.yaml, yarn.lock, poetry.lock, uv.lock, Cargo.lock, go.sum)에 새로 생긴 하위 의존성, 새 설치 스크립트(잠금 파일의 설치 스크립트 표시, package.json 의 preinstall, install, postinstall) | 보류. 평소에는 보고로 다루며, `--automerge` 이면 종료 코드 1 로 자동 merge 를 중단(`dependabot-automerge.yml`). `deps` 와 `all` 이 함께 실행 |
| `scope` | 변경 파일과 tech-spec 12절 「변경 파일 범위」의 비교 | 보고 |
| `dup` | 변경된 줄 중 저장소의 다른 위치와 동일한 코드 블록(정규화 후 8줄 이상) | 보고 |
| `contracts` | 변경된 OpenAPI 계약의 하위 호환성(oasdiff) | 호환성 위반은 차단. 같은 변경에 해당 계약 파일 이름을 기재한 ADR 이 있으면 보고. AsyncAPI 는 보고 |
| `all` | `tests`, `deps`, `supply`, `dup`(그리고 `--spec` 이 있으면 `scope`) | |

```bash
node .claude/scripts/factory/review-checks.js all --spec .draft/slices/<슬라이스>/tech-spec.md --task 2   # 작업 마감(작업 트리 대 HEAD)
node .claude/scripts/factory/review-checks.js all --base main --json                                     # 슬라이스 통합(슬라이스 전체)
node .claude/scripts/factory/review-checks.js contracts --base <기준> --head <커밋> --oasdiff <실행 파일>  # CI 의 contracts job
```

종료 코드는 0 통과(보고와 보류만 있는 경우 포함), 1 차단(`--automerge` 이면 보류 포함), 2 사용법이나 git 오류다.

## 팩토리 모델

`.claude/factory/model.yaml` 은 프로세스, 단계, 커맨드, 에이전트, 산출물과 그 관계(단계별 입력과 출력 산출물, 판정 주체, 단계 간 전이)를 정의한다. 단계의 이름, 순서, 전이, 판정 주체는 이 파일에 정의된 내용을 기준으로 한다.

| 사용처 | 역할 |
|---|---|
| `run.js`(실행기) | 다음 커맨드가 직전 완료 단계에서 허용된 전이인지 확인. 허용되지 않으면 중단 |
| `check-model.js` | 모델 내부 참조, 커맨드 정의 파일의 존재, 이름 규칙의 단계 목록, 문서에 표기한 위치 코드와 단계 이름을 모델과 대조 |
| `flows.js` | 프로세스별 흐름도(Mermaid) 생성 |

## 실행과 운영 스크립트

| 스크립트 | 역할 |
|---|---|
| `factory/run.js` | `/factory-run` 실행기. 커맨드마다 무인 세션을 실행해 연속 호출. 실행 비용이 `run.budget_usd` 에 이르면 중단. `cost` 는 실행 기록의 비용을 기간과 마일스톤별 총액, 비싼 커맨드와 실행으로 집계(`--since`, `--until`, `--milestone`, `--top`, `--json`) |
| `factory/parallel.js` | 병렬 실행 조정자. 슬라이스별 worktree 관리와 merge 수행 |
| `factory/state.js` | 진행 상태(`.factory/run-state.json`) 조회와 변경. `show`, `set`, `stop`, `pause`, `resume` |
| `factory/shadow.js` | 섀도 기록의 단계별 일치율 집계. `ready --step <단계>` 로 A2 상향 근거 확인 |
| `factory/ops-run.js` | 운영 러너의 커맨드 실행. 역할별 허용 명령 목록, 샌드박스 설정 |
| `factory/labels.js` | 이슈 라벨 동기화. `sync` 는 저장소에 없는 라벨만 생성 |
| `factory/ops-route.js` | 운영 러너의 디스패처와 슈퍼바이저. 사건과 명령어에 따라 호출할 에이전트를 결정하고, 종료 후 다음 에이전트와 알림을 결정. `watch-due` 는 관찰 시각이 경과한 장애를 재호출 |
| `factory/messenger.js` | 운영 알림. Discord 나 Slack 의 채널과 스레드에 게시하고 상태 카드를 갱신. `send`, `check` |
| `factory/ops-daily.js` | 일일 리포트를 집계해 일일-리포트 채널에 발송 |
| `factory/ops-signals.js` | 운영 중 개선 진단의 신호를 GitHub 에서 수집해 집계(이슈 분류, 사람이 수정한 분류, 실패한 워크플로, 출시와 롤백, 열린 개선 이슈, 팩토리 밖에서 생성된 PR 의 비율, 출시 후 발견된 보안 결함과 유입 PR). 집계 기간은 개선 백로그의 마지막 운영 진단 다음 날부터. 기준 초과 시 「AI 보안 리뷰 켜기」 제안(`suggestions.aiSecurityReview`) |
| `factory/claude-code.js` | 운영 러너에 설치하는 Claude Code CLI 의 버전을 일원화해 지정하고 설치. 저장소 변수 `CLAUDE_CODE_VERSION` 으로 변경 가능하며 정확한 버전만 허용 |
| `factory/security-tools.js` | CI 의 보안 도구를 지정된 버전과 sha256 으로 내려받음. 변경 검사(gitleaks, OSV-Scanner, actionlint, zizmor), 이미지 검사와 서명(Grype, Syft, cosign), 계약 호환 검사(oasdiff). 체크섬이 다르면 설치하지 않음. 정적 분석(Semgrep)은 다이제스트로 고정한 이미지(`semgrep-image`)를 docker 로 실행하며, `sarif-summary` 가 결과를 집계 |
| `factory/secret-scan.js` | 에이전트 세션의 출력(`.factory/ops-out/`)에서 비밀값으로 의심되는 문자열을 탐지해 가림 처리. 탐지 시 슈퍼바이저는 아무것도 게시하지 않고 사람에게 이관 |
| `factory/image-publish.sh` | 서비스가 여러 개인 CI 에서 서비스 이미지마다 취약점 검사, 구성 목록(SBOM), 업로드, 서명(cosign) 수행 |
| `factory/registry.js` | Docker 데몬 없이 이미지 저장소에 로그인(`login`), 태그의 다이제스트 조회(`digest`), 태그 추가(`tag`). 배포 전용 러너 컨테이너와 배포 스크립트(`retag.sh`, `platform.sh` 의 `image_digest`)가 사용 |
| `factory/staging-run.js` | 스테이징 대상 시험 워크플로(`staging-test.yml`)를 실행하고 종료까지 대기해 결과(`result.json`)를 수신. 마일스톤 마감의 스테이징 검증과 릴리스 검증이 사용. 종료 코드 0 통과, 1 실패, 3 무효, 4 명령 없음, 5 실행을 찾지 못함 |
| `factory/pr-meta.js` | PR 생성. 제목 형식(`<유형>(<범위>): <요약>`) 확인, 담당자(`github.assignee`), 유형 라벨(제목의 유형), 영역 라벨(바뀐 경로), 마일스톤 적용. `create`, `check-title`, `labels`, `milestone open\|close`. 모든 PR 생성 커맨드가 사용 |
| `factory/security-audit.js` | 저장소 보안 설정(셀프호스티드 러너, 배포 키, 공개 범위, main 보호 규칙, 환경, 웹훅)을 기준선(`.factory/security-baseline.json`)과 비교. `snapshot`, `compare`, `baseline`. `drift-remind` 는 노트북에서 서버 설정을 점검하는 프로젝트에서 마지막 점검(`INFRA_LAST_CHECK`)이 오래되면 알림 문장을 출력. 주간 보안 점검이 사용 |
| `factory/notify.js` | 노트북의 알림. 데스크톱 알림과 웹훅. 실행기의 중단이나 장시간 실행 시 사용 |
| `factory/services.js` | 서비스 목록(`docs/engineering/services.yaml`)을 근거로 변경된 서비스, 의존 순서, 변경된 계약, 서비스별 이미지와 마이그레이션 폴더를 판정. CI 와 배포 스크립트가 사용 |

## 배포 기록, 버전, 이미지 정리

배포 워크플로가 호출하는 스크립트다. 프로젝트에 설치된 워크플로(`deploy-dev.yml`, `deploy-staging.yml`, `deploy-production.yml`, `rollback-production.yml`, `image-cleanup.yml`)에서 실행되며 GitHub CLI 와 워크플로 토큰을 사용한다.

- `.claude/scripts/ship/deploy-record.js`: 환경에 배포한 커밋을 GitHub 배포 기록(Deployments)에 task `deploy:image` 로 기록하고, 환경별로 마지막에 성공한 배포의 커밋(`current`)과 성공 여부와 관계없이 마지막으로 시도한 배포의 커밋(`latest`, 롤백 범위 계산)을 조회한다. 스테이징을 사용하는 검증은 `claim`, `release` 로 기록한다(task `deploy:lock`, 우선순위 hotfix, patch, regular, milestone, manual). 스테이징과 운영은 워크플로를 실행한 커밋과 배포한 이미지의 커밋이 다르므로 이 기록으로 「현재 해당 환경에서 실행 중인 커밋」을 계산한다
- `.claude/scripts/ship/bump-version.js`: 다음 출시 버전을 git 버전 태그(`v*`) 목록으로 계산한다. 정규 릴리스는 계획 버전과 출시 범위를, 패치와 핫픽스는 운영 중인 버전을 기준으로 한다. 태그가 있는 번호(운영 교체를 시작한 번호)는 건너뛰며, 버전 파일은 읽거나 수정하지 않는다
- `.claude/scripts/ship/changelog-gen.js`: 두 커밋 사이(`--from`, `--to`)의 커밋 메시지로 `CHANGELOG.md` 초안을 생성한다. 출시 준비는 `--to` 에 출시 빌드 커밋을 지정한다
- `.claude/scripts/ship/image-cleanup.js`: 이미지 저장소(GitHub Container Registry)의 오래된 이미지를 삭제한다. 출시 버전 이미지와 환경에서 실행 중인 이미지는 보관하며, 나머지는 최근 N 개만 유지한다

```bash
node .claude/scripts/ship/deploy-record.js start --env staging --commit <커밋> --image <이미지>   # 기록 번호 출력
node .claude/scripts/ship/deploy-record.js finish --id <번호> --state success
node .claude/scripts/ship/deploy-record.js current --env production --json                      # 운영에서 도는 커밋과 버전
node .claude/scripts/ship/deploy-record.js latest --env production                              # 마지막으로 반영을 시도한 커밋
node .claude/scripts/ship/bump-version.js --plan 1.0 --pre beta                                 # 정규 릴리스
node .claude/scripts/ship/bump-version.js --type patch --from 1.0.1                             # 패치와 핫픽스
node .claude/scripts/ship/changelog-gen.js --version 1.0.2 --from <직전 운영 커밋> --to <출시 빌드 커밋>
node .claude/scripts/ship/image-cleanup.js --package <이미지 이름> --keep 30 --dry-run
```

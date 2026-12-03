# 설치와 업데이트

## 설치

대상 프로젝트 루트에서 실행한다. 설치 스크립트는 git 저장소를 만들지 않으므로, 새 프로젝트면 먼저 `git init -b main` 으로 저장소를 만든다.

```bash
bash <sw-factory-path>/install.sh [--force] [--skip-playwright]
```

Windows 에서도 Git Bash(Git for Windows 에 포함)에서 같은 명령을 실행한다. 팩토리의 스크립트와 훅은 Git Bash 환경을 전제로 한다.

설치 스크립트는 아래 작업을 순서대로 수행한다.

1. 기존 `.claude/` 를 `.claude.backup-<timestamp>/` 로 백업
2. `.claude/` 복사
3. 공통 규칙 파일(`working-rules.md`, `naming-convention.md`, `autonomy-levels.md`, `document-standards.md`, `product-decomposition.md`)을 `.claude/rules/` 에 복사
4. 설치한 팩토리 버전을 `.claude/factory-version` 에 기록
5. `.gitignore` 에 런타임 경로 추가
6. `.gitattributes` 에 줄바꿈 규칙 추가. 셸 스크립트, 셸이 읽는 설정 파일, 배포와 서버 설정 템플릿은 어느 OS 에서 체크아웃해도 LF 로 유지한다. Linux 러너와 서버가 CRLF 스크립트를 실행하지 못하기 때문이다
7. `.claude/` 에서 `npm install` 실행
8. Playwright 브라우저 설치(`--skip-playwright` 지정 시 생략)

`.gitignore` 에 추가되는 경로:

```
.claude/node_modules/
.claude/state/perf-baseline.json
.claude/scripts/*/reports/
.claude/scripts/*/snapshots/
.claude/scripts/*/mockups/
.claude/scripts/design-review/shotgun/
.claude/state/tools-installed.json
.claude/settings.local.json
.draft/
.factory/run-state.json
.factory/run-log.jsonl
.factory/parallel/
.factory/ops-out/
.factory/diagram-check/
.claude.backup-*/
```

## 업데이트

설치는 복사 방식이므로 팩토리 원본의 변경 사항은 기존 프로젝트에 자동 반영되지 않는다. 새 버전은 프로젝트에서 `/factory-update` 로 반영한다.

```
팩토리 저장소 (버전 태그 vX.Y.Z, CHANGELOG.md)
   │ /factory-update
   ▼
제품 폴더
 ├─ .claude/                      install.sh --force 로 교체
 ├─ 템플릿에서 만든 파일            설치 기록(.factory/installed-templates.json)으로 반영
 │   ├─ 그대로 복사한 파일(copy)    제품에서 수정하지 않았으면 새 템플릿으로 교체
 │   └─ 제품에 맞게 수정한 파일(base) 3-way 병합(이전 템플릿, 새 템플릿, 현재 파일). 충돌은 사람이 결정
 └─ .factory/config.yaml          새 설정 항목을 기본값으로 추가
   │
   ▼
제품 저장소 PR(chore/factory-update-<버전>) → CI 확인 → merge
```
*그림 1. 팩토리 업데이트 흐름*

- 버전: 팩토리 저장소의 태그(`vX.Y.Z`)와 `CHANGELOG.md` 의 절마다 「변경」과 「업데이트 조치」가 기록된다. `/factory-update` 는 설치 버전과 새 버전 사이의 절을 모아 제시한다.
- 이전 템플릿은 팩토리 저장소의 git 이력에서 읽는다. 제품에는 템플릿 사본을 보관하지 않는다.
- `.claude/rules/` 의 공통 규칙은 새 버전으로 교체되고, 프로젝트가 추가한 규칙 파일은 복원된다. `docs/` 와 `.factory/` 의 프로젝트 문서와 설정은 유지된다. `.factory/factory-proposals.md`, `state/` 의 보안 감사와 정리 이력, 성능 기준선은 자동 복원된다.

### 제품에서 수정한 팩토리 파일

제품 작업 중 팩토리 결함을 발견하면 제품 폴더의 팩토리 파일(`.claude/` 나 템플릿에서 만든 배포 스크립트)을 직접 수정하여 사용할 수 있다. 수정한 내용은 `/factory-update upstream` 으로 팩토리 저장소에 반영한다. 설치 버전과 다른 파일을 찾아 팩토리 저장소의 새 브랜치에 3-way 병합으로 반영하며, 팩토리 시험과 PR 을 거친다. 팩토리 PR 이 merge 되면 `/factory-update` 로 정식 버전을 반영한다. 팩토리 저장소로 반영하지 않은 수정은 `/factory-update` 가 `.claude/` 교체 전에 찾아 알린다.

태그가 없는 팩토리 작업 브랜치도 설치할 수 있다. 이때 설치 버전은 「태그-커밋 수-g커밋」 형식(예: `v1.0.0-3-g12a198d`)으로 기록된다.

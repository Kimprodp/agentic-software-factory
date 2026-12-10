# .claude/hooks/ — Claude Code Hooks

이 폴더는 Claude Code 의 **Hook 이벤트** 에 등록되는 스크립트를 포함한다.
Hook 이란 Claude Code 내부의 특정 이벤트(사용자 프롬프트 제출, 도구 실행 후, 응답 종료 등) 시점에 **자동으로 실행되는 셸 명령** 이다.

등록은 프로젝트 루트의 `.claude/settings.json` 에서 한다.

---

## 지원 이벤트 (Claude Code)

| 이벤트 | 발동 시점 | 팩토리 기본 활용 |
|---|---|---|
| `SessionStart` | 세션 시작, 재개, 대화 압축 직후 | **session-context** (진행 중인 작업의 현재 단계와 합의 내용 주입) |
| `UserPromptSubmit` | 사용자가 메시지 보낸 직후 | **auto-skill** (스킬 힌트 주입 + 보안·cleanup 주기 상기) |
| `PreToolUse` | 도구 실행 직전 | **protect-locked** (잠긴 인수 테스트와 시나리오 파일 편집 막기), **protect-config** (에이전트 설정 파일 편집의 사람 확인), **unattended-guard** (무인 실행에서 묶은 명령의 허용 밖 조각 막기) |
| `PostToolUse` | 도구 실행 직후 | **post-edit** (편집 후 검사) |
| `Stop` | AI 응답 종료 시 | **reply-language** (마지막 응답의 한국어 확인) |
| `SubagentStop` | 서브에이전트 종료 시 | (미사용) |
| `Notification` | 사용자 확인 필요 알림 | (미사용) |
| `PreCompact` | 대화 압축 직전 | (미사용) |

---

## 현재 등록된 Hook

| 파일 | 이벤트 | 역할 | 상태 |
|---|---|---|---|
| `session-context.js` | `SessionStart` | `.draft/` 의 progress 파일에서 현재 단계, 사람의 결정, 진행 중 합의를 요약해 세션 맥락에 주입한다. 새 세션이나 대화 압축 뒤에도 진행 중인 커맨드를 이어서 진행하게 한다. 지난 릴리스의 보관 폴더는 읽지 않고, 진행 중인 작업이 없으면 아무것도 주입하지 않는다 | 등록됨 |
| `auto-skill.js` | `UserPromptSubmit` | `skill-rules.json` 키워드 매칭 + 스킬 frontmatter 자동 스캔으로 힌트 주입. 보안·cleanup 주기 초과 시 경고 | 등록됨 |
| `protect-locked.js` | `PreToolUse` | `.factory/locks.json` 에 잠긴 파일(확정한 인수 테스트, 시나리오 E2E)을 수정하는 Edit/Write/NotebookEdit 와, 그 경로가 포함된 셸 명령을 차단한다. `locks.json` 에 잠금을 추가하는 것은 허용하고, 제외하거나 해제하는 것은 차단한다 | 등록됨 |
| `protect-config.js` | `PreToolUse` | 에이전트 설정 파일(`.claude/settings*.json`, `.claude/hooks/`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `.vscode/`, `.cursor/`, 사용자 홈의 `~/.claude/settings*.json`, `~/.claude/hooks/`, `~/.claude/CLAUDE.md`, `~/.claude.json`)을 수정하는 Edit/Write/NotebookEdit 와 셸 명령(리디렉션, 쓰기 명령)을 대화형 세션에서는 사람 확인(`ask`)으로 전환하고, 무인 실행에서는 차단한다. 무인 실행에서는 실행기가 `FACTORY_CONFIG_EDIT_ALLOW` 로 지정한 경로만 허용한다(운영 러너 문서 세션의 `AGENTS.md`). 설계 초안(`.draft/`)과 설치, 업데이트 스크립트는 대상이 아니다. 경로 목록은 `.claude/scripts/factory/agent-config.js` 에 정의된다 | 등록됨 |
| `repo-layout-guard.js` | `PreToolUse`(Bash) | 분리 저장소 구성(`repo.layout: split`)에서만 동작한다. 에이전트가 git 의 커밋, 스테이징, 브랜치 생성과 전환, 푸시, merge 를 직접 실행하면 제품 저장소에만 반영되어 작업 저장소와 어긋나므로, 실행 전에 차단하고 `repo-layout.js` 의 같은 동작을 안내한다. 조회 명령은 차단하지 않는다 | 등록됨 |
| `unattended-guard.js` | `PreToolUse`(Bash) | 무인 실행(`/factory-run`)에서만 실행된다. 실행기(`run.js`)가 넘긴 허용 목록(`FACTORY_ALLOW`)으로 `&&`, `;`, `|`, 반복문으로 묶은 명령의 조각을 하나씩 보고, 허용 밖 조각이 있으면 실행 전에 차단하고 그 조각과 수정 방법을 알린다. 무인 실행이 아니면 아무것도 하지 않는다 | 등록됨 |
| `reply-language.js` | `Stop` | 마지막 응답에서 코드와 주소를 제외한 본문의 한글 비율이 15% 미만이면(본문 200자 이상일 때) 한 번 되돌려 한국어로 다시 쓰게 한다. 원어로 쓰는 용어는 허용한다 | 등록됨 |
| `post-edit.js` | `PostToolUse` | 민감 파일 알림. `.factory/edit-checks.json` 에 등록한 검사를 수정된 파일에 맞춰 실행하고, 검사 실패는 에이전트에게 반환한다(exit 2) | 등록됨 |

---

## 사용자 프로젝트별 커스터마이즈

팩토리를 새 프로젝트에 복사한 뒤, 해당 프로젝트에서:

### 1. 기본 Hook (auto-skill) 그대로 사용
추가 설정 불필요. `settings.json` 에 이미 등록돼 있다. 키워드를 조정하려면 `.claude/skill-rules.json` 을 수정한다.

### 2. 편집 후 검사 등록

`post-edit.js` 는 `.factory/edit-checks.json` 이 있을 때만 검사를 실행한다. 형식과 등록 방법은 `/factory-config` 커맨드 문서의 "편집 후 검사" 절에 있다.

### 잠금 풀기

`protect-locked.js` 에 차단된 파일을 수정해야 하면 사람이 편집기에서 `.factory/locks.json` 의 그 항목에 `"unlocked": true` 를 넣는다. 수정한 뒤에는 커맨드가 `unlocked` 를 삭제해 다시 잠근다. 에이전트는 잠금을 풀 수 없다.

### 3. 완전 커스텀 Hook 추가

새 `.js` 또는 `.sh` 파일을 이 폴더에 만들고 `settings.json` 에 등록.

---

## 런타임 요구

Hook 스크립트는 기본적으로 **Node.js** 로 작성 (크로스 플랫폼).
Bash/PowerShell 스크립트도 가능하나, 팩토리 기본 제공 Hook 은 모두 Node.js.

- **필요 버전**: Node.js 18+ (네이티브 `fs.readFileSync` 등 표준 API 만 사용)
- **외부 의존성**: 없음 (`npm install` 불필요)

---

## 주의사항

1. **Hook 은 동기적**. 느린 스크립트는 AI 응답 지연을 유발.
2. **표준 출력** 은 AI 컨텍스트에 주입될 수 있음. 민감 정보 출력 금지.
3. **종료 코드 0 이 아니면** Claude Code 가 경고. 에러는 stderr 로.
4. **경로는 프로젝트 루트 기준**. Hook 은 프로젝트 루트에서 실행됨.

---

## 참고

- Claude Code 공식 문서: <https://docs.claude.com/en/docs/claude-code/hooks>

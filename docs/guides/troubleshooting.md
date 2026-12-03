# 문제 해결

## Windows 에서 설치

설치 스크립트는 `install.sh` 하나이며 Git Bash 에서 실행한다. PowerShell 이나 명령 프롬프트에서는 실행하지 않는다. Git Bash 는 Git for Windows 를 설치하면 함께 설치된다.

## Playwright 미설치

`/qa` 와 `/design-review` 최초 실행 시 자동 설치된다. 수동 설치 명령:

```bash
cd .claude && npx playwright install chromium
```

## 커맨드 미인식

`.claude/commands/` 가 프로젝트 루트에 있는지 확인한다. 하위 폴더에서 Claude Code 를 실행하면 커맨드가 인식되지 않는다.

## 진행 대시보드 미표시

진행 대시보드는 Claude Code 2.1.287 이상에서 동작하며, 폴더 신뢰를 승인한 뒤 로드된다. VS Code 에서는 패널만 표시되고, 무인 실행(`claude -p`)과 클라우드 세션에서는 표시되지 않는다.

## 커맨드 실행 중단

같은 커맨드를 다시 실행한다. 커맨드는 `.draft/` 의 진행 파일에 마지막 완료 단계를 기록하며, 재실행 시 해당 단계부터 재개할지 확인한다. 무인 실행(`/factory-run`)이 중단된 경우 `/factory-run status` 로 중단 사유를 확인하고, 조치 후 `/factory-run resume` 으로 재개한다.

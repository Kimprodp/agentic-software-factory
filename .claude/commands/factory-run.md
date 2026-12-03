---
description: 팩토리 자동 실행 — 개발 프로세스 커맨드를 진행 상태에 따라 연속 호출한다. 일시정지, 재개, 상태 조회
argument-hint: [pause | resume | status | --max <커맨드 수>]
---

# /factory-run — 팩토리 자동 실행

당신(메인 AI)은 개발 프로세스가 자동으로 이어지도록 한다. 커맨드를 연속 호출하는 주체는 실행기(`.claude/scripts/factory/run.js`)다. 실행기는 `.factory/run-state.json` 의 다음 커맨드를 커맨드마다 새 무인 세션(`claude -p`)으로 호출하고, 커맨드가 진행 상태를 갱신하면 그다음 커맨드를 호출한다. 커맨드마다 세션이 새로 시작되므로 앞 커맨드의 맥락이 누적되지 않는다. 실행기는 호출 전에 다음 커맨드가 마친 단계에서 진행할 수 있는 커맨드인지 팩토리 모델(`.claude/factory/model.yaml`)의 전이로 확인한다.

이 커맨드와 실행기는 직접 코드를 작성하거나 검토하지 않는다. 판단과 작업은 각 커맨드가 자율 수준 규칙(`.claude/rules/autonomy-levels.md`)에 따라 수행한다.

```
/milestone-start (사람)  → 자율 수준 설정과 진행 상태 생성
/factory-run             → /slice-start → /slice-plan → /task-start ↔ /task-close → /slice-close → … → /milestone-close
                           사람의 결정이 필요하면 중단
/milestone-close 의 P3-16 마일스톤 확정 (사람)
```

---

## 커맨드 규칙

> 말투, 승인 절차 같은 공통 규칙은 공통 작업 규칙(`.claude/rules/working-rules.md`)을 따른다.

1. 권한 확인 유지: 실행기는 허용 목록과 금지 목록을 전달해 무인 세션을 실행한다. 목록 밖의 도구는 거절된다. 거절된 셸 명령이 검사(테스트, 빌드, 린트, 의존성 점검, 보안 검사)로 판단되면 검사를 수행하지 못한 채 진행했을 수 있으므로 실행기가 중단한다. 그 밖의 거절(파일 읽기, 버전 확인 등)은 실행 기록에 기록하고 계속 진행한다.
2. 사람 단계 대행 금지: P3-1 자율 수준 설정과 P3-16 마일스톤 확정은 사람이 한다. 실행기는 `/milestone-start` 를 호출하지 않는다.
3. 사람의 변경 우선: 일시정지 동안 사람이 수정한 코드와 결정을 되돌리지 않는다.

---

## Phase 0: 선행 확인

1. `.factory/run-state.json` 을 확인한다(`node .claude/scripts/factory/state.js show`). 파일이 없으면 `/milestone-start` 를 먼저 실행하라고 안내하고 종료한다.
2. 자율 수준을 확인한다. 실행기가 호출할 단계(P3-5 ~ P3-13)가 모두 A0 이나 A1 이면 무인으로 실행해도 단계마다 중단된다는 사실을 알리고 계속 진행 여부를 확인한다. 수준은 `/factory-config` 나 다음 마일스톤의 `/milestone-start` 에서 변경한다.
3. `.factory/config.yaml` 의 `run.allow` 에 프로젝트의 빌드와 테스트 명령이 있는지 확인한다(예: `Bash(./gradlew:*)`, `Bash(npm test:*)`, `Bash(pytest:*)`). 없으면 무인 세션에서 테스트를 실행할 수 없으므로, 추가할 명령을 제안하고 승인을 받아 `/factory-config` 와 같은 방식으로 추가한다.
4. 작업 트리에 커밋하지 않은 변경이 있으면 알린다. 실행기가 호출하는 커맨드가 해당 변경을 함께 커밋할 수 있다.

## Phase 1: 실행

```bash
node .claude/scripts/factory/run.js [--max <커맨드 수>]
```

- 실행 시간이 길므로 백그라운드로 실행하고, 종료되면 결과를 제시한다. 대화를 계속하면서 기다려도 된다
- 실행 전에 호출 예정 커맨드만 확인하려면 `--dry-run` 을 사용한다
- 커맨드별 소요 시간, 사용량, 결과 앞부분, 거절된 도구가 `.factory/run-log.jsonl` 에 기록된다
- 진행 위치와 상태는 입력창 위 두 줄과 `/factory-dashboard` 패널(진행 대시보드)에서 확인한다. 무인 세션에는 표시되지 않고, 사람이 연 대화형 세션에 표시된다
- 실행이 중단되거나 종료되면 알린다(위치, 상태, 이유, 호출한 커맨드 수). 커맨드 하나가 `notify.idle_minutes` 를 넘게 실행되면 한 번 알린다. 알림 경로는 데스크톱 알림과 웹훅이며 `.factory/config.yaml` 의 `notify` 로 설정한다. 웹훅 주소는 `notify.webhook_env` 가 가리키는 환경 변수에 둔다

## Phase 2: 종료 처리

실행기가 중단된 이유와 진행 상태를 제시한다.

```
⏸ 팩토리 자동 실행 중단

  호출한 커맨드: /slice-plan → /task-start → /task-close → /task-start → /task-close
  현재 위치: M1 · <슬라이스> · P3-7
  중단 이유: <run-state.json 의 reason>
  거절된 도구: <있으면 기재. 허용 목록 추가 여부 결정 필요>

다음 작업:
- <결정할 사항과 권장안. 마지막 커맨드의 결과에서 이관한다>
- 결정 후 재실행: /factory-run
```

중단 이유가 사람의 결정이면, 결정을 받아 해당 커맨드를 이 세션에서 대화로 직접 이어서 진행하거나, 결정을 반영한 뒤 `state.js set --status ready` 로 되돌리고 `/factory-run` 을 다시 호출한다.

---

## 일시정지와 재개

| 인자 | 수행 내용 |
|---|---|
| `parallel <슬라이스> <슬라이스> ...` | 서로 의존이 없는 슬라이스의 동시 진행. `run.parallel` 이 슬라이스 수 이상이고, 진행 상태의 다음 커맨드가 `/slice-start` 일 때만 실행. 슬라이스마다 프로젝트 옆 `<프로젝트>-wt/<슬라이스>/` 에 git worktree 를 생성해 실행기를 별도로 실행. 슬라이스 마감은 한 번에 하나씩 차례로 실행하고, merge 는 조정자가 원래 작업 폴더에서 수행. 모두 merge 되면 원래 작업 폴더에서 진행 상태를 계속 진행할 수 있도록 기록하고 worktree 삭제. 의존 여부는 사람이 `milestones.md` 의 슬라이스 표를 근거로 판단하여 선택. `node .claude/scripts/factory/parallel.js <슬라이스> ...` |
| `pause` | `state.js pause` 로 진행 상태를 일시정지로 변경. 실행 중인 실행기는 현재 커맨드를 마친 뒤 다음 커맨드를 호출하지 않음. 현재 커맨드가 같은 작업 트리를 수정하는 중이므로, 실행기의 중단 알림을 기다린 뒤 직접 작업 |
| `resume` | 일시정지 동안의 변경(커밋, 문서, 결정)을 먼저 읽고 요약. 남은 작업 계획(`tasks.md`, tech-spec)과 어긋나면 수정 사항을 제안해 승인. 이후 `state.js resume` 으로 일시정지를 해제하고 실행기 재호출 |
| `status` | 진행 상태, 최근 이력, `run-log.jsonl` 의 마지막 몇 줄 표시 |

---

## 실패 시나리오

| 상황 | 대응 |
|---|---|
| `run-state.json` 없음 | `/milestone-start` 안내 |
| 상태가 running 으로 유지됨(실행 중 끊김) | 마지막 커맨드의 진행 파일(`.draft/`)과 작업 트리를 확인해 알리고, `state.js set --status ready` 로 되돌릴지 확인 |
| 다음 커맨드가 모델의 전이에 없음 | 실행기 중단. 진행 상태의 마친 단계(`step`)와 다음 커맨드(`next`)를 제시하고, 커맨드가 잘못 기록했으면 `state.js set` 으로 수정할지 확인 |
| 커맨드가 상태를 갱신하지 않고 종료 | 실행기 중단. `run-log.jsonl` 의 결과를 제시하고 원인 분석 |
| 검사 명령 거절로 중단 | 거절된 명령을 제시하고, 프로젝트에 필요한 명령이면 `run.allow` 에 추가할지 확인. 금지 목록의 명령은 추가하지 않음 |
| 그 밖의 명령 거절 | 중단하지 않음. `status` 에서 실행 기록의 거절된 명령을 제시하고, 자주 나오는 명령은 `run.allow` 에 추가할지 확인 |
| 메모리나 시간 부족 | `--max` 를 줄이고, `run.after_command` 에 빌드 데몬 정지 명령(예: `./gradlew --stop`) 설정 |
| `claude` 명령을 찾지 못함 | Claude Code CLI 가 PATH 에 있는지 확인하도록 안내 |

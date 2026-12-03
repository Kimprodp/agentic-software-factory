#!/usr/bin/env bash
# deploy/rollback.sh — 운영을 이전 버전으로 되돌린다. 롤백 워크플로(rollback-production.yml)가 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/rollback.sh <되돌아갈 버전 태그> [서비스...]
#
# 앱만 되돌린다. DB 를 되돌릴 필요가 있는지는 워크플로가 먼저 deploy/migrate.sh rollback-check 로 확인한다.
# 데이터까지 되돌려야 하면 백업 복원은 사람이 판단해 따로 한다. 헬스 체크를 통과해야 성공이다.
# 서비스 목록이 있으면 서비스를 지정한 경우 그 서비스만, 지정하지 않으면 되돌아갈 버전 이후 바뀐 서비스를 모두
# 배포의 역순(호출하는 서비스 먼저)으로 되돌린다. 현재 운영 커밋은 CURRENT 다. 롤백 워크플로가 배포 기록에서 마지막으로 반영을 시도한 커밋을 넘긴다.
set -euo pipefail

target="${1:?되돌아갈 버전 태그(예: v1.1.0)}"
commit="$(git rev-list -n 1 "$target")"
export DEPLOY_COMMIT="$commit"
here="$(dirname "${BASH_SOURCE[0]}")"
. "$here/lib.sh"

if [ "${2:-}" = "--service" ]; then
  export SERVICE="${3:?서비스}"
  load_config
  log "서비스 $SERVICE: $target ($commit) 으로 롤백 시작. 방식: $STRATEGY"
  rollback_commit "$commit"
  log "서비스 $SERVICE 롤백 완료"
  exit 0
fi

if [ ! -f "$SERVICES_LIST" ]; then
  load_config
  log "$target ($commit) 으로 롤백 시작. 방식: $STRATEGY"
  rollback_commit "$commit"
  log "$target 으로 롤백 완료"
  exit 0
fi

shift
current="${CURRENT:?현재 운영 커밋(CURRENT). 롤백 워크플로가 배포 기록으로 넘긴다}"
if [ "$#" -gt 0 ]; then
  targets="$(services_js order "$@")"
else
  targets="$(services_js changed --base "$target" --head "$current")"
fi
targets="$(echo "$targets" | tac)"
if [ -z "$targets" ]; then
  log "$target 이후 바뀐 서비스가 없다. 되돌릴 것이 없다"
  exit 0
fi
log "$target 으로 롤백 대상(순서대로): $(echo $targets)"
for s in $targets; do
  bash "$here/rollback.sh" "$target" --service "$s"
done
log "$target 으로 롤백 완료"

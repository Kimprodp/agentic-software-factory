#!/usr/bin/env bash
# deploy/backup.sh — P4-6 반영 전 백업. 운영 배포 워크플로(deploy-production.yml)가 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/backup.sh <버전>
#
# 운영 DB 를 배포 대상 안에서 백업하고(platform.sh 의 platform_backup), 백업 위치를 표준 출력 마지막 줄에 남긴다(릴리스 기록의 배포 결과에 적는다).
# 러너는 운영 DB 에 직접 접속하지 않는다. 백업 명령은 platform.sh 에 채운다.
# 백업이 실패하면 0 이 아닌 값으로 끝나 배포가 진행되지 않는다. deploy.env 의 BACKUP_SKIP_REASON 이 있으면 백업 대신 사유를 기록한다.
set -euo pipefail

version="${1:?버전}"
here="$(dirname "${BASH_SOURCE[0]}")"
. "$here/lib.sh"
if [ -f "$here/deploy.env" ]; then . "$here/deploy.env"; fi
export DEPLOY_ENV="${DEPLOY_ENV:-production}"
if [ -f "$here/deploy.$DEPLOY_ENV.env" ]; then . "$here/deploy.$DEPLOY_ENV.env"; fi
. "$here/platform.sh"

if [ -n "${BACKUP_SKIP_REASON:-}" ]; then
  log "반영 전 백업 건너뜀(v$version): $BACKUP_SKIP_REASON"
  echo "backup:skipped"
  exit 0
fi
log "$DEPLOY_ENV 환경의 DB 를 백업한다(v$version)"
platform_backup "$version"

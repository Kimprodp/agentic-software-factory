#!/usr/bin/env bash
# rollback.sh — 마지막 업그레이드 전으로 되돌린다. 고객 서버에서 실행한다
#
#   sudo ./rollback.sh --yes
#
# upgrade.sh 가 보관한 구성(docker-compose.yml, .env, VERSION)과 DB 백업을 복원한다.
# DB 를 백업 시점으로 복원하므로 업그레이드 뒤에 들어온 데이터는 사라진다. 그래서 --yes 가 있어야 진행한다.
# 이전 버전의 이미지는 서버에 남아 있어야 한다(폐쇄망이면 이전 버전의 반입 패키지에서 docker load 로 다시 불러온다).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

[ -f "$INSTALL_DIR/backups/last" ] || die "보관된 이전 구성이 없다(upgrade.sh 를 거친 적이 없음)"
keep="$(cat "$INSTALL_DIR/backups/last")"
[ -d "$keep" ] || die "보관 폴더가 없다: $keep"
prev="$(cat "$keep/VERSION")"
if [ "${1:-}" != "--yes" ]; then
  echo "v$(cat "$INSTALL_DIR/VERSION") 을 v$prev 로 되돌린다. DB 를 $keep 의 백업 시점으로 복원하므로 그 뒤의 데이터는 사라진다."
  echo "진행하려면 ./rollback.sh --yes"
  exit 2
fi

compose down
cp "$keep/docker-compose.yml" "$INSTALL_DIR/docker-compose.yml"
cp "$keep/.env" "$INSTALL_DIR/.env"
if [ -f "$keep/db.dump" ] && [ -n "${RESTORE_EXEC:-}" ]; then
  log "DB 복원: $keep/db.dump"
  # shellcheck disable=SC2086
  compose up -d ${DB_SERVICE:-db}
  # shellcheck disable=SC2086
  compose exec -T $RESTORE_EXEC < "$keep/db.dump"
fi
compose up -d
wait_healthy || die "되돌린 뒤 헬스 체크 실패. collect-diagnostics.sh 의 진단 파일을 지원 창구에 보낸다"
cp "$keep/VERSION" "$INSTALL_DIR/VERSION"
rm -f "$INSTALL_DIR/backups/last"
log "v$prev 로 되돌렸다"

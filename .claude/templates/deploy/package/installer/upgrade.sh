#!/usr/bin/env bash
# upgrade.sh — 설치된 버전을 이 패키지의 버전으로 올린다. 고객 서버에서 새 패키지 폴더 안에서 실행한다
#
#   sudo ./upgrade.sh
#
# 무결성 확인 → 버전 확인(UPGRADE_FROM_MIN 이상에서만 바로 올림) → DB 백업과 현재 구성 보관 → 이미지 불러오기
# → 새 구성 적용(.env 의 새 키만 추가) → DB 변경 적용 → 기동 → 헬스 체크. 중간 버전을 건너뛰어도 DB 변경은 순서대로 모두 적용된다
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

verify_checksums
[ -f "$INSTALL_DIR/VERSION" ] || die "설치된 버전이 없다. 처음 설치는 install.sh 를 실행한다"
current="$(cat "$INSTALL_DIR/VERSION")"
if ver_ge "$current" "$PKG_VERSION"; then die "설치된 버전(v$current)이 이 패키지(v$PKG_VERSION)와 같거나 높다"; fi
if [ -n "${UPGRADE_FROM_MIN:-}" ] && ! ver_ge "$current" "$UPGRADE_FROM_MIN"; then
  die "v$current 에서 v$PKG_VERSION 으로 바로 올릴 수 없다. 먼저 v$UPGRADE_FROM_MIN 이상으로 올린다"
fi
preflight

stamp="$(date +%Y%m%d-%H%M%S)"
keep="$INSTALL_DIR/backups/v${current}-${stamp}"
mkdir -p "$keep"
cp "$INSTALL_DIR/docker-compose.yml" "$INSTALL_DIR/VERSION" "$keep/"
cp "$INSTALL_DIR/.env" "$keep/.env"
if [ -n "${BACKUP_EXEC:-}" ]; then
  log "DB 백업: $keep/db.dump"
  # shellcheck disable=SC2086
  compose exec -T $BACKUP_EXEC > "$keep/db.dump"
fi
echo "$keep" > "$INSTALL_DIR/backups/last"
log "현재 구성과 DB 를 $keep 에 보관했다"

load_images
install_files
merge_env
check_required_env
compose down
run_migrations
compose up -d
if ! wait_healthy; then
  die "헬스 체크 실패. 패키지 폴더의 rollback.sh 로 v$current 로 되돌리고, collect-diagnostics.sh 의 진단 파일을 지원 창구에 보낸다"
fi
echo "$PKG_VERSION" > "$INSTALL_DIR/VERSION"
log "v$current → v$PKG_VERSION 업그레이드 완료"

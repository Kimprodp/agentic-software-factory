#!/usr/bin/env bash
# install.sh — 처음 설치. 고객 서버에서 패키지 폴더 안에서 실행한다
#
#   sudo ./install.sh            설치 위치는 INSTALL_DIR(기본 /opt/<제품>)
#
# 무결성 확인 → 사양 점검 → 설정 파일 준비 → 이미지 불러오기(폐쇄망) → 기동 → DB 변경 적용 → 헬스 체크
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

verify_checksums
[ ! -f "$INSTALL_DIR/VERSION" ] || die "이미 v$(cat "$INSTALL_DIR/VERSION") 이 설치되어 있다. 버전을 올리려면 upgrade.sh 를 실행한다"
preflight
mkdir -p "$INSTALL_DIR/backups"
install_files
if [ ! -f "$INSTALL_DIR/.env" ]; then
  cp "$PKG_DIR/.env.example" "$INSTALL_DIR/.env"
  log "$INSTALL_DIR/.env 를 만들었다"
fi
check_required_env
load_images
run_migrations
compose up -d
if ! wait_healthy; then
  die "헬스 체크 실패. collect-diagnostics.sh 로 진단 파일을 만들어 지원 창구에 보낸다"
fi
echo "$PKG_VERSION" > "$INSTALL_DIR/VERSION"
log "v$PKG_VERSION 설치 완료"

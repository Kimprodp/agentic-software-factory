#!/usr/bin/env bash
# collect-diagnostics.sh — 문제가 생겼을 때 지원 창구에 보낼 진단 파일을 만든다. 고객 서버에서 실행한다
#
#   sudo ./collect-diagnostics.sh        결과: diagnostics-<제품>-<시각>.tar.gz
#
# 설치 판, 컨테이너 상태와 로그, 서버 사양, 설정을 모은다. 설정의 비밀값(이름에 PASSWORD, SECRET, TOKEN, KEY 포함)은 가린다.
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

stamp="$(date +%Y%m%d-%H%M%S)"
work="$(mktemp -d)"
out="$PWD/diagnostics-${PRODUCT}-${stamp}.tar.gz"
d="$work/diagnostics"
mkdir -p "$d"

cat "$INSTALL_DIR/VERSION" > "$d/version.txt" 2>&1
"$DOCKER" version > "$d/docker-version.txt" 2>&1
compose ps -a > "$d/containers.txt" 2>&1
compose logs --no-color --tail "${LOG_LINES:-2000}" > "$d/logs.txt" 2>&1
{ uname -a; nproc; free -m; df -h; } > "$d/system.txt" 2>&1
if [ -f "$INSTALL_DIR/.env" ]; then
  sed -E 's/^([^=]*(PASSWORD|SECRET|TOKEN|KEY)[^=]*)=.*/\1=****/I' "$INSTALL_DIR/.env" > "$d/env-masked.txt"
fi
tar -czf "$out" -C "$work" diagnostics
rm -rf "$work"
log "진단 파일: $out. 이 파일을 지원 창구에 보낸다"

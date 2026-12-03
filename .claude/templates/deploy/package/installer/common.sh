#!/usr/bin/env bash
# common.sh — 설치 패키지 스크립트의 공통 함수. 고객 서버에서 install.sh, upgrade.sh, rollback.sh, collect-diagnostics.sh 가 불러 쓴다
#
# 패키지 설정은 같은 폴더의 package.env, 설치 위치는 INSTALL_DIR(기본 /opt/<제품>)이다.
# 설치 위치에는 docker-compose.yml, .env(고객이 관리), VERSION, backups/ 가 있다.

PKG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$PKG_DIR/package.env"
DOCKER="${DOCKER:-docker}"
INSTALL_DIR="${INSTALL_DIR:-/opt/${PRODUCT}}"
PKG_VERSION="$(cat "$PKG_DIR/VERSION")"

log() { echo "[${PRODUCT}] $*"; }
die() { echo "[${PRODUCT}] 오류: $*" >&2; exit 1; }

# 버전 비교: $1 >= $2
ver_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n 1)" = "$2" ]; }

verify_checksums() {
  [ -f "$PKG_DIR/SHA256SUMS" ] || die "SHA256SUMS 가 없다. 패키지를 다시 받는다"
  (cd "$PKG_DIR" && sha256sum -c --quiet SHA256SUMS) || die "패키지 파일이 손상되었거나 변조되었다(SHA256SUMS 불일치). 패키지를 다시 받는다"
  log "무결성 확인 통과"
}

# 설치 전 점검: docker, compose, CPU, 메모리, 디스크, 포트
preflight() {
  local cpu mem_gb disk_gb p
  command -v "$DOCKER" > /dev/null 2>&1 || die "docker 가 없다. 안내서의 요구 사양을 확인한다"
  "$DOCKER" compose version > /dev/null 2>&1 || die "docker compose 가 없다"
  if [ "${SKIP_PREFLIGHT:-0}" = "1" ]; then log "사양 점검을 건너뛴다(SKIP_PREFLIGHT=1)"; return; fi
  cpu="$(nproc 2> /dev/null || echo 0)"
  mem_gb="$(awk '/MemTotal/ { printf "%d", $2 / 1024 / 1024 }' /proc/meminfo 2> /dev/null || echo 0)"
  mkdir -p "$INSTALL_DIR"
  disk_gb="$(df -Pk "$INSTALL_DIR" | awk 'NR == 2 { printf "%d", $4 / 1024 / 1024 }')"
  [ "$cpu" -ge "${MIN_CPU:-0}" ] || die "CPU ${cpu}개. 최소 ${MIN_CPU}개 필요"
  [ "$mem_gb" -ge "${MIN_MEM_GB:-0}" ] || die "메모리 ${mem_gb}GB. 최소 ${MIN_MEM_GB}GB 필요"
  [ "$disk_gb" -ge "${MIN_DISK_GB:-0}" ] || die "여유 디스크 ${disk_gb}GB. 최소 ${MIN_DISK_GB}GB 필요"
  for p in ${PORTS:-}; do
    if ss -ltn 2> /dev/null | awk '{ print $4 }' | grep -qE "[:.]${p}\$"; then die "포트 ${p} 를 다른 프로그램이 사용 중이다"; fi
  done
  log "사양 점검 통과(CPU ${cpu}, 메모리 ${mem_gb}GB, 디스크 ${disk_gb}GB)"
}

# 폐쇄망 패키지면 이미지 파일을 불러온다. 이미지를 외부에서 받지 않는다
load_images() {
  if [ -f "$PKG_DIR/images.tar" ]; then
    log "이미지 불러오기(images.tar)"
    "$DOCKER" load -i "$PKG_DIR/images.tar" > /dev/null
  fi
}

compose() {
  local pull=()
  [ -f "$PKG_DIR/images.tar" ] && pull=(--pull never)
  if [ "$1" = up ]; then shift; "$DOCKER" compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/docker-compose.yml" ${COMPOSE_EXTRA_FILE:+-f "$COMPOSE_EXTRA_FILE"} --env-file "$INSTALL_DIR/.env" up "${pull[@]}" "$@"
  else "$DOCKER" compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/docker-compose.yml" ${COMPOSE_EXTRA_FILE:+-f "$COMPOSE_EXTRA_FILE"} --env-file "$INSTALL_DIR/.env" "$@"; fi
}

# 컨테이너 안에서 헬스 체크(HEALTH_EXEC: "서비스 명령..."). 외부 접속이 막힌 환경에서도 동작한다
wait_healthy() {
  local deadline=$(( $(date +%s) + ${HEALTH_TIMEOUT:-300} ))
  [ -n "${HEALTH_EXEC:-}" ] || die "package.env 의 HEALTH_EXEC 가 없다"
  while :; do
    # shellcheck disable=SC2086
    if compose exec -T $HEALTH_EXEC > /dev/null 2>&1; then log "헬스 체크 통과"; return 0; fi
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep "${HEALTH_INTERVAL:-5}"
  done
}

run_migrations() {
  [ -n "${MIGRATE_EXEC:-}" ] || { log "DB 변경 명령 없음(MIGRATE_EXEC)"; return 0; }
  log "DB 변경 적용"
  # shellcheck disable=SC2086
  compose run --rm $MIGRATE_EXEC
}

# .env 에 없는 새 설정 키를 .env.example 에서 추가한다. 고객이 넣은 값은 바꾸지 않는다
merge_env() {
  local key added=""
  touch "$INSTALL_DIR/.env"
  while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; esac
    key="${line%%=*}"
    if ! grep -qE "^${key}=" "$INSTALL_DIR/.env"; then echo "$line" >> "$INSTALL_DIR/.env"; added="$added $key"; fi
  done < "$PKG_DIR/.env.example"
  [ -z "$added" ] || log "새 설정 키 추가:$added. 값을 확인한다"
}

# 필수 설정(REQUIRED_ENV)이 비어 있으면 멈춘다
check_required_env() {
  local key missing=""
  for key in ${REQUIRED_ENV:-}; do
    grep -qE "^${key}=.+" "$INSTALL_DIR/.env" || missing="$missing $key"
  done
  [ -z "$missing" ] || die "$INSTALL_DIR/.env 에 값을 채운 뒤 다시 실행한다:$missing"
}

install_files() {
  cp "$PKG_DIR/docker-compose.yml" "$INSTALL_DIR/docker-compose.yml"
  cp "$PKG_DIR/.env.example" "$INSTALL_DIR/.env.example"
}

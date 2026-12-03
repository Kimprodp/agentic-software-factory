#!/usr/bin/env bash
# deploy/lib.sh — 배포와 롤백의 공통 절차. deploy.sh 와 rollback.sh 가 불러 쓴다. 프로젝트에서 고치지 않는다
#
# 배포 방식(STRATEGY)별 순서, 헬스 체크, 카나리 단계 진행을 정의한다. 플랫폼마다 다른 명령은 deploy/platform.sh 에,
# 설정값은 deploy/deploy.env 에 둔다. 접속 정보는 워크플로가 환경 변수로 넘긴다(GitHub environment 의 비밀값).
# 배포 대상 환경은 DEPLOY_ENV(dev / staging / production, 기본 production)다. deploy/deploy.<환경>.env 가 있으면 그 값이 deploy.env 를 덮어쓴다.
#
# 종료 코드: 0 성공, 1 실패(헬스 체크 실패 포함), 4 카나리 자동 롤백 완료, 5 카나리 기준 초과로 사람 판정 대기

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICES_LIST="docs/engineering/services.yaml"
services_js() { node .claude/scripts/factory/services.js "$@"; }

log() { echo "[deploy] $*"; }

load_config() {
  local key v o
  if [ -f "$DEPLOY_DIR/deploy.env" ]; then . "$DEPLOY_DIR/deploy.env"; fi
  export DEPLOY_ENV="${DEPLOY_ENV:-production}"
  if [ -f "$DEPLOY_DIR/deploy.$DEPLOY_ENV.env" ]; then . "$DEPLOY_DIR/deploy.$DEPLOY_ENV.env"; fi
  # 서비스 단위 실행이면 서비스별 설정(예: HEALTH_URL_ORDER)이 공통 설정을 대신한다
  if [ -n "${SERVICE:-}" ]; then
    key="$(echo "$SERVICE" | tr 'a-z-' 'A-Z_')"
    for v in STRATEGY HEALTH_URL HEALTH_URL_COLOR HEALTH_URL_CANARY HEALTH_CHECK_CMD CANARY_STEPS CANARY_OBSERVE_SECONDS CANARY_AUTO_ROLLBACK; do
      o="${v}_${key}"
      if [ -n "${!o:-}" ]; then printf -v "$v" '%s' "${!o}"; fi
    done
  fi
  . "$DEPLOY_DIR/platform.sh"
  case "${STRATEGY:-}" in
    recreate|rolling|blue-green|canary) ;;
    *) echo "deploy/deploy.env 의 STRATEGY 가 없거나 알 수 없는 값이다: '${STRATEGY:-}' (recreate / rolling / blue-green / canary)" >&2; exit 1 ;;
  esac
}

# 헬스 체크 한 번. HEALTH_CHECK_CMD 가 있으면 그 명령을, 없으면 curl 로 주소를 호출한다. 대상 주소는 HEALTH_TARGET 으로 넘긴다
health_once() {
  if [ -n "${HEALTH_CHECK_CMD:-}" ]; then
    HEALTH_TARGET="$1" bash -c "$HEALTH_CHECK_CMD"
  else
    curl -fsS --max-time 5 -o /dev/null "$1"
  fi
}

# 정해진 시간(HEALTH_TIMEOUT 초) 안에 정상 응답이 오면 성공. 명령이 성공해도 헬스 체크를 통과하지 못하면 배포 실패다
wait_healthy() {
  local url="$1" label="${2:-$1}" deadline
  if [ -z "$url" ]; then echo "헬스 체크 주소가 없다($label). deploy/deploy.env 를 확인한다" >&2; return 1; fi
  deadline=$(( $(date +%s) + ${HEALTH_TIMEOUT:-300} ))
  while :; do
    if health_once "$url" > /dev/null 2>&1; then log "헬스 체크 통과: $label"; return 0; fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "헬스 체크 실패: $label. ${HEALTH_TIMEOUT:-300}초 안에 정상 응답이 없다" >&2
      return 1
    fi
    sleep "${HEALTH_INTERVAL:-10}"
  done
}

other_color() { if [ "$1" = blue ]; then echo green; else echo blue; fi; }
color_url() { echo "${HEALTH_URL_COLOR:-}" | sed "s/{color}/$1/g"; }

# 새 버전 투입. $1 커밋(이미지 태그)
release_commit() {
  local commit="$1" active idle
  case "$STRATEGY" in
    recreate|rolling)
      platform_deploy "$commit"
      wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
      ;;
    blue-green)
      active="$(platform_active)"
      idle="$(other_color "$active")"
      log "대기 환경 $idle 에 배포한다(현재 운영: $active)"
      platform_deploy_to "$idle" "$commit"
      wait_healthy "$(color_url "$idle")" "$idle"
      platform_switch "$idle"
      log "트래픽을 $idle 로 전환했다"
      if ! wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"; then
        platform_switch "$active"
        echo "전환 뒤 헬스 체크에 실패해 트래픽을 $active 로 되돌렸다" >&2
        return 1
      fi
      ;;
    canary)
      canary_release "$commit"
      ;;
  esac
}

# 카나리: 일부 트래픽에 새 버전을 열고 단계마다 지표를 확인한 뒤 전체로 넓힌다
# CANARY_PROMOTE=1 이면 단계 확인을 건너뛰고 전체로 전환한다(사람이 판정 대기에서 계속을 고른 경우)
canary_release() {
  local commit="$1" pct code
  if [ "${CANARY_PROMOTE:-0}" = "1" ]; then
    log "사람의 판정으로 카나리 단계 확인을 건너뛰고 전체로 전환한다"
    platform_promote
    wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
    return
  fi
  platform_deploy_canary "$commit"
  wait_healthy "${HEALTH_URL_CANARY:-${HEALTH_URL:-}}" "카나리"
  for pct in ${CANARY_STEPS:-5 25 50}; do
    platform_weight "$pct"
    log "카나리 ${pct}%: ${CANARY_OBSERVE_SECONDS:-600}초 관찰"
    sleep "${CANARY_OBSERVE_SECONDS:-600}"
    code=0
    bash "$DEPLOY_DIR/canary-check.sh" "$pct" || code=$?
    if [ "$code" -eq 0 ]; then log "카나리 ${pct}%: 기준 안"; continue; fi
    if [ "$code" -eq 1 ] && [ "${CANARY_AUTO_ROLLBACK:-0}" = "1" ]; then
      platform_abort
      log "카나리 ${pct}%: 기준 초과로 자동 롤백했다. 새 버전에 열린 트래픽은 0% 다"
      return 4
    fi
    if [ "$code" -eq 1 ]; then log "카나리 ${pct}%: 기준 초과. 비율을 유지하고 사람의 판정을 기다린다"
    else log "카나리 ${pct}%: 지표를 확인하지 못했다(canary-check.sh 종료 코드 $code). 비율을 유지하고 사람의 판정을 기다린다"; fi
    return 5
  done
  platform_promote
  log "카나리를 전체로 전환했다"
  wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
}

# 이전 버전으로 되돌림. $1 커밋
rollback_commit() {
  local commit="$1" active idle
  case "$STRATEGY" in
    recreate|rolling)
      platform_deploy "$commit"
      wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
      ;;
    blue-green)
      # 대기 환경에는 보통 직전 버전이 남아 있다. platform_deploy_to 가 같은 버전이면 바로 끝나게 작성하면 전환만으로 되돌린다
      active="$(platform_active)"
      idle="$(other_color "$active")"
      platform_deploy_to "$idle" "$commit"
      wait_healthy "$(color_url "$idle")" "$idle"
      platform_switch "$idle"
      wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
      ;;
    canary)
      # 카나리 진행 중이면 카나리만 내리고, 전체 전환 뒤면 이전 버전을 카나리 절차 없이 전체로 올린다
      if platform_canary_active; then
        platform_abort
      else
        platform_deploy_canary "$commit"
        platform_promote
      fi
      wait_healthy "${HEALTH_URL:-}" "$DEPLOY_ENV 서비스"
      ;;
  esac
}

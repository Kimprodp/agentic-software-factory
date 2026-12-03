#!/usr/bin/env bash
# deploy/server/deploy-entry.sh — 배포 대상 서버의 배포 입구. 배포 계정의 SSH 키로 접속하면 이 스크립트만 실행된다(forced command)
#
# 배포 러너는 SSH 로 명령 한 줄을 보내고, 이 스크립트가 그 줄(SSH_ORIGINAL_COMMAND)을 정해진 형식으로만 받아들인다.
# 셸로 해석하지 않으므로 ; | $( ) 같은 글자는 명령이 되지 않는다. 형식이 맞지 않으면 아무것도 하지 않고 2 로 끝난다.
# 배포 키가 새어도 할 수 있는 일은 아래 동작뿐이고, 이미지는 다이제스트(sha256:...)로만 받는다.
#
#   deploy <서비스> <다이제스트> <버전>   이미지 <IMAGE>@<다이제스트> 로 서비스를 교체한다(서명 확인 뒤)
#   migrate <서비스> <다이제스트>          그 이미지로 DB 변경을 한 번 실행한다(MIGRATE_ARGS)
#   backup <이름>                          BACKUP_CMD 로 DB 를 백업하고 위치를 마지막 줄에 출력한다
#   restart [<서비스>]                     서비스를 재시작한다(비우면 전체)
#   maintenance on|off                     점검 모드 표시 파일을 만들거나 지운다
#   env                                    표준 입력의 KEY=값 줄로 앱 환경 파일을 바꾼다. 키는 ENV_KEYS 에 있는 것만
#   status                                 서비스마다 지금 돌아가는 다이제스트와 버전을 출력한다
#
# 설정: ENTRY_CONF(기본 이 스크립트 옆의 entry.env). 서버 관리자가 쓰고 배포 계정은 고칠 수 없게 둔다(root 소유, 644).
#   APP            compose 프로젝트 이름
#   COMPOSE_FILE   서버의 compose 파일(deploy/server/compose.yml 을 복사)
#   SERVICES       배포할 수 있는 서비스 이름(공백으로 나눔). 예: "app"
#   IMAGE          이미지 이름(태그 없이). 서비스마다 다르면 IMAGE_<서비스 대문자>
#   STATE_DIR      서비스마다 지금 다이제스트와 버전을 적는 폴더(배포 계정이 쓸 수 있게)
#   ENV_FILE       앱 환경 파일(배포 계정 소유 600). ENV_KEYS 에 받을 수 있는 키 이름(공백으로 나눔)
#   MIGRATE_ARGS   이미지 안에서 DB 변경을 실행할 인자. 예: "flyway migrate"
#   BACKUP_CMD     백업 명령. BACKUP_NAME 을 받고 위치를 마지막 줄에 출력한다. 암호화와 별도 저장소 자격 증명은 이 명령이 맡는다
#   MAINT_FLAG     점검 모드 표시 파일
#   COSIGN_PUB     있으면 배포와 DB 변경 전에 cosign 공개 키로 서명을 다시 확인한다(IMAGE_SIGNING=cosign)
#   DOCKER         docker 실행 파일(기본 docker). 시험에서 바꾼다
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
conf="${ENTRY_CONF:-$here/entry.env}"
[ -f "$conf" ] || { echo "설정 파일이 없다: $conf" >&2; exit 1; }
# shellcheck disable=SC1090
. "$conf"
: "${APP:?entry.env 에 APP}" "${COMPOSE_FILE:?entry.env 에 COMPOSE_FILE}" "${SERVICES:?entry.env 에 SERVICES}" "${STATE_DIR:?entry.env 에 STATE_DIR}"
DOCKER="${DOCKER:-docker}"

reject() { echo "거부: $*" >&2; exit 2; }
log() { echo "[entry] $*" >&2; }

is_service() { local s; for s in $SERVICES; do [ "$s" = "$1" ] && return 0; done; return 1; }
valid_digest() { [[ "$1" =~ ^sha256:[0-9a-f]{64}$ ]]; }
valid_version() { [[ "$1" =~ ^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$ ]]; }
valid_name() { [[ "$1" =~ ^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$ ]]; }
upper() { echo "$1" | tr '[:lower:]-' '[:upper:]_'; }
image_of() { local v; v="IMAGE_$(upper "$1")"; echo "${!v:-${IMAGE:?entry.env 에 IMAGE}}"; }

line="${SSH_ORIGINAL_COMMAND:-}"
[ -n "$line" ] || reject "명령이 없다"
[ "${#line}" -le 512 ] || reject "명령이 너무 길다"
allowed='^[A-Za-z0-9 ._:+-]+$'
[[ "$line" =~ $allowed ]] || reject "허용하지 않는 글자가 있다"
read -r -a arg <<< "$line"
action="${arg[0]}"

# compose 가 모든 서비스의 이미지 값을 읽으므로, 서비스마다 지금 다이제스트를 환경 변수(<서비스 대문자>_IMAGE_REF)로 넘긴다
export_refs() {
  local s u d v
  for s in $SERVICES; do
    u="$(upper "$s")"
    d="$(cat "$STATE_DIR/$s.digest" 2> /dev/null || true)"
    v="$(cat "$STATE_DIR/$s.version" 2> /dev/null || true)"
    if [ -n "$d" ]; then export "${u}_IMAGE_REF=$(image_of "$s")@$d"; fi
    export "${u}_APP_VERSION=${v:-unknown}"
  done
}
compose() { "$DOCKER" compose -p "$APP" -f "$COMPOSE_FILE" "$@"; }

verify() { # 이미지@다이제스트
  if [ -n "${COSIGN_PUB:-}" ]; then
    "${COSIGN:-cosign}" verify --key "$COSIGN_PUB" --insecure-ignore-tlog=true "$1" > /dev/null || reject "서명을 확인하지 못했다: $1"
    log "서명 확인: $1"
  fi
}

case "$action" in
  deploy)
    [ "${#arg[@]}" -eq 4 ] || reject "형식: deploy <서비스> <다이제스트> <버전>"
    svc="${arg[1]}"; digest="${arg[2]}"; version="${arg[3]}"
    is_service "$svc" || reject "모르는 서비스: $svc"
    valid_digest "$digest" || reject "다이제스트 형식이 아니다"
    valid_version "$version" || reject "버전 형식이 아니다"
    ref="$(image_of "$svc")@$digest"
    verify "$ref"
    mkdir -p "$STATE_DIR"
    export_refs
    u="$(upper "$svc")"
    export "${u}_IMAGE_REF=$ref" "${u}_APP_VERSION=$version"
    compose pull "$svc"
    compose up -d --no-deps "$svc"
    printf '%s\n' "$digest" > "$STATE_DIR/$svc.digest"
    printf '%s\n' "$version" > "$STATE_DIR/$svc.version"
    log "$svc 를 $ref (v$version) 로 교체했다"
    ;;
  migrate)
    [ "${#arg[@]}" -eq 3 ] || reject "형식: migrate <서비스> <다이제스트>"
    svc="${arg[1]}"; digest="${arg[2]}"
    is_service "$svc" || reject "모르는 서비스: $svc"
    valid_digest "$digest" || reject "다이제스트 형식이 아니다"
    : "${MIGRATE_ARGS:?entry.env 에 MIGRATE_ARGS}"
    ref="$(image_of "$svc")@$digest"
    verify "$ref"
    # shellcheck disable=SC2086
    "$DOCKER" run --rm --network "${APP}_default" --env-file "${ENV_FILE:?entry.env 에 ENV_FILE}" \
      --cap-drop ALL --security-opt no-new-privileges:true --read-only --tmpfs /tmp "$ref" $MIGRATE_ARGS
    log "$svc DB 변경을 $ref 로 실행했다"
    ;;
  backup)
    [ "${#arg[@]}" -eq 2 ] || reject "형식: backup <이름>"
    valid_name "${arg[1]}" || reject "이름 형식이 아니다"
    : "${BACKUP_CMD:?entry.env 에 BACKUP_CMD}"
    BACKUP_NAME="pre-${arg[1]}" bash -c "$BACKUP_CMD"
    ;;
  restart)
    [ "${#arg[@]}" -le 2 ] || reject "형식: restart [<서비스>]"
    export_refs
    if [ "${#arg[@]}" -eq 2 ]; then
      is_service "${arg[1]}" || reject "모르는 서비스: ${arg[1]}"
      compose restart "${arg[1]}"
    else
      compose restart
    fi
    ;;
  maintenance)
    [ "${#arg[@]}" -eq 2 ] || reject "형식: maintenance on|off"
    : "${MAINT_FLAG:?entry.env 에 MAINT_FLAG}"
    case "${arg[1]}" in
      on) touch "$MAINT_FLAG" ;;
      off) rm -f "$MAINT_FLAG" ;;
      *) reject "maintenance 는 on 이나 off" ;;
    esac
    ;;
  env)
    [ "${#arg[@]}" -eq 1 ] || reject "형식: env (값은 표준 입력)"
    : "${ENV_FILE:?entry.env 에 ENV_FILE}" "${ENV_KEYS:?entry.env 에 ENV_KEYS}"
    tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
    trap 'rm -f "$tmp"' EXIT
    [ -f "$ENV_FILE" ] && cp "$ENV_FILE" "$tmp"
    chmod 600 "$tmp"
    n=0
    while IFS= read -r kv || [ -n "$kv" ]; do
      [ -n "$kv" ] || continue
      [[ "$kv" =~ ^([A-Z][A-Z0-9_]{0,63})=(.*)$ ]] || reject "KEY=값 형식이 아니다"
      key="${BASH_REMATCH[1]}"
      ok=0; for k in $ENV_KEYS; do [ "$k" = "$key" ] && ok=1; done
      [ "$ok" = 1 ] || reject "받지 않는 키: $key"
      grep -v "^${key}=" "$tmp" > "$tmp.n" || true
      printf '%s\n' "$kv" >> "$tmp.n"
      mv "$tmp.n" "$tmp"
      n=$((n + 1))
    done
    mv "$tmp" "$ENV_FILE"
    trap - EXIT
    log "앱 환경 파일의 키 ${n}개를 바꿨다. 적용하려면 restart"
    ;;
  status)
    [ "${#arg[@]}" -eq 1 ] || reject "형식: status"
    for s in $SERVICES; do
      echo "$s $(cat "$STATE_DIR/$s.digest" 2> /dev/null || echo -) $(cat "$STATE_DIR/$s.version" 2> /dev/null || echo -)"
    done
    ;;
  *)
    reject "모르는 동작: $action"
    ;;
esac

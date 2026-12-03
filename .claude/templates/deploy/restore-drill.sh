#!/usr/bin/env bash
# deploy/restore-drill.sh — 백업 복구 훈련. 분기 예약 워크플로(restore-drill.yml)가 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/restore-drill.sh [결과 파일]
#
# drill.env 의 명령으로 최신 백업을 찾아 러너 안의 격리된 임시 저장소에 복원하고, 무결성을 확인하고,
# 걸린 시간과 백업의 나이를 복구 목표(복구 시간 목표 RTO, 복구 시점 목표 RPO)와 비교한다.
# 운영 저장소에는 접속하지 않는다. 백업 저장소는 읽기만 한다.
# 결과는 JSON 으로 남긴다(기본 .factory/ops-out/drill-result.json). 종료 코드: 통과 0, 기준 미달 1, 설정 안 됨 2.
set -euo pipefail

here="$(dirname "${BASH_SOURCE[0]}")"
out="${1:-.factory/ops-out/drill-result.json}"
mkdir -p "$(dirname "$out")"
DRILL_CHECKS=()
DRILL_CLEANUP_CMD=""
# shellcheck disable=SC1091
. "${DRILL_ENV:-$here/drill.env}"

result() { # <통과 여부> <이유>
  printf '{ "passed": %s, "reason": "%s", "backup": "%s", "backup_age_minutes": %s, "restore_minutes": %s, "rpo_minutes": %s, "rto_minutes": %s, "checks": "%s" }\n' \
    "$1" "$2" "${backup_id:-}" "${age_min:-null}" "${restore_min:-null}" "${RPO_MINUTES:-null}" "${RTO_MINUTES:-null}" "${checks_done:-}" > "$out"
  echo "[drill] $2"
}
cleanup() { [ -n "$DRILL_CLEANUP_CMD" ] && bash -c "$DRILL_CLEANUP_CMD" || true; }
trap cleanup EXIT

if [ -z "${RPO_MINUTES:-}" ] || [ -z "${RTO_MINUTES:-}" ] || [ -z "${DRILL_LATEST_CMD:-}" ] || [ -z "${DRILL_RESTORE_CMD:-}" ]; then
  result false "drill.env 가 설정되지 않았다(RPO_MINUTES, RTO_MINUTES, DRILL_LATEST_CMD, DRILL_RESTORE_CMD)"
  exit 2
fi

start="$(date +%s)"
if ! latest="$(bash -c "$DRILL_LATEST_CMD")" || [ -z "$latest" ]; then
  result false "최신 백업을 찾지 못했다"
  exit 1
fi
backup_id="$(printf '%s' "$latest" | head -n 1 | cut -f1)"
backup_at="$(printf '%s' "$latest" | head -n 1 | cut -f2)"
case "$backup_at" in
  ''|*[!0-9]*) backup_epoch="$(date -d "$backup_at" +%s 2> /dev/null || echo "")" ;;
  *) backup_epoch="$backup_at" ;;
esac
if [ -z "$backup_epoch" ]; then
  result false "백업 시각을 읽지 못했다: $backup_at"
  exit 1
fi
age_min=$(( (start - backup_epoch) / 60 ))

export BACKUP_ID="$backup_id"
if ! bash -c "$DRILL_RESTORE_CMD"; then
  restore_min=$(( ($(date +%s) - start) / 60 ))
  result false "복원 명령이 실패했다(백업 $backup_id)"
  exit 1
fi
restore_min=$(( ($(date +%s) - start) / 60 ))

checks_done=""
for c in "${DRILL_CHECKS[@]}"; do
  if ! bash -c "$c"; then
    result false "무결성 확인 실패: $c"
    exit 1
  fi
  checks_done="${checks_done:+$checks_done; }$c"
done

if [ "$age_min" -gt "$RPO_MINUTES" ]; then
  result false "최신 백업이 ${age_min}분 전이다. 복구 시점 목표 ${RPO_MINUTES}분을 넘는다"
  exit 1
fi
if [ "$restore_min" -gt "$RTO_MINUTES" ]; then
  result false "복원에 ${restore_min}분 걸렸다. 복구 시간 목표 ${RTO_MINUTES}분을 넘는다"
  exit 1
fi
result true "통과: 백업 ${age_min}분 전, 복원 ${restore_min}분, 무결성 확인 ${#DRILL_CHECKS[@]}건"

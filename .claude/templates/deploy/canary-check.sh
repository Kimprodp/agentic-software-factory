#!/usr/bin/env bash
# deploy/canary-check.sh — 카나리 단계의 지표 확인. 카나리 방식일 때만 채운다. lib.sh 가 단계마다 부른다
#
#   deploy/canary-check.sh <현재 트래픽 비율>
#
# 새 버전과 기존 버전의 지표(오류율, 응답 시간)를 모니터링 도구에서 읽어 롤백 기준과 비교한다.
# 롤백 기준은 infrastructure.md 3.5 배포 전략과 릴리스 기록의 배포 계획에 정의한다(예: 새 버전 오류율이 기존 버전의 2배 초과).
# 모니터링 접근에는 읽기 전용 토큰을 환경 변수로 받는다.
#
# 종료 코드: 0 기준 안, 1 기준 초과, 그 밖 확인 불가(사람 판정 대기)
set -euo pipefail

pct="${1:?현재 트래픽 비율}"

# 이 프로젝트의 지표 조회를 채운다. 예(Prometheus):
#   q() { curl -fsS -G "$PROM_URL/api/v1/query" --data-urlencode "query=$1" | jq -r '.data.result[0].value[1] // "0"'; }
#   new="$(q 'sum(rate(http_requests_total{version="canary",code=~"5.."}[5m])) / sum(rate(http_requests_total{version="canary"}[5m]))')"
#   old="$(q 'sum(rate(http_requests_total{version="stable",code=~"5.."}[5m])) / sum(rate(http_requests_total{version="stable"}[5m]))')"
#   awk -v n="$new" -v o="$old" 'BEGIN { exit (n > 2 * o + 0.001) ? 1 : 0 }'
echo "deploy/canary-check.sh 가 아직 설정되지 않았다(비율 ${pct}%). 이 프로젝트의 지표 조회를 채운다" >&2
exit 2

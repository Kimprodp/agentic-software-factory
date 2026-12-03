#!/usr/bin/env bash
# deploy/observe.sh — P4-9 배포 후 관찰. 운영 배포 워크플로(deploy-production.yml)의 observe 작업이 부른다. AI 가 끼지 않는다. 프로젝트에서 고치지 않는다
#
#   deploy/observe.sh <배포 시작 시각(ISO 8601, UTC)> [<관찰 시간(분)>]
#
# 1. 스모크 시험: SMOKE_CMD 를 실행한다. 운영 주소를 대상으로 조회 위주로 시험한다(쓰기가 꼭 필요하면 시험 전용 계정). 실패하면 기준 초과다
# 2. 지표 관찰: METRIC_CMD 가 구간 시작과 끝($1, $2)을 받아 그 구간의 지표 값 하나(숫자, 예: 오류율 %)를 출력한다.
#    배포 시작 직전의 같은 길이 구간 값을 기준선으로 두고, 관찰 시간 동안 OBSERVE_INTERVAL 초마다 최근 구간 값을 읽는다.
#    값이 기준선의 METRIC_MAX_RATIO 배를 넘거나 METRIC_MAX 를 넘으면 기준 초과로 끝낸다.
#    METRIC_CMD 가 없거나 값을 읽지 못하면 지표는 「확인 못 함」이다
# 3. 인증 실패 신호(선택): AUTH_FAIL_CMD 가 구간 시작과 끝($1, $2)을 받아 그 구간의 로그인 실패 수를 출력하면, 배포 시작 앞의 같은 길이 구간과 비교해
#    AUTH_FAIL_MAX_RATIO(기본 5) 배를 넘으면 auth 를 「급증」으로 남긴다. 판정(verdict)과 롤백에는 쓰지 않고 출시 마감이 사람에게 알린다.
#    무차별 대입이나 계정 탈취 시도처럼 배포와 무관한 침해 신호를 배포 직후의 관찰 기회에 함께 본다
# 관찰 시간은 인자(릴리스 기록 배포 계획의 관찰 시간), 없으면 OBSERVE_MINUTES(기본 30)다.
# 배포 대상이 관찰 기능을 제공하면(설계에서 선택) OBSERVE_MINUTES=0 으로 두고 스모크 시험만 한다.
#
# 결과: $OBSERVE_OUT(기본 .factory/ops-out/observe.json) 에 { verdict, smoke, metric, baseline, last, minutes, note, auth }
#   verdict: pass(기준 안) / exceeded(기준 초과, 롤백 판정 필요) / unchecked(스모크는 통과, 지표 확인 못 함)
# 종료 코드: 0 pass 와 unchecked, 6 exceeded, 2 사용법 오류
# 설정: deploy/deploy.env 와 deploy/deploy.production.env. 모니터링 읽기 전용 토큰은 워크플로가 환경 변수로 넘긴다. 운영 접속 정보는 쓰지 않는다
set -uo pipefail

started="${1:?배포 시작 시각}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$here/deploy.env" ]; then . "$here/deploy.env"; fi
if [ -f "$here/deploy.production.env" ]; then . "$here/deploy.production.env"; fi
minutes="${2:-${OBSERVE_MINUTES:-30}}"
interval="${OBSERVE_INTERVAL:-60}"
ratio="${METRIC_MAX_RATIO:-2}"
out="${OBSERVE_OUT:-.factory/ops-out/observe.json}"
mkdir -p "$(dirname "$out")"

auth="확인 안 함"
# 인증 실패 신호. 배포 시작 앞 구간과 배포 뒤 구간의 실패 수를 비교한다. 판정에는 쓰지 않는다
auth_check() {
  [ -n "${AUTH_FAIL_CMD:-}" ] || return 0
  local s e w b l
  s="$(date -u -d "$started" +%s 2> /dev/null)" || { auth="확인 못 함"; return 0; }
  e="$(date +%s)"
  w=$(( e - s )); [ "$w" -gt 0 ] || w=1800
  b="$(bash -c "$AUTH_FAIL_CMD" _ "$(date -u -d "@$(( s - w ))" +%Y-%m-%dT%H:%M:%SZ)" "$(date -u -d "@$s" +%Y-%m-%dT%H:%M:%SZ)" 2> /dev/null | tail -n 1)"
  l="$(bash -c "$AUTH_FAIL_CMD" _ "$(date -u -d "@$s" +%Y-%m-%dT%H:%M:%SZ)" "$(date -u -d "@$e" +%Y-%m-%dT%H:%M:%SZ)" 2> /dev/null | tail -n 1)"
  if ! [[ "$b" =~ ^[0-9]+$ && "$l" =~ ^[0-9]+$ ]]; then auth="확인 못 함"; return 0; fi
  if awk -v l="$l" -v b="$b" -v r="${AUTH_FAIL_MAX_RATIO:-5}" 'BEGIN { exit !((b > 0 && l > b * r) || (b == 0 && l >= 50)) }'; then
    auth="급증(배포 전 $b, 배포 뒤 $l)"
  else
    auth="기준 안(배포 전 $b, 배포 뒤 $l)"
  fi
}

write() { # verdict smoke metric baseline last note
  auth_check
  printf '{"verdict":"%s","smoke":"%s","metric":"%s","baseline":"%s","last":"%s","minutes":%s,"note":"%s","auth":"%s"}\n' "$1" "$2" "$3" "$4" "$5" "$minutes" "$6" "$auth" | tee "$out"
}

smoke="확인 못 함"
if [ -n "${SMOKE_CMD:-}" ]; then
  if bash -c "$SMOKE_CMD"; then smoke="통과"; else
    write exceeded "실패" "" "" "" "스모크 시험 실패"
    exit 6
  fi
fi

if [ -z "${METRIC_CMD:-}" ] || [ "$minutes" = 0 ]; then
  write unchecked "$smoke" "확인 못 함" "" "" "지표 조회 명령(METRIC_CMD)이 없거나 관찰 시간이 0"
  exit 0
fi

iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }
start_s="$(date -u -d "$started" +%s)" || { echo "배포 시작 시각을 읽지 못했다: $started" >&2; exit 2; }
window=$(( interval * 5 ))
metric() { bash -c "$METRIC_CMD" _ "$(iso "$1")" "$(iso "$2")" 2> /dev/null | tail -n 1; }  # METRIC_CMD 는 구간을 $1, $2 로 받는다
num() { [[ "$1" =~ ^[0-9]+([.][0-9]+)?$ ]]; }

baseline="$(metric $(( start_s - window )) "$start_s")"
if ! num "$baseline"; then
  write unchecked "$smoke" "확인 못 함" "" "" "기준선 지표를 읽지 못했다"
  exit 0
fi

deadline=$(( $(date +%s) + minutes * 60 ))
last=""
while [ "$(date +%s)" -lt "$deadline" ]; do
  sleep "$interval"
  now="$(date +%s)"
  last="$(metric $(( now - window )) "$now")"
  num "$last" || continue
  over="$(awk -v v="$last" -v b="$baseline" -v r="$ratio" -v m="${METRIC_MAX:-}" 'BEGIN { if ((b > 0 && v > b * r) || (b == 0 && v > 0 && m == "") || (m != "" && v > m)) print 1; else print 0 }')"
  if [ "$over" = 1 ]; then
    write exceeded "$smoke" "기준 초과" "$baseline" "$last" "지표가 기준선의 ${ratio}배 또는 상한(${METRIC_MAX:-없음})을 넘었다"
    exit 6
  fi
done

if num "$last"; then
  write pass "$smoke" "기준 안" "$baseline" "$last" "${minutes}분 관찰"
else
  write unchecked "$smoke" "확인 못 함" "$baseline" "" "관찰 중 지표를 읽지 못했다"
fi
exit 0

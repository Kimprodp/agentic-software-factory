#!/usr/bin/env bash
# infra/ansible/check.sh — 서버 설정 점검(드리프트 점검)을 노트북에서 하고 점검 날짜를 기록한다
#
#   bash infra/ansible/check.sh [--limit <환경>] [ansible-playbook 의 다른 인자...]
#
# server.yml 을 --check --diff 로 적용해 보고(서버는 바꾸지 않음), 바뀔 항목 수를 알린다. 바뀔 항목이 있으면 누군가 서버를 손으로 고친 것이다.
# 점검이 끝나면(바뀔 항목이 있어도) 오늘 날짜를 저장소 변수 INFRA_LAST_CHECK 에 기록한다(gh variable set. 저장소 관리 권한의 gh 로그인 필요).
# 주간 보안 점검(security-weekly.yml)은 INFRA_DRIFT 가 꺼져 있으면 이 날짜를 보고, 오래되면(security.drift_remind_days, 기본 90일) 알린다.
# 관리 계정 키는 노트북의 ssh 설정이나 --private-key 로 준다. 이 스크립트는 키를 다루지 않는다.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v ansible-playbook > /dev/null || { echo "ansible 이 없다(pip install ansible 또는 OS 패키지)" >&2; exit 1; }
out="$(mktemp)"
trap 'rm -f "$out"' EXIT

ansible-playbook -i "$here/inventory.ini" "$here/server.yml" --check --diff "$@" | tee "$out"
code="${PIPESTATUS[0]}"
[ "$code" = 0 ] || { echo "점검을 실행하지 못했다(종료 코드 $code). 날짜를 기록하지 않는다" >&2; exit "$code"; }

changed="$(grep -o 'changed=[0-9]*' "$out" | cut -d= -f2 | awk '{s+=$1} END {print s+0}')"
today="$(date -u +%Y-%m-%d)"
if gh variable set INFRA_LAST_CHECK --body "$today" > /dev/null; then
  echo "점검 날짜 $today 를 저장소 변수 INFRA_LAST_CHECK 에 기록했다"
else
  echo "점검 날짜를 기록하지 못했다(gh 로그인과 저장소 관리 권한 확인)" >&2
fi
if [ "$changed" != 0 ]; then
  echo "바뀔 항목 ${changed}개: 서버가 코드와 다르다. 위 diff 를 보고 의도한 변경이면 server.yml 에 반영하고, 아니면 플레이북을 적용해 되돌린다"
  exit 3
fi
echo "서버가 코드와 같다"

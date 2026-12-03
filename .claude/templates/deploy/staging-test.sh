#!/usr/bin/env bash
# deploy/staging-test.sh — 스테이징 대상 시험 하나를 돌리고 결과를 남긴다. staging-test.yml 이 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/staging-test.sh <acceptance|e2e|load|smoke|probe> <커밋>
#
# 시험 명령은 deploy/staging-test.env 의 ACCEPTANCE_CMD, E2E_CMD, LOAD_CMD, SMOKE_CMD, PROBE_CMD 다. 시험 대상 주소는 TARGET_URL.
# 시험 전과 후에 스테이징 헬스 체크(STAGING_HEALTH_URL)의 commit 이 <커밋> 인지 확인한다. 다르면 스테이징에 다른 커밋이 있거나
# 시험 도중 우선순위가 높은 검증이 스테이징을 가져간 것이므로 결과를 「무효」로 남긴다.
# 결과: $STAGING_TEST_OUT(기본 .factory/ops-out/staging-test)/result.json 과 <묶음>.log, 시험 도구 보고서(REPORT_GLOB 에 맞는 파일)
#   result.json: { suite, commit, verdict(pass|fail|invalid|unset), exit_code, started, finished, before, after, note }
# 종료 코드: 0 통과, 1 실패, 3 무효(스테이징 커밋 불일치), 4 이 묶음의 명령이 없음
set -uo pipefail

suite="${1:?시험 묶음}"
commit="${2:?커밋}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
if [ -f "$here/staging-test.env" ]; then . "$here/staging-test.env"; fi
out="${STAGING_TEST_OUT:-.factory/ops-out/staging-test}"
mkdir -p "$out"

case "$suite" in
  acceptance) cmd="${ACCEPTANCE_CMD:-}" ;;
  e2e) cmd="${E2E_CMD:-}" ;;
  load) cmd="${LOAD_CMD:-}" ;;
  smoke) cmd="${SMOKE_CMD:-}" ;;
  probe) cmd="${PROBE_CMD:-}" ;;
  *) echo "모르는 시험 묶음: $suite" >&2; exit 2 ;;
esac

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
health_commit() {
  [ -n "${STAGING_HEALTH_URL:-}" ] || { echo ""; return; }
  curl -fsS --max-time 10 "$STAGING_HEALTH_URL" 2> /dev/null | grep -o '"commit"[[:space:]]*:[[:space:]]*"[0-9a-f]*"' | grep -o '[0-9a-f]\{7,\}' | head -n 1
}
same() { [ -n "$1" ] && { [ "${commit#"$1"}" != "$commit" ] || [ "${1#"$commit"}" != "$1" ]; }; }
write() { # verdict code started before after note
  printf '{"suite":"%s","commit":"%s","verdict":"%s","exit_code":%s,"started":"%s","finished":"%s","before":"%s","after":"%s","note":"%s"}\n' \
    "$suite" "$commit" "$1" "$2" "$3" "$(now)" "$4" "$5" "$6" > "$out/result.json"
  cat "$out/result.json"
}

started="$(now)"
if [ -z "$cmd" ]; then
  write unset 4 "$started" "" "" "deploy/staging-test.env 에 이 묶음의 명령이 없다"
  exit 4
fi
before="$(health_commit)"
if [ -n "${STAGING_HEALTH_URL:-}" ] && ! same "$before" ; then
  write invalid 3 "$started" "$before" "" "스테이징에 다른 커밋이 올라가 있다"
  exit 3
fi

TARGET_URL="${TARGET_URL:?staging-test 환경 변수 STAGING_URL}" bash -c "$cmd" > "$out/$suite.log" 2>&1
code=$?
after="$(health_commit)"
if [ -n "${REPORT_GLOB:-}" ]; then
  # shellcheck disable=SC2086
  for f in $REPORT_GLOB; do [ -f "$f" ] && cp "$f" "$out/" ; done
fi
if [ -n "${STAGING_HEALTH_URL:-}" ] && ! same "$after"; then
  write invalid 3 "$started" "$before" "$after" "시험 도중 스테이징의 커밋이 바뀌었다. 결과를 버리고 다시 한다"
  exit 3
fi
if [ "$code" = 0 ]; then
  write pass 0 "$started" "$before" "$after" ""
  exit 0
fi
write fail "$code" "$started" "$before" "$after" "시험 실패. $suite.log 를 본다"
exit 1

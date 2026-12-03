#!/usr/bin/env bash
# deploy/runner/runner-loop.sh — 배포 전용 러너 VM 에서 러너 컨테이너를 작업 하나마다 새로 띄운다. deploy-runner.service(systemd)가 실행한다
#
#   bash deploy/runner/runner-loop.sh            # 계속 반복
#   RUNNER_ONCE=1 bash deploy/runner/runner-loop.sh   # 한 번만(시험)
#
# 반복마다: jit.js 로 일회용 등록 정보를 받는다 → 그 값만 넘겨 새 컨테이너를 띄운다 → 러너가 작업 하나를 끝내면 컨테이너가 끝나고 지워진다.
# 작업이 남긴 파일, 프로세스, 설정은 다음 작업으로 넘어가지 않는다(셀프호스티드 러너의 지속 오염 방지).
# 등록 자격 증명(App 비밀 키나 토큰)은 이 스크립트와 jit.js 만 읽는다. 컨테이너에는 넘기지 않는다.
#
# 설정: 같은 폴더의 runner.env(RUNNER_IMAGE 와 jit.js 의 환경 변수). runner.env.example 을 복사해 채운다.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$here/runner.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$here/runner.env"
  set +a
fi
image="${RUNNER_IMAGE:?runner.env 에 RUNNER_IMAGE(docker build -t 로 만든 러너 이미지 이름)를 적는다}"
docker="${DOCKER:-docker}"
pause="${RUNNER_RETRY_SECONDS:-30}"

while :; do
  if ! jit="$(node "$here/jit.js")"; then
    echo "[runner] 등록 정보를 받지 못했다. ${pause}초 뒤 다시 한다" >&2
    sleep "$pause"
    continue
  fi
  echo "[runner] 새 러너 컨테이너로 작업 하나를 기다린다"
  # 관리자 권한과 커널 권한을 모두 빼고, 데몬 소켓과 호스트 폴더를 연결하지 않는다. 작업 폴더는 컨테이너가 끝나면 함께 지워진다
  set +e
  ACTIONS_RUNNER_INPUT_JITCONFIG="$jit" "$docker" run --rm \
    --env ACTIONS_RUNNER_INPUT_JITCONFIG \
    --cap-drop ALL --security-opt no-new-privileges:true \
    --pids-limit 512 --memory "${RUNNER_MEMORY:-2g}" \
    "$image"
  code=$?
  set -e
  unset jit
  echo "[runner] 러너 컨테이너가 끝났다(종료 코드 $code)"
  [ -z "${RUNNER_ONCE:-}" ] || exit "$code"
  [ "$code" = 0 ] || sleep "$pause"
done

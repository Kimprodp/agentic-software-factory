#!/usr/bin/env bash
# deploy/deploy.sh — P4-8 운영 배포. 배포 워크플로(deploy-production.yml)가 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/deploy.sh <버전> <출시 빌드 커밋> [<직전 운영 태그>]
#
# 검증을 마친 출시 빌드(같은 커밋, 같은 이미지)를 deploy.env 의 배포 방식으로 운영에 올린다. 빌드를 새로 하지 않는다.
# 헬스 체크를 통과해야 성공이다. 플랫폼 명령은 deploy/platform.sh, 설정은 deploy/deploy.env 에 있다.
# 서비스 목록(docs/engineering/services.yaml)이 있으면 직전 운영 태그 이후 바뀐 서비스와 그 서비스에 의존하는 서비스만
# 의존 순서(호출받는 서비스 먼저)로 하나씩 배포한다. platform.sh 의 함수는 환경 변수 SERVICE 로 대상 서비스를 받는다.
# 한 서비스가 실패하면 나머지는 배포하지 않는다. 앞서 배포한 서비스는 계약의 하위 호환 규칙에 따라 그대로 둔다.
#
# 종료 코드: 0 성공, 1 실패, 4 카나리 자동 롤백 완료, 5 카나리 기준 초과로 사람 판정 대기
set -euo pipefail

version="${1:?버전}"
commit="${2:?출시 빌드 커밋}"
# 헬스 체크 명령(deploy.env 의 HEALTH_CHECK_CMD)이 응답의 커밋과 비교할 값. 개발, 스테이징, 운영, 롤백이 같은 이름을 쓴다
export DEPLOY_COMMIT="$commit"
# 컨테이너에 넘길 배포 버전. platform.sh 가 APP_VERSION 으로 컨테이너에 전달한다
export APP_VERSION="$version"
here="$(dirname "${BASH_SOURCE[0]}")"
. "$here/lib.sh"

if [ "${3:-}" = "--service" ]; then
  export SERVICE="${4:?서비스}"
  load_config
  log "서비스 $SERVICE: v$version ($commit) 배포 시작. 방식: $STRATEGY"
  release_commit "$commit"
  log "서비스 $SERVICE 배포 완료"
  exit 0
fi

if [ ! -f "$SERVICES_LIST" ]; then
  load_config
  log "v$version ($commit) 배포 시작. 방식: $STRATEGY"
  release_commit "$commit"
  log "v$version 배포 완료"
  exit 0
fi

prev="${3:-$(git rev-list --max-parents=0 "$commit" | tail -n 1)}"
targets="$(services_js changed --base "$prev" --head "$commit")"
if [ -z "$targets" ]; then
  log "v$version: $prev 이후 바뀐 서비스가 없다. 운영 배포를 건너뛴다"
  exit 0
fi
log "v$version 배포 대상(순서대로): $(echo $targets)"
done_list=""
for s in $targets; do
  set +e
  bash "$here/deploy.sh" "$version" "$commit" --service "$s"
  code=$?
  set -e
  if [ "$code" -ne 0 ]; then
    rest=""
    seen=0
    for t in $targets; do
      if [ "$seen" = 1 ]; then rest="${rest:+$rest, }$t"; fi
      if [ "$t" = "$s" ]; then seen=1; fi
    done
    log "서비스 $s 에서 중단(종료 코드 $code). 배포 완료: ${done_list:-없음}. 배포하지 않음: ${rest:-없음}"
    exit "$code"
  fi
  done_list="${done_list:+$done_list, }$s"
done
log "v$version 배포 완료: $done_list"

#!/usr/bin/env bash
# deploy/retag.sh — 서비스 이미지에 출시 빌드 커밋 태그를 붙인다. 배포 워크플로가 P4-8 앞에서 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/retag.sh <출시 빌드 커밋>
#
# CI 는 바뀐 서비스의 이미지만 빌드하므로 바뀌지 않은 서비스에는 출시 빌드 커밋 태그의 이미지가 없다.
# 서비스마다 마지막으로 바뀐 커밋의 이미지에 출시 빌드 커밋 태그를 더한다. 레지스트리 안에서 태그만 더하고 다시 빌드하지 않는다.
# 그 뒤 운영 배포와 설치 패키지는 모든 서비스를 같은 태그(출시 빌드 커밋)로 다룬다.
# 서비스 목록이 없으면 아무것도 하지 않는다. 레지스트리 로그인은 워크플로가 먼저 한다(registry.js login).
# 태그는 레지스트리 API 로 더한다(registry.js tag). Docker 데몬이 없는 배포 전용 러너에서도 돈다. RETAG_CMD 로 바꿀 수 있다(<원본> <새 태그> 를 받는 명령).
set -euo pipefail

commit="${1:?출시 빌드 커밋}"
RETAG_CMD="${RETAG_CMD:-node .claude/scripts/factory/registry.js tag}"

if [ ! -f docs/engineering/services.yaml ]; then
  echo "서비스 목록이 없다. 태그 정렬을 건너뛴다"
  exit 0
fi
while IFS=$'\t' read -r service image src; do
  [ -n "$service" ] || continue
  [ -n "$image" ] || { echo "$service: 서비스 목록에 image 가 없다" >&2; exit 1; }
  if [ "$src" = "$commit" ]; then
    echo "$service: 이 커밋에서 빌드된 이미지를 쓴다"
    continue
  fi
  echo "$service: $image:$src 에 $commit 태그를 더한다"
  # shellcheck disable=SC2086
  $RETAG_CMD "$image:$src" "$commit"
done < <(node .claude/scripts/factory/services.js tags --head "$commit")

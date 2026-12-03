#!/usr/bin/env bash
# deploy/package/verify.sh — 설치 패키지 검증. P4-3 릴리스 검증에서 부른다(CI 나 러너, docker 필요). 프로젝트에서 고치지 않는다
#
#   deploy/package/verify.sh <버전> <출시 빌드 커밋>
#
# 깨끗한 설치 위치에서 실제로 설치하고 업그레이드해 본다. 고객 서버에서 일어날 일을 미리 겪는 시험이다.
#   새 설치       패키지만으로 설치되고 헬스 체크를 통과하는가
#   폐쇄망 설치   deploy.env 의 FORMS 에 offline 이 있으면: 이미지를 지운 뒤 images.tar 만으로 설치하고,
#                 외부로 나가는 길이 없는 네트워크(internal)에서 헬스 체크를 통과하는가
#   업그레이드    지원 범위의 가장 낮은 버전(UPGRADE_FROM_MIN, 비우면 직전 출시 버전)의 패키지를 설치한 뒤 이 패키지로 올라가는가.
#                 그 버전의 패키지는 GitHub Release 에서 받는다. 없으면 "확인 못 함"
# 시험용 설정 값은 deploy/install/verify.env 에 둔다(REQUIRED_ENV 를 채울 가짜 값).
#
# 종료 코드: 0 통과(확인 못 함 포함, 출력에 표시), 1 실패
set -uo pipefail

version="${1:?버전}"
commit="${2:?출시 빌드 커밋}"
DOCKER="${DOCKER:-docker}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
deploy_dir="$(dirname "$here")"
. "$deploy_dir/package.env"
FORMS=""
if [ -f "$deploy_dir/deploy.env" ]; then FORMS="$(. "$deploy_dir/deploy.env"; echo "${FORMS:-}")"; fi
work="$(mktemp -d)"
export DIST_DIR="$work/dist" SKIP_PREFLIGHT=1 DOCKER
results=()
failed=0

prepare_env() { mkdir -p "$1"; if [ -f "$deploy_dir/install/verify.env" ]; then cp "$deploy_dir/install/verify.env" "$1/.env"; fi; }
cleanup() { INSTALL_DIR="$1" bash -c '. "$0/common.sh"; compose down -v > /dev/null 2>&1' "$2" || true; }
record() { results+=("$1: $2"); [ "$2" != "실패" ] || failed=1; }

pkg="$(bash "$here/build.sh" "$version" "$commit" | tail -n 1)"
pkg_dir="${pkg%.tar.gz}"

# 새 설치
dir="$work/fresh"
prepare_env "$dir"
if INSTALL_DIR="$dir" bash "$pkg_dir/install.sh"; then record "새 설치" "통과"; else record "새 설치" "실패"; fi
cleanup "$dir" "$pkg_dir"

# 폐쇄망 설치
case " $FORMS " in
  *" offline "*)
    off="$(bash "$here/build.sh" "$version" "$commit" --offline | tail -n 1)"
    off_dir="${off%.tar.gz}"
    while IFS= read -r img; do [ -z "$img" ] || "$DOCKER" image rm -f "$img" > /dev/null 2>&1; done < "$off_dir/images.txt"
    printf 'networks:\n  default:\n    internal: true\n' > "$work/internal.yml"
    dir="$work/offline"
    prepare_env "$dir"
    if COMPOSE_EXTRA_FILE="$work/internal.yml" INSTALL_DIR="$dir" bash "$off_dir/install.sh"; then record "폐쇄망 설치" "통과"; else record "폐쇄망 설치" "실패"; fi
    COMPOSE_EXTRA_FILE="$work/internal.yml" cleanup "$dir" "$off_dir"
    ;;
esac

# 업그레이드
from="${UPGRADE_FROM_MIN:-}"
if [ -z "$from" ]; then
  from="$(git -c versionsort.suffix=- tag --list 'v*' --sort=-v:refname | grep -vx "v${version}" | head -n 1 | sed 's/^v//')"
fi
if [ -z "$from" ]; then
  record "업그레이드" "해당 없음(첫 출시)"
elif ! gh release download "v$from" -p "${PRODUCT}-${from}.tar.gz" -D "$work/old" > /dev/null 2>&1; then
  record "업그레이드(v$from → v$version)" "확인 못 함(v$from 패키지를 받지 못함)"
else
  tar -xzf "$work/old/${PRODUCT}-${from}.tar.gz" -C "$work/old"
  dir="$work/upgrade"
  prepare_env "$dir"
  if INSTALL_DIR="$dir" bash "$work/old/${PRODUCT}-${from}/install.sh" && INSTALL_DIR="$dir" bash "$pkg_dir/upgrade.sh"; then
    record "업그레이드(v$from → v$version)" "통과"
  else
    record "업그레이드(v$from → v$version)" "실패"
  fi
  cleanup "$dir" "$pkg_dir"
fi

echo "설치 검증 결과:"
for r in "${results[@]}"; do echo "- $r"; done
rm -rf "$work"
exit "$failed"

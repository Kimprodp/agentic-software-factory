#!/usr/bin/env bash
# deploy/package/build.sh — 설치 패키지를 만든다. 배포 워크플로(P4-8)와 설치 검증(verify.sh)이 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/package/build.sh <버전> <출시 빌드 커밋> [--offline]
#
# 결과: $DIST_DIR(기본 dist)/<제품>-<버전>[-offline]/ 폴더와 같은 이름의 .tar.gz, .tar.gz.sha256
#   설치 스크립트(install, upgrade, rollback, collect-diagnostics), package.env, VERSION,
#   docker-compose.yml(이미지 태그를 출시 빌드 커밋으로 고정), .env.example, images.txt, images.tar, 안내서(docs/guides/), SHA256SUMS
#   이미지는 설치형과 폐쇄망 모두 images.tar 로 포함한다. 고객 서버는 이미지 저장소에 접속하지 않으므로 고객별 접속 정보가 필요 없다
#   --offline(폐쇄망): 패키지 이름에 -offline 을 붙인다. 폐쇄망 설치는 설치 검증(verify.sh)이 외부로 나가는 길이 없는 네트워크에서 확인한다
#   안내서(docs/guides/)는 지금 작업 트리의 것을 넣는다. 배포 워크플로는 코드를 출시 빌드 커밋으로, 안내서와 릴리스 노트를 릴리스 PR merge 커밋으로 맞춘 뒤 부른다
# 입력: deploy/package.env, deploy/install/docker-compose.yml(이미지 태그 자리에 ${IMAGE_TAG}), deploy/install/.env.example
set -euo pipefail

version="${1:?버전}"
commit="${2:?출시 빌드 커밋}"
offline=0
[ "${3:-}" = "--offline" ] && offline=1
DOCKER="${DOCKER:-docker}"
DIST_DIR="${DIST_DIR:-dist}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
deploy_dir="$(dirname "$here")"

. "$deploy_dir/package.env"
# 서비스 목록이 있고 IMAGES 를 비워 두면 서비스 목록의 이미지를 쓴다(배포 워크플로가 모두 출시 빌드 커밋 태그로 정렬해 둔다)
if [ -z "${IMAGES:-}" ] && [ -f docs/engineering/services.yaml ]; then IMAGES="$(node .claude/scripts/factory/services.js images | tr '\n' ' ')"; fi
[ -n "${PRODUCT:-}" ] || { echo "deploy/package.env 의 PRODUCT 가 없다" >&2; exit 1; }
for f in "$deploy_dir/install/docker-compose.yml" "$deploy_dir/install/.env.example"; do
  [ -f "$f" ] || { echo "$f 가 없다. /deploy-setup 으로 고객용 실행 구성을 작성한다" >&2; exit 1; }
done

name="${PRODUCT}-${version}"
[ "$offline" = 1 ] && name="${name}-offline"
out="$DIST_DIR/$name"
rm -rf "$out"
mkdir -p "$out"

cp "$here"/installer/*.sh "$out/"
chmod +x "$out"/*.sh
cp "$deploy_dir/package.env" "$out/package.env"
echo "$version" > "$out/VERSION"
sed "s/\${IMAGE_TAG}/${commit}/g" "$deploy_dir/install/docker-compose.yml" > "$out/docker-compose.yml"
cp "$deploy_dir/install/.env.example" "$out/.env.example"
if [ -d docs/guides ]; then mkdir -p "$out/guides"; cp -R docs/guides/. "$out/guides/"; fi

: > "$out/images.txt"
for img in ${IMAGES:-}; do echo "${img}:${commit}" >> "$out/images.txt"; done
for img in ${EXTRA_IMAGES:-}; do echo "$img" >> "$out/images.txt"; done

while IFS= read -r img; do
  [ -n "$img" ] || continue
  if [ "${SKIP_PULL:-0}" != "1" ]; then "$DOCKER" pull -q "$img" > /dev/null; fi
done < "$out/images.txt"
# shellcheck disable=SC2046
"$DOCKER" save -o "$out/images.tar" $(cat "$out/images.txt")

(cd "$out" && find . -type f ! -name SHA256SUMS ! -name 'SHA256SUMS.*' | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum > SHA256SUMS)
if [ -n "${SIGN_CMD:-}" ]; then (cd "$out" && bash -c "$SIGN_CMD"); fi

tar -czf "$DIST_DIR/$name.tar.gz" -C "$DIST_DIR" "$name"
(cd "$DIST_DIR" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
echo "$DIST_DIR/$name.tar.gz"

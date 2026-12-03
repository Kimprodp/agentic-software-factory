#!/usr/bin/env bash
# image-publish.sh — 빌드한 이미지를 검사하고 올린다. 서비스가 여럿인 CI(ci-services.yml)의 이미지 job 이 서비스마다 부른다
#
#   bash .claude/scripts/factory/image-publish.sh <이미지 이름> <커밋> <도구 폴더> <결과 폴더>
#
# 순서: 이미지 취약점 검사(Grype, 고칠 버전이 나온 HIGH 이상이면 멈춤) → 구성 목록(SBOM, Syft) → 업로드 → 서명(IMAGE_SIGNING=cosign 이면 여기서).
# 업로드한 이미지의 「이름 다이제스트」 를 <결과 폴더>/images.txt 에 한 줄씩 더한다. GitHub 빌드 출처 증명(attest)은 워크플로의 다음 job 이 이 목록으로 붙인다.
# 도구는 security-tools.js install 로 <도구 폴더> 에 받아 둔다(grype, syft, cosign). 레지스트리 로그인은 워크플로가 먼저 한다.
set -euo pipefail

image="${1:?이미지 이름}"
commit="${2:?커밋}"
tools="${3:?도구 폴더}"
out="${4:?결과 폴더}"
mkdir -p "$out"
ref="$image:$commit"
safe="$(echo "$image" | tr '/:' '__')"

"$tools/grype" "docker:$ref" --only-fixed --fail-on high
"$tools/syft" "docker:$ref" -o "cyclonedx-json=$out/sbom-$safe.cdx.json"
docker push "$ref"
digest="$(docker inspect --format '{{index .RepoDigests 0}}' "$ref" | cut -d@ -f2)"
[ -n "$digest" ] || { echo "다이제스트를 읽지 못했다: $ref" >&2; exit 1; }

if [ "${IMAGE_SIGNING:-attest}" = "cosign" ]; then
  [ -n "${COSIGN_PRIVATE_KEY:-}" ] || { echo "COSIGN_PRIVATE_KEY 비밀값이 없다" >&2; exit 1; }
  # 비공개 저장소의 이름이 공개 투명성 로그에 남지 않게 기록하지 않는다
  "$tools/cosign" sign --yes --key env://COSIGN_PRIVATE_KEY --tlog-upload=false "$image@$digest"
fi
echo "$image $digest" >> "$out/images.txt"
echo "올림: $ref ($digest)"

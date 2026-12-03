#!/usr/bin/env bash
# deploy/verify-image.sh — 배포할 이미지가 이 저장소의 CI 가 만들고 서명한 것인지 확인한다. 배포 워크플로가 배포 앞에서 부른다. 프로젝트에서 고치지 않는다
#
#   deploy/verify-image.sh <커밋>
#
# 서명 방식은 저장소 변수 IMAGE_SIGNING 을 워크플로가 넘긴다.
#   attest(기본)  GitHub 빌드 출처 증명. gh attestation verify 로 이 저장소의 워크플로가 만든 이미지인지 확인한다(GH_TOKEN 필요)
#   cosign        키 서명. 저장소의 공개 키 deploy/cosign.pub 로 확인한다(COSIGN 에 cosign 실행 파일 경로)
# 이미지 이름은 IMAGE(태그 없이) 가 있으면 그것, 서비스 목록이 있으면 서비스마다 그 image, 둘 다 없으면 ghcr.io/<저장소>.
# 하나라도 확인하지 못하면 1 로 끝난다. 워크플로는 그때 배포하지 않는다. 레지스트리 로그인은 워크플로가 먼저 한다.
# 태그를 다이제스트로 먼저 고정하고 그 다이제스트의 서명을 확인한다. 확인한 다이제스트는 VERIFIED_DIGESTS 파일(기본 $RUNNER_TEMP/verified-digests)에
# 「<이미지>:<커밋> <다이제스트>」로 기록하며, platform.sh 의 image_digest 는 이 기록만 반환한다. 확인 뒤 태그가 다른 이미지로 바뀌어도 확인한 이미지만 배포된다.
set -euo pipefail

commit="${1:?커밋}"
mode="${IMAGE_SIGNING:-attest}"
if [ -f docs/engineering/services.yaml ]; then
  images="$(node .claude/scripts/factory/services.js images)"
elif [ -n "${IMAGE:-}" ]; then
  # 마지막 / 뒤에 : 가 있으면 태그다. 레지스트리 주소의 포트(registry:5000/app)는 태그가 아니다
  last="${IMAGE##*/}"
  case "$last" in *:*) images="${IMAGE%:*}" ;; *) images="$IMAGE" ;; esac
else
  repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}"
  images="ghcr.io/${repo,,}"
fi
[ -n "$images" ] || { echo "확인할 이미지가 없다" >&2; exit 1; }

for image in $images; do
  ref="$image:$commit"
  digest="$(node .claude/scripts/factory/registry.js digest "$ref")"
  case "$digest" in sha256:*) ;; *) echo "다이제스트를 조회하지 못했다: $ref" >&2; exit 1 ;; esac
  pinned="$image@$digest"
  case "$mode" in
    attest)
      gh attestation verify "oci://$pinned" --repo "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}" > /dev/null
      ;;
    cosign)
      [ -f deploy/cosign.pub ] || { echo "deploy/cosign.pub 가 없다(IMAGE_SIGNING=cosign)" >&2; exit 1; }
      "${COSIGN:-cosign}" verify --key deploy/cosign.pub --insecure-ignore-tlog=true "$pinned" > /dev/null
      ;;
    *)
      echo "IMAGE_SIGNING 값을 모른다: $mode (attest / cosign)" >&2
      exit 1
      ;;
  esac
  echo "$ref $digest" >> "${VERIFIED_DIGESTS:-${RUNNER_TEMP:-/tmp}/verified-digests}"
  echo "[verify] $ref ($digest): 서명 확인($mode)"
done

# deploy/runner/Dockerfile — 배포 전용 러너 컨테이너. 배포 전용 러너 VM 에서 runner-loop.sh 가 작업 하나마다 새로 띄우고 끝나면 지운다
#
# 기반은 GitHub 의 공식 러너 이미지(actions/runner 저장소의 images/Dockerfile)를 버전과 다이제스트로 고정한 것이다.
# 공식 이미지는 runner 사용자에게 암호 없는 sudo 를 준다. 배포 작업은 관리자 권한이 필요 없으므로 sudo 를 지운다.
# Docker 데몬은 넣지 않고 데몬 소켓도 연결하지 않는다(소켓을 쥐면 VM 관리자와 같다). 레지스트리 로그인은 registry.js 가 데몬 없이 한다.
# 추가 도구: Node.js(팩토리 스크립트 실행), GitHub CLI(서명 확인 gh attestation verify, 배포 기록), SSH 클라이언트(배포 대상의 forced command 호출), Ansible(서버 설정 점검).
# Node.js 는 이미지에 포함하며, 배포 워크플로는 배포 전용 러너에서 actions/setup-node 를 실행하지 않는다. 러너의 외부 접속 허용 목록에 nodejs.org 가 필요하지 않다.
#
# 버전을 올릴 때: actions/runner 의 새 릴리스가 나오고 일주일 이상 지난 판을 고르고, 레지스트리에서 그 태그의 다이제스트를 확인해 FROM 을 고친다.
#   RUNNER_IMAGE 다이제스트 확인: node .claude/scripts/factory/registry.js digest ghcr.io/actions/actions-runner:<버전>
# Node.js 도 같은 방식으로 공식 이미지의 버전과 다이제스트를 고정한다(22 LTS).

FROM node:22.21.1-bookworm-slim@sha256:25b3eb23a00590b7499f2a2ce939322727fcce1b15fdd69754fcd09536a3ae2c AS node

FROM ghcr.io/actions/actions-runner:2.338.2@sha256:759a1d94a15b05941aba5196974ff43fe15b4cbba29b694b35cbc32a1166b232

USER root

COPY --from=node /usr/local/bin/node /usr/local/bin/node

# GitHub CLI 는 GitHub 의 apt 저장소(서명 키 확인)에서, SSH 클라이언트와 Ansible 은 Ubuntu 저장소에서 받는다
RUN set -eux; \
    mkdir -p -m 755 /etc/apt/keyrings; \
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg; \
    chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends gh openssh-client ansible; \
    rm -rf /var/lib/apt/lists/*

# 공식 이미지가 준 sudo 권한을 지운다. runner 는 일반 사용자로만 작업을 실행한다
RUN set -eux; \
    gpasswd -d runner sudo || true; \
    printf 'Defaults env_reset\nroot ALL=(ALL:ALL) ALL\n' > /etc/sudoers; \
    chmod 440 /etc/sudoers

USER runner
WORKDIR /home/runner

# runner-loop.sh 가 일회용 등록 정보(JIT 설정)를 ACTIONS_RUNNER_INPUT_JITCONFIG 로 넘긴다
ENTRYPOINT ["/bin/bash", "-c", "exec ./run.sh --jitconfig \"$ACTIONS_RUNNER_INPUT_JITCONFIG\""]

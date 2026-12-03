#!/usr/bin/env bash
# deploy/server/setup-target.sh — 배포 대상 서버에 배포 계정과 배포 입구를 만든다. 서버 관리자가 서버에서 한 번 실행한다(root)
#
#   sudo bash deploy/server/setup-target.sh <앱> <배포 공개 키 파일> [<러너 VM 주소>]
#
# 하는 일
#   1. 배포 계정 deploy 를 만든다(암호 로그인 없음). Docker 를 다루므로 docker 그룹에 넣는다
#   2. /opt/<앱>/ 에 배포 입구(deploy-entry.sh), 설정(entry.env), compose 파일을 root 소유로 둔다. 배포 계정은 고칠 수 없다
#   3. 배포 계정의 authorized_keys 에 배포 공개 키를 넣되, 그 키로 접속하면 배포 입구만 실행되게 묶는다
#      (restrict: 포트 전달, 에이전트 전달, 터미널을 모두 막음. 러너 VM 주소를 주면 그 주소에서 온 접속만 받음)
#   4. 상태 폴더와 앱 환경 파일을 배포 계정 소유로 만든다
# 개인 키는 이 서버에 두지 않는다. GitHub environment 비밀값(DEPLOY_TOKEN)에만 둔다.
# 서버 기본 보안 설정(SSH, 방화벽, 자동 보안 업데이트, Docker 설치)은 infra/ansible 의 플레이북이 맡는다.
set -euo pipefail

app="${1:?앱 이름}"
pubkey_file="${2:?배포 공개 키 파일}"
from="${3:-}"
[[ "$app" =~ ^[a-z][a-z0-9-]{0,39}$ ]] || { echo "앱 이름은 소문자, 숫자, - 만: $app" >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo "root 로 실행한다" >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
key="$(tr -d '\r' < "$pubkey_file")"
[[ "$key" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]] || { echo "공개 키 형식이 아니다" >&2; exit 1; }

id deploy > /dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
passwd -l deploy > /dev/null
getent group docker > /dev/null && usermod -aG docker deploy

install -d -o root -g root -m 755 "/opt/$app"
install -o root -g root -m 755 "$here/deploy-entry.sh" "/opt/$app/deploy-entry.sh"
[ -f "/opt/$app/entry.env" ] || install -o root -g root -m 644 "$here/entry.env.example" "/opt/$app/entry.env"
[ -f "/opt/$app/compose.yml" ] || install -o root -g root -m 644 "$here/compose.yml" "/opt/$app/compose.yml"
install -d -o deploy -g deploy -m 750 "/opt/$app/state"
install -d -o deploy -g deploy -m 700 "/etc/$app"
[ -f "/etc/$app/env" ] || install -o deploy -g deploy -m 600 /dev/null "/etc/$app/env"

opts="restrict,command=\"/opt/$app/deploy-entry.sh\""
[ -z "$from" ] || opts="from=\"$from\",$opts"
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
printf '%s %s\n' "$opts" "$key" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

echo "배포 계정과 배포 입구를 만들었다: /opt/$app"
echo "다음: /opt/$app/entry.env 와 compose.yml 의 <앱>, 이미지, 명령을 채운다. 앱 환경 파일 값은 배포 러너가 env 동작으로 넣는다"

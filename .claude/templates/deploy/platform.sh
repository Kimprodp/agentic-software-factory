#!/usr/bin/env bash
# deploy/platform.sh — 배포 플랫폼의 명령. 이 프로젝트에 맞게 채운다. lib.sh 가 불러 쓴다
#
# 배포 방식(deploy.env 의 STRATEGY)에 필요한 함수만 채운다. 채우지 않은 함수는 실패하므로 설정 전에는 아무것도 배포되지 않는다.
#
#   방식         채울 함수
#   recreate     platform_deploy
#   rolling      platform_deploy
#   blue-green   platform_active, platform_deploy_to, platform_switch
#   canary       platform_deploy_canary, platform_weight, platform_promote, platform_abort, platform_canary_active
#
#   모든 방식     platform_migrate(DB 변경 적용), platform_backup(운영 반영 전 백업)
#   초동 조치     platform_restart, platform_scale, platform_flag_off, platform_maintenance
#                 (장애 대응의 P5-4 초동 조치를 incident-action.yml 이 부른다. 운영 문서의 경보별 조치 표에 쓴 조치만 채운다)
#
# 이미지는 커밋으로 태깅된 것을 쓴다. 새로 빌드하지 않는다. 접속 정보는 환경 변수(DEPLOY_TOKEN 등)로 받는다.
# 배포 대상 환경은 DEPLOY_ENV(dev / staging / production)다. 환경마다 다른 접속 정보는 GitHub environment 에 같은 이름으로 둔다.
# 컨테이너에는 배포 버전 APP_VERSION 을 환경 변수로 넘긴다. 앱은 헬스 체크 응답에 이 값과 이미지에 새겨진 GIT_COMMIT 을 넣는다.
# 운영 DB 는 배포 대상 안에서만 접속된다. 러너는 DB 에 직접 접속하지 않고, 마이그레이션과 백업을 배포 대상 안에서 실행하게 한다.
# 서비스 목록(docs/engineering/services.yaml)이 있으면 함수가 서비스마다 불리고, 대상 서비스 이름은 환경 변수 SERVICE 로 받는다.
# 서비스마다 방식이나 헬스 체크가 다르면 deploy.env 에 서비스별 값(예: STRATEGY_ORDER, HEALTH_URL_ORDER)을 둔다.

not_set() { echo "deploy/platform.sh 의 $1 이 아직 설정되지 않았다. 이 프로젝트의 배포 명령을 채운다" >&2; return 1; }

# 배포 입구로 명령 보내기(사내 서버, VM). 배포 전용 러너에서 배포 대상의 배포 계정(deploy)으로 SSH 접속하면 그 서버의
# deploy-entry.sh 만 실행된다(forced command, deploy/server/setup-target.sh 로 구성). 명령은 정해진 형식만 받는다.
# 접속 정보: 개인 키는 environment 비밀값 DEPLOY_TOKEN, 서버 주소는 environment 변수 DEPLOY_HOST,
# 서버 호스트 키는 environment 변수 DEPLOY_KNOWN_HOSTS(ssh-keyscan 결과를 사람이 서버 콘솔의 지문과 대조해 넣음). 모르는 호스트 키면 접속하지 않는다.
# 개인 키는 작업 임시 폴더에만 쓰고 끝나면 지운다. 표준 입력은 그대로 넘어간다(env 동작에 쓴다)
entry() {
  : "${DEPLOY_HOST:?environment 변수 DEPLOY_HOST}" "${DEPLOY_TOKEN:?environment 비밀값 DEPLOY_TOKEN}" "${DEPLOY_KNOWN_HOSTS:?environment 변수 DEPLOY_KNOWN_HOSTS}"
  local d code=0
  d="$(mktemp -d "${RUNNER_TEMP:-/tmp}/entry.XXXXXX")"
  printf '%s
' "$DEPLOY_TOKEN" > "$d/key"
  chmod 600 "$d/key"
  printf '%s
' "$DEPLOY_KNOWN_HOSTS" > "$d/known_hosts"
  ssh -i "$d/key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$d/known_hosts"     "deploy@$DEPLOY_HOST" "$*" || code=$?
  rm -rf "$d"
  return "$code"
}
# 커밋 $1 이미지의 다이제스트. 배포 입구에는 태그 대신 다이제스트를 넘겨, 서명을 확인한 그 이미지만 배포되게 한다
# deploy/verify-image.sh 가 서명을 확인하며 기록한 다이제스트만 반환한다. 기록이 없으면 실패한다(확인하지 않은 이미지는 배포하지 않는다)
# 서비스가 여럿이면 IMAGE 를 그 서비스의 이미지 이름(docs/engineering/services.yaml 의 image)으로 정해 부른다
image_digest() {
  local ref="${IMAGE:-ghcr.io/${GITHUB_REPOSITORY,,}}:$1" d
  d="$(awk -v r="$ref" '$1 == r { d = $2 } END { print d }' "${VERIFIED_DIGESTS:-${RUNNER_TEMP:-/tmp}/verified-digests}" 2>/dev/null)"
  [ -n "$d" ] || { echo "서명을 확인한 기록이 없는 이미지다: $ref (deploy/verify-image.sh 를 먼저 실행한다)" >&2; return 1; }
  echo "$d"
}

# 재생성, 롤링: 커밋 $1 의 이미지로 대상 환경을 교체한다. 롤링은 플랫폼이 인스턴스를 하나씩 교체한다
# 예: entry deploy "${SERVICE:-app}" "$(image_digest "$1")" "$APP_VERSION"     (배포 입구, 사내 서버와 VM)
#     fly deploy --image "<레지스트리>/<앱>:$1"
platform_deploy() { not_set platform_deploy; }

# 블루-그린: 지금 트래픽을 받는 환경 이름(blue 또는 green)을 출력한다
platform_active() { not_set platform_active; }
# 블루-그린: 환경 $1 에 커밋 $2 의 이미지를 배포한다. 트래픽은 바꾸지 않는다
platform_deploy_to() { not_set platform_deploy_to; }
# 블루-그린: 트래픽을 환경 $1 로 전환한다. 예: 로드밸런서의 대상 그룹 변경
platform_switch() { not_set platform_switch; }

# 카나리: 커밋 $1 의 이미지를 카나리로 띄운다. 트래픽 비율은 0%
platform_deploy_canary() { not_set platform_deploy_canary; }
# 카나리: 새 버전에 보내는 트래픽 비율을 $1 % 로 정한다
platform_weight() { not_set platform_weight; }
# 카나리: 새 버전을 정식 버전으로 올리고 트래픽 100% 를 보낸다
platform_promote() { not_set platform_promote; }
# 카나리: 새 버전 트래픽을 0% 로 하고 카나리를 내린다
platform_abort() { not_set platform_abort; }
# 카나리: 카나리가 진행 중이면 0, 아니면 1
platform_canary_active() { not_set platform_canary_active; }

# DB 변경 적용: 커밋 $1 의 이미지 안에 있는 마이그레이션을 배포 대상 안에서 한 번 실행한다. 서비스가 여럿이면 대상은 SERVICE
# 예: entry migrate "${SERVICE:-app}" "$(image_digest "$1")"     (배포 입구. 실행 인자는 서버의 entry.env 의 MIGRATE_ARGS)
#     aws ecs run-task --cluster <클러스터> --task-definition <앱>-migrate --overrides '<이미지 $1 지정>'
#     kubectl create job migrate-$1 --image=<레지스트리>/<앱>:$1 -- <마이그레이션 명령>
platform_migrate() { not_set platform_migrate; }

# 반영 전 백업: 대상 환경의 DB 를 백업하고 백업 위치를 표준 출력 마지막 줄에 남긴다. $1 은 백업 이름에 쓸 버전
# 예: aws rds create-db-snapshot --db-instance-identifier <DB> --db-snapshot-identifier pre-$1 && echo snapshot:pre-$1
#     entry backup "$1"     (배포 입구. 서버의 entry.env 의 BACKUP_CMD 가 백업한다)
# 백업은 암호화해 운영 서버 밖의 별도 저장소에 둔다. 예: BACKUP_CMD 가 mysqldump 출력을 age 로 백업용 공개 키에 암호화(age -r <공개 키>)하고,
# 백업 저장소에 쓰기만 되는 자격 증명으로 올린다. 복호화 키는 운영 서버에 두지 않고 백업 복구 훈련(drill 환경)과 복구 담당자만 가진다
platform_backup() { not_set platform_backup; }

# 초동 조치: 앱을 재시작한다. $1 은 서비스 이름(비우면 전체). 이미지는 바꾸지 않는다
# 예: entry restart ${1:-}     (배포 입구)
#     kubectl rollout restart deployment/${1:-<앱>}
platform_restart() { not_set platform_restart; }
# 초동 조치: 인스턴스 수를 $1 로 바꾼다. 서비스가 여럿이면 대상은 SERVICE
# 예: aws ecs update-service --cluster <클러스터> --service <앱> --desired-count "$1"
#     kubectl scale deployment/<앱> --replicas="$1"
platform_scale() { not_set platform_scale; }
# 초동 조치: 기능 플래그 $1 을 끈다. 문제가 된 기능만 막는다
# 예: curl -fsS -X PATCH -H "Authorization: Bearer $FLAG_TOKEN" <플래그 서비스>/flags/$1 -d '{"enabled":false}'
platform_flag_off() { not_set platform_flag_off; }
# 초동 조치: 점검 모드를 $1(on 또는 off)로 바꾼다. 사용자에게 점검 안내 화면을 보여 준다
# 예: entry maintenance "$1"     (배포 입구)
platform_maintenance() { not_set platform_maintenance; }

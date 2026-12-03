#!/usr/bin/env bash
# deploy/migrate.sh — P4-7 DB 변경 반영과 롤백 가능 여부 판정
#
#   deploy/migrate.sh check <직전 운영 커밋> <출시 빌드 커밋>   배포 워크플로(P4-7)가 부른다. 기록되지 않은 축소가 있으면 3
#   deploy/migrate.sh classify <직전 운영 커밋> <출시 빌드 커밋> /deploy-prepare(P4-4)가 부른다. 이번 릴리스의 DB 변경 분류
#   deploy/migrate.sh rollback-check <되돌아갈 버전 태그> <현재 운영 커밋> 롤백 워크플로와 /deploy-close(P4-10)가 부른다. 앱만 되돌려 깨지면 3
#   직전 운영 커밋과 현재 운영 커밋은 배포 기록(.claude/scripts/ship/deploy-record.js)으로 계산한다. 첫 출시의 직전 운영 커밋은 저장소의 첫 커밋이다
#   deploy/migrate.sh apply <커밋> [서비스]                       커밋의 이미지로 DB 변경을 배포 대상 안에서 적용한다. 서비스가 여럿이면 서비스마다 부른다
#
# DB 변경은 확장-이관-축소 순서로 나눈다. 예: name 을 full_name 으로 바꿀 때 v1.1 에서 full_name 을 추가하고
# 데이터를 옮긴 뒤(확장, 이관), 코드가 full_name 만 쓰게 된 다음 릴리스 v1.2 에서 name 을 삭제한다(축소).
# 축소는 스키마 변경 기록(SCHEMA_LEDGER)에 확장 파일과 함께 적는다. 확장 파일이 이미 운영에 나간 축소는
# 계획된 축소로 보고 진행한다. 사람은 출시 판정(P4-5)에서 릴리스 기록의 배포 계획으로 이 축소를 확인한다.
# 기록에 없는 축소(데이터를 잃을 수 있는 변경)는 배포를 멈추고 사람에게 넘긴다(자율 수준 규칙 예외 2).
# 사람이 백업과 되돌릴 방법을 확인한 뒤 ALLOW_DESTRUCTIVE=1 로 다시 돌린다.
#
# 종료 코드: 0 진행, 1 설정 안 됨, 2 사용법 오류, 3 사람의 확인 필요
set -euo pipefail

# 마이그레이션 폴더. 서비스 목록(docs/engineering/services.yaml)이 있으면 서비스별 폴더를 모두(MIGRATE_SERVICE 를 주면 그 서비스만) 쓴다
if [ -z "${MIGRATIONS_DIR:-}" ] && [ -f docs/engineering/services.yaml ]; then
  # shellcheck disable=SC2086
  MIGRATIONS_DIR="$(node .claude/scripts/factory/services.js migrations ${MIGRATE_SERVICE:-} | tr '
' ' ')"
fi
MIGRATIONS_DIR="${MIGRATIONS_DIR:-migrations}"                       # 서비스 목록이 없으면 이 프로젝트의 마이그레이션 폴더로 고친다
SCHEMA_LEDGER="${SCHEMA_LEDGER:-docs/engineering/schema-changes.md}"  # 스키마 변경 기록

# 데이터를 잃을 수 있는 변경(축소). SQL 과 주요 마이그레이션 도구의 표현. 이 프로젝트의 도구에 맞게 고친다
DESTRUCTIVE='DROP[[:space:]]+(TABLE|COLUMN|INDEX|CONSTRAINT|SCHEMA|DATABASE)|TRUNCATE|DELETE[[:space:]]+FROM|ALTER[[:space:]]+TABLE.+(ALTER|MODIFY)[[:space:]]+(COLUMN[[:space:]]+)?[A-Za-z_]+[[:space:]]+(TYPE|SET DATA TYPE)|RENAME[[:space:]]+(COLUMN|TO)|drop_column|drop_table|remove_column|rename_column|dropColumn|dropTable|renameColumn|RemoveField|DeleteModel|RenameField'
# 기존 데이터를 옮기거나 바꾸는 변경(이관)
DATA_MIGRATION='UPDATE[[:space:]]+[^[:space:]]+[[:space:]]+SET|INSERT[[:space:]]+INTO.+SELECT|RunPython|bulk_update'

# shellcheck disable=SC2086
changed() { git diff --name-only --diff-filter=AM "$1" "$2" -- $MIGRATIONS_DIR; }  # 커밋이 잘못되면 실패한다(오류를 「변경 없음」으로 삼키지 않는다)
hits() { [ -f "$2" ] && grep -inE "$1" "$2" || true; }
# 스키마 변경 기록에서 축소 파일이 $1 인 행의 확장 파일. 표의 열: 대상 | 변경 | 확장 파일 | 축소 파일 | 상태
expand_of() {
  [ -f "$SCHEMA_LEDGER" ] || return 0
  awk -F'|' -v f="$1" 'function t(s){ gsub(/[` \t\r]/, "", s); return s }
    /<!--/ { c = 1 } c { if (/-->/) c = 0; next }
    NF >= 6 && t($5) == f { print t($4); exit }' "$SCHEMA_LEDGER"
}
# 파일 $1 이 커밋 $2 에 있는가(그 버전에 이미 나갔는가)
released() { [ -n "$1" ] && git cat-file -e "$2:$1" 2>/dev/null; }

cmd="${1:-}"
case "$cmd" in
  check)
    from="${2:?이전 운영 태그(첫 출시면 첫 커밋)}"
    to="${3:?출시 빌드 커밋}"
    files="$(changed "$from" "$to")"
    if [ -z "$files" ]; then
      echo "DB 변경 없음"
      exit 0
    fi
    planned=""
    unplanned=""
    while IFS= read -r f; do
      found="$(hits "$DESTRUCTIVE" "$f")"
      [ -n "$found" ] || continue
      exp="$(expand_of "$f")"
      if released "$exp" "$from"; then
        planned="${planned}${f} (확장: ${exp})"$'\n'
      else
        unplanned="${unplanned}${f}:"$'\n'"${found}"$'\n'
      fi
    done <<< "$files"
    if [ -n "$planned" ]; then
      echo "계획된 축소. 확장이 이미 운영에 나갔다:"
      echo "$planned"
    fi
    if [ -n "$unplanned" ]; then
      if [ "${ALLOW_DESTRUCTIVE:-0}" = "1" ]; then
        echo "스키마 변경 기록에 없는 축소가 있지만 ALLOW_DESTRUCTIVE=1 이라 진행한다:"
        echo "$unplanned"
        exit 0
      fi
      echo "스키마 변경 기록에 없는 축소(데이터를 잃을 수 있는 DB 변경)가 있어 배포를 멈춘다. 사람이 백업과 되돌릴 방법을 확인한 뒤 ALLOW_DESTRUCTIVE=1 로 다시 돌린다:"
      echo "$unplanned"
      exit 3
    fi
    echo "DB 변경 점검 통과:"
    echo "$files"
    ;;
  classify)
    from="${2:?이전 운영 태그(첫 출시면 첫 커밋)}"
    to="${3:?출시 빌드 커밋}"
    files="$(changed "$from" "$to")"
    if [ -z "$files" ]; then
      echo "DB 변경 없음"
      exit 0
    fi
    kind="확장만"
    detail=""
    while IFS= read -r f; do
      if [ -n "$(hits "$DESTRUCTIVE" "$f")" ]; then
        kind="축소 포함"
        exp="$(expand_of "$f")"
        if released "$exp" "$from"; then detail="${detail}- ${f}: 계획된 축소(확장: ${exp})"$'\n'
        else detail="${detail}- ${f}: 기록에 없는 축소"$'\n'; fi
      elif [ -n "$(hits "$DATA_MIGRATION" "$f")" ]; then
        [ "$kind" = "축소 포함" ] || kind="데이터 이관 포함"
        detail="${detail}- ${f}: 데이터 이관"$'\n'
      else
        detail="${detail}- ${f}: 확장"$'\n'
      fi
    done <<< "$files"
    echo "$kind"
    printf '%s' "$detail"
    ;;
  rollback-check)
    target="${2:?되돌아갈 버전 태그}"
    current="${3:?현재 운영 커밋}"
    files="$(changed "$target" "$current")"
    if [ -z "$files" ]; then
      echo "앱만 되돌려도 된다: ${target} 이후 DB 변경 없음"
      exit 0
    fi
    unsafe=""
    note=""
    while IFS= read -r f; do
      if [ -n "$(hits "$DESTRUCTIVE" "$f")" ]; then
        exp="$(expand_of "$f")"
        # 축소한 구조를 되돌아갈 버전이 이미 쓰지 않으면(확장이 그 버전에 들어 있으면) 앱만 되돌려도 된다
        if released "$exp" "$target"; then note="${note}- ${f}: 축소. ${target} 은 이미 확장 뒤 구조를 쓴다"$'\n'
        else unsafe="${unsafe}- ${f}: 축소. ${target} 이 쓰던 구조가 삭제됐다${exp:+(확장: ${exp} 가 ${target} 뒤에 나감)}"$'\n'; fi
      elif [ -n "$(hits "$DATA_MIGRATION" "$f")" ]; then
        note="${note}- ${f}: 데이터 이관. 배포 뒤 새 구조에만 쓴 데이터는 ${target} 에서 보이지 않을 수 있다"$'\n'
      fi
    done <<< "$files"
    if [ -n "$unsafe" ]; then
      echo "앱만 되돌리면 깨진다. 백업 복원이나 바로잡는 마이그레이션이 필요하다:"
      printf '%s' "$unsafe"
      [ -z "$note" ] || printf '%s' "$note"
      exit 3
    fi
    echo "앱만 되돌려도 된다:"
    [ -z "$note" ] || printf '%s' "$note"
    ;;
  apply)
    # 커밋 $2 의 이미지 안에 있는 마이그레이션을 배포 대상 안에서 한 번 실행한다(platform.sh 의 platform_migrate).
    # 서비스가 여럿이면 $3 이 서비스 이름이다. 그 서비스의 DB 에 그 서비스의 마이그레이션을 적용한다
    # 러너는 DB 에 직접 접속하지 않는다. 대상 환경은 DEPLOY_ENV(dev / staging / production)다
    commit="${2:?커밋}"
    if [ -n "${3:-}" ]; then export SERVICE="$3"; fi
    here="$(dirname "${BASH_SOURCE[0]}")"
    if [ -f "$here/deploy.env" ]; then . "$here/deploy.env"; fi
    export DEPLOY_ENV="${DEPLOY_ENV:-production}"
    if [ -f "$here/deploy.$DEPLOY_ENV.env" ]; then . "$here/deploy.$DEPLOY_ENV.env"; fi
    . "$here/platform.sh"
    echo "[migrate] $DEPLOY_ENV 환경에 DB 변경 적용(이미지 커밋 $commit${SERVICE:+, 서비스 $SERVICE})"
    platform_migrate "$commit"
    ;;
  *)
    echo "사용법: deploy/migrate.sh check|classify <이전 운영 태그> <출시 빌드 커밋> | rollback-check <되돌아갈 태그> <현재 운영 태그> | apply <커밋> [서비스]" >&2
    exit 2
    ;;
esac

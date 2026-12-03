#!/usr/bin/env bash
# install.sh — 팩토리를 새 프로젝트에 설치
#
# 사용법 (사용자가 팩토리 로컬 clone 한 상태 전제):
#   cd <target-project>
#   bash <sw-factory-path>/install.sh [--force] [--skip-playwright]
#
# 동작:
#   1. 대상 디렉토리 결정 (현재 pwd)
#   2. 기존 .claude/ 있으면 백업 제안
#   3. 팩토리 .claude/ 복사
#   4. .gitignore 필수 엔트리, .gitattributes 줄바꿈 규칙 자동 추가
#   5. Node.js 확인 + .claude 내 npm install
#   6. Playwright 브라우저 바이너리 설치 (선택)
#   7. 완료 안내

set -euo pipefail

# ─────────────────────────────────────────────
# 설정
# ─────────────────────────────────────────────
FACTORY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(pwd)"
FORCE=0
SKIP_PLAYWRIGHT=0

for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --skip-playwright) SKIP_PLAYWRIGHT=1 ;;
    --help|-h)
      echo "사용법: bash install.sh [--force] [--skip-playwright]"
      exit 0
      ;;
    *)
      echo "알 수 없는 옵션: $arg"
      exit 2
      ;;
  esac
done

# ─────────────────────────────────────────────
# Safety: 팩토리 자체에 재설치 방지
# ─────────────────────────────────────────────
if [ "$FACTORY_DIR" = "$TARGET_DIR" ]; then
  echo "❌ 팩토리 프로젝트 자체에서 실행하지 마세요."
  echo "   새 프로젝트 루트로 이동해서 실행하세요."
  exit 1
fi

echo "🎯 팩토리 설치"
echo "  source: $FACTORY_DIR"
echo "  target: $TARGET_DIR"
echo ""

# ─────────────────────────────────────────────
# 기존 .claude/ 처리
# ─────────────────────────────────────────────
if [ -d "$TARGET_DIR/.claude" ]; then
  if [ "$FORCE" -eq 1 ]; then
    BACKUP_DIR="$TARGET_DIR/.claude.backup-$(date +%Y%m%d-%H%M%S)"
    echo "ℹ️  기존 .claude/ 를 $BACKUP_DIR 로 백업 (--force 지정)"
    mv "$TARGET_DIR/.claude" "$BACKUP_DIR"
  else
    echo "⚠️  기존 .claude/ 폴더가 있습니다."
    # 입력이 터미널이 아니면(스크립트에서 부를 때) 묻지 않고 그만둔다. --force 로 부른다
    yn=""
    if [ -t 0 ]; then read -rp "백업 후 덮어쓸까요? (y/N) " yn || yn=""; else echo "   입력을 받을 수 없어 그만둔다. 덮어쓰려면 --force"; fi
    case "$yn" in
      [Yy]*)
        BACKUP_DIR="$TARGET_DIR/.claude.backup-$(date +%Y%m%d-%H%M%S)"
        mv "$TARGET_DIR/.claude" "$BACKUP_DIR"
        echo "   백업: $BACKUP_DIR"
        ;;
      *)
        echo "중단."
        exit 0
        ;;
    esac
  fi
fi

# ─────────────────────────────────────────────
# .claude/ 복사
# ─────────────────────────────────────────────
echo "📁 .claude/ 복사 중..."
cp -r "$FACTORY_DIR/.claude" "$TARGET_DIR/.claude"
# 팩토리 고유 로컬 파일 제거
rm -rf "$TARGET_DIR/.claude/node_modules"
rm -rf "$TARGET_DIR/.claude/state"
mkdir -p "$TARGET_DIR/.claude/state"
touch "$TARGET_DIR/.claude/state/.gitkeep"
# 프로젝트에서 쌓인 팩토리 개선 제안 기록 복원
PROPOSALS_SRC=""
if [ -n "${BACKUP_DIR:-}" ]; then
  for f in factory-proposals.md harness-proposals.md; do
    if [ -z "$PROPOSALS_SRC" ] && [ -f "$BACKUP_DIR/$f" ]; then PROPOSALS_SRC="$BACKUP_DIR/$f"; fi
  done
fi
# 무인 세션이 쓰는 기록은 .factory/ 에 둔다(Claude Code 는 .claude/ 쓰기를 무인 세션에 허용하지 않는다)
if [ -n "$PROPOSALS_SRC" ] && [ ! -f "$TARGET_DIR/.factory/factory-proposals.md" ]; then
  mkdir -p "$TARGET_DIR/.factory"
  cp "$PROPOSALS_SRC" "$TARGET_DIR/.factory/factory-proposals.md"
  echo "✓ 팩토리 개선 제안 기록을 .factory/ 로 옮김"
fi
if [ -n "${BACKUP_DIR:-}" ] && [ -f "$BACKUP_DIR/state/security-audit.json" ] && [ ! -f "$TARGET_DIR/.factory/security-audit.json" ]; then
  mkdir -p "$TARGET_DIR/.factory"
  cp "$BACKUP_DIR/state/security-audit.json" "$TARGET_DIR/.factory/security-audit.json"
  echo "✓ 보안 감사 기록을 .factory/ 로 옮김"
fi
# 정리 이력과 이 기계의 성능 기준선 복원
for f in cleanup.json perf-baseline.json; do
  if [ -n "${BACKUP_DIR:-}" ] && [ -f "$BACKUP_DIR/state/$f" ]; then
    cp "$BACKUP_DIR/state/$f" "$TARGET_DIR/.claude/state/$f"
    echo "✓ state/$f 복원"
  fi
done
# 공통 작업 규칙을 Claude Code 가 자동으로 읽는 자리(.claude/rules/)에 둔다
mkdir -p "$TARGET_DIR/.claude/rules"
cp "$TARGET_DIR/.claude/templates/working-rules.md" "$TARGET_DIR/.claude/rules/working-rules.md"
cp "$TARGET_DIR/.claude/templates/naming-convention.md" "$TARGET_DIR/.claude/rules/naming-convention.md"
cp "$TARGET_DIR/.claude/templates/autonomy-levels.md" "$TARGET_DIR/.claude/rules/autonomy-levels.md"
cp "$TARGET_DIR/.claude/templates/document-standards.md" "$TARGET_DIR/.claude/rules/document-standards.md"
cp "$TARGET_DIR/.claude/templates/product-decomposition.md" "$TARGET_DIR/.claude/rules/product-decomposition.md"
# 프로젝트가 직접 더한 규칙 파일은 복원한다
if [ -n "${BACKUP_DIR:-}" ] && [ -d "$BACKUP_DIR/rules" ]; then
  for f in "$BACKUP_DIR"/rules/*.md; do
    [ -e "$f" ] || continue
    name="$(basename "$f")"
    case "$name" in working-rules.md|naming-convention.md|autonomy-levels.md|automation-levels.md|document-standards.md|product-decomposition.md) continue ;; esac
    cp "$f" "$TARGET_DIR/.claude/rules/$name"
    echo "✓ rules/$name 복원"
  done
fi
# 설치한 팩토리 판을 남긴다. 다시 설치할 때 이전 판과 비교한다
NEW_VERSION="$(git -C "$FACTORY_DIR" describe --tags --always --dirty 2>/dev/null || echo unknown)"
OLD_VERSION=""
if [ -n "${BACKUP_DIR:-}" ]; then
  for f in factory-version harness-version; do
    if [ -z "$OLD_VERSION" ] && [ -f "$BACKUP_DIR/$f" ]; then OLD_VERSION="$(head -n 1 "$BACKUP_DIR/$f")"; fi
  done
fi
printf '%s\n%s\n' "$NEW_VERSION" "$(date +%Y-%m-%d)" > "$TARGET_DIR/.claude/factory-version"
if [ -n "$OLD_VERSION" ] && [ "$OLD_VERSION" != "$NEW_VERSION" ]; then
  echo "✓ 팩토리 판 $OLD_VERSION → $NEW_VERSION"
else
  echo "✓ 팩토리 판 $NEW_VERSION"
fi

# 분리 저장소 구성(repo.layout: split)이면 제품 저장소의 .gitignore, .gitattributes 에 팩토리 항목을 두지 않는다.
# 작업 저장소의 제외 설정은 아래 Node 확인 뒤 repo-layout.js excludes 가 쓴다
SPLIT=0
if [ -f "$TARGET_DIR/.factory/config.yaml" ] && grep -qE "^[[:space:]]+layout:[[:space:]]*split" "$TARGET_DIR/.factory/config.yaml"; then SPLIT=1; fi
if [ "$SPLIT" = 1 ]; then
  echo "✓ 분리 저장소 구성: 제품 저장소의 .gitignore, .gitattributes 는 바꾸지 않음"
else

# ─────────────────────────────────────────────
# .gitignore 업데이트
# ─────────────────────────────────────────────
# state/ 의 보안 감사와 정리 이력은 프로젝트 이력이라 git 에 올려 여러 기계가 공유한다.
# 성능 기준선은 기계마다 다르므로 제외한다.
GITIGNORE="$TARGET_DIR/.gitignore"
FACTORY_ENTRIES="# sw-factory 런타임
.claude/node_modules/
.claude/state/perf-baseline.json
.claude/scripts/*/reports/
.claude/scripts/*/snapshots/
.claude/scripts/*/mockups/
.claude/scripts/design-review/shotgun/
.claude/state/tools-installed.json
.claude/settings.local.json
.draft/
.factory/run-state.json
.factory/run-log.jsonl
.factory/parallel/
.factory/ops-out/
.factory/diagram-check/
.claude.backup-*/"

if [ ! -f "$GITIGNORE" ]; then
  echo "📝 .gitignore 생성"
  echo "$FACTORY_ENTRIES" > "$GITIGNORE"
elif grep -qE "^# Claude (하네스|하니스) 런타임" "$GITIGNORE"; then
  # 표시 줄의 이름을 지금 이름으로 바꾸고, 빠진 항목은 아래에서 더한다
  sed -i.bak -E "s/^# Claude (하네스|하니스) 런타임.*/# sw-factory 런타임/" "$GITIGNORE" && rm -f "$GITIGNORE.bak"
  echo "📝 .gitignore 표시 줄 이름 갱신"
fi
if [ ! -f "$GITIGNORE" ]; then
  :
elif ! grep -qE "^# sw-factory 런타임" "$GITIGNORE"; then
  echo "📝 .gitignore 에 팩토리 엔트리 추가"
  printf "\n%s\n" "$FACTORY_ENTRIES" >> "$GITIGNORE"
else
  echo "✓ .gitignore 이미 팩토리 엔트리 포함"
  # 파일에 없는 항목만 덧붙인다
  while IFS= read -r entry; do
    case "$entry" in "#"*|"") continue ;; esac
    if ! grep -qxF "$entry" "$GITIGNORE"; then
      echo "$entry" >> "$GITIGNORE"
      echo "📝 .gitignore 에 $entry 추가"
    fi
  done <<< "$FACTORY_ENTRIES"
fi
# state/ 전체를 제외하는 줄이 있으면 기계별 파일 제외로 좁힌다
if grep -qx '.claude/state/\*' "$GITIGNORE"; then
  TMP_GITIGNORE="$(mktemp)"
  awk '
    $0 == ".claude/state/*" { print ".claude/state/perf-baseline.json"; next }
    $0 == "!.claude/state/.gitkeep" { next }
    { print }
  ' "$GITIGNORE" > "$TMP_GITIGNORE"
  cat "$TMP_GITIGNORE" > "$GITIGNORE"
  rm -f "$TMP_GITIGNORE"
  echo "📝 .gitignore 의 state/ 제외를 기계별 파일로 좁힘"
fi
# 작업 중 초안(.draft/)은 git 에 올리지 않는다. .draft/ 줄이 없으면 더한다
if ! grep -qx ".draft/" "$GITIGNORE"; then
  echo ".draft/" >> "$GITIGNORE"
  echo "📝 .gitignore 에 .draft/ 추가"
fi

# ─────────────────────────────────────────────
# .gitattributes 업데이트
# ─────────────────────────────────────────────
# 셸 스크립트와 셸이 읽는 설정 파일은 Linux 러너와 서버에서 실행되므로 어느 OS 에서 체크아웃해도 LF 로 둔다.
# Windows(core.autocrlf=true)에서 CRLF 로 풀린 runner-loop.sh 를 서버로 복사하면 bash 가 실행하지 못한다.
GITATTRIBUTES="$TARGET_DIR/.gitattributes"
FACTORY_ATTRS="# sw-factory 줄바꿈
*.sh text eol=lf
*.bash text eol=lf
*.env text eol=lf
*.env.example text eol=lf
.claude/templates/deploy/** text eol=lf
.claude/templates/infra/** text eol=lf"

if [ ! -f "$GITATTRIBUTES" ]; then
  echo "📝 .gitattributes 생성"
  echo "$FACTORY_ATTRS" > "$GITATTRIBUTES"
else
  added=0
  while IFS= read -r entry; do
    case "$entry" in "#"*|"") continue ;; esac
    if ! grep -qxF "$entry" "$GITATTRIBUTES"; then
      [ "$added" = 1 ] || printf "
# sw-factory 줄바꿈
" >> "$GITATTRIBUTES"
      echo "$entry" >> "$GITATTRIBUTES"
      added=1
    fi
  done <<< "$FACTORY_ATTRS"
  [ "$added" = 1 ] && echo "📝 .gitattributes 에 팩토리 줄바꿈 규칙 추가" || echo "✓ .gitattributes 이미 팩토리 줄바꿈 규칙 포함"
fi

fi  # 분리 저장소 구성이 아닐 때

# ─────────────────────────────────────────────
# Node.js 확인
# ─────────────────────────────────────────────
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "⚠️  Node.js 가 설치되지 않았습니다."
  echo "   팩토리의 훅(편집 후 검사, 잠긴 파일 보호, 커맨드 안내)과 스크립트(실행기, 진행 상태, 운영 러너)는 Node 로 돕니다."
  echo "   Node 18+ 를 설치한 뒤 이 설치를 다시 실행하세요(--force)."
  echo "   그 전까지는 커맨드를 실행해도 훅이 돌지 않아 검사와 보호가 빠집니다."
  exit 0
fi

NODE_VERSION="$(node --version)"
echo "✓ Node.js $NODE_VERSION"
if [ "$SPLIT" = 1 ] && [ -f "$TARGET_DIR/.git/work/HEAD" ]; then
  (cd "$TARGET_DIR" && node .claude/scripts/factory/repo-layout.js excludes) && echo "✓ 작업 저장소 제외 설정 갱신"
fi

# ─────────────────────────────────────────────
# npm install (.claude/)
# ─────────────────────────────────────────────
echo "📦 .claude/ 안에서 npm install..."
(cd "$TARGET_DIR/.claude" && npm install --silent)

# ─────────────────────────────────────────────
# Playwright 브라우저 (선택)
# ─────────────────────────────────────────────
if [ "$SKIP_PLAYWRIGHT" -eq 1 ]; then
  echo "ℹ️  Playwright 브라우저 설치 건너뜀 (--skip-playwright)"
  echo "   나중에 필요하면: cd .claude && npx playwright install chromium"
else
  echo ""
  # 입력이 터미널이 아니면(스크립트에서 부를 때) 묻지 않고 건너뛴다
  yn=""
  if [ -t 0 ]; then read -rp "Playwright 브라우저 (Chromium, ~320MB) 도 지금 설치할까요? (y/N) " yn || yn=""; fi
  case "$yn" in
    [Yy]*)
      echo "🌐 Playwright Chromium 다운로드..."
      (cd "$TARGET_DIR/.claude" && npx playwright install chromium)
      ;;
    *)
      echo "ℹ️  건너뜀. 첫 /qa 또는 /design-review 실행 시 자동 설치됩니다."
      ;;
  esac
fi

# ─────────────────────────────────────────────
# 완료
# ─────────────────────────────────────────────
echo ""
echo "✅ 팩토리 설치 완료!"
echo ""
echo "다음 단계:"
echo "  1. claude-code 실행"
echo "  2. 새 프로젝트면:  /kickoff"
echo "     기존 프로젝트면: /project-status (현재 위치와 다음에 할 일)"
echo ""
echo "주요 커맨드:"
echo "  계획    /kickoff, /plan-start, /design-start, /release-start, /milestone-start"
echo "  개발    /slice-start, /slice-plan, /task-start, /task-close, /slice-close, /milestone-close"
echo "  배포    /deploy-setup, /deploy-prepare, /deploy-close"
echo "  운영    /issue-triage, /issue-analyze, /issue-fix, /incident-start, /incident-close, /capacity-review"
echo "  개선    /factory-improve"
echo "  검증    /code-review, /qa, /design-review, /perf, /security-audit"
echo "  기록    /decision, /update-docs, /compile-spec, /project-status, /factory-config"
echo "  자동    /factory-run"
echo "  정리    /cleanup"
echo ""
echo "전체 목록과 사용법은 README.md 참조."

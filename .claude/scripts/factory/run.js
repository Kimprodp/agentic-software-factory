#!/usr/bin/env node
/**
 * run.js — 팩토리 실행기. /factory-run 이 부른다
 *
 * .factory/run-state.json 의 next 커맨드를 새 무인 세션(claude -p)으로 부르고,
 * 커맨드가 상태를 갱신하면 다음 커맨드를 이어 부른다. 커맨드마다 새 세션이라
 * 앞 커맨드의 맥락이 쌓이지 않는다. 판단과 작업은 커맨드가 하고, 실행기는 순서만 잇는다.
 *
 *   node .claude/scripts/factory/run.js [--max <커맨드 수>] [--dry-run]
 *   node .claude/scripts/factory/run.js cost [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--milestone M1] [--top 5] [--json]
 *       실행 기록의 비용(cost_usd)을 집계한다: 총액, 마일스톤별, 비싼 커맨드와 실행. 마일스톤 보고서의 측정 절이 쓴다
 *
 * 멈추는 때
 *   - status 가 stopped, paused, done 이다
 *   - next 가 없거나 이어 부를 수 있는 커맨드가 아니다
 *   - next 가 팩토리 모델의 전이에 없다(마친 단계 step 에서 갈 수 없는 커맨드)
 *   - 커맨드가 끝났는데 run-state.json 이 갱신되지 않았다
 *   - 커맨드가 오류로 끝났다
 *   - 검사(테스트, 빌드, 린트 등)로 보이는 셸 명령이 거절됐다. 그 밖의 거절은 기록만 하고 이어 간다
 *   - --max(기본: 설정 run.max_commands, 없으면 30)만큼 불렀다
 *   - 실행 비용이 상한(설정 run.budget_usd, 마일스톤마다)에 이르렀다. 다음 커맨드를 시작하지 않고 멈추며 알린다. 상한이 없으면 보지 않는다
 *
 * 알림(notify.js): 실행이 멈추거나 끝나면 알린다. 커맨드 하나가 notify.idle_minutes 를 넘게 돌면 한 번 알린다
 *
 * 남기는 것: .factory/run-log.jsonl 에 커맨드마다 한 줄(세션 ID, 팩토리 판, 마일스톤, 슬라이스, 모델, 걸린 시간, 사용량과 비용, 결과 앞부분, 막힌 도구)
 *
 * 무인 세션에 넘기는 환경 변수는 허용 목록(ENV_ALLOW)에 맞는 이름만이다. 부모 셸에 있던 비밀값(DB_PASSWORD 같은)이 세션으로 넘어가지 않는다.
 * 설정 run.sandbox: true 면 세션의 셸 명령을 Claude Code 샌드박스 안에서 돌린다(Linux, macOS, WSL2. Windows 에서는 지원되지 않아 알리고 끈 채로 돈다).
 *
 * 규칙: 외부 의존성 없음. 권한 확인을 끄지 않는다. 허용 목록 밖의 도구는 무인 세션에서 거절된다.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync, spawn } = require("child_process");
const yaml = require("./yaml-lite");
const state = require("./state");
const factoryModel = require("./model");
const notify = require("./notify");

// 무인으로 이어 부를 수 있는 커맨드. 마일스톤 착수(P3-1 자율 수준 설정)와 확정(P3-16)은 사람이 한다
const RUNNABLE = ["/slice-start", "/slice-plan", "/task-start", "/task-close", "/slice-close", "/milestone-close"];

const DEFAULT_ALLOW = [
  "Read", "Edit", "Write", "Glob", "Grep", "Agent", "TodoWrite", "NotebookEdit",
  "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)",
  "Bash(git add:*)", "Bash(git commit:*)", "Bash(git checkout:*)", "Bash(git switch:*)",
  "Bash(git branch:*)", "Bash(git merge:*)", "Bash(git fetch:*)", "Bash(git pull --ff-only:*)", "Bash(git rev-parse:*)",
  "Bash(git ls-files:*)", "Bash(git update-index:*)", "Bash(git symbolic-ref:*)", "Bash(git remote:*)",
  // `:*` 는 낱말 단위 앞부분 일치다. 경로 중간에서 이어지는 앞부분은 `*` 로 쓴다
  "Bash(git push origin feat/*)", "Bash(git push -u origin feat/*)", "Bash(git push origin infra/*)", "Bash(git push -u origin infra/*)",
  "Bash(gh pr create:*)", "Bash(gh pr view:*)", "Bash(gh pr merge:*)", "Bash(gh pr checks:*)",
  "Bash(gh run list:*)", "Bash(gh run view:*)", "Bash(gh run watch:*)",
  "Bash(node .claude/scripts/*)",
  "Bash(ls:*)", "Bash(cat:*)", "Bash(head:*)", "Bash(tail:*)", "Bash(wc:*)", "Bash(find:*)",
  "Bash(grep:*)", "Bash(pwd)", "Bash(mkdir:*)", "Bash(sort:*)", "Bash(diff:*)", "Bash(cp:*)", "Bash(mv:*)",
  "Bash(echo:*)", "Bash(which:*)", "Bash(git check-ignore:*)", "Bash(git config --get:*)", "Bash(sed -n:*)",
  "Bash(git tag --list:*)",
];

const DEFAULT_DENY = [
  "Bash(git push --force:*)", "Bash(git push -f:*)", "Bash(git push origin main:*)", "Bash(git push origin master:*)",
  "Bash(git reset --hard:*)", "Bash(git clean:*)", "Bash(git checkout -- :*)", "Bash(git checkout .:*)",
  "Bash(git restore:*)", "Bash(git branch -D:*)", "Bash(rm -rf:*)", "Bash(rm -fr:*)", "Bash(rm -r:*)",
  "Bash(sudo:*)", "Bash(find * -delete:*)", "Bash(find * -exec:*)",
];

function projectRoot() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function loadConfig(dir) {
  const p = path.join(dir, ".factory", "config.yaml");
  if (!fs.existsSync(p)) return {};
  // 읽지 못하면 조용히 넘어가지 않는다. 허용 목록이 사라진 채로 돌게 된다
  return yaml.parse(fs.readFileSync(p, "utf-8"));
}

function toolLists(config) {
  const run = (config && config.run) || {};
  const allow = [...DEFAULT_ALLOW, ...(Array.isArray(run.allow) ? run.allow : [])];
  const deny = [...DEFAULT_DENY, ...(Array.isArray(run.deny) ? run.deny : [])];
  return { allow, deny };
}

/** 지금 상태로 다음에 할 일을 정한다. 순수 함수라 시험한다. model 이 있으면 전이를 검사한다 */
function decide(st, model) {
  if (!st) return { stop: true, reason: "run-state.json 이 없다. /milestone-start 로 마일스톤을 착수해야 한다" };
  if (st.status === "paused") return { stop: true, reason: `일시정지 중: ${st.reason || ""}`.trim() };
  if (st.status === "stopped") return { stop: true, reason: `사람이 정할 것: ${st.reason || "(이유 없음)"}` };
  if (st.status === "done") return { stop: true, reason: "이번 실행 범위가 끝났다" };
  if (st.status === "running") return { stop: true, reason: "앞 커맨드가 끝나지 않은 상태로 남았다(중간에 끊겼을 수 있다). 작업 트리와 진행 파일을 확인한 뒤 state.js set --status ready 로 되돌린다" };
  if (!st.next) return { stop: true, reason: "다음 커맨드가 없다" };
  const cmd = st.next.split(/\s+/)[0];
  if (!RUNNABLE.includes(cmd)) return { stop: true, reason: `${cmd} 는 무인으로 부르지 않는다. 사람이 직접 부른다` };
  if (model) {
    const allowed = factoryModel.allowedCommands(model, st.step);
    if (!allowed) return { stop: true, reason: `마친 단계 ${st.step || "(없음)"} 가 팩토리 모델에 없다` };
    if (!allowed.includes(cmd)) return { stop: true, reason: `${st.step} 다음에 ${cmd} 로 가는 전이가 팩토리 모델에 없다. 갈 수 있는 커맨드: ${allowed.join(", ")}` };
  }
  return { stop: false, command: st.next };
}

function runAfterCommands(config, dir) {
  const after = config && config.run && config.run.after_command;
  const list = Array.isArray(after) ? after : after ? [after] : [];
  const failed = [];
  for (const c of list) {
    // Windows 에서도 "./gradlew --stop" 같은 명령이 돌게 bash 가 있으면 bash 로 부른다
    const r = spawnSync("bash", ["-lc", c], { cwd: dir, stdio: "pipe", timeout: 120000 });
    if (r.error || r.status !== 0) {
      const r2 = r.error ? spawnSync(c, { cwd: dir, shell: true, stdio: "pipe", timeout: 120000 }) : r;
      if (r2.error || r2.status !== 0) failed.push(c);
    }
  }
  return failed;
}

// Claude 인증과 사용 경로 설정(운영 러너의 CLAUDE_CODE_OAUTH_TOKEN 등)은 무인 세션에 필요하므로 넘긴다.
// 그 밖의 CLAUDE_CODE_ 값과 CLAUDECODE 는 대화형 세션 안에서 실행기를 돌릴 때 부모 세션의 값이라 넘기지 않는다
const KEEP_ENV = /^CLAUDE_CODE_(OAUTH_TOKEN|USE_BEDROCK|USE_VERTEX|SKIP_BEDROCK_AUTH|SKIP_VERTEX_AUTH)$/;
// 무인 세션에 넘기는 환경 변수의 이름. 셸과 운영체제, 언어 도구, git 과 gh, 프록시, Claude 인증에 필요한 것이다.
// 그 밖의 값(DB_PASSWORD, 클라우드 키 같은)은 넘기지 않는다. 프로젝트가 더 필요하면 run.env_allow 에 이름이나 정규식을 적는다.
// Bedrock 이나 Vertex 로 Claude 를 쓰면 그 인증 값(AWS_ACCESS_KEY_ID 등)도 run.env_allow 에 적는다
const ENV_ALLOW = new RegExp("^(" + [
  "PATH", "Path", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "ProgramData",
  "ProgramFiles.*", "ProgramW6432", "CommonProgramFiles.*", "SystemRoot", "SYSTEMROOT", "SystemDrive", "SYSTEMDRIVE", "windir", "WINDIR",
  "ComSpec", "COMSPEC", "TEMP", "TMP", "TMPDIR", "LANG", "LANGUAGE", "LC_[A-Z]+", "TERM", "COLORTERM", "SHELL", "USER", "USERNAME", "LOGNAME",
  "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_[A-Z_]+", "TZ", "XDG_[A-Z_]+", "MSYSTEM", "MSYS", "MINGW_PREFIX",
  "JAVA_HOME", "JAVA_TOOL_OPTIONS", "GRADLE_[A-Z_]+", "MAVEN_[A-Z_]+", "M2_HOME", "NODE_[A-Z_]+", "NVM_[A-Z_]+", "npm_config_[a-z_]+", "PNPM_HOME",
  "PYTHON[A-Z_]*", "VIRTUAL_ENV", "CONDA_[A-Z_]+", "GOPATH", "GOROOT", "GOCACHE", "CARGO_HOME", "RUSTUP_HOME", "DOCKER_HOST", "DOCKER_CONFIG",
  "CI", "GITHUB_ACTIONS", "GITHUB_REPOSITORY", "GITHUB_SERVER_URL", "GITHUB_API_URL", "GITHUB_RUN_ID", "GITHUB_WORKSPACE", "RUNNER_OS", "RUNNER_ARCH", "RUNNER_TEMP",
  "GH_TOKEN", "GH_HOST", "GIT_AUTHOR_[A-Z]+", "GIT_COMMITTER_[A-Z]+", "SSH_AUTH_SOCK",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "CLAUDE_CONFIG_DIR", "ANTHROPIC_[A-Z_]+", "FACTORY_[A-Z_]+",
].join("|") + ")$");

/** 무인 세션에 넘길 환경. 허용 목록(ENV_ALLOW, run.env_allow)에 맞는 이름만 넘긴다. 순수 함수에 가깝게 source 를 받아 시험한다 */
function childEnv(dir, config, source = process.env) {
  const extra = (((config && config.run) || {}).env_allow || []).map((x) => new RegExp(`^(?:${x})$`));
  const env = {};
  for (const [k, v] of Object.entries(source)) {
    if (k === "CLAUDECODE") continue;
    if (k.startsWith("CLAUDE_CODE_")) {
      if (KEEP_ENV.test(k)) env[k] = v;
      continue;
    }
    if (ENV_ALLOW.test(k) || extra.some((re) => re.test(k))) env[k] = v;
  }
  return { ...env, MSYS_NO_PATHCONV: "1", CLAUDE_PROJECT_DIR: dir };
}

// 샌드박스(run.sandbox: true) 안의 명령이 나갈 수 있는 주소. GitHub 와 흔한 패키지 저장소, 로컬 서버다. 더 필요하면 run.network.allowed
const RUN_NETWORK_BASE = [
  "github.com", "api.github.com", "codeload.github.com", "objects.githubusercontent.com", "uploads.github.com", "ghcr.io",
  "registry.npmjs.org", "repo.maven.apache.org", "repo1.maven.org", "plugins.gradle.org", "services.gradle.org", "downloads.gradle.org",
  "pypi.org", "files.pythonhosted.org", "localhost", "127.0.0.1",
];
// 샌드박스 안의 명령이 읽지 못하게 하는 홈의 인증 파일. git 과 gh 가 push 와 PR 에 쓰는 것(~/.ssh, ~/.config/gh, git 인증 저장소)은 막지 않는다
const RUN_DENY_READ = ["~/.aws", "~/.azure", "~/.kube", "~/.config/gcloud", "~/.docker/config.json", "~/.npmrc", "~/.gradle/gradle.properties", "~/.netrc"];

/**
 * 노트북 무인 세션의 샌드박스 설정(--settings 로 넘긴다). run.sandbox: true 일 때만 켠다. 빌드와 시험이 쓰는 바깥 주소와
 * 로컬 자원(Docker 등)이 프로젝트마다 달라 기본으로 켜면 검사가 깨질 수 있기 때문이다. Windows 는 Claude Code 샌드박스를 지원하지 않는다.
 * 켤 수 없으면 null 과 이유. 순수 함수라 시험한다
 */
function sandboxSettings(config, platform = process.platform) {
  const r = (config && config.run) || {};
  if (r.sandbox !== true) return { settings: null, note: "" };
  if (platform === "win32") return { settings: null, note: "run.sandbox: true 지만 Windows 에서는 Claude Code 샌드박스가 지원되지 않아 샌드박스 없이 돈다(WSL2 에서 돌리면 켜진다)" };
  const net = r.network || {};
  const extra = Array.isArray(net.allowed) ? net.allowed : [];
  return {
    settings: {
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        allowUnsandboxedCommands: false,
        autoAllowBashIfSandboxed: false,
        filesystem: { denyRead: RUN_DENY_READ },
        network: { allowedDomains: [...new Set([...RUN_NETWORK_BASE, ...extra])], strictAllowlist: true },
      },
    },
    note: "",
  };
}

function prompt(command) {
  return `${command}\n\n(팩토리 자동 실행 중입니다. 사람이 바로 답할 수 없습니다. 자율 수준 규칙(.claude/rules/autonomy-levels.md)대로 판정하고, 사람이 정해야 하는 자리에서는 멈추고 state.js stop 으로 이유를 남기세요. 끝나면 state.js set 으로 다음 커맨드를 적으세요. ` +
    `셸 명령은 허용 목록에 있는 것만 돕니다. 파일을 읽고 찾는 일은 셸 대신 Read, Grep, Glob 도구로 하고, 셸 반복문(for, while)과 git -C 는 쓰지 마세요. 명령은 프로젝트 폴더에서 상대 경로로 부르세요.)` +
    parallelNote();
}

/** 병렬 실행이면 무인 세션에 알릴 것 */
function parallelNote() {
  const slice = process.env.FACTORY_SLICE;
  if (!process.env.FACTORY_PARALLEL_MAIN || !slice) return "";
  return `\n\n(병렬 실행 중입니다. 이 작업 폴더는 슬라이스 ${slice} 전용 git worktree 이고 슬롯 ${process.env.FACTORY_SLOT} 입니다. 이 슬라이스의 브랜치(feat/${slice} 또는 infra/${slice})는 이미 만들어져 있으니 새로 만들지 마세요. ` +
    `이 슬라이스만 진행하고 다른 슬라이스는 시작하지 마세요. 슬라이스 마감에서 merge 하지 말고 node .claude/scripts/factory/state.js stop --step P3-9 --next <다음 커맨드> --reason "병렬 merge 대기" 로 멈추세요. merge 는 조정자가 합니다. ` +
    `서버 포트처럼 다른 슬라이스와 겹칠 수 있는 자원은 슬롯 번호로 나눠 쓰세요.)`;
}

/**
 * 무인 세션(claude -p)의 인자. 순수 함수라 시험한다.
 * --strict-mcp-config: 프로젝트(.mcp.json)와 사용자 설정의 MCP 서버를 읽지 않는다. claude -p 는 프로젝트 MCP 서버를
 * 승인 확인 없이 읽으므로, 저장소에 들어온 .mcp.json 이 무인 세션에서 바로 실행되지 않게 한다. 팩토리 커맨드는 MCP 서버를 쓰지 않는다
 */
function sessionArgs({ allow, deny, sandbox, maxBudgetUsd }) {
  return [
    "-p",
    "--output-format", "json",
    "--permission-mode", "default",
    "--strict-mcp-config",
    // 세션 하나의 비용 상한. 운영 러너가 이슈당 상한의 남은 금액을 넘긴다
    ...(maxBudgetUsd > 0 ? ["--max-budget-usd", String(maxBudgetUsd)] : []),
    ...(sandbox ? ["--settings", JSON.stringify(sandbox)] : []),
    "--allowedTools", ...allow,
    "--disallowedTools", ...deny,
  ];
}

function callClaude(command, dir, config, timeoutMs) {
  const { allow, deny } = toolLists(config);
  const { settings: sandbox } = sandboxSettings(config);
  // 프롬프트는 여러 줄이라 인자 대신 표준 입력으로 넘긴다(claude -p 는 인자가 없으면 표준 입력을 읽는다)
  const win = process.platform === "win32";
  const q = (a) => (win ? `"${String(a).replace(/"/g, '""')}"` : a);
  const args = sessionArgs({ allow, deny, sandbox }).map(q);
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("claude", args, {
      cwd: dir,
      // 무인 실행임과 허용 목록을 훅(unattended-guard.js)에 알린다
      env: { ...childEnv(dir, config), FACTORY_UNATTENDED: "1", FACTORY_ALLOW: JSON.stringify(allow) },
      stdio: ["pipe", "pipe", "pipe"],
      shell: win,
    });
    let out = "";
    let err = "";
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const timer = timeoutMs ? setTimeout(() => { err += `
시간 초과(${timeoutMs}ms)`; child.kill(); }, timeoutMs) : null;
    child.on("error", (e) => done({ code: -1, json: null, stderr: `claude 를 실행하지 못했다: ${e.message}`, ms: Date.now() - started }));
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      let json = null;
      try { json = JSON.parse(out); } catch { /* 결과가 JSON 이 아니면 아래에서 오류로 */ }
      done({ code, json, stderr: err, ms: Date.now() - started });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt(command));
  });
}

/**
 * 거절된 명령이 검사(테스트, 빌드, 린트, 의존성 점검)로 보이는가. 그런 명령이 거절됐으면
 * 검사를 돌리지 못한 채 넘어갔을 수 있어 멈춘다. 파일 읽기, 버전 확인 같은 거절은 기록만 하고 이어 간다.
 * 애매하면 검사로 본다(멈추는 쪽)
 */
const CHECK_WORDS = /test|pytest|gradle|mvn|maven|npm|yarn|pnpm|npx|ruff|eslint|prettier|tsc|cargo|go\s|lint|build|audit|tox|make\b|uvicorn|serve/i;
function isCheckCommand(cmd) {
  // 경로나 인자에 든 낱말(tests/ 등)이 아니라 명령 이름만 본다.
  // python -m <모듈>, npm <하위 명령> 처럼 실제로 무엇을 돌리는지가 뒤에 오는 꼴은 그 낱말까지 본다
  const plain = String(cmd)
    .replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, " ") // heredoc 본문
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''"); // 따옴표 안
  const segments = plain.split(/&&|\|\||;|\||\n|\bdo\b|\bthen\b/);
  return segments.some((seg) => {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    if (!t.length || /^(for|while|cd|done|fi)$/.test(t[0])) return false;
    const name = t[0].split("/").pop().replace(/\.exe$/i, "");
    let head = name;
    if (/^(python\d*|py)$/i.test(name) && t[1] === "-m" && t[2]) head += " " + t[2];
    else if (/^(npm|yarn|pnpm|npx|go|cargo|make|uv)$/i.test(name) && t[1]) head += " " + t[1];
    return CHECK_WORDS.test(head);
  });
}

/** 설치한 팩토리의 판(.claude/factory-version 첫 줄). 없으면 null */
function factoryVersion(dir) {
  const p = path.join(dir, ".claude", "factory-version");
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, "utf-8").split(/\r?\n/)[0].trim() || null;
}

/** 무인 세션이 쓴 모델 이름. claude -p 의 JSON 결과의 modelUsage 키 */
function modelsUsed(j) {
  return j && j.modelUsage && typeof j.modelUsage === "object" ? Object.keys(j.modelUsage) : [];
}

function appendLog(dir, entry) {
  const p = path.join(dir, ".factory", "run-log.jsonl");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.appendFileSync(p, JSON.stringify(entry) + "\n", "utf-8");
}

// ─── 실행 비용 ─────────────────────────────────────────

/** 실행 기록(.factory/run-log.jsonl)의 줄들. 읽지 못하는 줄은 건너뛴다 */
function readLog(dir) {
  const p = path.join(dir, ".factory", "run-log.jsonl");
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf-8").split(/\r?\n/).filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * 실행 비용 집계. 기간(since, until: YYYY-MM-DD, 포함)과 마일스톤으로 거른다. 순수 함수라 시험한다
 * 반환: { total, runs, unknown(비용이 없는 줄 수), byMilestone: [{ milestone, total, runs }], byCommand: [{ command, total, runs }], topRuns }
 * 커맨드는 이름(첫 낱말)으로 묶는다. 마일스톤이 없는 줄(마일스톤 기록 전의 줄)은 「미기재」로 묶는다
 */
function costSummary(entries, { since, until, milestone, top = 5 } = {}) {
  const inRange = (e) => {
    const day = String(e.at || "").slice(0, 10);
    if (since && day < since) return false;
    if (until && day > until) return false;
    if (milestone && e.milestone !== milestone) return false;
    return true;
  };
  const list = (entries || []).filter(inRange);
  const priced = list.filter((e) => typeof e.cost_usd === "number");
  const group = (key) => {
    const m = new Map();
    for (const e of priced) {
      const k = key(e);
      const g = m.get(k) || { total: 0, runs: 0 };
      g.total += e.cost_usd;
      g.runs += 1;
      m.set(k, g);
    }
    return [...m.entries()].map(([k, g]) => ({ key: k, total: round2(g.total), runs: g.runs })).sort((a, b) => b.total - a.total);
  };
  return {
    total: round2(priced.reduce((s, e) => s + e.cost_usd, 0)),
    runs: list.length,
    unknown: list.length - priced.length,
    byMilestone: group((e) => e.milestone || "미기재").map(({ key, ...g }) => ({ milestone: key, ...g })),
    byCommand: group((e) => String(e.command || "?").split(/\s+/)[0]).slice(0, top).map(({ key, ...g }) => ({ command: key, ...g })),
    topRuns: [...priced].sort((a, b) => b.cost_usd - a.cost_usd).slice(0, top).map((e) => ({ at: e.at, command: e.command, milestone: e.milestone || null, cost_usd: round2(e.cost_usd) })),
  };
}

/** 집계 결과를 사람이 읽는 글로. 마일스톤 보고서의 측정 절에 옮겨 쓴다. 순수 함수 */
function costText(s) {
  const usd = (n) => `$${n.toFixed(2)}`;
  const lines = [`실행 비용: ${usd(s.total)} (커맨드 ${s.runs}회${s.unknown ? `, 비용 기록 없음 ${s.unknown}회` : ""})`];
  if (s.byMilestone.length > 1 || (s.byMilestone[0] && s.byMilestone[0].milestone !== "미기재")) {
    lines.push(`마일스톤별: ${s.byMilestone.map((g) => `${g.milestone} ${usd(g.total)}`).join(", ")}`);
  }
  if (s.byCommand.length) lines.push(`비싼 커맨드: ${s.byCommand.map((g) => `${g.command} ${usd(g.total)}(${g.runs}회)`).join(", ")}`);
  if (s.topRuns.length) lines.push(`비싼 실행: ${s.topRuns.map((r) => `${r.command} ${usd(r.cost_usd)} ${String(r.at || "").slice(0, 10)}`).join(" | ")}`);
  return lines.join("\n");
}

/**
 * 실행 비용 상한 판정. 상한(run.budget_usd)은 마일스톤마다 적용하며, 진행 상태의 마일스톤과 같은 마일스톤의 실행 기록을 더한다.
 * 진행 상태에 마일스톤이 없으면 이번 실행에서 부른 커맨드만 더한다. 상한이 없으면 판정하지 않는다. 순수 함수라 시험한다
 * 반환: { over, spent, budget, scope }
 */
function budgetCheck(config, entries, st, sinceIso) {
  const budget = Number(((config && config.run) || {}).budget_usd);
  if (!budget || budget <= 0) return { over: false, spent: 0, budget: 0, scope: "" };
  const m = st && st.milestone;
  const scope = m ? `마일스톤 ${m}` : "이번 실행";
  const spent = round2((entries || [])
    .filter((e) => (m ? e.milestone === m : sinceIso && String(e.at || "") >= sinceIso))
    .reduce((s, e) => s + (typeof e.cost_usd === "number" ? e.cost_usd : 0), 0));
  return { over: spent >= budget, spent, budget, scope };
}

/** run.js cost [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--milestone M1] [--top 5] [--json] */
function costCommand(dir, argv) {
  const get = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const s = costSummary(readLog(dir), { since: get("--since"), until: get("--until"), milestone: get("--milestone"), top: Number(get("--top") || 5) });
  console.log(argv.includes("--json") ? JSON.stringify(s, null, 2) : costText(s));
  return 0;
}

let commandsRun = 0;

async function main(argv) {
  const dir = projectRoot();
  const config = loadConfig(dir);
  const model = factoryModel.load(dir);
  const maxIdx = argv.indexOf("--max");
  const max = maxIdx >= 0 ? Number(argv[maxIdx + 1]) : Number((config.run && config.run.max_commands) || 30);
  if (!Number.isInteger(max) || max < 1) throw new Error("--max 와 run.max_commands 는 1 이상의 정수다");
  const timeoutMs = Number((config.run && config.run.command_timeout_minutes) || 120) * 60000;
  const dry = argv.includes("--dry-run");
  commandsRun = 0;
  const sb = sandboxSettings(config);
  if (sb.note) console.log(`알림: ${sb.note}`);
  const startedIso = new Date().toISOString();

  for (let n = 0; n < max; n++) {
    const before = state.read(dir);
    const d = decide(before, model);
    if (d.stop) {
      console.log(`멈춤: ${d.reason}`);
      return 0;
    }
    const b = budgetCheck(config, readLog(dir), before, startedIso);
    if (b.over) {
      const reason = `실행 비용 상한에 이르렀다(${b.scope} $${b.spent.toFixed(2)} / 상한 $${b.budget.toFixed(2)}). 상한을 올리려면 /factory-config 로 run.budget_usd 를 바꾸고 state.js set --status ready 로 되돌린 뒤 /factory-run 을 다시 부른다. 집계: node .claude/scripts/factory/run.js cost`;
      if (!dry) state.write(state.update(before, { status: "stopped", reason }), dir);
      console.log(`멈춤: ${reason}`);
      return 0;
    }
    console.log(`[${n + 1}] ${d.command}`);
    if (dry) {
      console.log("(--dry-run: 부르지 않음)");
      return 0;
    }

    // 병렬 실행이면 슬라이스 마감은 조정자(parallel.js)가 준 차례에만 돈다
    if (process.env.FACTORY_PARALLEL_MAIN && d.command.split(/\s+/)[0] === "/slice-close") {
      const got = await require("./parallel").waitTurn(process.env.FACTORY_PARALLEL_MAIN, process.env.FACTORY_SLICE, dir);
      if (!got) {
        console.log("멈춤: 마감 차례를 기다리다 일시정지나 멈춤을 만났다");
        return 0;
      }
    }
    state.write(state.update(before, { status: "running" }), dir);
    const markAt = state.read(dir).updated_at;
    // 커맨드 하나가 오래 돌면 한 번 알린다. 멈추지는 않는다(시간 상한은 command_timeout_minutes)
    const idleMin = Number((config.notify && config.notify.idle_minutes) || 0);
    const idleTimer = idleMin > 0 ? setTimeout(() => {
      notify.send(dir, `[${path.basename(dir)}] 팩토리 커맨드가 오래 도는 중`, `${d.command} 가 ${idleMin}분 넘게 돌고 있다`).catch(() => {});
    }, idleMin * 60000) : null;
    const res = await callClaude(d.command, dir, config, timeoutMs);
    if (idleTimer) clearTimeout(idleTimer);
    commandsRun++;
    const afterFailed = runAfterCommands(config, dir);
    const after = state.read(dir);

    const j = res.json || {};
    const deniedBash = (j.permission_denials || []).filter((x) => x.tool_name === "Bash" && x.tool_input && x.tool_input.command).map((x) => x.tool_input.command);
    appendLog(dir, {
      at: new Date().toISOString(),
      command: d.command,
      session_id: j.session_id || null,
      factory_version: factoryVersion(dir),
      milestone: before.milestone || undefined,
      slice: before.slice || undefined,
      models: modelsUsed(j),
      exit: res.code,
      ms: res.ms,
      cost_usd: j.total_cost_usd || null,
      denied: (j.permission_denials || []).map((x) => x.tool_name + (x.tool_input && x.tool_input.command ? `(${x.tool_input.command})` : "")),
      result: typeof j.result === "string" ? j.result.slice(0, 2000) : null,
      stderr: res.stderr ? res.stderr.slice(-1000) : null,
      after_command_failed: afterFailed.length ? afterFailed : undefined,
    });

    if (res.code !== 0 || !res.json || j.is_error) {
      state.write(state.update(after, { status: "stopped", reason: `${d.command} 가 오류로 끝났다. .factory/run-log.jsonl 을 본다` }), dir);
      console.log(`멈춤: ${d.command} 오류`);
      return 1;
    }
    const deniedNote = deniedBash.length ? ` 거절된 명령(허용 목록 밖이거나 훅이 막음): ${deniedBash.slice(0, 5).map((c) => c.split("\n")[0].slice(0, 200)).join(" | ")}` : "";
    if (!after || after.updated_at === markAt) {
      state.write(state.update(after, { status: "stopped", reason: `${d.command} 가 끝났는데 진행 상태를 갱신하지 않았다.${deniedNote} 결과는 .factory/run-log.jsonl` }), dir);
      console.log(`멈춤: ${d.command} 가 상태를 갱신하지 않음${deniedBash.length ? `(거절된 명령 ${deniedBash.length}건)` : ""}`);
      return 1;
    }
    if (deniedBash.some(isCheckCommand)) {
      // 거절된 명령이 있으면 상태가 넘어갔어도 멈춘다. 테스트를 돌리지 못한 채 넘어갔을 수 있다
      state.write(state.update(after, { status: "stopped", reason: `${deniedNote.trim()}. 필요한 명령이면 run.allow 에 더하고, 훅이 막았으면 그 이유를 본다` }), dir);
      console.log(`멈춤: 거절된 명령 ${deniedBash.length}건`);
      return 1;
    }
    if (after.status === "running") {
      state.write(state.update(after, { status: "ready" }), dir);
    }
  }
  console.log(`멈춤: 커맨드 ${max}개를 불렀다(--max)`);
  return 0;
}

/** 실행이 끝나면(멈춤, 끝, 상한) 사람에게 알린다. 아무 커맨드도 부르지 않았으면 알리지 않는다 */
async function notifyEnd(dir, extra) {
  if (!commandsRun && !extra) return;
  const m = notify.stopMessage(path.basename(dir), state.read(dir), commandsRun);
  await notify.send(dir, m.title, extra ? `${m.message}\n${extra}` : m.message).catch(() => {});
}

if (require.main === module && process.argv[2] === "cost") {
  process.exit(costCommand(projectRoot(), process.argv.slice(3)));
} else if (require.main === module) {
  const dir = projectRoot();
  main(process.argv.slice(2))
    .then(async (c) => {
      await notifyEnd(dir);
      process.exit(c);
    })
    .catch(async (e) => {
      console.error(`run.js: ${e.message}`);
      await notifyEnd(dir, `실행기 오류: ${e.message}`);
      process.exit(2);
    });
}

module.exports = { decide, toolLists, sessionArgs, callClaude, costSummary, costText, budgetCheck, readLog, childEnv, sandboxSettings, ENV_ALLOW, factoryVersion, modelsUsed, isCheckCommand, RUNNABLE, DEFAULT_ALLOW, DEFAULT_DENY };

// node --test .claude/scripts/factory/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { agentConfigKind, homeConfigKind } = require("./agent-config");
const pc = require("../../hooks/protect-config");

const ROOT = "C:/proj";
const HOME = "C:/Users/dev";
const judge = (tool, input, env = {}, cwd) => pc.judge({ tool_name: tool, tool_input: input, cwd }, { env, root: ROOT, home: HOME });

test("agent-config: 에이전트 설정 파일의 경로를 가린다", () => {
  for (const p of [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks/post-edit.js", ".mcp.json", "CLAUDE.md", "docs/CLAUDE.md", "AGENTS.md", ".vscode/settings.json", ".vscode/tasks.json", ".cursor/rules/a.mdc"]) {
    assert.ok(agentConfigKind(p), p);
  }
  for (const p of [".claude/scripts/factory/run.js", ".claude/templates/CLAUDE.md.template", "src/settings.json", ".draft/final/AGENTS.md", ".draft/final/CLAUDE.md", "docs/agents.md.bak", "../other/CLAUDE.md"]) {
    assert.equal(agentConfigKind(p), null, p);
  }
  assert.ok(homeConfigKind(".claude/settings.json"));
  assert.ok(homeConfigKind(".claude.json"));
  assert.equal(homeConfigKind(".config/gh/hosts.yml"), null);
});

test("protect-config: 대화형 세션은 사람 확인, 무인 실행은 차단, 실행기가 허용한 경로만 통과", () => {
  assert.equal(judge("Edit", { file_path: "C:/proj/.claude/settings.json" }).decision, "ask");
  assert.equal(judge("Write", { file_path: "C:\\proj\\.claude\\hooks\\evil.js" }).decision, "ask");
  assert.equal(judge("Write", { file_path: "C:/proj/.mcp.json" }, { FACTORY_UNATTENDED: "1" }).decision, "block");
  assert.equal(judge("Edit", { file_path: "C:/proj/AGENTS.md" }, { FACTORY_UNATTENDED: "1" }).decision, "block");
  assert.equal(judge("Edit", { file_path: "C:/proj/AGENTS.md" }, { FACTORY_UNATTENDED: "1", FACTORY_CONFIG_EDIT_ALLOW: '["AGENTS.md"]' }), null, "개선 반영의 AGENTS.md");
  assert.equal(judge("Edit", { file_path: "C:/proj/CLAUDE.md" }, { FACTORY_UNATTENDED: "1", FACTORY_CONFIG_EDIT_ALLOW: '["AGENTS.md"]' }).decision, "block");
  assert.equal(judge("Edit", { file_path: "C:/Users/dev/.claude/settings.json" }).decision, "ask", "사용자 홈의 설정");
  assert.equal(judge("Edit", { file_path: "C:/proj/src/app.ts" }), null);
  assert.equal(judge("Write", { file_path: "C:/proj/.draft/final/AGENTS.md" }), null, "설계 초안");
  assert.equal(judge("Read", { file_path: "C:/proj/.claude/settings.json" }), null);
  assert.match(judge("Edit", { file_path: "C:/proj/.vscode/tasks.json" }).reason, /편집기 설정/);
});

test("protect-config: 셸 명령은 대상 경로를 직접 쓰는 것만 본다(설치, 업데이트 스크립트는 통과)", () => {
  const ask = (c, cwd) => assert.equal((judge("Bash", { command: c }, {}, cwd) || {}).decision, "ask", c);
  const ok = (c) => assert.equal(judge("Bash", { command: c }), null, c);
  ask("echo '{}' > .claude/settings.json");
  ask("cp /tmp/x.js .claude/hooks/x.js");
  ask("cat a | tee -a CLAUDE.md");
  ask("cp .draft/final/AGENTS.md AGENTS.md");
  ask("sed -i 's/a/b/' .vscode/settings.json");
  ask("cd .claude && echo x > settings.local.json");
  ask("echo x > ~/.claude/settings.json");
  ask("cd /tmp/elsewhere && echo x > .mcp.json");
  ok("node .claude/scripts/factory/factory-update.js apply");
  ok("bash install.sh ../product");
  ok("cat .claude/settings.json");
  ok("git add CLAUDE.md AGENTS.md && git commit -m 'docs: 지침 갱신'");
  ok("echo x > src/settings.ts");
  assert.equal(judge("Bash", { command: "echo x > .mcp.json" }, { FACTORY_UNATTENDED: "1", FACTORY_CONFIG_EDIT_ALLOW: '[".mcp.json"]' }).decision, "block", "셸 명령은 허용 목록과 관계없이 차단");
});

test("protect-config 훅: 대화형은 ask 를 JSON 으로, 무인은 exit 2", () => {
  const hook = path.join(__dirname, "..", "..", "hooks", "protect-config.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cfg-"));
  const call = (input, extra = {}) => spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: "Write", tool_input: input, cwd: root }), env: { ...process.env, FACTORY_UNATTENDED: "", CLAUDE_PROJECT_DIR: root, ...extra }, encoding: "utf-8" });
  const a = call({ file_path: path.join(root, ".claude", "settings.json"), content: "{}" });
  assert.equal(a.status, 0);
  assert.equal(JSON.parse(a.stdout).hookSpecificOutput.permissionDecision, "ask");
  const b = call({ file_path: path.join(root, ".claude", "settings.json"), content: "{}" }, { FACTORY_UNATTENDED: "1" });
  assert.equal(b.status, 2);
  assert.match(b.stderr, /무인 실행/);
  const c = call({ file_path: path.join(root, "src", "a.js"), content: "" });
  assert.equal(c.status, 0);
  assert.equal(c.stdout, "");
});

test("settings.json: 설정 보호 훅을 등록하고 프로젝트 MCP 서버 자동 승인을 끈다", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "settings.json"), "utf-8"));
  assert.equal(settings.enableAllProjectMcpServers, false);
  const pre = settings.hooks.PreToolUse.find((h) => h.hooks.some((x) => /protect-config\.js/.test(x.command)));
  assert.ok(pre, "PreToolUse 에 protect-config.js");
  for (const t of ["Edit", "Write", "NotebookEdit", "Bash", "PowerShell"]) assert.ok(pre.matcher.split("|").includes(t), t);
});

test("무인 세션: 프로젝트 MCP 서버를 읽지 않고, 설정 파일 편집은 문서 세션의 AGENTS.md 만 허용한다", () => {
  const run = require("./run");
  const opsRun = require("./ops-run");
  const args = run.sessionArgs({ allow: ["Read"], deny: ["Bash(sudo:*)"], sandbox: null });
  assert.ok(args.includes("--strict-mcp-config"));
  assert.deepEqual(args.slice(args.indexOf("--allowedTools")), ["--allowedTools", "Read", "--disallowedTools", "Bash(sudo:*)"]);
  assert.deepEqual(opsRun.configEditAllow("doc"), ["AGENTS.md"]);
  for (const r of ["read", "fix", "release"]) assert.deepEqual(opsRun.configEditAllow(r), [], r);
});

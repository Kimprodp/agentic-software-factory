#!/usr/bin/env node
/**
 * notify.js — 사람에게 알린다. 데스크톱 알림과 웹훅(메신저)
 *
 *   node .claude/scripts/factory/notify.js --title "<제목>" --message "<내용>"
 *
 * 설정: .factory/config.yaml 의 notify
 *   notify:
 *     desktop: true                     # 이 컴퓨터의 데스크톱 알림
 *     webhook_env: FACTORY_WEBHOOK_URL  # 웹훅 주소를 담은 환경 변수 이름. 주소는 비밀값이라 설정 파일에 적지 않는다
 *     idle_minutes: 30                  # 커맨드 하나가 이만큼 넘게 돌면 알림(실행기)
 *
 * 웹훅 본문은 {"text", "content"} 다. Slack 과 Mattermost 는 text, Discord 는 content 를 읽는다.
 * 알림이 실패해도 오류로 끝내지 않는다. 알림 때문에 일이 멈추면 안 된다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const { spawnSync } = require("child_process");
const yaml = require("./yaml-lite");

function loadNotifyConfig(dir) {
  const p = path.join(dir, ".factory", "config.yaml");
  if (!fs.existsSync(p)) return {};
  try {
    return yaml.parse(fs.readFileSync(p, "utf-8")).notify || {};
  } catch {
    return {};
  }
}

/** 실행기가 멈췄을 때 보낼 제목과 내용. 순수 함수라 시험한다 */
function stopMessage(project, st, commandsRun) {
  const s = st || {};
  const where = [s.milestone, s.slice, s.step].filter((x) => x && x !== "none").join(" · ");
  const title = s.status === "done" ? `[${project}] 팩토리 실행 끝` : `[${project}] 팩토리 실행 멈춤`;
  const lines = [
    `위치: ${where || "알 수 없음"}`,
    `상태: ${s.status || "없음"}${s.next ? ` · 다음 ${s.next}` : ""}`,
    s.reason ? `이유: ${String(s.reason).slice(0, 300)}` : null,
    `이번 실행에서 부른 커맨드: ${commandsRun}개`,
  ].filter(Boolean);
  return { title, message: lines.join("\n") };
}

function desktop(title, message) {
  try {
    if (process.platform === "win32") {
      const esc = (x) => String(x).replace(/'/g, "''").replace(/[\r\n]+/g, " / ");
      const ps = [
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
        "$t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
        "$x = $t.GetElementsByTagName('text')",
        `$x.Item(0).AppendChild($t.CreateTextNode('${esc(title)}')) | Out-Null`,
        `$x.Item(1).AppendChild($t.CreateTextNode('${esc(message)}')) | Out-Null`,
        "$n = [Windows.UI.Notifications.ToastNotification]::new($t)",
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('sw-factory').Show($n)",
      ].join("; ");
      return spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore", timeout: 15000 }).status === 0;
    }
    if (process.platform === "darwin") {
      const q = (x) => JSON.stringify(String(x));
      return spawnSync("osascript", ["-e", `display notification ${q(message)} with title ${q(title)}`], { stdio: "ignore", timeout: 15000 }).status === 0;
    }
    return spawnSync("notify-send", [title, message], { stdio: "ignore", timeout: 15000 }).status === 0;
  } catch {
    return false;
  }
}

function webhook(url, title, message) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return resolve(false);
    }
    const body = JSON.stringify({ text: `*${title}*\n${message}`, content: `**${title}**\n${message}` });
    const req = (u.protocol === "http:" ? http : https).request(
      u,
      { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }, timeout: 15000 },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end(body);
  });
}

/** 설정에 따라 알린다. 보낸 경로 목록을 돌려준다 */
async function send(dir, title, message) {
  const cfg = loadNotifyConfig(dir);
  const sent = [];
  if (cfg.desktop !== false && desktop(title, message)) sent.push("desktop");
  const url = cfg.webhook_env ? process.env[cfg.webhook_env] : null;
  if (url && (await webhook(url, title, message))) sent.push("webhook");
  return sent;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const title = arg(argv, "--title") || "sw-factory";
  const message = arg(argv, "--message") || "";
  send(dir, title, message).then((sent) => {
    console.log(sent.length ? `알림: ${sent.join(", ")}` : "알림을 보내지 못했다(설정이나 환경을 확인한다)");
    process.exit(0);
  });
}

module.exports = { send, webhook, stopMessage, loadNotifyConfig };

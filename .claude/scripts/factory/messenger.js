#!/usr/bin/env node
/**
 * messenger.js — 운영 알림을 메신저(Discord 또는 Slack)의 채널과 스레드로 보낸다. AI 가 끼지 않는다
 *
 *   node .claude/scripts/factory/messenger.js send --level <urgent|request|progress|report> --type <유형> --summary <내용>
 *        [--channel <채널>] [--thread issue:<번호>|deploy:<릴리스 PR 번호>] [--situation <문장>] [--bullet <항목>]...
 *        [--action <할 일>] [--link <주소>] [--role <담당>] [--here] [--card '<상태 카드 항목 JSON>']
 *   node .claude/scripts/factory/messenger.js check     설정과 비밀값이 갖춰졌는지 확인
 *
 * 채널(.factory/config.yaml 의 notify.channels): issues(이슈), deploys(배포), urgent(긴급), daily(일일-리포트),
 *   capacity(인프라-용량-점검), improve(팩토리-개선), drill(백업-복구-훈련). 값은 비밀값 이름이다.
 *   Discord 면 그 비밀값이 채널의 웹훅 주소(이슈와 배포는 포럼 채널), Slack 이면 채널 ID 다. Slack 은 봇 토큰(notify.slack_token_env)을 함께 쓴다.
 * 스레드: 이슈마다 이슈 채널에 스레드 하나, 버전마다 배포 채널에 스레드 하나. 첫 글은 상태 카드이고 상태가 바뀔 때마다 고친다.
 *   스레드 위치는 GitHub 이슈(또는 릴리스 PR) 댓글의 보이지 않는 표시 <!-- factory:thread … --> 에 둔다.
 * 단계(level):
 *   urgent    긴급. 스레드에 먼저 쓰고(알림 없이), 긴급 채널에 짧은 알림과 그 스레드 글 링크를 담당자 호출과 함께 보낸다
 *   request   요청. 사람이 할 일이 있다. 스레드에 담당자 호출과 함께 쓴다
 *   progress  진행. 할 일이 없다. 스레드에 조용히 쓰고 일일 리포트가 모은다
 *   report    리포트. 스레드 없이 정한 채널에 쓴다(일일 리포트, 용량 검토, 개선 진단, 복구 훈련)
 * 이벤트 하나에 휴대폰 알림은 하나다. 긴급이면서 할 일이 있으면 긴급 채널에서만 호출한다. @here 는 SEV1 장애 선언에만 쓴다.
 * 메신저 설정이 없으면 이전 방식(FACTORY_WEBHOOK_URL, FACTORY_URGENT_WEBHOOK_URL 의 웹훅 하나)으로 보낸다.
 * 알림이 실패해도 오류로 끝내지 않는다. 알림 때문에 일이 멈추면 안 된다.
 *
 * 규칙: 외부 의존성 없음.
 */

const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const { spawnSync } = require("child_process");

const CHANNELS = {
  issues: { name: "이슈", env: "FACTORY_CH_ISSUES", forum: true },
  deploys: { name: "배포", env: "FACTORY_CH_DEPLOYS", forum: true },
  urgent: { name: "긴급", env: "FACTORY_CH_URGENT" },
  daily: { name: "일일-리포트", env: "FACTORY_CH_DAILY" },
  capacity: { name: "인프라-용량-점검", env: "FACTORY_CH_CAPACITY" },
  improve: { name: "팩토리-개선", env: "FACTORY_CH_IMPROVE" },
  drill: { name: "백업-복구-훈련", env: "FACTORY_CH_DRILL" },
};
const ROLES = ["incident", "triage", "fix", "release", "reply"];
const LEVEL_LABEL = { urgent: "긴급", request: "요청", progress: "진행", report: "리포트" };
// 종류(labels.json 유형 라벨의 kind)마다 스레드 제목의 이모지
const EMOJI = { 버그: "🐛", 장애: "🚨", 기능: "💡", 질문: "❓", 배포: "🚀", 리포트: "📊", 개선: "📊", 인프라: "📊" };
const MARKER_RE = /<!--\s*factory:thread\s+(\{.*?\})\s*-->/;
const DISCORD_SUPPRESS = 4096;
const MAX = 1900;

function loadConfig(dir) {
  try {
    const yaml = require("./yaml-lite");
    return yaml.parse(fs.readFileSync(path.join(dir, ".factory", "config.yaml"), "utf-8")) || {};
  } catch {
    return {};
  }
}

/** 설정의 notify 를 읽어 메신저, 제품명, 채널 비밀값 이름, 담당자를 정한다. 순수 함수라 시험한다 */
function settings(config, env = {}) {
  const n = (config && config.notify) || {};
  const messenger = ["discord", "slack"].includes(n.messenger) ? n.messenger : "";
  const channels = {};
  for (const [k, c] of Object.entries(CHANNELS)) channels[k] = (n.channels && n.channels[k]) || c.env;
  const owners = {};
  for (const r of ROLES) owners[r] = ((n.owners && n.owners[r]) || []).map(String).filter(Boolean);
  const product = n.product || (env.GITHUB_REPOSITORY || "").split("/").pop() || "project";
  return { messenger, channels, owners, product, slackTokenEnv: n.slack_token_env || "FACTORY_SLACK_TOKEN", tags: n.discord_tags || {} };
}

/** 담당자 호출 문자열. 두 메신저 모두 <@ID> 를 쓴다. @here 는 Discord 는 그대로, Slack 은 <!here> */
function mentions(ids, messenger, here) {
  const list = (ids || []).map((id) => `<@${id}>`);
  if (here) list.unshift(messenger === "slack" ? "<!here>" : "@here");
  return list.join(" ");
}

/**
 * 이벤트 하나를 어디에 어떻게 보낼지 정한다. 순수 함수라 시험한다
 * 돌려주는 것: { thread: { channel, mention, silent } | null, urgent: { mention } | null, channel: { key, mention } | null }
 */
function plan(ev, s) {
  const roles = Array.isArray(ev.role) ? ev.role : ev.role ? [ev.role] : [];
  const owner = [...new Set(roles.flatMap((r) => s.owners[r] || []))];
  const hasThread = ev.thread && /^(issue|deploy):\d+$/.test(ev.thread);
  const threadChannel = hasThread ? (ev.thread.startsWith("deploy:") ? "deploys" : "issues") : null;
  if (ev.level === "report" || !hasThread) {
    const key = ev.channel || (ev.level === "urgent" ? "urgent" : "daily");
    return { thread: null, urgent: ev.level === "urgent" && key !== "urgent" ? { mention: mentions(owner, s.messenger, ev.here) } : null, channel: { key, mention: ev.level === "request" || (ev.level === "urgent" && key === "urgent") ? mentions(owner, s.messenger, ev.here) : "" } };
  }
  if (ev.level === "urgent") {
    // 휴대폰 알림은 긴급 채널에서 한 번. 스레드에는 호출 없이 기록한다
    return { thread: { channel: threadChannel, mention: "", silent: true }, urgent: { mention: mentions(owner, s.messenger, ev.here) }, channel: null };
  }
  if (ev.level === "request") return { thread: { channel: threadChannel, mention: mentions(owner, s.messenger, false), silent: false }, urgent: null, channel: null };
  return { thread: { channel: threadChannel, mention: "", silent: true }, urgent: null, channel: null };
}

const clip = (t, n = MAX) => (String(t).length > n ? String(t).slice(0, n - 1) + "…" : String(t));
const bulletLines = (bullets) => (bullets || []).filter(Boolean).map((b) => `- ${String(b).replace(/\n+/g, " ")}`);

/** 알림 제목 「[제품명] [긴급|요청|리포트] {유형}: {내용}」. 순수 함수라 시험한다 */
function title(ev, product) {
  return `[${product}] [${LEVEL_LABEL[ev.level] || "리포트"}] ${ev.type}${ev.summary ? `: ${ev.summary}` : ""}`;
}

/** 채널에 바로 쓰는 알림(긴급 채널, 리포트 채널). 제목, 상황과 요청 한 줄, 항목, → 할 일, 링크. 순수 함수라 시험한다 */
function formatAlert(ev, product, mention = "", link = "") {
  const head = ev.titleOverride || title(ev, product);
  const lines = [`**${head}**`];
  if (ev.situation) lines.push(ev.situation);
  lines.push(...bulletLines(ev.bullets));
  if (ev.action || mention) lines.push(`→ ${[mention, ev.action].filter(Boolean).join(" ")}`);
  const url = link || ev.link;
  if (url) lines.push(url);
  return clip(lines.join("\n"));
}

/** 스레드에 쓰는 이어지는 글. 굵은 한 일, 결론 한두 문장, 항목, (할 일이 있을 때만) 담당자 호출과 요청, 링크. 순수 함수라 시험한다 */
function formatFollowUp(ev, mention = "") {
  const lines = [`**${ev.headline || ev.type}**`];
  if (ev.situation) lines.push(ev.situation);
  lines.push(...bulletLines(ev.bullets));
  if (ev.draft) lines.push("보낼 글 초안:", ...String(ev.draft).trim().split("\n").slice(0, 20).map((l) => `> ${l}`));
  if (ev.action && ev.level !== "progress") lines.push(`${mention ? `${mention} ` : ""}${ev.action}`);
  if (ev.link) lines.push(ev.link);
  return clip(lines.join("\n"));
}

/** 스레드 제목. 이슈는 「<종류 이모지> #번호 제목」, 배포는 「🚀 버전 출시 종류」. 순수 함수라 시험한다 */
function threadName(card) {
  const emoji = EMOJI[card.kind] || "📊";
  const name = card.scope === "deploy" ? `${emoji} v${card.version} ${card.releaseKind || "출시"}` : `${emoji} #${card.number} ${card.title || ""}`.trim();
  return clip(name, 100);
}

/** 상태 카드. 첫 줄은 종류 이모지와 이름, 그 아래 항목마다 한 줄. 순수 함수라 시험한다 */
function formatCard(card) {
  const lines = [threadName(card)];
  const f = (k, v) => { if (v !== undefined && v !== null && v !== "") lines.push(`- ${k}: ${v}`); };
  if (card.scope === "deploy") {
    f("상태", card.state);
    f("포함 수정", card.included);
    f("제외한 수정", card.excluded);
    f("출시 빌드", card.candidate);
    f("릴리스 PR", card.pr);
    f("릴리스 기록", card.record);
  } else {
    f("종류", card.kind);
    f("심각도", card.severity);
    f("상태", card.state);
    f("출시 경로", card.path);
    f("출처", card.source);
    f("생성", card.created);
    if (card.kind === "장애") {
      f("영향", card.impact);
      f("장애 시간", card.duration);
      f("시각순", card.timeline);
      f("사후 보고", card.report);
    }
    f("이슈", card.url);
  }
  return clip(lines.join("\n"));
}

/** 이슈 라벨과 정보로 상태 카드를 만든다. 순수 함수라 시험한다 */
function issueCard(issue, extra = {}) {
  const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const pick = (g) => (labels.find((l) => l.startsWith(`${g}: `)) || "").replace(`${g}: `, "");
  return {
    scope: "issue",
    number: issue.number,
    title: issue.title,
    kind: require("./labels").kindOf(labels) || "버그",
    severity: pick("심각도"),
    state: pick("상태"),
    path: pick("출시") || extra.path,
    source: pick("출처"),
    created: issue.created_at ? String(issue.created_at).replace("T", " ").slice(0, 16) : "",
    url: issue.html_url,
    impact: extra.impact,
    duration: extra.duration,
    timeline: extra.timeline,
  };
}

/** 이슈 댓글에서 스레드 표시를 찾는다. 팩토리 봇이 쓴 것만 본다. 순수 함수라 시험한다 */
function findThread(comments, isBot) {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (!c.user || !isBot(c.user.login)) continue;
    const m = MARKER_RE.exec(c.body || "");
    if (!m) continue;
    try { return { commentId: c.id, ...JSON.parse(m[1]) }; } catch { /* 깨진 표시는 넘긴다 */ }
  }
  return null;
}

function threadMarker(info) {
  return `<!-- factory:thread ${JSON.stringify(info)} -->`;
}

// ---------------- 보내기 ----------------

function request(method, url, body, headers = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { return resolve({ ok: false, status: 0, json: null }); }
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = (u.protocol === "http:" ? http : https).request(
      u,
      { method, headers: { ...(data ? { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(data) } : {}), ...headers }, timeout: 15000 },
      (res) => {
        let buf = "";
        res.on("data", (d) => (buf += d));
        res.on("end", () => {
          let json = null;
          try { json = buf ? JSON.parse(buf) : null; } catch { /* 본문이 JSON 이 아님 */ }
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json });
        });
      }
    );
    req.on("error", () => resolve({ ok: false, status: 0, json: null }));
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, status: 0, json: null }); });
    req.end(data);
  });
}

function withQuery(url, q) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
  return u.toString();
}

/** Discord: 웹훅으로 글을 쓴다. 포럼이면 thread_name 이 새 글, thread_id 가 기존 스레드 */
async function discordPost(webhookUrl, { content, threadName: tn, threadId, username, silent, tags, allowEveryone }) {
  const body = { content, username, allowed_mentions: { parse: allowEveryone ? ["users", "everyone"] : ["users"] } };
  if (tn) body.thread_name = tn;
  if (tn && tags && tags.length) body.applied_tags = tags;
  if (silent) body.flags = DISCORD_SUPPRESS;
  const r = await request("POST", withQuery(webhookUrl, { wait: "true", thread_id: threadId }), body);
  if (!r.ok || !r.json) return null;
  return { messageId: r.json.id, threadId: threadId || r.json.channel_id, channelId: r.json.channel_id };
}

async function discordEdit(webhookUrl, messageId, threadId, content) {
  const base = webhookUrl.replace(/\?.*$/, "");
  const r = await request("PATCH", withQuery(`${base}/messages/${messageId}`, { thread_id: threadId }), { content });
  return r.ok;
}

async function discordLink(webhookUrl, channelId, messageId) {
  const r = await request("GET", webhookUrl.replace(/\?.*$/, ""));
  const guild = r.json && r.json.guild_id;
  return guild ? `https://discord.com/channels/${guild}/${channelId}/${messageId}` : "";
}

async function slack(method, token, body) {
  const r = await request("POST", `https://slack.com/api/${method}`, body, { Authorization: `Bearer ${token}` });
  return r.json && r.json.ok ? r.json : null;
}

// ---------------- GitHub ----------------

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf-8", input, timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")} 실패: ${(r.stderr || "").trim()}`);
  return r.stdout;
}

function repoPath() {
  return `repos/${process.env.GITHUB_REPOSITORY}`;
}

function botCheck(env) {
  const bots = new Set([env.FACTORY_BOT_LOGIN, "github-actions[bot]"].filter(Boolean));
  return (login) => bots.has(login);
}

function issueComments(number) {
  const out = gh(["api", "--paginate", `${repoPath()}/issues/${number}/comments?per_page=100`, "--jq", ".[] | {id, body, user: {login: .user.login}}"]);
  return out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

// ---------------- 이벤트 하나 보내기 ----------------

/**
 * ev: { level, type, summary, situation, bullets, action, link, role, here, channel, thread: "issue:12"|"deploy:40", card, headline }
 * card 가 있으면 스레드의 상태 카드를 그 값으로 고친다(스레드가 없으면 만든다).
 */
async function deliver(ev, opts = {}) {
  const env = opts.env || process.env;
  const dir = opts.dir || env.CLAUDE_PROJECT_DIR || process.cwd();
  const s = settings(opts.config || loadConfig(dir), env);
  const sent = [];
  if (env.GITHUB_STEP_SUMMARY) {
    try { fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${title(ev, s.product)}\n\n${formatFollowUp(ev)}\n`, "utf-8"); } catch { /* 요약은 덤이다 */ }
  }
  if (!s.messenger) return legacy(ev, s, env);
  const secret = (key) => env[s.channels[key]] || "";
  const token = s.messenger === "slack" ? env[s.slackTokenEnv] : "";
  if (s.messenger === "slack" && !token) {
    console.error(`Slack 봇 토큰이 없다(${s.slackTokenEnv})`);
    return sent;
  }
  const p = plan(ev, s);
  let threadLink = "";

  if (p.thread) {
    const target = secret(p.thread.channel);
    if (!target) console.error(`${CHANNELS[p.thread.channel].name} 채널 비밀값이 없다(${s.channels[p.thread.channel]})`);
    else {
      const number = Number(ev.thread.split(":")[1]);
      const isBot = botCheck(env);
      let info = null;
      try { info = findThread(issueComments(number), isBot); } catch (e) { console.error(`스레드 표시를 읽지 못했다: ${e.message}`); }
      const username = ev.agent || "팩토리";
      // 카드 항목: 이슈는 라벨에서(ev.card), 그 밖의 항목(장애의 영향과 시간, 배포의 포함 수정 등)은 표시에 쌓아 둔다
      const extra = { ...((info && info.extra) || {}), ...(ev.cardExtra || {}) };
      const isDeploy = ev.thread.startsWith("deploy:");
      const cardObj = { ...(ev.card || (isDeploy ? { scope: "deploy", kind: "배포", pr: `#${number}` } : { scope: "issue", number, kind: "버그", title: ev.summary })), ...extra };
      const card = formatCard(cardObj);
      if (!info) {
        // 스레드를 만든다. 첫 글이 상태 카드다
        if (s.messenger === "discord") {
          const tags = [cardObj.kind, cardObj.severity, cardObj.releaseKind].map((t) => s.tags[t]).filter(Boolean);
          const r = await discordPost(target, { content: card, threadName: threadName(cardObj), username, tags, silent: true });
          if (r) info = { messenger: "discord", thread: r.threadId, card: r.messageId };
        } else {
          const r = await slack("chat.postMessage", token, { channel: target, text: card, username, unfurl_links: false });
          if (r) info = { messenger: "slack", channel: r.channel, thread: r.ts, card: r.ts };
        }
        if (info) {
          info.extra = extra;
          try {
            gh(["api", "--method", "POST", `${repoPath()}/issues/${number}/comments`, "--input", "-"], JSON.stringify({ body: `알림 스레드를 만들었다.\n${threadMarker(info)}` }));
          } catch (e) { console.error(`스레드 표시를 남기지 못했다: ${e.message}`); }
        }
      } else {
        if (info.messenger === "discord") await discordEdit(target, info.card, info.thread, card);
        else await slack("chat.update", token, { channel: info.channel, ts: info.card, text: card });
        if (ev.cardExtra && Object.keys(ev.cardExtra).length && info.commentId) {
          const { commentId, ...keep } = info;
          try {
            gh(["api", "--method", "PATCH", `${repoPath()}/issues/comments/${commentId}`, "--input", "-"], JSON.stringify({ body: `알림 스레드를 만들었다.\n${threadMarker({ ...keep, extra })}` }));
          } catch (e) { console.error(`스레드 표시를 고치지 못했다: ${e.message}`); }
        }
      }
      if (info) {
        const text = formatFollowUp(ev, p.thread.mention);
        if (info.messenger === "discord") {
          const r = await discordPost(target, { content: text, threadId: info.thread, username, silent: p.thread.silent });
          if (r) {
            sent.push(`${CHANNELS[p.thread.channel].name} 스레드`);
            threadLink = await discordLink(target, r.channelId, r.messageId);
          }
        } else {
          const r = await slack("chat.postMessage", token, { channel: info.channel, thread_ts: info.thread, text, username, unfurl_links: false });
          if (r) {
            sent.push(`${CHANNELS[p.thread.channel].name} 스레드`);
            const l = await slack("chat.getPermalink", token, { channel: info.channel, message_ts: r.ts });
            threadLink = (l && l.permalink) || "";
          }
        }
      }
    }
  }

  const direct = async (key, mention, link) => {
    const target = secret(key);
    if (!target) return console.error(`${CHANNELS[key].name} 채널 비밀값이 없다(${s.channels[key]})`);
    const text = formatAlert(ev, s.product, mention, link);
    const ok = s.messenger === "discord"
      ? await discordPost(target, { content: text, username: ev.agent || "팩토리", allowEveryone: !!ev.here })
      : await slack("chat.postMessage", token, { channel: target, text, username: ev.agent || "팩토리", unfurl_links: false });
    if (ok) sent.push(CHANNELS[key].name);
  };
  if (p.urgent) await direct("urgent", p.urgent.mention, threadLink);
  if (p.channel) await direct(p.channel.key, p.channel.mention, "");
  console.error(sent.length ? `알림: ${sent.join(", ")}` : `알림을 보내지 못했다: ${title(ev, s.product)}`);
  return sent;
}

/** 메신저 설정이 없을 때: 웹훅 하나(긴급은 긴급 웹훅에도)로 제목과 본문을 보낸다 */
async function legacy(ev, s, env) {
  const notify = require("./notify");
  const urls = [env.FACTORY_WEBHOOK_URL, ev.level === "urgent" ? env.FACTORY_URGENT_WEBHOOK_URL : null].filter(Boolean);
  const body = formatAlert(ev, s.product).split("\n").slice(1).join("\n");
  for (const u of urls) await notify.webhook(u, title(ev, s.product), body);
  console.error(urls.length ? "알림을 보냈다(웹훅)" : `알림 설정이 없다(notify.messenger, FACTORY_WEBHOOK_URL). 알릴 것: ${title(ev, s.product)}`);
  return urls.length ? ["webhook"] : [];
}

function argList(argv, name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[i + 1]);
  return out;
}

async function main(argv) {
  const cmd = argv[0];
  const get = (n) => argList(argv, n)[0];
  if (cmd === "check") {
    const s = settings(loadConfig(process.env.CLAUDE_PROJECT_DIR || process.cwd()), process.env);
    if (!s.messenger) {
      console.log("notify.messenger 가 없다. 이전 웹훅 방식으로 보낸다");
      return 0;
    }
    const missing = Object.entries(s.channels).filter(([, e]) => !process.env[e]).map(([k, e]) => `${CHANNELS[k].name}(${e})`);
    if (s.messenger === "slack" && !process.env[s.slackTokenEnv]) missing.unshift(`Slack 봇 토큰(${s.slackTokenEnv})`);
    console.log(missing.length ? `없는 비밀값: ${missing.join(", ")}` : `${s.messenger} 설정이 갖춰졌다`);
    return 0;
  }
  if (cmd === "send") {
    const ev = {
      level: get("--level") || "progress",
      type: get("--type") || "알림",
      summary: get("--summary") || "",
      headline: get("--headline"),
      situation: get("--situation") || "",
      bullets: argList(argv, "--bullet"),
      action: get("--action") || "",
      link: get("--link") || "",
      role: get("--role") || "",
      channel: get("--channel"),
      thread: get("--thread"),
      here: argv.includes("--here"),
      titleOverride: get("--title"),
      cardExtra: get("--card") ? JSON.parse(get("--card")) : undefined,
    };
    await deliver(ev);
    return 0;
  }
  console.error("사용법: messenger.js send --level <urgent|request|progress|report> --type <유형> --summary <내용> [...] | check");
  return 2;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c)).catch((e) => {
    console.error(`messenger.js: ${e.message}`);
    process.exit(0);
  });
}

module.exports = { settings, plan, mentions, title, formatAlert, formatFollowUp, formatCard, threadName, issueCard, findThread, threadMarker, deliver, CHANNELS, ROLES, EMOJI };

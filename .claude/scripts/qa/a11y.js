#!/usr/bin/env node
/**
 * a11y.js — 화면의 접근성 자동 검사(axe-core, WCAG 2 A·AA 규칙)
 *
 *   node .claude/scripts/qa/a11y.js <주소> [<주소> ...] [--json]
 *
 * 주소마다 페이지를 열어 axe-core 를 돌리고 위반을 영향도별로 보인다.
 * 영향도가 critical 이나 serious 인 위반이 있으면 1 로 끝난다(막는 위반). moderate, minor 는 알리기만 한다.
 * 페이지를 열지 못하면 2 로 끝난다.
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { ensurePlaywright } = require("../_shared/ensure-playwright");

const CLAUDE_DIR = path.resolve(__dirname, "../..");
const BLOCKING = ["critical", "serious"];
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

function axeSource() {
  const p = path.join(CLAUDE_DIR, "node_modules", "axe-core", "axe.min.js");
  if (!fs.existsSync(p)) {
    console.log("axe-core 설치 중...");
    execSync("npm install --silent", { cwd: CLAUDE_DIR, stdio: "inherit" });
  }
  return p;
}

/** axe 결과를 줄인다. 순수 함수라 시험한다 */
function summarize(url, violations) {
  const items = violations.map((v) => ({
    id: v.id,
    impact: v.impact || "minor",
    help: v.help,
    nodes: v.nodes.length,
    targets: v.nodes.slice(0, 3).map((n) => [].concat(n.target).join(" ")),
  }));
  return { url, blocking: items.filter((i) => BLOCKING.includes(i.impact)), other: items.filter((i) => !BLOCKING.includes(i.impact)) };
}

async function main(argv) {
  const urls = argv.filter((a) => !a.startsWith("--"));
  const asJson = argv.includes("--json");
  if (!urls.length) {
    console.error("사용법: a11y.js <주소> [<주소> ...] [--json]");
    return 2;
  }
  ensurePlaywright();
  const axePath = axeSource();
  const { chromium } = require(path.join(CLAUDE_DIR, "node_modules", "playwright"));
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const url of urls) {
      const page = await browser.newPage();
      try {
        await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      } catch (e) {
        console.error(`열지 못함: ${url} (${e.message.split("\n")[0]})`);
        return 2;
      }
      await page.addScriptTag({ path: axePath });
      const violations = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags } }).then((r) => r.violations), TAGS);
      results.push(summarize(url, violations));
      await page.close();
    }
  } finally {
    await browser.close();
  }

  if (asJson) console.log(JSON.stringify(results, null, 2));
  else {
    for (const r of results) {
      console.log(`\n${r.url}: 막는 위반 ${r.blocking.length}건, 그 밖 ${r.other.length}건`);
      for (const i of [...r.blocking, ...r.other]) {
        console.log(`- [${i.impact}] ${i.id}: ${i.help} (${i.nodes}곳) ${i.targets.join(", ")}`);
      }
    }
  }
  return results.some((r) => r.blocking.length) ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c)).catch((e) => {
    console.error(`a11y.js: ${e.message}`);
    process.exit(2);
  });
}

module.exports = { summarize, BLOCKING };

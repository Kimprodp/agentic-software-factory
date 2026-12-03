#!/usr/bin/env node
/**
 * render-diagrams.js — 문서의 Mermaid 도식을 이미지로 렌더링해 확인한다
 *
 *   node .claude/scripts/factory/render-diagrams.js <문서 경로> [--out .factory/diagram-check]
 *
 * 문서에서 ```mermaid 블록을 순서대로 추출해 PNG 로 렌더링한다. 렌더링에 실패한 블록(문법 오류)은 오류를 출력한다.
 * 만든 이미지는 에이전트가 Read 로 열어 선 끊김, 겹침, 잘림을 확인한다.
 * 렌더링은 mermaid-cli(npx @mermaid-js/mermaid-cli)를 쓴다. 첫 실행에 브라우저를 내려받는다.
 *
 * 종료 코드: 모든 블록을 렌더링하면 0, 하나라도 실패하면 1.
 *
 * 규칙: 외부 의존성 없음(mermaid-cli 는 npx 로 실행).
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

/** 문서에서 Mermaid 블록과 제목을 추출한다. 순수 함수라 시험한다 */
function extract(markdown) {
  const blocks = [];
  const re = /```mermaid\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(markdown))) {
    const src = m[1];
    const t = /^\s*title:\s*(.+)$/m.exec(src);
    blocks.push({ src, title: t ? t[1].trim() : "" });
  }
  return blocks;
}

/** 파일 이름에 쓸 수 있게 다듬는다 */
function slug(s, i) {
  const base = String(s || "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `${String(i + 1).padStart(2, "0")}${base ? "-" + base : ""}`;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const file = argv.find((a) => !a.startsWith("--"));
  const oi = argv.indexOf("--out");
  const out = oi >= 0 ? argv[oi + 1] : path.join(".factory", "diagram-check");
  if (!file || !fs.existsSync(file)) {
    console.error("사용법: render-diagrams.js <문서 경로> [--out <폴더>]");
    process.exit(2);
  }
  const blocks = extract(fs.readFileSync(file, "utf-8"));
  if (!blocks.length) {
    console.log("Mermaid 도식이 없다");
    process.exit(0);
  }
  const dir = path.join(out, path.basename(file, path.extname(file)));
  fs.mkdirSync(dir, { recursive: true });
  let failed = 0;
  blocks.forEach((b, i) => {
    const name = slug(b.title, i);
    const src = path.join(dir, `${name}.mmd`);
    const png = path.join(dir, `${name}.png`);
    fs.writeFileSync(src, b.src, "utf-8");
    const r = spawnSync("npx", ["-y", "@mermaid-js/mermaid-cli", "-i", src, "-o", png, "-b", "white", "-s", "2"], { encoding: "utf-8", shell: process.platform === "win32", timeout: 180000 });
    if (r.status === 0 && fs.existsSync(png)) {
      console.log(`렌더링: ${png}`);
    } else {
      failed++;
      console.error(`실패: ${name} — ${((r.stderr || r.stdout || (r.error && r.error.message)) || "").trim().split("\n").slice(-3).join(" ")}`);
    }
  });
  console.log(`도식 ${blocks.length}개 중 ${blocks.length - failed}개 렌더링. 이미지를 열어 선 끊김, 겹침, 잘림을 확인한다`);
  process.exit(failed ? 1 : 0);
}

module.exports = { extract, slug };

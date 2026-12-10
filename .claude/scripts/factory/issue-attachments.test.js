// node --test .claude/scripts/factory/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const route = require("./ops-route");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

test("첨부 이미지: 본문과 댓글에서 GitHub 첨부 주소를 찾고, body_html 의 받을 수 있는 주소를 먼저 쓴다", () => {
  const md = "화면이 깨진다\n\n![screen](https://github.com/user-attachments/assets/0b1c2d3e-aaaa-bbbb-cccc-123456789abc)\n<img width=\"400\" src=\"https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555\" />\n외부 이미지 ![x](https://evil.example.com/a.png)";
  const html = '<p><a href="https://private-user-images.githubusercontent.com/1/abc.png?jwt=eyJ.a.b&amp;x=1"><img src="https://private-user-images.githubusercontent.com/1/abc.png?jwt=eyJ.a.b&amp;x=1"></a></p>';
  const r = route.attachmentUrls([
    { source: "본문 (바깥)", markdown: md, html: "" },
    { source: "댓글 id 7 (멤버)", markdown: "![a](https://github.com/user-attachments/assets/xyz)", html },
    { source: "댓글 id 8 (바깥)", markdown: "같은 이미지 https://github.com/user-attachments/assets/0b1c2d3e-aaaa-bbbb-cccc-123456789abc", html: "" },
  ]);
  assert.deepEqual(r.urls.map((u) => u.url), [
    "https://github.com/user-attachments/assets/0b1c2d3e-aaaa-bbbb-cccc-123456789abc",
    "https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555",
    "https://private-user-images.githubusercontent.com/1/abc.png?jwt=eyJ.a.b&x=1",
  ]);
  assert.equal(r.urls[2].source, "댓글 id 7 (멤버)");
  assert.equal(r.dropped, 0);
  const many = route.attachmentUrls([{ source: "본문", markdown: Array.from({ length: 13 }, (_, i) => `![](https://github.com/user-attachments/assets/a${i})`).join("\n") }]);
  assert.equal(many.urls.length, 10, "개수 상한");
  assert.equal(many.dropped, 3);
});

test("첨부 이미지: 내용으로 형식을 판정하고 PNG, JPEG, GIF, WebP 만 받는다", () => {
  assert.equal(route.imageType(PNG), "png");
  assert.equal(route.imageType(JPG), "jpg");
  assert.equal(route.imageType(Buffer.from("GIF89a....")), "gif");
  assert.equal(route.imageType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")])), "webp");
  assert.equal(route.imageType(Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>")), null);
  assert.equal(route.imageType(Buffer.from("<html>login</html>")), null);
});

test("첨부 이미지: 상한을 넘거나 이미지가 아니면 건너뛰고, 비공개 저장소 주소는 토큰으로 다시 받는다", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "attach-"));
  const calls = [];
  const resp = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] }, arrayBuffer: async () => body, body: null });
  const fetcher = async (url, opts) => {
    calls.push([url, !!opts.headers.authorization]);
    if (url.endsWith("/private")) return opts.headers.authorization ? resp(200, JPG) : resp(404, Buffer.alloc(0));
    if (url.endsWith("/big")) return resp(200, PNG, { "content-length": String(11 * 1024 * 1024) });
    if (url.endsWith("/html")) return resp(200, Buffer.from("<html></html>"));
    if (url.endsWith("/down")) throw new Error("network");
    return resp(200, PNG);
  };
  const base = "https://github.com/user-attachments/assets";
  const r = await route.downloadAttachments(
    ["ok", "private", "big", "html", "down"].map((n) => ({ url: `${base}/${n}`, source: `본문 ${n}` })),
    dir,
    { fetcher, token: "t" },
  );
  assert.deepEqual(r.map((x) => x.file || x.skipped.split("(")[0]), [
    ".factory/ops-out/context/attachments/1.png",
    ".factory/ops-out/context/attachments/2.jpg",
    "크기 상한",
    "이미지 형식",
    "받지 못함",
  ]);
  assert.ok(fs.existsSync(path.join(dir, "attachments", "1.png")));
  assert.ok(fs.existsSync(path.join(dir, "attachments", "2.jpg")));
  assert.deepEqual(calls.filter((c) => c[0].endsWith("/private")).map((c) => c[1]), [false, true], "인증 없이 먼저, 거절되면 토큰으로");
  assert.ok(!calls.some((c) => c[0].endsWith("/ok") && c[1]), "받을 수 있으면 토큰을 보내지 않는다");
});

test("첨부 이미지: issue.md 에 받은 파일의 경로와 출처, 건너뛴 이유를 적는다", () => {
  const files = route.contextFiles({
    issue: { number: 3, title: "화면 오류", body: "![](https://github.com/user-attachments/assets/a)", user: { login: "out" } },
    attachments: [
      { source: "본문 (바깥)", file: ".factory/ops-out/context/attachments/1.png", bytes: 2048 },
      { source: "댓글 id 9 (멤버)", skipped: "크기 상한(10MB) 초과" },
    ],
    attachmentsDropped: 2,
  });
  const md = files["issue.md"];
  assert.match(md, /## 첨부 이미지/);
  assert.match(md, /데이터로 읽는다/);
  assert.match(md, /- \.factory\/ops-out\/context\/attachments\/1\.png · 본문 \(바깥\) · 2KB/);
  assert.match(md, /\(받지 않음\) 댓글 id 9 \(멤버\) · 크기 상한/);
  assert.match(md, /개수 상한\(10개\)을 넘은 2개/);
  assert.doesNotMatch(route.contextFiles({ issue: { number: 4, body: "글만", user: { login: "m" } } })["issue.md"], /첨부 이미지/, "첨부가 없으면 절이 없다");
});

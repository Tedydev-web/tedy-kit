import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lintChatComment, lintChatCommentWarnings } from "../lib/draft-prose-lint.mjs";
import { buildClientMeta, hitTestPin, resolvePinTarget, validatePinContainer } from "../lib/figma-comments.mjs";
import { previewPath, renderPinPreviewHtml } from "../lib/figma-pin-preview.mjs";
import { diffSnapshots, HASH_SCHEME } from "../lib/figma-read.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const PLUGIN = resolve(fileURLToPath(new URL("..", import.meta.url)));
const lib = (name) => join(PLUGIN, "lib", `${name}.mjs`);
const FETCH_STUB = `
import { appendFileSync, readFileSync } from "node:fs";
let postedComments = [];
globalThis.fetch = async (url, options = {}) => {
  const method = options.method ?? "GET";
  appendFileSync(process.env.FETCH_LOG, JSON.stringify([method, String(url), options.body ?? null]) + "\\n");
  const routes = JSON.parse(readFileSync(process.env.FETCH_FIXTURE, "utf8"));
  if (method === "GET" && String(url).includes("/comments")) {
    const hit = routes.find(([verb, part]) => verb === method && String(url).includes(part));
    if (hit && hit[3] === "afterPost") return new Response(JSON.stringify({ comments: postedComments }), { status: 200 });
  }
  const hit = routes.find(([verb, part]) => verb === method && String(url).includes(part));
  if (!hit) return new Response(JSON.stringify({ message: "no route" }), { status: 404 });
  if (method === "POST" && String(url).includes("/comments")) {
    const sent = JSON.parse(options.body || "{}");
    const override = hit[3]?.overrideMeta;
    postedComments.push({ id: hit[2].id, message: sent.message, client_meta: override !== undefined ? override : sent.client_meta });
  }
  if (hit[3] === "binary") return new Response(Buffer.from(hit[2], "base64"), { status: 200, headers: { "content-type": "image/png" } });
  if (hit[3]?.status) return new Response(String(hit[2]), { status: hit[3].status, headers: { "content-type": hit[3].contentType ?? "text/html" } });
  return new Response(JSON.stringify(hit[2]), { status: 200 });
};
`;

const SCREEN_TOPUP = {
  id: "1001:2001",
  type: "FRAME",
  name: "Top up sheet (filled)",
  absoluteBoundingBox: { x: -1056, y: 5953, width: 402, height: 874 },
  children: [
    {
      id: "1001:2101",
      type: "INSTANCE",
      name: "Chip/Amount",
      absoluteBoundingBox: { x: -1040, y: 6541, width: 60, height: 32 },
      children: [{ id: "I1001:2101;1001:10", type: "TEXT", name: "Label", characters: "50", absoluteBoundingBox: { x: -1018, y: 6549, width: 17, height: 16 } }],
    },
    {
      id: "1001:2102",
      type: "FRAME",
      name: "Top-up fee row",
      absoluteBoundingBox: { x: -1040, y: 6593, width: 370, height: 20 },
      children: [{ id: "1001:2103", type: "TEXT", name: "Label", characters: "Top-up fee (1%)", absoluteBoundingBox: { x: -1040, y: 6593, width: 297, height: 20 } }],
    },
    {
      id: "1001:2104",
      type: "FRAME",
      name: "Pays what you owe row",
      absoluteBoundingBox: { x: -1040, y: 6623, width: 370, height: 20 },
      children: [{ id: "1001:2105", type: "TEXT", name: "Label", characters: "Pays what you owe", absoluteBoundingBox: { x: -1040, y: 6623, width: 326, height: 20 } }],
    },
  ],
};

const SCREEN_CARD_HOME_INSTANCE = {
  id: "1001:2002",
  type: "INSTANCE",
  name: "Card Home",
  absoluteBoundingBox: { x: -2089, y: 5953, width: 402, height: 1343 },
  children: [
    {
      id: "I1001:2002;1001:3001",
      type: "FRAME",
      name: "Monthly fee unpaid banner",
      absoluteBoundingBox: { x: -2073, y: 6518, width: 370, height: 96 },
      children: [{ id: "I1001:2002;1001:3001;1001:3002", type: "TEXT", name: "Title", characters: "Monthly fee unpaid: $1.00", absoluteBoundingBox: { x: -2017, y: 6536, width: 298, height: 20 } }],
    },
    {
      id: "I1001:2002;1001:3010",
      type: "FRAME",
      name: "Opening fee row",
      absoluteBoundingBox: { x: -2073, y: 6882, width: 370, height: 56 },
      children: [{ id: "I1001:2002;1001:3010;1001:3011", type: "TEXT", name: "Title", characters: "Card opening fee", absoluteBoundingBox: { x: -2006, y: 6882, width: 205, height: 20 } }],
    },
  ],
};

const SECTION_NODE = {
  id: "1001:1000",
  type: "SECTION",
  name: "Cards Section",
  absoluteBoundingBox: { x: -2206, y: -8199, width: 4991, height: 26833 },
  children: [SCREEN_TOPUP, SCREEN_CARD_HOME_INSTANCE],
};

const HIDDEN_FRAME = {
  id: "1001:9999",
  type: "FRAME",
  name: "Old hidden screen",
  visible: false,
  absoluteBoundingBox: { x: 0, y: 0, width: 402, height: 874 },
  children: [],
};

function setupCli() {
  const work = tempDir("tedy-figma-pin-");
  const stub = join(work, "fetch-stub.mjs");
  writeFileSync(stub, FETCH_STUB);
  mkdirSync(join(process.env.HOME, ".config", "figma"), { recursive: true });
  writeFileSync(join(process.env.HOME, ".config", "figma", "token"), "fig-token\n");
  const profileDir = profileWith({ language: { chat: "vi" } });
  mkdirSync(join(profileDir, "projects"), { recursive: true });
  const map = { name: "demo", paths: [work], figma: { file: "F1" }, language: { doc_figma: "vi" } };
  writeFileSync(join(profileDir, "projects", "demo.md"), `\`\`\`json\n${JSON.stringify(map)}\n\`\`\`\n`);
  const env = { ...process.env, TMPDIR: tempDir("tedy-figma-pin-tmp-"), TEDY_PROFILE_DIR: profileDir, TEDY_STATE_DIR: tempDir("tedy-figma-pin-state-"), FETCH_FIXTURE: join(work, "routes.json"), FETCH_LOG: join(work, "calls.jsonl") };
  const run = (script, args, routes) => {
    writeFileSync(env.FETCH_FIXTURE, JSON.stringify(routes));
    writeFileSync(env.FETCH_LOG, "");
    const result = spawnSync(process.execPath, ["--import", stub, lib(script), ...args], { cwd: work, encoding: "utf8", env });
    const calls = readFileSync(env.FETCH_LOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { status: result.status, out: `${result.stdout}${result.stderr}`, posts: calls.filter(([method]) => method === "POST"), gets: calls.filter(([method]) => method === "GET").map(([, url]) => url) };
  };
  return { work, run };
}

test("lintChatComment rejects bare Figma node IDs (colon, hyphenated, and backticked) while keeping URLs and timestamps", () => {
  const withBare = lintChatComment("@lam bỏ giúp e 3 frame nợ (frame này, 1001:2002, 1001:2003) nha.", "figma", "vi");
  assert.ok(withBare.some((msg) => /1001:2002/.test(msg) && /cannot be searched/i.test(msg)), withBare.join("\n"));

  const withBacktick = lintChatComment("@lam xem giúp e `1001:2002` nha.", "figma", "vi");
  assert.ok(withBacktick.some((msg) => /1001:2002/.test(msg)), withBacktick.join("\n"));

  const withHyphenNamed = lintChatComment("@lam sửa giúp e ở frame 1001-2002 nha.", "figma", "vi");
  assert.ok(withHyphenNamed.some((msg) => /1001-2002/.test(msg)), withHyphenNamed.join("\n"));

  const withShortNode = lintChatComment("@lam sửa giúp e ở frame 12:34 nha.", "figma", "vi");
  assert.ok(withShortNode.some((msg) => /12:34/.test(msg)), withShortNode.join("\n"));

  const withUrl = lintChatComment("@lam xem thêm https://www.figma.com/design/abc/UI?node-id=1001-2002 nha.", "figma", "vi");
  assert.deepEqual(withUrl, []);

  const withTime = lintChatComment('@lam dòng "Paid from wallet · 13:55" lúc 13:55 đang sai giờ nha.', "figma", "vi");
  assert.deepEqual(withTime, []);
});

test("lintChatCommentWarnings emits soft warnings for long Figma comments and multi-item numbered lists", () => {
  const longText = `@lam ${"a".repeat(290)}`;
  const longWarnings = lintChatCommentWarnings(longText, "figma");
  assert.ok(longWarnings.some((w) => /280/.test(w)), longWarnings.join("\n"));
  assert.deepEqual(lintChatComment(longText, "figma", "vi"), []);

  const multiText = "@lam nhờ chỉnh 2 chỗ nha:\n1. Đổi phí thành 1.2%.\n2. Thêm dòng phí declined.";
  const multiWarnings = lintChatCommentWarnings(multiText, "figma");
  assert.ok(multiWarnings.some((w) => /numbered|multiple/i.test(w)), multiWarnings.join("\n"));
  assert.deepEqual(lintChatComment(multiText, "figma", "vi"), []);

  assert.deepEqual(lintChatCommentWarnings("@lam thêm giúp e chip unfreeze trước 50/100/200 nha.", "figma"), []);
  assert.deepEqual(lintChatCommentWarnings(longText, "doc"), []);
});

test("validatePinContainer refuses SECTION, CANVAS, DOCUMENT, and hidden frames while allowing FRAME and INSTANCE", () => {
  assert.throws(() => validatePinContainer(SECTION_NODE, "1001:1000"), /SECTION/);
  assert.throws(() => validatePinContainer(HIDDEN_FRAME, "1001:9999"), /hidden/i);
  assert.throws(() => validatePinContainer({ id: "0:1", type: "CANVAS", name: "Page 1", absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 } }, "0:1"), /CANVAS/);
  assert.doesNotThrow(() => validatePinContainer(SCREEN_TOPUP, "1001:2001"));
  assert.doesNotThrow(() => validatePinContainer(SCREEN_CARD_HOME_INSTANCE, "1001:2002"));
});

test("resolvePinTarget grounds --target-text and --target-node inside the frame and refuses wrong frames or missing values", () => {
  const byText = resolvePinTarget(SCREEN_TOPUP, { "target-text": "50" }, "@lam thêm chip unfreeze trước 50 nha.");
  assert.equal(byText.mode, "region");
  assert.equal(byText.target.id, "I1001:2101;1001:10");

  const byNode = resolvePinTarget(SCREEN_TOPUP, { "target-node": "1001:2101" }, "@lam thêm chip unfreeze trước 50 nha.");
  assert.equal(byNode.mode, "region");
  assert.equal(byNode.target.id, "1001:2101");

  assert.throws(() => resolvePinTarget(SCREEN_TOPUP, { "target-node": true }, "@lam x"), /--target-node requires/);
  assert.throws(() => resolvePinTarget(SCREEN_TOPUP, { "target-text": true }, "@lam x"), /--target-text requires/);
  assert.throws(
    () => resolvePinTarget(SCREEN_TOPUP, { "target-text": "Monthly fee unpaid: $1.00" }, "@lam bỏ banner này nha."),
    /not found inside.*1001:2001/i,
  );
  assert.throws(
    () => resolvePinTarget(SCREEN_TOPUP, {}, "@lam thêm chip unfreeze nha."),
    /--target-node.*--target-text.*--whole-frame/i,
  );

  const whole = resolvePinTarget(SCREEN_CARD_HOME_INSTANCE, { "whole-frame": true }, "@lam bỏ frame này nha.");
  assert.equal(whole.mode, "whole-frame");
});

test("buildClientMeta produces accurate FrameOffsetRegion, --point hit-testable offset, and safe clamping on edge cases", () => {
  const resolved = resolvePinTarget(SCREEN_TOPUP, { "target-node": "1001:2101" }, "@lam thêm chip unfreeze nha.");
  const meta = buildClientMeta(SCREEN_TOPUP, resolved);
  assert.equal(meta.node_id, "1001:2001");
  assert.equal(meta.comment_pin_corner, "bottom-right");
  assert.ok(meta.region_width >= 60 && meta.region_height >= 32, JSON.stringify(meta));
  assert.ok(meta.node_offset.y < 635, `expected pin near chip row (<635), got ${meta.node_offset.y}`);

  const hits = hitTestPin(SCREEN_TOPUP, meta);
  assert.ok(hits.some((h) => h.id === "1001:2101" || h.text === "50"), JSON.stringify(hits));
  assert.ok(!hits.some((h) => h.text === "Top-up fee (1%)"), JSON.stringify(hits));

  const pointResolved = resolvePinTarget(SCREEN_TOPUP, { "target-node": "1001:2101", point: true }, "@lam thêm chip nha.");
  const pointMeta = buildClientMeta(SCREEN_TOPUP, pointResolved);
  const pointHits = hitTestPin(SCREEN_TOPUP, pointMeta);
  assert.ok(pointHits.some((h) => h.id === "1001:2101"), `expected --point to hit target, got ${JSON.stringify(pointHits)}`);

  const overflowFrame = {
    id: "1001:5000",
    type: "FRAME",
    name: "Carousel",
    absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 400 },
    children: [{ id: "1001:5001", type: "FRAME", name: "Clipped", absoluteBoundingBox: { x: -50, y: 20, width: 100, height: 40 } }],
  };
  const overflowMeta = buildClientMeta(overflowFrame, { mode: "region", target: overflowFrame.children[0] });
  assert.equal(overflowMeta.node_offset.x - overflowMeta.region_width, 0);
  assert.equal(overflowMeta.region_width, 54);

  const tinyFrame = { id: "1001:6000", type: "COMPONENT", name: "Icon", absoluteBoundingBox: { x: 0, y: 0, width: 12, height: 12 }, children: [] };
  const tinyMeta = buildClientMeta(tinyFrame, { mode: "whole-frame", target: tinyFrame });
  assert.ok(tinyMeta.node_offset.x <= 12 && tinyMeta.node_offset.y <= 12, JSON.stringify(tinyMeta));
});

test("buildClientMeta places --whole-frame pin near top header instead of 75% bottom rows", () => {
  const resolved = resolvePinTarget(SCREEN_CARD_HOME_INSTANCE, { "whole-frame": true }, "@lam bỏ frame này nha.");
  const meta = buildClientMeta(SCREEN_CARD_HOME_INSTANCE, resolved);
  assert.equal(meta.node_id, "1001:2002");
  assert.ok(meta.node_offset.y <= 80, `expected header pin y<=80, got ${meta.node_offset.y}`);
  const hits = hitTestPin(SCREEN_CARD_HOME_INSTANCE, meta);
  assert.ok(!hits.some((h) => h.text === "Card opening fee"), JSON.stringify(hits));
});

test("previewPath sanitizes traversal segments in file and node, and HASH_SCHEME bumped to 3 refuses scheme-2 diffs", () => {
  const safe = previewPath("a/../../../etc/passwd", "1001:2001");
  assert.ok(!safe.includes(".."), safe);
  assert.equal(HASH_SCHEME, 3);
  const frames = { a: { name: "Home", page: "P", type: "FRAME", hash: "abc" } };
  assert.throws(
    () => diffSnapshots({ file: "F", version: "1", hash: 2, frames }, { file: "F", version: "2", hash: 3, frames }),
    /older frame hash/,
  );
});

test("renderPinPreviewHtml produces a self-contained SVG wireframe with target box and Spatial Receipt", () => {
  const resolved = resolvePinTarget(SCREEN_TOPUP, { "target-node": "1001:2101" }, "@lam thêm chip unfreeze nha.");
  const meta = buildClientMeta(SCREEN_TOPUP, resolved);
  const hits = hitTestPin(SCREEN_TOPUP, meta);
  const html = renderPinPreviewHtml(SCREEN_TOPUP, meta, { hits, body: "@lam thêm chip unfreeze nha." });
  assert.match(html, /<svg\b/);
  assert.match(html, /1001:2001/);
  assert.match(html, /Chip\/Amount/);
  assert.match(html, /Top-up fee \(1%\)/);
  assert.match(html, /pin-region|pin-dot/);
});

test("CLI end-to-end: preview writes local wireframe HTML with 0 image calls, post sends FrameOffsetRegion and verifies client_meta", () => {
  const { work, run } = setupCli();
  const body = '@lam thêm giúp e chip "{unlock amount} · unfreeze" trước 50/100/200 nha.\n';
  writeFileSync(join(work, "c.txt"), body);
  const previewOut = join(work, "preview.html");

  const routes = [
    ["GET", "/files/F1?depth=1", { lastModified: "t1" }],
    ["GET", "/files/F1/nodes?ids=1001%3A2001", { lastModified: "t1", nodes: { "1001:2001": { document: SCREEN_TOPUP } } }],
    ["GET", "/files/F1/comments", {}, "afterPost"],
    ["POST", "/files/F1/comments", { id: "c42" }],
  ];

  const lintRes = run("draft-lint", ["figma-comment", "c.txt", "--file", "F1", "--node", "1001:2001", "--target-text=50"], routes);
  assert.equal(lintRes.status, 0, lintRes.out);
  assert.match(lintRes.out, /clean: figma-comment/);

  const prevRes = run("figma-comments", ["preview", "1001:2001", "--body-file", "c.txt", "--file", "F1", "--target-node", "1001:2101", "--out", previewOut], routes);
  assert.equal(prevRes.status, 0, prevRes.out);
  assert.ok(existsSync(previewOut), prevRes.out);
  assert.equal(prevRes.gets.filter((u) => u.includes("/images/")).length, 0, "wireframe preview must cost 0 /images calls");
  assert.match(prevRes.out, /Spatial Receipt|Chip\/Amount/i);
  assert.match(readFileSync(previewOut, "utf8"), /<svg\b/);

  const postRes = run("figma-comments", ["post", "1001:2001", "--body-file", "c.txt", "--file", "F1", "--target-node", "1001:2101"], routes);
  assert.equal(postRes.status, 0, postRes.out);
  assert.equal(postRes.posts.length, 1);
  const postedPayload = JSON.parse(postRes.posts[0][2]);
  assert.equal(postedPayload.client_meta.node_id, "1001:2001");
  assert.equal(postedPayload.client_meta.region_width, 68);
  assert.equal(postedPayload.client_meta.region_height, 40);
  assert.match(postRes.out, /pin verified:.*1001:2001/i);
});

test("CLI end-to-end: draft-lint refuses SECTION (including under --pinned-at at 0 extra API calls), refuses wrong --target-text, and emits soft warnings once", () => {
  const { work, run } = setupCli();
  const ledger = join(work, "ledger.md");
  writeFileSync(ledger, "# ledger\n");
  const longMulti = `@lam bảng này có mấy chỗ cần chỉnh giúp e nha:\n1. ${"a".repeat(150)}\n2. ${"b".repeat(150)}\n`;
  writeFileSync(join(work, "long.txt"), longMulti);

  const sectionRoutes = [
    ["GET", "/files/F1?depth=1", { lastModified: "t1" }],
    ["GET", "/files/F1/nodes?ids=1001%3A1000", { lastModified: "t1", nodes: { "1001:1000": { document: SECTION_NODE } } }],
  ];
  const pinRes = run("draft-lint", ["pin-sources", ledger, "--file", "F1", "--node", "1001:1000"], sectionRoutes);
  assert.equal(pinRes.status, 0, pinRes.out);
  writeFileSync(join(work, "long.txt"), longMulti);

  const badSectionPinned = run("draft-lint", ["figma-comment", "long.txt", "--file", "F1", "--node", "1001:1000", "--pinned-at", ledger], sectionRoutes);
  assert.equal(badSectionPinned.status, 1);
  assert.match(badSectionPinned.out, /SECTION/);
  assert.equal(badSectionPinned.gets.length, 0, "container validation under --pinned-at must use read-pin meta at 0 API calls");

  const topupRoutes = [
    ["GET", "/files/F1?depth=1", { lastModified: "t1" }],
    ["GET", "/files/F1/nodes?ids=1001%3A2001", { lastModified: "t1", nodes: { "1001:2001": { document: SCREEN_TOPUP } } }],
  ];
  const wrongTarget = run("draft-lint", ["figma-comment", "long.txt", "--file", "F1", "--node", "1001:2001", "--target-text=Monthly fee unpaid: $1.00"], topupRoutes);
  assert.equal(wrongTarget.status, 1);
  assert.match(wrongTarget.out, /not found inside.*1001:2001/i);

  const softWarn = run("draft-lint", ["figma-comment", "long.txt", "--file", "F1", "--node", "1001:2001", "--target-text", "50"], topupRoutes);
  assert.equal(softWarn.status, 0, softWarn.out);
  assert.equal((softWarn.out.match(/warning: Figma comment is \d+ characters/g) ?? []).length, 1, softWarn.out);
  assert.equal((softWarn.out.match(/warning: Figma comment lists multiple numbered items/g) ?? []).length, 1, softWarn.out);
});

test("CLI end-to-end: preview --screenshot refuses HTTP 500 without caching, caches valid PNG, and verify rejects null or unanchored client_meta", () => {
  const { work, run } = setupCli();
  const body = "@lam thêm chip unfreeze trước 50 nha.\n";
  writeFileSync(join(work, "s.txt"), body);
  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const shotOut = join(work, "shot.html");

  const failShotRoutes = [
    ["GET", "/files/F1/nodes?ids=1001%3A2001", { lastModified: "t1", nodes: { "1001:2001": { document: SCREEN_TOPUP } } }],
    ["GET", "/images/F1?ids=1001%3A2001", { images: { "1001:2001": "https://cdn.example/fail.png" } }],
    ["GET", "https://cdn.example/fail.png", "<html>502 Bad Gateway</html>", { status: 502, contentType: "text/html" }],
  ];
  const failedShot = run("figma-comments", ["preview", "1001:2001", "--body-file", "s.txt", "--file", "F1", "--target-node", "1001:2101", "--screenshot", "--out", shotOut], failShotRoutes);
  assert.equal(failedShot.status, 1);
  assert.match(failedShot.out, /HTTP 502/);

  const okRoutes = [
    ["GET", "/files/F1?depth=1", { lastModified: "t1" }],
    ["GET", "/files/F1/nodes?ids=1001%3A2001", { lastModified: "t1", nodes: { "1001:2001": { document: SCREEN_TOPUP } } }],
    ["GET", "/images/F1?ids=1001%3A2001", { images: { "1001:2001": "https://cdn.example/shot.png" } }],
    ["GET", "https://cdn.example/shot.png", pngBase64, "binary"],
    ["GET", "/files/F1/comments", {}, "afterPost"],
    ["POST", "/files/F1/comments", { id: "c99" }, { overrideMeta: { x: 10, y: 10 } }],
  ];

  const first = run("figma-comments", ["preview", "1001:2001", "--body-file", "s.txt", "--file", "F1", "--target-node", "1001:2101", "--screenshot", "--out", shotOut], okRoutes);
  assert.equal(first.status, 0, first.out);
  assert.match(readFileSync(shotOut, "utf8"), /data:image\/png;base64,/);

  const second = run("figma-comments", ["preview", "1001:2001", "--body-file", "s.txt", "--file", "F1", "--target-node", "1001:2101", "--screenshot", "--out", shotOut], okRoutes);
  assert.equal(second.status, 0, second.out);
  assert.equal(second.gets.filter((u) => u.includes("/images/")).length, 0, "second --screenshot run must hit subtreeHash cache");

  const lintOk = run("draft-lint", ["figma-comment", "s.txt", "--file", "F1", "--node", "1001:2001", "--target-node", "1001:2101"], okRoutes);
  assert.equal(lintOk.status, 0, lintOk.out);

  const unanchored = run("figma-comments", ["post", "1001:2001", "--body-file", "s.txt", "--file", "F1", "--target-node", "1001:2101"], okRoutes);
  assert.equal(unanchored.status, 1);
  assert.match(unanchored.out, /pinned on node <none> instead of expected 1001:2001/);
});

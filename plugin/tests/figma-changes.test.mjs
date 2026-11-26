import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baselinePath, changes, frameVerdict, pinnedFrames } from "../lib/figma-changes.mjs";
import { canonicalJson, figmaPin, recheckFigma } from "../lib/figma-comments.mjs";
import { subtreeHash } from "../lib/figma-read.mjs";
import { STATE_DIR } from "../lib/state-dir.mjs";
import { world } from "./fake-services-for-tests.mjs";

const box = (x, y) => ({ x, y, width: 100, height: 40 });
const frame = (id, name, x, children = []) => ({ id, name, type: "FRAME", absoluteBoundingBox: box(x, 0), children });
const label = (id, characters) => ({ id, name: "Label", type: "TEXT", characters, absoluteBoundingBox: box(0, 0) });
const entry = (document) => ({ document, components: {}, styles: {} });
const sha = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");
const DRAFTS = join(STATE_DIR, "drafts");

function stub(file, documents, { version = "900", limitAfter = Infinity } = {}) {
  const calls = [];
  return {
    file,
    calls,
    request: async (path) => {
      calls.push(path);
      if (calls.length > limitAfter) throw new Error("Figma answered HTTP 429 to /files/F/nodes (Retry-After 30 s); it is rate limited, so nothing more was sent: wait, then run the same command again");
      const ids = decodeURIComponent(path.split("ids=")[1]).split(",");
      return { lastModified: "2026-11-26T00:00:00Z", version, nodes: Object.fromEntries(ids.map((id) => [id, documents[id] ? entry(documents[id]) : null])) };
    },
  };
}

function record(name, at, pins, kind = "sources") {
  mkdirSync(DRAFTS, { recursive: true });
  writeFileSync(join(DRAFTS, `${name}.${kind}.json`), JSON.stringify({ file: `/work/plans/drafts/${name}.md`, at, sources: pins }));
}

const pinOf = (file, documents, extra = {}) => ({ kind: "figma", file, lastModified: "2026-11-01T00:00:00Z", whole: false, nodes: Object.fromEntries(Object.entries(documents).map(([id, document]) => [id, sha(entry(document))])), ...extra });

async function said(figma, node, options = {}) {
  const lines = [];
  const code = await changes(figma, node, { ...options, say: (line) => lines.push(line) });
  return { code, lines };
}

test("pinnedFrames keeps the latest pin of each frame of the file and every draft that cited it", () => {
  rmSync(DRAFTS, { recursive: true, force: true });
  const old = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const edited = frame("1:2", "Card", 0, [label("1:3", "Pay now")]);
  record("pm-a", "2026-11-01T00:00:00.000Z", [pinOf("F1", { "1:2": old }), pinOf("F2", { "9:9": old }), { kind: "git", repo: "r", ref: "main", sha: "a" }]);
  record("review-b", "2026-11-10T00:00:00.000Z", [pinOf("F1", { "1:2": edited }, { version: "77", shapes: { "1:2": subtreeHash(edited) } }), { kind: "figma", file: "F1", nodes: { "5:5": null }, held: true }]);
  writeFileSync(join(DRAFTS, "broken.sources.json"), "{");
  const { frames, unreadable } = pinnedFrames("F1");
  assert.deepEqual([...frames.keys()], ["1:2"]);
  assert.equal(unreadable, 1);
  const drafts = frames.get("1:2");
  assert.deepEqual([...drafts.keys()].sort(), ["/work/plans/drafts/pm-a.md", "/work/plans/drafts/review-b.md"]);
  assert.deepEqual(drafts.get("/work/plans/drafts/pm-a.md"), { at: "2026-11-01T00:00:00.000Z", hash: sha(entry(old)), shape: undefined, version: undefined });
  assert.deepEqual(drafts.get("/work/plans/drafts/review-b.md"), { at: "2026-11-10T00:00:00.000Z", hash: sha(entry(edited)), shape: subtreeHash(edited), version: "77" });
  record("pm-a", "2026-11-12T00:00:00.000Z", [pinOf("F1", { "1:2": edited })], "read-pins");
  assert.equal(pinnedFrames("F1").frames.get("1:2").get("/work/plans/drafts/pm-a.md").hash, sha(entry(edited)));
  writeFileSync(join(DRAFTS, "other_pm-a.sources.json"), JSON.stringify({ file: "/other/plans/drafts/pm-a.md", at: "2026-11-02T00:00:00.000Z", sources: [pinOf("F1", { "1:2": old })] }));
  assert.equal(pinnedFrames("F1").frames.get("1:2").get("/other/plans/drafts/pm-a.md").hash, sha(entry(old)));
});

test("a draft that pinned a frame before an edit stays flagged after a later draft pins the edited frame", async () => {
  rmSync(DRAFTS, { recursive: true, force: true });
  rmSync(join(STATE_DIR, "figma"), { recursive: true, force: true });
  const card = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const edited = frame("1:2", "Card", 0, [label("1:3", "Pay now")]);
  record("task-old", "2026-11-01T00:00:00.000Z", [pinOf("F1", { "1:2": card }, { version: "70", shapes: { "1:2": subtreeHash(card) } })]);
  record("pm-new", "2026-11-20T00:00:00.000Z", [pinOf("F1", { "1:2": edited }, { version: "90", shapes: { "1:2": subtreeHash(edited) } })]);
  const result = await said(stub("F1", { "1:1": frame("1:1", "Epic", 0, [edited]), "1:2": edited }), "1:1");
  assert.equal(result.lines[0], '1:1 "Epic": 1 of 1 pinned frames checked: 1 changed');
  assert.equal(result.lines[1], "changed  1:2 Card · stale for task-old.md (pinned 2026-11-01) · 1 later draft pinned it as it is now · as pinned: figma-read.mjs props 1:2 --version 70");
});

test("frameVerdict tells an edit inside the frame from a change around it, and says when an old pin cannot tell", () => {
  const pinned = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const pin = { hash: sha(entry(pinned)), shape: subtreeHash(pinned) };
  assert.equal(frameVerdict(pin, entry(pinned)), "same");
  assert.equal(frameVerdict(pin, null), "gone");
  assert.equal(frameVerdict(pin, entry(frame("1:2", "Card renamed", 500, [{ ...label("1:3", "Pay"), absoluteBoundingBox: box(500, 0) }]))), "touched");
  assert.equal(frameVerdict(pin, entry(frame("1:2", "Card", 0, [label("1:3", "Pay now")]))), "changed");
  const drift = { ...label("1:3", "Pay"), absoluteBoundingBox: { x: 0.000244140625, y: 0, width: 100.0003662109375, height: 40 }, absoluteRenderBounds: { x: 0.3, y: 0.1, width: 99.2, height: 39.7 } };
  assert.equal(frameVerdict(pin, entry(frame("1:2", "Card", 0, [drift]))), "touched");
  assert.equal(frameVerdict(pin, entry(frame("1:2", "Card", 0, [{ ...label("1:3", "Pay"), absoluteBoundingBox: { x: 4, y: 0, width: 100, height: 40 } }]))), "changed");
  assert.equal(frameVerdict({ hash: pin.hash }, entry(frame("1:2", "Card", 500, [label("1:3", "Pay")]))), "differs");
});

test("changes checks the pinned frames under one node, names the drafts that cited them, and keeps the frame list until it is accepted", async () => {
  rmSync(DRAFTS, { recursive: true, force: true });
  rmSync(join(STATE_DIR, "figma"), { recursive: true, force: true });
  const card = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const list = frame("1:4", "List", 200, [label("1:5", "Items")]);
  const elsewhere = frame("8:1", "Elsewhere", 0);
  record("pm-a", "2026-11-05T00:00:00.000Z", [pinOf("F1", { "1:2": card, "1:4": list, "8:1": elsewhere }, { version: "77", shapes: { "1:2": subtreeHash(card), "1:4": subtreeHash(list) } })]);
  record("pm-old", "2026-10-28T00:00:00.000Z", [pinOf("F1", { "1:7": frame("1:7", "Legacy", 600) })]);
  const edited = frame("1:2", "Card", 0, [label("1:3", "Pay now")]);
  const legacy = frame("1:7", "Legacy", 700);
  const root = (children) => frame("1:1", "Epic", 0, children);
  const first = await said(stub("F1", { "1:1": root([edited, list, legacy]), "1:2": edited, "1:4": list, "1:7": legacy }), "1:1");
  assert.equal(first.code, 0);
  assert.equal(first.lines[0], '1:1 "Epic": 3 of 3 pinned frames checked: 1 changed, 1 differs, 1 same');
  assert.equal(first.lines[1], "changed  1:2 Card · stale for pm-a.md (pinned 2026-11-05) · as pinned: figma-read.mjs props 1:2 --version 77");
  assert.equal(first.lines[2], "differs  pm-old.md (pinned 2026-10-28, before pins kept a version, so an edit cannot be told from a move): 1:7");
  assert.match(first.lines[3], /^frames under it: no list was kept before; 3 recorded now/);
  const added = frame("1:6", "Empty state", 400);
  const grown = { "1:1": root([edited, list, legacy, added]), "1:2": edited, "1:4": list, "1:7": legacy };
  const second = await said(stub("F1", grown), "1:1");
  assert.match(second.lines.at(-2), /^frames under it since \d{4}-\d\d-\d\d: 1 added, removed, renamed or changed \(the list was kept at version 900\)$/);
  assert.equal(second.lines.at(-1), "added    1:6 Epic / Empty state");
  const third = await said(stub("F1", grown), "1:1", { accept: true });
  assert.equal(third.lines.at(-2), "added    1:6 Epic / Empty state");
  assert.equal(third.lines.at(-1), "the kept list now holds today's frames");
  const fourth = await said(stub("F1", grown), "1:1");
  assert.match(fourth.lines.at(-1), /^frames under it since \d{4}-\d\d-\d\d: no added, removed, renamed or changed$/);
  assert.match(baselinePath("F1", "1:1"), /figma\/F1\/1-1\.frames\.json$/);
});

test("a long list of stale drafts is cut with a count, and many old drafts collapse to one line that says how to see them", async () => {
  rmSync(DRAFTS, { recursive: true, force: true });
  rmSync(join(STATE_DIR, "figma"), { recursive: true, force: true });
  const card = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const edited = frame("1:2", "Card", 0, [label("1:3", "Pay now")]);
  const legacy = frame("1:7", "Legacy", 600);
  for (let index = 1; index <= 8; index += 1) record(`task-${index}`, `2026-11-0${index}T00:00:00.000Z`, [pinOf("F1", { "1:2": card }, { version: `7${index}`, shapes: { "1:2": subtreeHash(card) } })]);
  for (let index = 10; index <= 30; index += 1) record(`old-${index}`, `2026-10-${index}T00:00:00.000Z`, [pinOf("F1", { "1:7": legacy })]);
  const moved = frame("1:7", "Legacy", 700);
  const result = await said(stub("F1", { "1:1": frame("1:1", "Epic", 0, [edited, moved]), "1:2": edited, "1:7": moved }), "1:1");
  assert.equal(result.lines[0], '1:1 "Epic": 2 of 2 pinned frames checked: 1 changed, 1 differs');
  assert.match(result.lines[1], /^changed  1:2 Card · stale for task-1\.md \(pinned 2026-11-01\), .*task-6\.md \(pinned 2026-11-06\) and 2 more · as pinned: figma-read\.mjs props 1:2 --version 71$/);
  assert.equal(result.lines[2], "differs  1:7: pinned by 21 drafts before pins kept a version, so an edit cannot be told from a move; pass a smaller node to see them draft by draft");
});

test("changes says how many pinned frames a rate limit left unchecked and still ends cleanly", async () => {
  rmSync(DRAFTS, { recursive: true, force: true });
  rmSync(join(STATE_DIR, "figma"), { recursive: true, force: true });
  const card = frame("1:2", "Card", 0);
  record("pm-a", "2026-11-05T00:00:00.000Z", [pinOf("F1", { "1:2": card })]);
  const result = await said(stub("F1", { "1:1": frame("1:1", "Epic", 0, [card]), "1:2": card }, { limitAfter: 1 }), "1:1");
  assert.equal(result.code, 0);
  assert.equal(result.lines[0], '1:1 "Epic": 0 of 1 pinned frames checked');
  assert.match(result.lines[1], /^not checked: 1 pinned frames, because Figma rate limited the read; say so in your report/);
});

test("a node that is not in the file fails by name", async () => {
  await assert.rejects(changes(stub("F1", {}), "7:7", { say: () => {} }), /node 7:7 not found in F1/);
});

test("a new pin keeps the file version and a hash that ignores name and position, and still rechecks clean", async () => {
  const card = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const pin = await figmaPin(stub("F1", { "1:2": card }, { version: "123" }), ["1:2"]);
  assert.equal(pin.version, "123");
  assert.deepEqual(pin.shapes, { "1:2": subtreeHash(card) });
  assert.equal(pin.nodes["1:2"], sha(entry(card)));
  const verdict = await recheckFigma(stub("F1", { "1:2": card }, { version: "124" }), pin);
  assert.equal(verdict.refusal, undefined);
});

test("figma-read.mjs changes runs from the command line against the mapped file", async () => {
  const card = frame("1:2", "Card", 0, [label("1:3", "Pay")]);
  const w = world({ map: { name: "w", figma: { file: "F1" } }, web: { figmaNodes: { "1:1": entry(frame("1:1", "Epic", 0, [card])) } } });
  const first = await w.run("figma-read", ["changes", "1-1"]);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /^1:1 "Epic": no pinned frame under it\nframes under it: no list was kept before; 1 recorded now/);
  assert.deepEqual(w.reads(), ["/v1/files/F1/nodes?ids=1%3A1"]);
  assert.equal((await w.run("figma-read", ["changes"])).code, 2);
});

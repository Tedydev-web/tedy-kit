import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { compactFrames, diffSnapshots, imagePath, morePages, propsLines, styleLines, subtreeHash, versionsSince } from "../lib/figma-read.mjs";
import { world } from "./fake-services-for-tests.mjs";

const box = (x, y) => ({ x, y, width: 375, height: 812 });
const solid = (r, g, b, extra = {}) => ({ type: "SOLID", color: { r, g, b, a: 1 }, ...extra });
const type = (fontWeight, fontSize, lineHeightPx, letterSpacing = 0) => ({ fontFamily: "Inter", fontWeight, fontSize, lineHeightPx, letterSpacing });
const STYLES = { "S:1": { name: "Surface/Primary", styleType: "FILL" }, "S:2": { name: "Body/16", styleType: "TEXT" }, "S:3": { name: "Border/Subtle", styleType: "FILL" } };
const CARD = {
  id: "1:2",
  name: "Card",
  type: "FRAME",
  fills: [solid(1, 1, 1)],
  strokes: [solid(0, 0, 0)],
  strokeWeight: 1,
  styles: { fills: "S:1", stroke: "S:3" },
  boundVariables: { fills: [{ type: "VARIABLE_ALIAS", id: "VariableID:1" }] },
  cornerRadius: 12,
  rectangleCornerRadii: [12, 12, 0, 0],
  layoutMode: "VERTICAL",
  itemSpacing: 8,
  paddingTop: 16,
  paddingRight: 12,
  paddingBottom: 16,
  paddingLeft: 12,
  opacity: 0.5,
  devStatus: { type: "READY_FOR_DEV" },
  effects: [
    { type: "DROP_SHADOW", visible: true, color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 2 },
    { type: "LAYER_BLUR", visible: true, radius: 4 },
    { type: "GLASS", visible: true },
    { type: "INNER_SHADOW", visible: false, color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 1 }, radius: 1 },
  ],
  children: [
    { id: "1:3", name: "Title", type: "TEXT", characters: "Pay  now", fills: [solid(0.2, 0.4, 0.6)], strokes: [], styles: { text: "S:2" }, style: type(600, 16, 24), characterStyleOverrides: [] },
    { id: "1:4", name: "Note", type: "TEXT", characters: "Fee", fills: [], strokes: [], style: type(400, 12, 16.5, 0.24), characterStyleOverrides: [0, 1, 1] },
    { id: "1:5", name: "Row", type: "FRAME", fills: [], strokes: [], cornerRadius: 4, layoutMode: "HORIZONTAL", itemSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, children: [] },
    { id: "1:6", name: "Plain", type: "GROUP", fills: [], strokes: [], children: [] },
    { id: "1:7", name: "Ghost", type: "FRAME", visible: false, fills: [solid(1, 0, 0)], strokes: [], children: [{ id: "1:8", name: "Inside", type: "TEXT", characters: "Hidden", fills: [solid(1, 0, 0)], strokes: [], style: type(400, 12, 16) }] },
  ],
};

test("propsLines prints colour, named style, variable mark, type, effects, radius, layout, opacity and dev status of each visible layer", () => {
  assert.deepEqual(propsLines(CARD, STYLES), [
    'frame Card (1:2) | fill #ffffff style "Surface/Primary" var | stroke #000000 1px style "Border/Subtle" | effect drop_shadow #000000 25% 0,4 blur 8 spread 2 + layer_blur 4 + glass | radius 12,12,0,0 | layout vertical gap 8 pad 16,12,16,12 | opacity 50% | ready_for_dev',
    '  "Pay now" | fill #336699 | font Inter 600 16px/24px style "Body/16"',
    '  "Fee" | font Inter 400 12px/16.5px letter-spacing 0.24px mixed',
    "  frame Row (1:5) | radius 4 | layout horizontal",
  ]);
  assert.deepEqual(propsLines({ ...CARD, children: [] }), propsLines({ ...CARD, children: [] }, {}));
  assert.doesNotMatch(propsLines({ ...CARD, children: [] }).join("\n"), /style "|undefined/);
});

test("styleLines and propsLines leave out a hidden layer and everything under it", () => {
  assert.deepEqual(styleLines(CARD), ["frame Card (1:2) fill #ffffff stroke #000000 1px", '  "Pay now" fill #336699']);
  assert.deepEqual(styleLines({ ...CARD, visible: false }), []);
  assert.deepEqual(propsLines({ ...CARD, visible: false }, STYLES), []);
});

test("a pinned render gets its own file name, and the current one keeps the old name", () => {
  assert.equal(imagePath("F1", "1:2"), "/tmp/figma-F1-1-2.png");
  assert.equal(imagePath("F1", "1:2", "2283/x"), "/tmp/figma-F1-1-2-v2283x.png");
});

test("text, style, props and image read the node at --version, and a --version without an id is refused before any request", async () => {
  const w = world({ map: { name: "w", figma: { file: "F1" } }, web: { figmaNodes: { "1:2": { document: CARD, styles: STYLES } } } });
  const props = await w.run("figma-read", ["props", "1-2", "--version", "77"]);
  assert.equal(props.code, 0, props.out);
  assert.match(props.out, /^frame Card \(1:2\) \| fill #ffffff style "Surface\/Primary" var/);
  for (const command of ["text", "style"]) assert.equal((await w.run("figma-read", [command, "1-2", "--version", "77"])).code, 0, command);
  await w.run("figma-read", ["image", "1-2", "--version", "77"]);
  assert.deepEqual(w.reads(), [...Array(3).fill("/v1/files/F1/nodes?ids=1%3A2&version=77"), "/v1/images/F1?ids=1%3A2&format=png&scale=1&version=77"]);
  assert.equal((await w.run("figma-read", ["props", "1-2"])).code, 0);
  assert.equal(w.reads().at(-1), "/v1/files/F1/nodes?ids=1%3A2");
  const before = w.reads().length;
  for (const args of [["props", "1-2", "--version"], ["text", "1-2", "--version", "--file", "F1"]]) {
    const refused = await w.run("figma-read", args);
    assert.equal(refused.code, 1, args.join(" "));
    assert.match(refused.out, /--version needs a version id/);
  }
  assert.equal(w.reads().length, before);
});

test("styleLines prints the visible fills and strokes of each layer and skips layers that have none", () => {
  const solid = (r, g, b, extra = {}) => ({ type: "SOLID", color: { r, g, b, a: 1 }, ...extra });
  const button = {
    id: "1:2",
    name: "Button",
    type: "FRAME",
    fills: [solid(1, 1, 1)],
    strokes: [solid(0, 0, 0, { opacity: 0.5 })],
    strokeWeight: 1.5,
    children: [
      { id: "1:3", name: "Label", type: "TEXT", characters: "Sign  in", fills: [solid(0.2, 0.4, 0.6)], strokes: [], strokeWeight: 1 },
      { id: "1:4", name: "Spacer", type: "GROUP", fills: [solid(1, 0, 0, { visible: false })], strokes: [], strokeWeight: 1, children: [] },
      {
        id: "1:5",
        name: "Glow",
        type: "RECTANGLE",
        fills: [
          { type: "GRADIENT_LINEAR", gradientStops: [{ color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 }, { color: { r: 0, g: 0, b: 1, a: 0 }, position: 1 }] },
          { type: "IMAGE", imageRef: "x" },
        ],
      },
    ],
  };
  assert.deepEqual(styleLines(button), [
    "frame Button (1:2) fill #ffffff stroke #000000 50% 1.5px",
    '  "Sign in" fill #336699',
    "  rectangle Glow (1:5) fill gradient_linear #ff0000, #0000ff 0% + image",
  ]);
});

test("versionsSince keeps versions created at or after the mark, and all of them without one", () => {
  const versions = [{ id: "3", created_at: "2026-10-14T08:00:00Z" }, { id: "2", created_at: "2026-10-13T00:00:00Z" }, { id: "1", created_at: "2026-10-12T23:59:59Z" }];
  assert.deepEqual(versionsSince(versions, "2026-10-13T00:00:00Z").map((version) => version.id), ["3", "2"]);
  assert.equal(versionsSince(versions).length, 3);
});

test("a frame's hash ignores its own name and where it sits on the canvas, but not what is inside it", () => {
  const frame = (name, x, label) => ({ id: "1:1", name, type: "FRAME", absoluteBoundingBox: box(x, 0), children: [{ id: "1:2", type: "TEXT", characters: label, absoluteBoundingBox: { x: x + 16, y: 20, width: 40, height: 20 } }] });
  const base = subtreeHash(frame("Home", 0, "Send"));
  assert.equal(subtreeHash(frame("Home v2", 0, "Send")), base);
  assert.equal(subtreeHash(frame("Home", 900, "Send")), base);
  assert.notEqual(subtreeHash(frame("Home", 0, "Receive")), base);
});

test("a frame's hash ignores a box that drifted by a fraction of a pixel and render bounds, but not a layer that moved", () => {
  const frame = (child) => ({ id: "1:1", name: "Home", type: "FRAME", absoluteBoundingBox: box(0, 0), children: [{ id: "1:2", type: "TEXT", characters: "Send", ...child }] });
  const base = subtreeHash(frame({ absoluteBoundingBox: { x: 16, y: 20, width: 40, height: 20 }, absoluteRenderBounds: { x: 16.2, y: 20.4, width: 39.1, height: 19.3 } }));
  assert.equal(subtreeHash(frame({ absoluteBoundingBox: { x: 16.000244140625, y: 20, width: 40.0003662109375, height: 20 }, absoluteRenderBounds: { x: 16.7, y: 20.4, width: 38.6, height: 19.3 } })), base);
  assert.notEqual(subtreeHash(frame({ absoluteBoundingBox: { x: 20, y: 20, width: 40, height: 20 }, absoluteRenderBounds: { x: 16.2, y: 20.4, width: 39.1, height: 19.3 } })), base);
});

test("diffSnapshots refuses two snapshots taken with different frame hashes and names the one to take again", () => {
  const frames = { a: { name: "Home", page: "P", type: "FRAME", hash: "1" } };
  const old = { file: "F", version: "70", frames };
  const fresh = { file: "F", version: "90", hash: 2, frames };
  for (const pair of [[old, fresh], [fresh, old]]) assert.throws(() => diffSnapshots(...pair), /^Error: refused: the snapshot of version 70 was taken with an older frame hash.*figma-read\.mjs snapshot --version 70 --out <file\.json>/);
  assert.deepEqual(diffSnapshots(fresh, { ...fresh, version: "91" }), []);
  assert.deepEqual(diffSnapshots(old, { ...old, version: "71" }), []);
});

test("compactFrames lists frame-like nodes down to the depth limit, under their page", () => {
  const pages = [
    {
      name: "Ledger",
      children: [
        { id: "1:1", name: "Section", type: "SECTION", absoluteBoundingBox: box(0, 0), children: [{ id: "1:2", name: "List", type: "FRAME", absoluteBoundingBox: box(0, 0), children: [{ id: "1:3", name: "Row", type: "FRAME", absoluteBoundingBox: box(0, 0) }] }] },
        { id: "1:9", name: "Note", type: "TEXT", characters: "x" },
      ],
    },
  ];
  const frames = compactFrames(pages, 3);
  assert.deepEqual(Object.keys(frames), ["1:1", "1:2"]);
  assert.deepEqual({ ...frames["1:2"], hash: undefined }, { name: "List", page: "Ledger", type: "FRAME", hash: undefined });
  assert.match(frames["1:2"].hash, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(compactFrames(pages, 4)), ["1:1", "1:2", "1:3"]);
});

test("diffSnapshots reports added, removed, renamed and changed frames with page and name", () => {
  const before = { frames: { a: { name: "Home", page: "P", hash: "1" }, b: { name: "Old", page: "P", hash: "2" }, c: { name: "Gone", page: "P", hash: "3" }, d: { name: "Same", page: "P", hash: "4" } } };
  const after = { frames: { a: { name: "Home", page: "P", hash: "9" }, b: { name: "New", page: "Q", hash: "2" }, d: { name: "Same", page: "P", hash: "4" }, e: { name: "Fresh", page: "P", hash: "5" } } };
  assert.deepEqual(diffSnapshots(before, after), ["changed  a P / Home", "renamed  b P / Old → Q / New", "added    e P / Fresh", "removed  c P / Gone"]);
  assert.deepEqual(diffSnapshots(before, before), []);
});

test("a version mark with an offset compares as an instant", () => {
  assert.deepEqual(versionsSince([{ id: "1", created_at: "2026-10-17T03:30:00Z" }], "2026-10-17T09:00:00+07:00").map((version) => version.id), ["1"]);
});

test("paging continues while the last version is still inside the window, whatever offset the mark carries", () => {
  const page = { versions: [{ id: "3", created_at: "2026-10-17T06:00:00Z" }, { id: "2", created_at: "2026-10-17T05:00:00Z" }], pagination: { next_page: "x" } };
  assert.equal(morePages(page, "2026-10-17T10:00:00+07:00"), true);
  assert.equal(morePages(page, "2026-10-17T12:30:00+07:00"), false);
  assert.equal(morePages({ ...page, pagination: {} }, "2026-10-17T10:00:00+07:00"), false);
  assert.equal(morePages(page, undefined), false);
});

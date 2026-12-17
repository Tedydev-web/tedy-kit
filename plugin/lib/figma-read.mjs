import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { client, readNodes } from "./figma-comments.mjs";
import { linkedDocs } from "./source-pin-links.mjs";
import { notBefore, sinceTime } from "./since.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

const FRAME_TYPES = ["FRAME", "SECTION", "COMPONENT", "COMPONENT_SET"];
const NODE_BATCH = 25;

export function extractFigmaNodeRefs(line) {
  const separated = String(line ?? "").replace(/([,;|])(?=https?:\/\/)/gi, "$1 ");
  const { figma } = linkedDocs(separated);
  return figma.flatMap((entry) => entry.nodes.map((node) => ({ file: entry.file, node, key: `${entry.file}:${node}` })));
}

export function visibleTextLines(node, lines = []) {
  if (!node || node.visible === false || (typeof node.opacity === "number" && node.opacity <= 0)) return lines;
  if (node.type === "TEXT") {
    const clean = String(node.characters ?? "").replace(/\s+/g, " ").trim();
    if (clean) lines.push(clean);
  }
  for (const child of node.children ?? []) visibleTextLines(child, lines);
  return lines;
}

export async function readFigmaNodeTexts(fileKey, nodeIds) {
  const figma = client({ file: fileKey });
  const loaded = await readNodes(figma, [...nodeIds]);
  const texts = {};
  for (const nid of nodeIds) {
    const doc = loaded.nodes.get(nid)?.document;
    texts[`${fileKey}:${nid}`] = doc ? visibleTextLines(doc).join("\n") : null;
  }
  return texts;
}

export function textLines(node, depth = 0, lines = []) {
  const pad = "  ".repeat(depth);
  if (node.type === "TEXT") lines.push(`${pad}"${node.characters.replace(/\s+/g, " ").trim()}"`);
  else if (["FRAME", "SECTION", "COMPONENT", "INSTANCE", "GROUP"].includes(node.type) && depth < 6) lines.push(`${pad}${node.type.toLowerCase()} ${node.name} (${node.id})`);
  for (const child of node.children ?? []) textLines(child, depth + 1, lines);
  return lines;
}

const hex = ({ r, g, b }) => `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;

function colorText(color, opacity = 1) {
  const alpha = (color.a ?? 1) * opacity;
  return alpha < 1 ? `${hex(color)} ${Math.round(alpha * 100)}%` : hex(color);
}

function paintText(paint) {
  if (paint.type === "SOLID") return colorText(paint.color, paint.opacity);
  if (paint.gradientStops) return `${paint.type.toLowerCase()} ${paint.gradientStops.map((stop) => colorText(stop.color, paint.opacity)).join(", ")}`;
  return paint.type.toLowerCase();
}

const paintsText = (paints) => (paints ?? []).filter((paint) => paint.visible !== false).map(paintText).join(" + ");

const layerLabel = (node) => (node.type === "TEXT" ? `"${node.characters.replace(/\s+/g, " ").trim()}"` : `${node.type.toLowerCase()} ${node.name} (${node.id})`);

export function styleLines(node, depth = 0, lines = []) {
  if (node.visible === false) return lines;
  const fill = paintsText(node.fills);
  const stroke = paintsText(node.strokes);
  if (fill || stroke) lines.push(`${"  ".repeat(depth)}${layerLabel(node)}${fill ? ` fill ${fill}` : ""}${stroke ? ` stroke ${stroke} ${node.strokeWeight}px` : ""}`);
  for (const child of node.children ?? []) styleLines(child, depth + 1, lines);
  return lines;
}

const num = (value) => String(Math.round(value * 100) / 100);

function effectText(effect) {
  const name = effect.type.toLowerCase();
  if (effect.color) return `${name} ${colorText(effect.color)} ${num(effect.offset.x)},${num(effect.offset.y)} blur ${num(effect.radius)}${effect.spread ? ` spread ${num(effect.spread)}` : ""}`;
  return effect.radius === undefined ? name : `${name} ${num(effect.radius)}`;
}

function layerProps(node, styles) {
  const named = (...slots) => {
    const name = styles[slots.map((slot) => node.styles?.[slot]).find(Boolean)]?.name;
    return name ? ` style "${name}"` : "";
  };
  const bound = (field) => (node.boundVariables?.[field] ? " var" : "");
  const parts = [];
  const fill = paintsText(node.fills);
  if (fill) parts.push(`fill ${fill}${named("fill", "fills")}${bound("fills")}`);
  const stroke = paintsText(node.strokes);
  if (stroke) parts.push(`stroke ${stroke} ${num(node.strokeWeight)}px${named("stroke", "strokes")}${bound("strokes")}`);
  if (node.type === "TEXT" && node.style) {
    const { fontFamily, fontWeight, fontSize, lineHeightPx, letterSpacing } = node.style;
    const mixed = (node.characterStyleOverrides ?? []).some((override) => override !== 0);
    parts.push(`font ${fontFamily} ${fontWeight} ${num(fontSize)}px/${num(lineHeightPx)}px${letterSpacing ? ` letter-spacing ${num(letterSpacing)}px` : ""}${named("text")}${mixed ? " mixed" : ""}`);
  }
  const effects = (node.effects ?? []).filter((effect) => effect.visible !== false).map(effectText).join(" + ");
  if (effects) parts.push(`effect ${effects}${named("effect", "effects")}${bound("effects")}`);
  const corners = node.rectangleCornerRadii;
  if (corners && new Set(corners).size > 1) parts.push(`radius ${corners.map(num).join(",")}`);
  else if (node.cornerRadius > 0) parts.push(`radius ${num(node.cornerRadius)}`);
  if (node.layoutMode && node.layoutMode !== "NONE") {
    const pad = [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].map((side) => side ?? 0);
    parts.push(`layout ${node.layoutMode.toLowerCase()}${node.itemSpacing ? ` gap ${num(node.itemSpacing)}` : ""}${pad.some(Boolean) ? ` pad ${pad.map(num).join(",")}` : ""}`);
  }
  if (typeof node.opacity === "number" && node.opacity < 1) parts.push(`opacity ${Math.round(node.opacity * 100)}%`);
  if (node.devStatus?.type) parts.push(node.devStatus.type.toLowerCase());
  return parts;
}

export function propsLines(node, styles = {}, depth = 0, lines = []) {
  if (node.visible === false) return lines;
  const parts = layerProps(node, styles);
  if (parts.length) lines.push(`${"  ".repeat(depth)}${[layerLabel(node), ...parts].join(" | ")}`);
  for (const child of node.children ?? []) propsLines(child, styles, depth + 1, lines);
  return lines;
}

export const imagePath = (file, node, version) => `/tmp/figma-${file}-${node.replace(":", "-")}${version ? `-v${version.replace(/[^\w.-]/g, "")}` : ""}.png`;

export const morePages =(data, since) => Boolean(since && data.versions.at(-1) && data.pagination?.next_page && notBefore(data.versions.at(-1).created_at, since));

export const versionsSince = (versions, since) => (since ? versions.filter((version) => notBefore(version.created_at, since)) : versions);

export const HASH_SCHEME = 3;

export function subtreeHash(node) {
  const origin = node.absoluteBoundingBox ?? { x: 0, y: 0 };
  const near = (value) => Math.round(value * 100) / 100;
  const json = JSON.stringify({ ...node, name: undefined }, (key, value) => {
    if (key === "absoluteRenderBounds" || key === "fontPostScriptName") return undefined;
    return key === "absoluteBoundingBox" && value ? { x: near(value.x - origin.x), y: near(value.y - origin.y), width: near(value.width), height: near(value.height) } : value;
  });
  return createHash("sha1").update(json).digest("hex");
}

export async function snapshotHashes(figma, ids) {
  const data = await figma.request(`/files/${figma.file}/nodes?ids=${encodeURIComponent(ids.join(","))}`);
  return Object.fromEntries(ids.map((id) => [id, data.nodes?.[id]?.document ? subtreeHash(data.nodes[id].document) : null]));
}

export function compactFrames(pages, maxDepth) {
  const frames = {};
  const walk = (node, page, level) => {
    if (level > maxDepth) return;
    if (FRAME_TYPES.includes(node.type)) frames[node.id] = { name: node.name, page, type: node.type, hash: subtreeHash(node) };
    for (const child of node.children ?? []) walk(child, page, level + 1);
  };
  for (const page of pages) for (const node of page.children) walk(node, page.name, 2);
  return frames;
}

export function diffSnapshots(before, after) {
  const [older, newer] = [before, after].sort((a, b) => (a.hash ?? 1) - (b.hash ?? 1));
  if ((older.hash ?? 1) !== (newer.hash ?? 1)) throw new Error(`refused: the snapshot of version ${older.version} was taken with an older frame hash, so nearly every frame would read as changed; take it again with \`figma-read.mjs snapshot --version ${older.version} --out <file.json>\` and the same --depth, then compare`);
  const label = (frame) => `${frame.page} / ${frame.name}`;
  const lines = [];
  for (const [id, frame] of Object.entries(after.frames)) {
    const old = before.frames[id];
    if (!old) lines.push(`added    ${id} ${label(frame)}`);
    else {
      if (old.name !== frame.name || old.page !== frame.page) lines.push(`renamed  ${id} ${label(old)} → ${label(frame)}`);
      if (old.hash !== frame.hash) lines.push(`changed  ${id} ${label(frame)}`);
    }
  }
  for (const [id, frame] of Object.entries(before.frames)) if (!after.frames[id]) lines.push(`removed  ${id} ${label(frame)}`);
  return lines;
}

async function fullPages(figma, version) {
  const pin = version ? `&version=${encodeURIComponent(version)}` : "";
  const outline = await figma.request(`/files/${figma.file}?depth=2${pin}`);
  const ids = outline.document.children.flatMap((page) => (page.children ?? []).map((node) => node.id));
  const full = {};
  for (let at = 0; at < ids.length; at += NODE_BATCH) {
    const batch = ids.slice(at, at + NODE_BATCH);
    const data = await figma.request(`/files/${figma.file}/nodes?ids=${encodeURIComponent(batch.join(","))}${pin}`);
    for (const id of batch) {
      const document = data.nodes?.[id]?.document;
      if (!document) throw new Error(`node ${id} missing from the nodes response`);
      full[id] = document;
    }
  }
  const pages = outline.document.children.map((page) => ({ name: page.name, children: (page.children ?? []).map((node) => full[node.id]) }));
  return { version: outline.version, pages };
}

async function main([command, target, ...rest]) {
  const args = target?.startsWith("--") ? [target, ...rest] : rest;
  const flags = Object.fromEntries(args.flatMap((arg, index) => (arg.startsWith("--") ? [[arg.slice(2), args[index + 1]]] : [])));
  if (flags.since !== undefined) sinceTime(flags.since);
  if (command === "diff" && target && rest[0]) {
    const [before, after] = [target, rest[0]].map((path) => JSON.parse(readFileSync(path, "utf8")));
    const lines = diffSnapshots(before, after);
    console.log(`${before.file} ${before.version} → ${after.version}: ${lines.length ? lines.length : "no"} frame changes`);
    if (lines.length) console.log(lines.join("\n"));
    return 0;
  }
  if (args.includes("--version") && !(flags.version && !flags.version.startsWith("--"))) throw new Error("--version needs a version id; `figma-read.mjs versions` lists them");
  const figma = client(flags);
  const node = (target ?? "").replace("-", ":");
  const pin = flags.version ? `&version=${encodeURIComponent(flags.version)}` : "";
  if (["text", "style", "props"].includes(command) && node) {
    const data = await figma.request(`/files/${figma.file}/nodes?ids=${encodeURIComponent(node)}${pin}`);
    const found = data.nodes?.[node];
    if (!found?.document) throw new Error(`node ${node} not found in ${figma.file}${flags.version ? ` at version ${flags.version}` : ""}`);
    const lines = command === "props" ? propsLines(found.document, found.styles) : (command === "text" ? textLines : styleLines)(found.document);
    console.log(lines.join("\n"));
    return 0;
  }
  if (command === "changes" && node) {
    const { changes } = await import("./figma-changes.mjs");
    return changes(figma, node, { accept: args.includes("--accept") });
  }
  if (command === "image" && node) {
    const data = await figma.request(`/images/${figma.file}?ids=${encodeURIComponent(node)}&format=png&scale=1${pin}`);
    const url = data.images?.[node];
    if (!url) throw new Error(`no image rendered for node ${node}`);
    const path = imagePath(figma.file, node, flags.version);
    writeFileSync(path, Buffer.from(await (await fetch(url)).arrayBuffer()));
    console.log(path);
    return 0;
  }
  if (command === "versions") {
    const versions = [];
    let before = "";
    for (;;) {
      const data = await figma.request(`/files/${figma.file}/versions?page_size=50${before ? `&before=${before}` : ""}`);
      versions.push(...data.versions);
      if (!morePages(data, flags.since)) break;
      before = data.versions.at(-1).id;
    }
    for (const version of versionsSince(versions, flags.since)) {
      const note = [version.label, version.description].filter(Boolean).join(" · ").replace(/\s+/g, " ");
      console.log(`${version.id} ${version.created_at} ${version.user?.handle ?? "-"}${note ? ` ${note}` : ""}`);
    }
    return 0;
  }
  if (command === "snapshot" && flags.out) {
    const depth = Number(flags.depth ?? 3);
    if (!Number.isInteger(depth) || depth < 2) throw new Error("--depth must be an integer of at least 2 (page = 1, top-level frame = 2)");
    const { version, pages } = await fullPages(figma, flags.version);
    const snapshot = { file: figma.file, version, at: new Date().toISOString(), hash: HASH_SCHEME, frames: compactFrames(pages, depth) };
    writeFileSync(flags.out, `${JSON.stringify(snapshot, null, 1)}\n`);
    console.log(`${flags.out}: ${Object.keys(snapshot.frames).length} frames at version ${version}`);
    return 0;
  }
  console.error("usage: figma-read.mjs text <node-id> | style <node-id> | props <node-id> | image <node-id> | changes <node-id> [--accept] | versions [--since <ISO>] | snapshot [--depth 3] --out <file.json> | diff <a.json> <b.json>   (text, style, props, image and snapshot take [--version <id>]; all but diff take [--file <key>])");
  return 2;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`figma-read: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

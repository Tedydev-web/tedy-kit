import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { requestJson } from "./api-request.mjs";
import { lintChatComment, mapLanguage, mapLocator } from "./draft-lint.mjs";
import { resolveMap } from "./project-map.mjs";
import { notBefore, sinceTime } from "./since.mjs";
import { RECHECK } from "./source-pin-git.mjs";
import { nodeId } from "./source-pin-links.mjs";
import { withRecords } from "./record-lock.mjs";
import { pinnedSources, requireFresh, sayNotices, versionCheck } from "./source-pins.mjs";
import { parseArgs } from "./publish-args.mjs";
import { formatSpatialReceipt, hitTestPin, previewPath, regionBoundsFromMeta, renderPinPreviewHtml } from "./figma-pin-preview.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

export { hitTestPin, regionBoundsFromMeta };

const API = "https://api.figma.com/v1";
const INVALID_CONTAINERS = new Set(["SECTION", "CANVAS", "DOCUMENT"]);
const SCREEN_MIN_HEIGHT = 300;
const REGION_PAD = 4;

export const pinOffset = (box) => ({ x: Math.round(box.width * 0.5), y: Math.round(box.height * 0.75) });

const clamp = (value, min, max) => (min > max ? max : Math.max(min, Math.min(max, value)));
const normalizeCopy = (text) => String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const boolFlag = (value) => value === true || value === "true";

export function validatePinContainer(doc, node) {
  if (!doc) throw new Error(`node ${node} not found`);
  if (INVALID_CONTAINERS.has(doc.type)) {
    throw new Error(`node ${node} is a ${doc.type} ("${doc.name ?? ""}"), not a screen frame; pin on a FRAME, INSTANCE, or COMPONENT instead`);
  }
  if (doc.visible === false || (typeof doc.opacity === "number" && doc.opacity <= 0)) {
    throw new Error(`node ${node} ("${doc.name ?? ""}") is hidden; pick a visible frame`);
  }
  if ("absoluteBoundingBox" in doc && !doc.absoluteBoundingBox) throw new Error(`node ${node} has no bounding box`);
  return doc;
}

function walkVisible(node, visit, depth = 0) {
  if (!node || node.visible === false || (typeof node.opacity === "number" && node.opacity <= 0)) return;
  visit(node, depth);
  for (const child of node.children ?? []) walkVisible(child, visit, depth + 1);
}

function findNodeById(rootDoc, rawId) {
  const normalized = nodeId(rawId) ?? rawId;
  let found = null;
  walkVisible(rootDoc, (node) => {
    if (!found && (node.id === rawId || node.id === normalized)) found = node;
  });
  return found;
}

function findTextNodes(rootDoc, query) {
  const needle = normalizeCopy(query);
  if (!needle) return [];
  const exact = [];
  const partial = [];
  walkVisible(rootDoc, (node) => {
    if (node.type !== "TEXT" || !node.absoluteBoundingBox) return;
    const copy = normalizeCopy(node.characters);
    if (!copy) return;
    if (copy === needle) exact.push(node);
    else if (copy.includes(needle)) partial.push(node);
  });
  return exact.length ? exact : partial;
}

function isScreenFrame(doc) {
  const box = doc.absoluteBoundingBox;
  if (!box || box.height < SCREEN_MIN_HEIGHT) return false;
  let boxedDescendants = 0;
  walkVisible(doc, (node, depth) => {
    if (depth > 0 && node.absoluteBoundingBox) boxedDescendants += 1;
  });
  return boxedDescendants >= 2;
}

export function resolvePinTarget(doc, flags = {}, body = "") {
  validatePinContainer(doc, doc?.id ?? "?");
  if (flags["target-node"] === true) throw new Error("--target-node requires a node id");
  if (flags["target-text"] === true) throw new Error("--target-text requires target text");
  const targetNode = typeof flags["target-node"] === "string" ? flags["target-node"].trim() : "";
  const targetText = typeof flags["target-text"] === "string" ? flags["target-text"].trim() : "";
  const wholeFrame = boolFlag(flags["whole-frame"]);
  const pointOnly = boolFlag(flags.point);
  const chosen = [Boolean(targetNode), Boolean(targetText), wholeFrame].filter(Boolean).length;
  if (chosen > 1) throw new Error("pick only one of --target-node, --target-text, or --whole-frame");

  if (targetNode) {
    const found = findNodeById(doc, targetNode);
    if (!found || !found.absoluteBoundingBox) {
      throw new Error(`target node ${targetNode} not found inside ${doc.id} ("${doc.name ?? ""}")`);
    }
    return { mode: pointOnly ? "point" : "region", target: found, reason: `target-node ${found.id}` };
  }

  if (targetText) {
    const matches = findTextNodes(doc, targetText);
    if (!matches.length) {
      throw new Error(`target text "${targetText}" not found inside ${doc.id} ("${doc.name ?? ""}"); verify you are pinning the right frame`);
    }
    if (matches.length > 1) {
      const rootBox = doc.absoluteBoundingBox;
      const list = matches.slice(0, 5).map((item) => {
        const rx = Math.round(item.absoluteBoundingBox.x - rootBox.x);
        const ry = Math.round(item.absoluteBoundingBox.y - rootBox.y);
        return `${item.id} @ (${rx},${ry}) "${String(item.characters ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
      });
      throw new Error(`target text "${targetText}" matched ${matches.length} nodes inside ${doc.id}; pass --target-node with one of: ${list.join("; ")}`);
    }
    return { mode: pointOnly ? "point" : "region", target: matches[0], reason: `target-text "${targetText}"` };
  }

  if (wholeFrame) return { mode: "whole-frame", target: doc, reason: "whole-frame" };

  if (isScreenFrame(doc)) {
    const box = doc.absoluteBoundingBox;
    throw new Error(`target required on screen ${doc.id} ("${doc.name ?? ""}", ${Math.round(box.width)}x${Math.round(box.height)}): pass --target-node <child-id>, --target-text "<exact copy>", or --whole-frame so the pin does not drop blindly`);
  }
  return { mode: "legacy-default", target: doc, reason: "small-node default" };
}

export function buildClientMeta(frameDoc, resolved, options = {}) {
  const rootBox = frameDoc.absoluteBoundingBox;
  const frameW = Math.max(1, Math.round(rootBox.width));
  const frameH = Math.max(1, Math.round(rootBox.height));
  if (resolved.mode === "whole-frame") {
    return {
      node_id: frameDoc.id,
      node_offset: {
        x: frameW <= 24 ? Math.round(frameW / 2) : clamp(Math.round(frameW - 24), 16, frameW),
        y: frameH <= 24 ? Math.round(frameH / 2) : clamp(Math.round(frameH * 0.06), 16, Math.min(48, frameH)),
      },
    };
  }
  if (resolved.mode === "legacy-default") {
    return { node_id: frameDoc.id, node_offset: pinOffset(rootBox) };
  }
  const childBox = resolved.target.absoluteBoundingBox;
  const relX = childBox.x - rootBox.x;
  const relY = childBox.y - rootBox.y;
  const relW = Math.max(1, childBox.width);
  const relH = Math.max(1, childBox.height);
  if (resolved.mode === "point") {
    return {
      node_id: frameDoc.id,
      node_offset: {
        x: clamp(Math.round(relX + Math.max(0, relW - 2)), 0, Math.max(0, frameW - 1)),
        y: clamp(Math.round(relY + relH / 2), 0, Math.max(0, frameH - 1)),
      },
    };
  }
  const x1 = clamp(Math.round(relX - REGION_PAD), 0, Math.max(0, frameW - 1));
  const y1 = clamp(Math.round(relY - REGION_PAD), 0, Math.max(0, frameH - 1));
  const x2 = clamp(Math.round(relX + relW + REGION_PAD), x1 + 1, frameW);
  const y2 = clamp(Math.round(relY + relH + REGION_PAD), y1 + 1, frameH);
  const rw = Math.max(1, x2 - x1);
  const rh = Math.max(1, y2 - y1);
  const corner = options.corner ?? "bottom-right";
  const pinX = corner.endsWith("right") ? x1 + rw : x1;
  const pinY = corner.startsWith("bottom") ? y1 + rh : y1;
  return {
    node_id: frameDoc.id,
    node_offset: { x: pinX, y: pinY },
    region_width: rw,
    region_height: rh,
    comment_pin_corner: corner,
  };
}

export function rootOf(comments, id) {
  const comment = comments.find((candidate) => String(candidate.id) === String(id));
  if (!comment) throw new Error(`comment ${id} not found in this file`);
  if (comment.parent_id) throw new Error(`comment ${id} is a reply to ${comment.parent_id}; reply to the root instead`);
  return comment;
}

const squash = (text) => text.replace(/\s+/g, " ").trim();

export const duplicateOnNode = (comments, node, body) =>
  comments.find((comment) => !comment.parent_id && !comment.resolved_at && comment.client_meta?.node_id === node && squash(comment.message) === squash(body));

export const duplicateReply = (comments, rootId, body) => comments.find((comment) => comment.parent_id === rootId && squash(comment.message) === squash(body));

export function threadsSince(comments, since) {
  const roots = comments.filter((comment) => !comment.parent_id);
  return roots
    .map((root) => ({ root, replies: comments.filter((comment) => comment.parent_id === root.id).sort((a, b) => a.created_at.localeCompare(b.created_at)) }))
    .filter(({ root, replies }) => !since || [root, ...replies].some((comment) => notBefore(comment.created_at, since)));
}

async function figmaRequest(token, path, options) {
  try {
    return await requestJson(`${API}${path}`, { ...options, retry429: false, headers: { "X-Figma-Token": token } });
  } catch (error) {
    if (error.status !== 429) throw error;
    throw new Error(`Figma answered HTTP 429 to ${path.split("?")[0]}${error.retryAfter ? ` (Retry-After ${error.retryAfter} s)` : ""}; it is rate limited, so nothing more was sent: wait, then run the same command again`);
  }
}

const clients = new Map();

export function client(flags) {
  const file = flags.file ?? resolveMap(process.cwd())?.map.figma?.file;
  if (!file) throw new Error("no --file and no figma.file in the project map");
  if (!clients.has(file)) {
    const token = readFileSync(join(homedir(), ".config", "figma", "token"), "utf8").trim();
    clients.set(file, { file, request: (path, options = {}) => figmaRequest(token, path, options) });
  }
  return clients.get(file);
}

import { canonicalJson } from "./canonical-json.mjs";

export { canonicalJson };

const fileRead = (figma) => {
  figma.read ??= { lastModified: null, nodes: new Map() };
  return figma.read;
};

export async function readNodes(figma, ids) {
  const read = fileRead(figma);
  const missing = [...new Set(ids)].filter((id) => !read.nodes.has(id));
  if (missing.length) {
    const data = await figma.request(`/files/${figma.file}/nodes?ids=${encodeURIComponent(missing.join(","))}`);
    if (typeof data?.lastModified === "string") read.lastModified ??= data.lastModified;
    if (typeof data?.version === "string") read.version ??= data.version;
    for (const id of missing) read.nodes.set(id, data?.nodes?.[id] ?? null);
  }
  return read;
}

async function lastModified(figma) {
  const read = fileRead(figma);
  if (!read.lastModified) {
    const data = await figma.request(`/files/${figma.file}?depth=1`);
    const modified = data?.lastModified;
    if (typeof modified !== "string") throw new Error(`Figma ${figma.file} returned no lastModified`);
    read.lastModified = modified;
    if (typeof data.version === "string") read.version ??= data.version;
  }
  return read.lastModified;
}

const UNSTABLE_KEYS = new Set(["fontPostScriptName"]);
const stableNode = (value) => (Array.isArray(value) ? value.map(stableNode) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => !UNSTABLE_KEYS.has(key)).map(([key, item]) => [key, stableNode(item)])) : value);

export const nodeHash = (entry) => createHash("sha256").update(canonicalJson(stableNode(entry))).digest("hex");

async function nodeHashes(figma, ids) {
  if (!ids.length) return {};
  const read = await readNodes(figma, ids);
  return Object.fromEntries(ids.map((id) => [id, read.nodes.get(id) ? nodeHash(read.nodes.get(id)) : null]));
}

function pinnedNodes(file, key) {
  const { sources } = pinnedSources(file, "");
  return (sources ?? []).flatMap((pin) => (pin.kind === "figma" && pin.file === key ? Object.keys(pin.nodes ?? {}) : []));
}

export async function figmaPin(figma, nodes = [], whole = !nodes.length) {
  const hashes = await nodeHashes(figma, nodes);
  const missing = nodes.filter((id) => hashes[id] === null);
  if (missing.length) throw new Error(`node ${missing.join(", ")} not found in Figma ${figma.file}`);
  const modified = await lastModified(figma);
  const read = fileRead(figma);
  const { subtreeHash } = await import("./figma-read.mjs");
  const shapes = Object.fromEntries(nodes.filter((id) => read.nodes.get(id)?.document).map((id) => [id, subtreeHash(read.nodes.get(id).document)]));
  const meta = Object.fromEntries(
    nodes
      .filter((id) => read.nodes.get(id)?.document)
      .map((id) => {
        const doc = read.nodes.get(id).document;
        return [id, { type: doc.type, name: doc.name ?? "", visible: doc.visible !== false, opacity: typeof doc.opacity === "number" ? doc.opacity : 1 }];
      }),
  );
  return { kind: "figma", file: figma.file, lastModified: modified, ...(read.version ? { version: read.version } : {}), whole, nodes: hashes, ...(Object.keys(shapes).length ? { shapes } : {}), ...(Object.keys(meta).length ? { meta } : {}) };
}

export async function recheckFigma(figma, pin) {
  if (typeof pin.lastModified !== "string" || !pin.nodes || typeof pin.nodes !== "object") return { refusal: `refused: the pin of Figma ${pin.file} predates node pins; lint the draft again and ask the user again` };
  const ids = Object.keys(pin.nodes);
  const now = await nodeHashes(figma, ids);
  const changed = ids.filter((id) => now[id] !== pin.nodes[id]);
  if (changed.length) return { refusal: `refused: Figma ${pin.file} node ${changed.join(", ")} changed since it was pinned; ${RECHECK}` };
  return versionCheck(`Figma ${pin.file} lastModified`, pin.lastModified, await lastModified(figma), pin.whole || !ids.length ? { changed: "the draft links the whole file, not a node" } : { kept: `node ${ids.join(", ")} is unchanged` });
}

const covering = (file, node) => (pin) => pin.kind === "figma" && pin.file === file && (pin.whole || (node !== null && Object.hasOwn(pin.nodes ?? {}, node)));

function recheckTarget(figma, flags, node, body) {
  const file = flags["body-file"];
  return requireFresh(file, `draft-lint.mjs figma-comment ${file} --file ${figma.file}${node ? ` --node ${node}` : ""}`, { texts: [body], covers: covering(figma.file, node), what: node ? `Figma ${figma.file} node ${node}` : `Figma ${figma.file} file` });
}

const readBody = (flags) => {
  const body = readFileSync(flags["body-file"], "utf8").trim();
  const problems = lintChatComment(body, "figma", mapLanguage("doc_figma"), mapLocator());
  if (problems.length) throw new Error(`comment not posted: ${problems.join("; ")}`);
  return body;
};

async function verify(figma, id, body, frameDoc = null, expectedMeta = null, resolved = null) {
  const { comments } = await figma.request(`/files/${figma.file}/comments`);
  const posted = comments.find((comment) => comment.id === id);
  if (posted?.message !== body) throw new Error(`comment ${id} reads differently after posting`);
  console.log(`posted ${id} and read it back unchanged`);
  if (frameDoc && expectedMeta && posted.client_meta !== undefined) {
    if (!posted.client_meta || !posted.client_meta.node_id) {
      throw new Error(`comment ${id} pinned on node ${posted.client_meta?.node_id ?? "<none>"} instead of expected ${expectedMeta.node_id}`);
    }
    if (posted.client_meta.node_id !== expectedMeta.node_id) {
      throw new Error(`comment ${id} pinned on node ${posted.client_meta.node_id} instead of expected ${expectedMeta.node_id}`);
    }
    const actual = posted.client_meta.node_offset;
    if (!actual || typeof actual.x !== "number" || typeof actual.y !== "number") {
      throw new Error(`comment ${id} returned unanchored client_meta without node_offset`);
    }
    const expected = expectedMeta.node_offset ?? {};
    const drift = Math.max(Math.abs(actual.x - (expected.x ?? 0)), Math.abs(actual.y - (expected.y ?? 0)));
    const hits = hitTestPin(frameDoc, posted.client_meta);
    const deepest = hits.filter((hit) => hit.id !== frameDoc.id).slice(-2).map((hit) => (hit.text ? `"${hit.text}"` : `${hit.type} "${hit.name}"`)).join(", ");
    const region = posted.client_meta.region_width ? ` ${posted.client_meta.region_width}x${posted.client_meta.region_height}` : "";
    console.log(`pin verified: node ${posted.client_meta.node_id} @ (${actual.x}, ${actual.y})${region}${deepest ? ` · hits: ${deepest}` : ""}`);
    if (drift > 4) console.log(`warning: pin offset drifted by ${drift}px from requested (${expected.x}, ${expected.y})`);
    if (resolved && ["region", "point"].includes(resolved.mode) && !hits.some((hit) => hit.id === resolved.target.id)) {
      console.log(`warning: posted pin on ${expectedMeta.node_id} did not intersect target ${resolved.target.id}`);
    }
  }
}

async function fetchCachedScreenshot(figma, node, frameDoc) {
  const { subtreeHash } = await import("./figma-read.mjs");
  const hash = subtreeHash(frameDoc).slice(0, 12);
  const safeFile = String(figma.file).replace(/[^\w-]/g, "-");
  const safeNode = String(node).replace(/[^\w-]/g, "-");
  const cacheFile = join(tmpdir(), `figma-img-${safeFile}-${safeNode}-${hash}.png`);
  if (existsSync(cacheFile)) return readFileSync(cacheFile);
  const data = await figma.request(`/images/${figma.file}?ids=${encodeURIComponent(node)}&format=png&scale=1`);
  const url = data?.images?.[node];
  if (!url) throw new Error(`no image rendered for node ${node}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Figma image download failed with HTTP ${response.status}`);
  const contentType = response.headers?.get?.("content-type") ?? "";
  if (contentType && !contentType.toLowerCase().startsWith("image/")) {
    throw new Error(`Figma image download returned non-image content-type "${contentType}"`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  writeFileSync(cacheFile, buffer);
  return buffer;
}

async function previewPin(figma, target, flags) {
  const node = nodeId(target);
  if (!node) throw new Error(`${target} is not a Figma node id such as 12-34 or 12:34`);
  if (flags.out === true) throw new Error("--out requires a file path");
  if (flags["body-file"] === true) throw new Error("--body-file requires a file path");
  const body = typeof flags["body-file"] === "string" ? readFileSync(flags["body-file"], "utf8").trim() : "";
  const read = await readNodes(figma, [node]);
  const doc = read.nodes.get(node)?.document;
  if (!doc?.absoluteBoundingBox) throw new Error(`node ${node} not found in ${figma.file}`);
  validatePinContainer(doc, node);
  const resolved = resolvePinTarget(doc, flags, body);
  const meta = buildClientMeta(doc, resolved);
  const hits = hitTestPin(doc, meta);
  const screenshotBuffer = boolFlag(flags.screenshot) ? await fetchCachedScreenshot(figma, node, doc) : null;
  const html = renderPinPreviewHtml(doc, meta, { hits, resolved, body, screenshotBuffer });
  const out = typeof flags.out === "string" ? flags.out : previewPath(figma.file, node);
  writeFileSync(out, html);
  console.log(formatSpatialReceipt(doc, meta, resolved, hits));
  console.log(`preview: ${out}`);
  return 0;
}

async function main(input) {
  const [command, ...rest] = input;
  const { positional, flags } = parseArgs(rest);
  const target = positional[0];
  if (flags.since !== undefined) sinceTime(flags.since);
  const figma = client(flags);
  if (command === "list") {
    const { comments } = await figma.request(`/files/${figma.file}/comments`);
    for (const { root, replies } of threadsSince(comments, flags.since)) {
      const last = replies.at(-1) ?? root;
      console.log(`${root.id} ${root.created_at.slice(0, 16)} ${root.user.handle} node ${root.client_meta?.node_id ?? "-"}${root.resolved_at ? " resolved" : ""} · ${replies.length} replies, last by ${last.user.handle} at ${last.created_at.slice(0, 16)}\n  ${root.message.replace(/\s+/g, " ").slice(0, 240)}`);
      for (const reply of replies) console.log(`  ↳ ${reply.id} ${reply.user.handle}: ${reply.message.replace(/\s+/g, " ").slice(0, 200)}`);
    }
    return 0;
  }
  if (command === "preview" && target) return previewPin(figma, target, flags);
  if (["post", "reply", "delete"].includes(command) && target) return withRecords([`figma:${figma.file}`], (recorded) => write(figma, command, target, flags, recorded));
  console.error("usage: figma-comments.mjs list [--since <ISO>] [--file <key>] | preview <node-id> [--body-file <f>] [--file <key>] [--target-node <id> | --target-text <text> | --whole-frame] [--point] [--screenshot] [--out <file.html>] | post <node-id> --body-file <f> --file <key> [--target-node <id> | --target-text <text> | --whole-frame] [--point] | reply <comment-id> --body-file <f> --file <key> | delete <comment-id> --file <key>");
  return 2;
}

async function write(figma, command, target, flags, recorded) {
  if (command === "post" && target) {
    const body = readBody(flags);
    const node = nodeId(target);
    if (!node) throw new Error(`${target} is not a Figma node id such as 12-34 or 12:34`);
    const read = await readNodes(figma, [node, ...pinnedNodes(flags["body-file"], figma.file)]);
    const doc = read.nodes.get(node)?.document;
    if (!doc?.absoluteBoundingBox) throw new Error(`node ${node} not found in ${figma.file}`);
    validatePinContainer(doc, node);
    const resolved = resolvePinTarget(doc, flags, body);
    const clientMeta = buildClientMeta(doc, resolved);
    const twin = duplicateOnNode((await figma.request(`/files/${figma.file}/comments`)).comments, node, body);
    if (twin) throw new Error(`comment ${twin.id} on node ${node} already says this; nothing posted`);
    const { notices } = await recheckTarget(figma, flags, node, body);
    console.log(`WRITE → Figma ${figma.file} node ${node} : 1 comment`);
    sayNotices(notices);
    const created = await figma.request(`/files/${figma.file}/comments`, { method: "POST", body: { message: body, client_meta: clientMeta } });
    recorded();
    await verify(figma, created.id, body, doc, clientMeta, resolved);
    return 0;
  }
  if (command === "reply" && target) {
    const body = readBody(flags);
    const { comments } = await figma.request(`/files/${figma.file}/comments`);
    const root = rootOf(comments, target);
    const twin = duplicateReply(comments, root.id, body);
    if (twin) throw new Error(`reply ${twin.id} in thread ${root.id} already says this; nothing posted`);
    const { notices } = await recheckTarget(figma, flags, root.client_meta?.node_id ?? null, body);
    console.log(`WRITE → Figma ${figma.file} thread ${root.id} : 1 reply`);
    sayNotices(notices);
    const created = await figma.request(`/files/${figma.file}/comments`, { method: "POST", body: { message: body, comment_id: root.id } });
    recorded();
    await verify(figma, created.id, body);
    return 0;
  }
  if (command === "delete" && target) {
    const me = await figma.request("/me");
    const { comments } = await figma.request(`/files/${figma.file}/comments`);
    const comment = comments.find((candidate) => candidate.id === target);
    if (!comment) throw new Error(`comment ${target} not found`);
    if (comment.user.handle !== me.handle) throw new Error(`comment ${target} belongs to ${comment.user.handle}; only your own comments are deleted`);
    console.log(`WRITE → Figma ${figma.file} : delete own comment ${target}`);
    await figma.request(`/files/${figma.file}/comments/${target}`, { method: "DELETE" });
    recorded();
    console.log(`deleted ${target}`);
    return 0;
  }
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`figma-comments: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

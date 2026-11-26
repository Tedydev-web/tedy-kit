import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { canonicalJson, readNodes } from "./figma-comments.mjs";
import { compactFrames, diffSnapshots, shapeHash } from "./figma-read.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const BATCH = 20;
const DEPTH = 3;
const WORST_FIRST = ["gone", "changed", "touched", "differs"];
const NAMED = 6;
const BY_DRAFT = 20;

export function pinnedFrames(file, dir = join(STATE_DIR, "drafts")) {
  const frames = new Map();
  let unreadable = 0;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (!/\.(sources|read-pins)\.json$/.test(name)) continue;
    let record;
    try {
      record = JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      unreadable += 1;
      continue;
    }
    const draft = String(record?.file ?? name);
    for (const pin of Array.isArray(record?.sources) ? record.sources : []) {
      if (pin?.kind !== "figma" || pin.file !== file) continue;
      const at = String(pin.at ?? record.at ?? "");
      for (const [id, hash] of Object.entries(pin.nodes ?? {})) {
        if (typeof hash !== "string") continue;
        if (!frames.has(id)) frames.set(id, new Map());
        const drafts = frames.get(id);
        if (!drafts.has(draft) || at >= drafts.get(draft).at) drafts.set(draft, { at, hash, shape: pin.shapes?.[id], version: pin.version });
      }
    }
  }
  return { frames, unreadable };
}

export function frameVerdict(pin, entry) {
  if (!entry?.document) return "gone";
  if (createHash("sha256").update(canonicalJson(entry)).digest("hex") === pin.hash) return "same";
  if (!pin.shape) return "differs";
  return shapeHash(entry.document) === pin.shape ? "touched" : "changed";
}

const day = (iso) => String(iso).slice(0, 10);
const oldestFirst = (a, b) => a.pin.at.localeCompare(b.pin.at) || a.draft.localeCompare(b.draft);

export const baselinePath = (file, node) => join(STATE_DIR, "figma", file, `${node.replace(":", "-")}.frames.json`);

export async function changes(figma, node, { accept = false, say = console.log } = {}) {
  const read = await readNodes(figma, [node]);
  const root = read.nodes.get(node)?.document;
  if (!root) throw new Error(`node ${node} not found in ${figma.file}`);
  const inside = new Set();
  const walk = (item) => {
    inside.add(item.id);
    for (const child of item.children ?? []) walk(child);
  };
  walk(root);
  const { frames, unreadable } = pinnedFrames(figma.file);
  const pinned = [...frames].filter(([id]) => inside.has(id));
  const counts = { changed: 0, touched: 0, differs: 0, gone: 0, same: 0 };
  const lines = [];
  const old = new Map();
  let checked = 0;
  let limited = false;
  for (let at = 0; at < pinned.length && !limited; at += BATCH) {
    const batch = pinned.slice(at, at + BATCH);
    try {
      await readNodes(figma, batch.map(([id]) => id));
    } catch (error) {
      if (!/HTTP 429/.test(error.message)) throw error;
      limited = true;
      break;
    }
    for (const [id, drafts] of batch) {
      checked += 1;
      const entry = read.nodes.get(id);
      const stale = [...drafts].map(([draft, pin]) => ({ draft, pin, verdict: frameVerdict(pin, entry) })).filter((item) => item.verdict !== "same");
      const verdict = WORST_FIRST.find((kind) => stale.some((item) => item.verdict === kind)) ?? "same";
      counts[verdict] += 1;
      for (const item of stale.filter((candidate) => candidate.verdict === "differs")) {
        if (!old.has(item.draft)) old.set(item.draft, { draft: item.draft, pin: item.pin, ids: [] });
        old.get(item.draft).ids.push(id);
      }
      const told = stale.filter((item) => item.verdict !== "differs").sort(oldestFirst);
      if (!told.length) continue;
      const first = told.find((item) => item.pin.version);
      const current = drafts.size - stale.length;
      lines.push(`${verdict.padEnd(8)} ${id}${entry?.document ? ` ${entry.document.name}` : ""} · stale for ${told.slice(0, NAMED).map((item) => `${basename(item.draft)} (pinned ${day(item.pin.at)})`).join(", ")}${told.length > NAMED ? ` and ${told.length - NAMED} more` : ""}${current ? ` · ${current} later draft${current > 1 ? "s" : ""} pinned it as it is now` : ""}${first ? ` · as pinned: figma-read.mjs props ${id} --version ${first.pin.version}` : ""}`);
    }
  }
  const tally = Object.entries(counts).filter(([, count]) => count).map(([verdict, count]) => `${count} ${verdict}`).join(", ");
  say(`${node} "${root.name}": ${pinned.length ? `${checked} of ${pinned.length} pinned frames checked${tally ? `: ${tally}` : ""}` : "no pinned frame under it"}`);
  if (limited) say(`not checked: ${pinned.length - checked} pinned frames, because Figma rate limited the read; say so in your report and run the command again later`);
  if (unreadable) say(`not read: ${unreadable} pin records in the state folder are not valid JSON`);
  for (const line of lines) say(line);
  if (old.size > BY_DRAFT) say(`differs  ${[...new Set([...old.values()].flatMap((item) => item.ids))].join(", ")}: pinned by ${old.size} drafts before pins kept a version, so an edit cannot be told from a move; pass a smaller node to see them draft by draft`);
  else for (const item of [...old.values()].sort(oldestFirst)) say(`differs  ${basename(item.draft)} (pinned ${day(item.pin.at)}, before pins kept a version, so an edit cannot be told from a move): ${item.ids.join(", ")}`);
  const path = baselinePath(figma.file, node);
  const now = { file: figma.file, version: read.version ?? null, at: new Date().toISOString(), frames: compactFrames([{ name: root.name, children: root.children ?? [] }], DEPTH, shapeHash) };
  const keep = () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(now, null, 1)}\n`);
  };
  if (!existsSync(path)) {
    keep();
    say(`frames under it: no list was kept before; ${Object.keys(now.frames).length} recorded now, so added and removed frames show from the next run`);
    return 0;
  }
  const before = JSON.parse(readFileSync(path, "utf8"));
  const moved = diffSnapshots(before, now);
  say(`frames under it since ${day(before.at)}: ${moved.length || "no"} added, removed, renamed or changed${before.version && moved.length ? ` (the list was kept at version ${before.version})` : ""}`);
  for (const line of moved) say(line);
  if (accept) {
    keep();
    say("the kept list now holds today's frames");
  }
  return 0;
}

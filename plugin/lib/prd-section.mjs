import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { send } from "./api-request.mjs";
import { createLineRangePin, verifyLineRangePin } from "./line-ranges.mjs";

export const MAX_WORDS = 400;
export const SHARD_THRESHOLD_BYTES = 50 * 1024;
const MAX_TEXT_HITS = 10;
const DEFAULT_FIELDS = ["Dependencies", "Description", "Precondition", "Actors", "Trigger", "Ordinary Sequence", "Postcondition", "Exceptions", "Alternate Flows", "Business Rules", "UI Components & Rules", "Error States"];
export const UC_ID = /UC_[A-Z]{2,}_[A-Z0-9]+/;
const DEFAULT_FORMAT = Object.freeze({ heading: /^(UC_[A-Z]{2,}_[A-Z0-9]+): (\S.*)$/, fields: DEFAULT_FIELDS });

export function prdFormat(map) {
  const prd = map?.prd || {};
  if (prd.fields !== undefined && !(Array.isArray(prd.fields) && prd.fields.every((field) => typeof field === "string"))) throw new Error("prd.fields must be a list of section names");
  let heading = DEFAULT_FORMAT.heading;
  if (prd.heading !== undefined) {
    try {
      heading = new RegExp(prd.heading);
    } catch (error) {
      throw new Error(`prd.heading ${JSON.stringify(prd.heading)} is not a valid regular expression: ${error.message}`);
    }
    const groups = new RegExp(`${prd.heading}|`).exec("").length - 1;
    if (groups < 2) throw new Error(`prd.heading needs two capture groups (the id, then the title); it has ${groups}`);
  }
  return { heading, fields: prd.fields ?? DEFAULT_FORMAT.fields };
}

const DEFAULT_LOCATORS = ["\\bstep \\d+\\b", "\\bBR\\d+[a-z]?\\b", "\\bAF\\d+\\b", "\\bEF\\d+\\b", "\\bDescription\\b", "\\bPrecondition\\b", "\\bPostcondition\\b"];

export function prdLocator(map) {
  const locators = (map?.prd || {}).locators ?? DEFAULT_LOCATORS;
  if (!Array.isArray(locators) || !locators.every((source) => typeof source === "string" && source)) throw new Error("prd.locators must be a list of regular expressions, one per PRD label");
  locators.forEach((source, index) => {
    try {
      new RegExp(source, "u");
    } catch (error) {
      throw new Error(`prd.locators[${index}] ${JSON.stringify(source)} is not a valid regular expression: ${error.message}`);
    }
  });
  return new RegExp(locators.length ? locators.map((source) => `(?:${source})`).join("|") : "(?!)", "gu");
}

const noUseCase = (format) => `no use case heading in this tab matches ${format.heading.source}; set prd.heading in the project map when the PRD names its use cases another way`;

function cleanLines(text) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const footer = lines.findLastIndex((line) => /^\[a\]\S/.test(line));
  return (footer === -1 ? lines : lines.slice(0, footer)).map((line) => line.replace(/\[[a-z]{1,3}\]/g, "").replace(/^\t/, ""));
}

export function parseTab(text, format = DEFAULT_FORMAT) {
  const useCases = [];
  let current = null;
  let field = null;
  for (const line of cleanLines(text)) {
    const heading = line.match(format.heading);
    if (heading) {
      current = { id: heading[1], title: heading[2].trim(), fields: [], lines: [] };
      field = null;
      useCases.push(current);
      continue;
    }
    if (!current) continue;
    current.lines.push(line);
    if (format.fields.includes(line.trim())) {
      field = { name: line.trim(), lines: [] };
      current.fields.push(field);
      continue;
    }
    if (field && line.trim()) field.lines.push(line);
  }
  return useCases;
}

function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function capWords(text) {
  const words = [...text.matchAll(/\S+/g)];
  if (words.length <= MAX_WORDS) return text;
  const last = words[MAX_WORDS - 1];
  return `${text.slice(0, last.index + last[0].length)} … [cut at ${MAX_WORDS} words; narrow with a locator such as BR3, step 2, AF1]`;
}

export function indexTab(text, format = DEFAULT_FORMAT) {
  return parseTab(text, format).map((useCase) => ({ id: useCase.id, title: useCase.title, words: countWords(useCase.lines.join(" ")) }));
}

function section(useCase, field, text, locator) {
  const label = [useCase.id, field?.name, locator].filter(Boolean).join(" · ");
  return { label, text: capWords(text) };
}

function locatorPattern(locator) {
  const step = locator.match(/^step (\d+)$/i);
  if (step) return { define: new RegExp(`^${step[1]}\\. `), mention: null };
  if (/^(BR|AF|EF)\d+[A-Z]?$/.test(locator)) return { define: new RegExp(`^•\\s*${locator} \\(|\\(${locator}\\b`), mention: new RegExp(`\\b${locator}\\b`) };
  if (/^#\d+$/.test(locator)) return { define: new RegExp(`(^|\\s)${locator}(\\D|$)`), mention: null };
  return null;
}

function tableRow(useCase, locator) {
  const cells = useCase.lines.map((line) => line.trim()).filter(Boolean);
  const header = cells.indexOf("#");
  if (header === -1) return null;
  const width = cells.slice(header + 1).findIndex((cell) => /^\d+$/.test(cell)) + 1;
  const start = cells.indexOf(locator.slice(1), header + width);
  if (width < 2 || start === -1) return null;
  return section(useCase, null, cells.slice(start, start + width).join(" | "), locator);
}

function searchLines(useCase, fields, matcher, locator) {
  const hits = [];
  for (const field of fields) {
    for (const line of field.lines) if (matcher.test(line)) hits.push(section(useCase, field, line, locator));
  }
  return hits;
}

export function detectTabWarnings(input, format = DEFAULT_FORMAT) {
  const useCases = typeof input === "string" ? parseTab(input, format) : Array.isArray(input) ? input : [];
  const warnings = [];
  const idCounts = new Map();
  for (const uc of useCases) idCounts.set(uc.id, (idCounts.get(uc.id) ?? 0) + 1);
  for (const [id, count] of idCounts) {
    if (count > 1) warnings.push(`WARN: duplicate use case heading "${id}" appears ${count} times in tab`);
  }
  for (const uc of useCases) {
    const ruleCounts = new Map();
    for (const field of uc.fields ?? []) {
      for (const line of field.lines ?? []) {
        const m = /^(?:[-*•]\s*|\()((?:BR|AF|EF)\d+[A-Za-z]?)\b/.exec(line.trim());
        if (m) ruleCounts.set(m[1], (ruleCounts.get(m[1]) ?? 0) + 1);
      }
    }
    for (const [rid, count] of ruleCounts) {
      if (count > 1) warnings.push(`WARN: duplicate rule "${rid}" inside ${uc.id} (${count} definitions)`);
    }
  }
  return warnings;
}

export function findSections(text, query, format = DEFAULT_FORMAT) {
  const useCases = parseTab(text, format);
  if (!useCases.length) return { hits: [], tried: noUseCase(format), warnings: [] };
  const warnings = detectTabWarnings(useCases);
  const named = useCases.map((useCase) => useCase.id).filter((id) => query === id || query.startsWith(`${id} `)).sort((a, b) => b.length - a.length)[0];
  const id = named ?? query.match(UC_ID)?.[0];
  const rest = (named ? query.slice(named.length) : query.replace(UC_ID, "")).trim();
  if (!id) {
    const needle = rest.toLowerCase();
    const hits = useCases.flatMap((useCase) => searchLines(useCase, useCase.fields, { test: (line) => line.toLowerCase().includes(needle) })).slice(0, MAX_TEXT_HITS);
    return { hits, tried: `text "${rest}" in ${useCases.length} use cases (no line)`, warnings };
  }
  const matchedUseCases = useCases.filter((candidate) => candidate.id === id);
  if (!matchedUseCases.length) return { hits: [], tried: `${id} not in tab (headings: ${useCases.map((candidate) => candidate.id).join(", ") || "none"})`, warnings };
  const collectForUseCase = (useCase, dupIdx) => {
    const ucView = matchedUseCases.length > 1 ? { ...useCase, id: `${useCase.id}#${dupIdx + 1}` } : useCase;
    if (!rest) return useCase.fields.map((field) => section(ucView, field, field.lines.join("\n")));
    const field = useCase.fields.find((candidate) => rest.toLowerCase().startsWith(candidate.name.toLowerCase()));
    const locator = field ? rest.slice(field.name.length).trim() : rest;
    const scope = field ? [field] : useCase.fields;
    if (field && !locator) return [section(ucView, field, field.lines.join("\n"))];
    const row = /^#\d+$/.test(locator) ? tableRow(ucView, locator) : null;
    if (row) return [row];
    const pattern = locatorPattern(locator);
    if (pattern) {
      const defining = searchLines(ucView, scope, pattern.define, locator);
      return defining.length || !pattern.mention ? defining : searchLines(ucView, scope, pattern.mention, locator);
    }
    const needle = locator.toLowerCase();
    return searchLines(ucView, scope, { test: (line) => line.toLowerCase().includes(needle) });
  };
  const allHits = matchedUseCases.flatMap((uc, idx) => collectForUseCase(uc, idx));
  return {
    hits: allHits,
    tried: rest ? `${id} found; query "${rest}" (no matching line)` : `${id} found`,
    warnings,
  };
}

function normalise(text) {
  return text.replace(/\s+/g, " ").trim();
}

export function quoteInText(quote, text) {
  const needle = normalise(quote);
  return needle.length > 0 && normalise(cleanLines(text).join("\n")).includes(needle);
}

export function quoteCount(quote, text) {
  const needle = normalise(quote).toLowerCase();
  if (!needle) return 0;
  return cleanLines(text).reduce((count, line) => count + normalise(line).toLowerCase().split(needle).length - 1, 0);
}

const DEFAULT_SHARD_HEADING_RE = /^(?:#{1,3}\s+(.+)|((?:UC_[A-Z]{2,}_[A-Z0-9]+):\s*\S.*))$/;

function shardSlug(title, index) {
  const base = String(title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `${String(index + 1).padStart(2, "0")}-${base || "section"}`;
}

function splitPreservingNewlines(normalized) {
  if (!normalized) return [];
  const rawLines = normalized.split("\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const count = hasTrailingNewline ? rawLines.length - 1 : rawLines.length;
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    const suffix = i < count - 1 || hasTrailingNewline ? "\n" : "";
    lines.push({ text: rawLines[i], raw: `${rawLines[i]}${suffix}` });
  }
  return lines;
}

export function shardDocumentLossless(text, { maxShardBytes = SHARD_THRESHOLD_BYTES, headingRe = DEFAULT_SHARD_HEADING_RE } = {}) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  const totalBytes = Buffer.byteLength(normalized, "utf8");
  const sourceSha256 = createHash("sha256").update(normalized, "utf8").digest("hex");
  const lineEntries = splitPreservingNewlines(normalized);
  if (!lineEntries.length) {
    return {
      needsSharding: false,
      thresholdBytes: maxShardBytes,
      totalBytes: 0,
      totalLines: 0,
      sourceSha256,
      shards: [],
      toc: "# Document TOC (empty)\n",
    };
  }
  const sections = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let current = { title: "Preamble", startIdx: 0, endIdx: 0 };

  const safeHeadingRe = new RegExp(headingRe.source, headingRe.flags.replace(/[gy]/g, ""));
  for (let i = 0; i < lineEntries.length; i += 1) {
    const line = lineEntries[i].text;
    const tickOpen = /^ {0,3}(`{3,})([^`]*)$/.exec(line);
    const tildeOpen = !tickOpen ? /^ {0,3}(~{3,})(.*)$/.exec(line) : null;
    if (!inFence && (tickOpen || tildeOpen)) {
      const m = tickOpen || tildeOpen;
      inFence = true;
      fenceChar = m[1][0];
      fenceLen = m[1].length;
    } else if (inFence) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
      }
    } else {
      const hm = safeHeadingRe.exec(line);
      if (hm) {
        const headingTitle = (hm[1] || hm[2] || line).trim();
        if (i > current.startIdx) {
          current.endIdx = i - 1;
          sections.push(current);
          current = { title: headingTitle, startIdx: i, endIdx: i };
        } else {
          current.title = headingTitle;
        }
      }
    }
    current.endIdx = i;
  }
  sections.push(current);

  const boundedSections = [];
  const cap = Number.isInteger(maxShardBytes) && maxShardBytes > 0 ? maxShardBytes : SHARD_THRESHOLD_BYTES;
  for (const sec of sections) {
    let chunkStart = sec.startIdx;
    let chunkBytes = 0;
    let part = 0;
    for (let i = sec.startIdx; i <= sec.endIdx; i += 1) {
      const lb = Buffer.byteLength(lineEntries[i].raw, "utf8");
      if (chunkBytes > 0 && chunkBytes + lb > cap) {
        boundedSections.push({
          title: part === 0 ? sec.title : `${sec.title} (part ${part + 1})`,
          startIdx: chunkStart,
          endIdx: i - 1,
        });
        part += 1;
        chunkStart = i;
        chunkBytes = lb;
      } else {
        chunkBytes += lb;
      }
    }
    boundedSections.push({
      title: part === 0 ? sec.title : `${sec.title} (part ${part + 1})`,
      startIdx: chunkStart,
      endIdx: sec.endIdx,
    });
  }

  const shards = boundedSections.map((sec, idx) => {
    const startLine = sec.startIdx + 1;
    const endLine = sec.endIdx + 1;
    const content = lineEntries
      .slice(sec.startIdx, sec.endIdx + 1)
      .map((entry) => entry.raw)
      .join("");
    const pin = createLineRangePin(normalized, startLine, endLine);
    return {
      index: idx + 1,
      id: shardSlug(sec.title, idx),
      title: sec.title,
      startLine,
      endLine,
      byteLength: Buffer.byteLength(content, "utf8"),
      pin,
      content,
    };
  });

  const tocLines = [
    `# Sharded Document TOC (${shards.length} shards · ${totalBytes} bytes · sha256:${sourceSha256.slice(0, 12)})`,
    "",
    "| # | Shard | Section | Lines | Bytes | Pin Digest |",
    "|---|-------|---------|-------|-------|------------|",
    ...shards.map((s) => `| ${s.index} | \`${s.id}\` | ${s.title.replace(/\|/g, "\\|")} | L${s.startLine}-L${s.endLine} | ${s.byteLength} | \`${s.pin.digest.slice(0, 12)}\` |`),
    "",
  ];

  return {
    needsSharding: totalBytes > cap,
    thresholdBytes: cap,
    totalBytes,
    totalLines: lineEntries.length,
    sourceSha256,
    shards,
    toc: tocLines.join("\n"),
  };
}

export function reconstructShards(shards) {
  return (Array.isArray(shards) ? shards : []).map((s) => String(s?.content ?? "")).join("");
}

export function verifyLosslessShards(originalText, shards) {
  const normalized = String(originalText ?? "").replace(/\r\n/g, "\n");
  const expectedSha = createHash("sha256").update(normalized, "utf8").digest("hex");
  const rebuilt = reconstructShards(shards);
  const rebuiltSha = createHash("sha256").update(rebuilt, "utf8").digest("hex");
  const errors = [];
  if (expectedSha !== rebuiltSha) {
    errors.push(`lossless reconstruction mismatch: expected sha256:${expectedSha.slice(0, 12)}, got ${rebuiltSha.slice(0, 12)}`);
  }
  for (const shard of Array.isArray(shards) ? shards : []) {
    const check = verifyLineRangePin(normalized, shard.pin);
    if (check.status !== "exact") {
      errors.push(`shard ${shard.id} pin verification failed: ${check.status}`);
    }
  }
  return { ok: errors.length === 0, expectedSha, rebuiltSha, errors };
}

export async function fetchTab(doc, tab, { timeout } = {}) {
  const url = `https://docs.google.com/document/d/${encodeURIComponent(doc)}/export?format=txt${tab === undefined ? "" : `&tab=${encodeURIComponent(tab)}`}`;
  const { response, text: body } = await send(url, { method: "GET", redirect: "follow" }, timeout);
  if (!response.ok || /^\s*<(!doctype|html)/i.test(body)) {
    throw new Error(`PRD ${doc}${tab === undefined ? "" : ` tab ${tab}`} is not readable without login (HTTP ${response.status}); ask the user to share the doc by link or export the ${tab === undefined ? "doc" : "tab"}`);
  }
  return body;
}

async function workingMap() {
  const { resolveMap } = await import("./project-map.mjs");
  return resolveMap(process.cwd())?.map;
}

async function main([command, doc, ...args]) {
  if (command === "shard") {
    if (!doc || !existsSync(doc)) {
      console.error("usage: prd-section.mjs shard <file> [--max-bytes <n>] [--json]");
      process.exit(2);
    }
    let maxBytes = SHARD_THRESHOLD_BYTES;
    let asJson = false;
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "--json") asJson = true;
      else if (args[i] === "--max-bytes" && args[i + 1]) maxBytes = Number(args[++i]);
      else if (args[i].startsWith("--max-bytes=")) maxBytes = Number(args[i].slice(12));
      else {
        console.error("usage: prd-section.mjs shard <file> [--max-bytes <n>] [--json]");
        process.exit(2);
      }
    }
    if (!Number.isInteger(maxBytes) || maxBytes < 256) {
      console.error("prd-section shard: --max-bytes must be an integer >= 256");
      process.exit(2);
    }
    const raw = readFileSync(doc, "utf8");
    const result = shardDocumentLossless(raw, { maxShardBytes: maxBytes });
    if (asJson) console.log(JSON.stringify(result, null, 2));
    else console.log(result.toc);
    return;
  }
  const map = await workingMap();
  const wholeDoc = Boolean(map?.prd?.doc) && !Object.keys(map.prd.tabs ?? {}).length;
  const [tab, ...queryWords] = command === "find" && wholeDoc ? [undefined, ...args] : args;
  if (!["index", "find"].includes(command) || !doc || (command === "index" && args.length > 1) || (command === "find" && !queryWords.length)) {
    console.error("usage: prd-section.mjs index <doc-id> [<tab-id>] | find <doc-id> [<tab-id>] <UC_XX_nn [BRn|AFn|step n|#n|field]|text> | shard <file> [--max-bytes <n>] [--json]");
    process.exit(2);
  }
  const format = prdFormat(map);
  const text = await fetchTab(doc, tab);
  const where = tab === undefined ? doc : `${doc} ${tab}`;
  if (command === "index") {
    const parsedUcs = parseTab(text, format);
    const entries = parsedUcs.map((useCase) => ({ id: useCase.id, title: useCase.title, words: countWords(useCase.lines.join(" ")) }));
    if (!entries.length) {
      console.log(`0 use cases in ${where}: ${noUseCase(format)}`);
      process.exit(1);
    }
    for (const w of detectTabWarnings(parsedUcs)) console.error(w);
    for (const entry of entries) console.log(`${entry.id}: ${entry.title} · ${entry.words} words`);
    return;
  }
  const query = queryWords.join(" ");
  const { hits, tried, warnings = [] } = findSections(text, query, format);
  for (const w of warnings) console.error(w);
  if (!hits.length) {
    console.log(`0 hits for "${query}" in ${where}. tried: ${tried}`);
    process.exit(1);
  }
  for (const hit of hits) console.log(`## ${hit.label}\n${hit.text}\n`);
}

export function run() {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`prd-section: ${error.message}`);
    process.exit(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

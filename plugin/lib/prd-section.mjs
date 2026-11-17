import { pathToFileURL } from "node:url";
import { send } from "./api-request.mjs";

export const MAX_WORDS = 400;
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

export function findSections(text, query, format = DEFAULT_FORMAT) {
  const useCases = parseTab(text, format);
  if (!useCases.length) return { hits: [], tried: noUseCase(format) };
  const named = useCases.map((useCase) => useCase.id).filter((id) => query === id || query.startsWith(`${id} `)).sort((a, b) => b.length - a.length)[0];
  const id = named ?? query.match(UC_ID)?.[0];
  const rest = (named ? query.slice(named.length) : query.replace(UC_ID, "")).trim();
  if (!id) {
    const needle = rest.toLowerCase();
    const hits = useCases.flatMap((useCase) => searchLines(useCase, useCase.fields, { test: (line) => line.toLowerCase().includes(needle) })).slice(0, MAX_TEXT_HITS);
    return { hits, tried: `text "${rest}" in ${useCases.length} use cases (no line)` };
  }
  const useCase = useCases.find((candidate) => candidate.id === id);
  if (!useCase) return { hits: [], tried: `${id} not in tab (headings: ${useCases.map((candidate) => candidate.id).join(", ") || "none"})` };
  if (!rest) return { hits: useCase.fields.map((field) => section(useCase, field, field.lines.join("\n"))), tried: `${id} found` };
  const field = useCase.fields.find((candidate) => rest.toLowerCase().startsWith(candidate.name.toLowerCase()));
  const locator = field ? rest.slice(field.name.length).trim() : rest;
  const scope = field ? [field] : useCase.fields;
  if (field && !locator) return { hits: [section(useCase, field, field.lines.join("\n"))], tried: `${id} found` };
  const row = /^#\d+$/.test(locator) ? tableRow(useCase, locator) : null;
  if (row) return { hits: [row], tried: `${id} found` };
  const pattern = locatorPattern(locator);
  if (pattern) {
    const defining = searchLines(useCase, scope, pattern.define, locator);
    const hits = defining.length || !pattern.mention ? defining : searchLines(useCase, scope, pattern.mention, locator);
    return { hits, tried: `${id} found; locator "${locator}" (no defining or mentioning line${field ? ` in ${field.name}` : ""})` };
  }
  const needle = locator.toLowerCase();
  return { hits: searchLines(useCase, scope, { test: (line) => line.toLowerCase().includes(needle) }), tried: `${id} found; text "${locator}" (no line)` };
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
  const map = await workingMap();
  const wholeDoc = Boolean(map?.prd?.doc) && !Object.keys(map.prd.tabs ?? {}).length;
  const [tab, ...queryWords] = command === "find" && wholeDoc ? [undefined, ...args] : args;
  if (!["index", "find"].includes(command) || !doc || (command === "index" && args.length > 1) || (command === "find" && !queryWords.length)) {
    console.error("usage: prd-section.mjs index <doc-id> [<tab-id>] | find <doc-id> [<tab-id>] <UC_XX_nn [BRn|AFn|step n|#n|field]|text>   (find takes no tab id when the project map has prd.doc without prd.tabs; the map's prd.heading and prd.fields set the use case format)");
    process.exit(2);
  }
  const format = prdFormat(map);
  const text = await fetchTab(doc, tab);
  const where = tab === undefined ? doc : `${doc} ${tab}`;
  if (command === "index") {
    const entries = indexTab(text, format);
    if (!entries.length) {
      console.log(`0 use cases in ${where}: ${noUseCase(format)}`);
      process.exit(1);
    }
    for (const entry of entries) console.log(`${entry.id}: ${entry.title} · ${entry.words} words`);
    return;
  }
  const query = queryWords.join(" ");
  const { hits, tried } = findSections(text, query, format);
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

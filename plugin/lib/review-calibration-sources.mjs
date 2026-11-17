import { createHash } from "node:crypto";
import { client } from "./figma-comments.mjs";
import { snapshotHashes } from "./figma-read.mjs";
import { fetchTab, findSections, prdFormat } from "./prd-section.mjs";

export function sectionPin(hits, tried = "") {
  if (!hits.length) throw new Error(`0 hits${tried ? `; tried: ${tried}` : ""}`);
  if (hits.some((hit) => hit.text.includes("[cut at "))) throw new Error("the section is cut at 400 words; narrow the locator to a BR, step, AF or field");
  const text = hits.map((hit) => hit.text).join("\n").replace(/\s+/g, " ").trim();
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function tabFor(map, id) {
  const tabs = Object.values(map?.prd?.tabs ?? {});
  if (!map?.prd?.doc || !tabs.length) throw new Error("pins read a Google Doc PRD with prd.doc and prd.tabs, and this map has none");
  const tab = tabs.filter((entry) => typeof entry.uc === "string" && id.startsWith(`${entry.uc}_`)).sort((a, b) => b.uc.length - a.uc.length)[0];
  if (tab) return tab.tab;
  if (tabs.length === 1) return tabs[0].tab;
  throw new Error(`no tab of prd.tabs has a uc prefix for ${id}; set uc on that epic's tab in the map`);
}

async function prdPins(terms, map) {
  const readings = {};
  const tabs = new Map();
  for (const term of terms) {
    try {
      const query = term.slice("prd:".length);
      const tab = tabFor(map, query.split(" ")[0]);
      if (!tabs.has(tab)) tabs.set(tab, fetchTab(map.prd.doc, tab));
      const { hits, tried } = findSections(await tabs.get(tab), query, prdFormat(map));
      readings[term] = hits.length ? { pin: sectionPin(hits) } : { pin: null, reason: `0 hits; tried: ${tried}` };
    } catch (error) {
      readings[term] = { error: error.message };
    }
  }
  return readings;
}

async function figmaPins(terms) {
  if (!terms.length) return {};
  try {
    const hashes = await snapshotHashes(client({}), terms.map((term) => term.slice("figma:".length)));
    return Object.fromEntries(terms.map((term) => [term, hashes[term.slice("figma:".length)] ? { pin: hashes[term.slice("figma:".length)].slice(0, 12) } : { pin: null, reason: "node not found" }]));
  } catch (error) {
    return Object.fromEntries(terms.map((term) => [term, { error: error.message }]));
  }
}

export async function readPins(terms, map) {
  const unique = [...new Set(terms)];
  return { ...(await prdPins(unique.filter((term) => term.startsWith("prd:")), map)), ...(await figmaPins(unique.filter((term) => term.startsWith("figma:")))) };
}

export const describeReading = (term, reading) => `pin: \`${term}\` ${reading.pin ?? `(${reading.error ? `unreadable: ${reading.error}` : `gone: ${reading.reason}`})`}`;

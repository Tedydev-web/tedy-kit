import { homedir } from "node:os";
import { join } from "node:path";

const LINK = /\bOP#(\d+)\b|\/work_packages\/(\d+)\b/g;
const KIT_BODY_HEADER = /^OP#(\d+)\r?\n(?:<!-- task read at |\r?\nTask read at )/;

export const type = "openproject";
export const label = "OpenProject";
export const cli = "openproject.mjs";
export const readVerbs = Object.freeze(["get", "list", "evidence"]);
export const writeVerbs = Object.freeze(["apply"]);
export const applyVerbs = Object.freeze(["set", "comment", "comment-edit", "relation", "relation-delete", "rollback"]);

export const ref = Object.freeze({
  example: "OP#<id>",
  noneExample: "OP#none: <reason>",
  hasRef: (body) => /\bOP#\d+\b/.test(body),
  hasNone: (body) => /^OP#none:[ \t]*\S/.test(body),
  first: (text) => text?.match(/\bOP#(\d+)\b/)?.[1],
  format: (id) => `OP#${id}`,
});

export const linkedIds = (text) => {
  const body = String(text ?? "");
  const header = body.match(KIT_BODY_HEADER);
  if (header) return [Number(header[1])];
  return [...new Set([...body.matchAll(LINK)].map((match) => Number(match[1] ?? match[2])))];
};

export const runtime = () => import("./status.mjs");

export const token = Object.freeze({
  file: join(homedir(), ".config", "op", "config.json"),
  patterns: Object.freeze([/\.config\/op\/config\.json/, /["']op["']\s*[,/+]\s*["']config\.json["']/]),
  host: (read) => new URL(JSON.parse(read()).url).host,
  reason: "tedy gate: the OpenProject token stays inside the kit's tracker scripts, and every tracker write goes through `openproject.mjs` (preview/apply, set, comment) so it gets the form check, lock, sidecar and read-back (plugin/trackers/openproject/reference.md). If the script lacks what you need, stop and tell the user; never write around it.",
});

function oneItemSummary(verb, positional, flags, body) {
  const [first, second] = positional;
  if (verb === "comment") return `OP #${first} comment${body}`;
  if (verb === "comment-edit") return `OP comment-edit ${first}${body}`;
  if (verb === "set") {
    const fields = Object.entries(flags).filter(([key]) => !["apply", "lock"].includes(key)).map(([key, value]) => `${key}=${value}`);
    return `OP #${first} set ${fields.join(", ")}`;
  }
  if (verb === "relation") return `OP #${first} ${flags.type ?? "relation"} #${second}`;
  if (verb === "relation-delete") return `OP relation-delete ${first}`;
  if (verb === "rollback") return `OP rollback${flags.delete ? " --delete" : ""}`;
  return null;
}

export function summarize(verb, positional, flags, { body, excerpt, readJson }) {
  if (verb === "apply") {
    const drafts = readJson(positional[0]);
    const list = Array.isArray(drafts) ? drafts : [];
    const shown = list.slice(0, 3).map((draft) => `${draft?.id ? `#${draft.id} ` : ""}«${excerpt(draft?.subject)}»`).join(", ");
    return `OP apply ${list.length} task ${shown}${list.length > 3 ? ", …" : ""}`.trim();
  }
  return oneItemSummary(verb, positional, flags, body) ?? `OP ${verb}`;
}

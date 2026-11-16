import { homedir } from "node:os";
import { join } from "node:path";

const LINK = /\bOP#(\d+)\b|\/work_packages\/(\d+)\b/g;
const KIT_BODY_HEADER = /^OP#(\d+)\r?\n\r?\nTask read at /;

export const type = "openproject";
export const label = "OpenProject";
export const cli = "openproject.mjs";
export const writeVerbs = Object.freeze(["apply"]);
export const applyVerbs = Object.freeze(["set", "comment", "comment-edit", "relation", "relation-delete", "rollback"]);

export const ref = Object.freeze({
  example: "OP#<id>",
  noneExample: "OP#none: <reason>",
  hasRef: (body) => /\bOP#\d+\b/.test(body),
  hasNone: (body) => /^OP#none:[ \t]*\S/.test(body),
  first: (text) => text?.match(/\bOP#(\d+)\b/)?.[1],
});

export const linkedIds = (text) => {
  const body = String(text ?? "");
  const header = body.match(KIT_BODY_HEADER);
  if (header) return [Number(header[1])];
  return [...new Set([...body.matchAll(LINK)].map((match) => Number(match[1] ?? match[2])))];
};

export const token = Object.freeze({
  file: join(homedir(), ".config", "op", "config.json"),
  patterns: Object.freeze([/\.config\/op\/config\.json/, /["']op["']\s*[,/+]\s*["']config\.json["']/]),
});

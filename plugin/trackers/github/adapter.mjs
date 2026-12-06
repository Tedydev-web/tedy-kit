const REF = /(?:^|[^\w&/#`.-])((?:[\w.-]{1,100}\/[\w.-]{1,100})?)#(\d+)\b/g;
const URL_REF = /https:\/\/github\.com\/([\w.-]{1,100}\/[\w.-]{1,100})\/issues\/(\d+)\b/g;
const KIT_BODY_HEADER = /^([\w.-]{1,100}\/[\w.-]{1,100})#(\d+)\r?\n(?:<!-- task read at |\r?\nTask read at )/;
const ISSUE_ENDPOINT = /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/issues(?:\/|$|\?)/;
const ISSUE_MUTATION = /\b(?:createIssue|updateIssue|closeIssue|reopenIssue|deleteIssue|transferIssue|pinIssue|unpinIssue|updateIssueComment|deleteIssueComment|addSubIssue|removeSubIssue|reprioritizeSubIssue|addBlockedBy|removeBlockedBy|updateIssueIssueType)\b/;

export const type = "github";
export const label = "GitHub Issues";
export const cli = "github-issues.mjs";
export const readVerbs = Object.freeze(["get", "list"]);
export const writeVerbs = Object.freeze(["apply"]);
export const applyVerbs = Object.freeze(["set", "comment", "relation", "rollback"]);

export const refsIn = (text) => {
  const body = String(text ?? "");
  const header = body.match(KIT_BODY_HEADER);
  if (header) return [{ repo: header[1].toLowerCase(), number: Number(header[2]) }];
  const found = [...body.matchAll(REF)].map((match) => ({ repo: match[1] ? match[1].toLowerCase() : null, number: Number(match[2]) }));
  const linked = [...body.matchAll(URL_REF)].map((match) => ({ repo: match[1].toLowerCase(), number: Number(match[2]) }));
  return [...found, ...linked];
};

export const ref = Object.freeze({
  example: "owner/name#<n> or #<n>",
  noneExample: "#none: <reason>",
  hasRef: (body) => refsIn(body).length > 0,
  hasNone: (body) => /^#none:[ \t]*\S/.test(body),
  first: (text) => {
    const found = refsIn(text)[0];
    return found ? String(found.number) : undefined;
  },
  format: (id) => `#${id}`,
});

export const linkedIds = (text) => [...new Set(refsIn(text).map((found) => found.number))];

export const ownsGhWrite = (args) => {
  const words = args.filter((word) => !word.startsWith("-"));
  if (words[0] === "issue") return true;
  return words[0] === "api" && args.some((word) => ISSUE_ENDPOINT.test(word) || ISSUE_MUTATION.test(word));
};

export const rawWriteReason = "tedy gate: this project tracks work in GitHub Issues, so every issue write (create, edit, comment, close, labels, sub-issues) goes through `github-issues.mjs` (preview, then --apply), which checks the drafts, the status labels and the version it previewed, and reads the result back (plugin/trackers/github/reference.md). Reading with gh (issue view, issue list, GET) stays open. If the script lacks what you need, stop and tell the user; never write around it.";

export const runtime = () => import("./status.mjs");

export const token = null;

function oneItemSummary(verb, positional, flags, body) {
  const [first, second] = positional;
  if (verb === "comment") return `GitHub #${first} comment${body}`;
  if (verb === "set") {
    const fields = Object.entries(flags).filter(([key]) => !["apply", "lock"].includes(key)).map(([key, value]) => `${key}=${value}`);
    return `GitHub #${first} set ${fields.join(", ")}`;
  }
  if (verb === "relation") return `GitHub #${first} ${flags.type ?? "relation"} #${second}`;
  if (verb === "rollback") return "GitHub rollback";
  return null;
}

export function summarize(verb, positional, flags, { body, excerpt, readJson }) {
  if (verb === "apply") {
    const drafts = readJson(positional[0]);
    const list = Array.isArray(drafts) ? drafts : [];
    const shown = list.slice(0, 3).map((draft) => `${draft?.id ? `#${draft.id} ` : ""}«${excerpt(draft?.subject)}»`).join(", ");
    return `GitHub apply ${list.length} issue ${shown}${list.length > 3 ? ", …" : ""}`.trim();
  }
  return oneItemSummary(verb, positional, flags, body) ?? `GitHub ${verb}`;
}

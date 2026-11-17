import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { STATE_DIR } from "../../lib/state-dir.mjs";
import { flowOf } from "../../lib/status-flow.mjs";
import { api, apiPages, unlessMissing } from "./gh.mjs";

export const OPEN = "open";
export const CLOSED = "closed";
const REPO = /^[\w.-]+\/[\w.-]+$/;

export function repoOf(tracker, flags = {}) {
  const repo = flags.repo ?? tracker?.repo;
  if (!repo) throw new Error("no --repo and no tracker.repo (owner/name) in the project map");
  if (!REPO.test(repo)) throw new Error(`tracker.repo must be owner/name, not "${repo}"`);
  return repo;
}

export function statusLabels(tracker) {
  const steps = Object.values(flowOf(tracker ?? {}));
  const named = steps.flatMap((step) => [step.start, step.review, step.merged, step.revert, ...Object.values(step.by_role ?? {}).map((role) => role.merged)]).flat();
  return new Set([...named, ...(tracker?.not_started ?? [])].filter((status) => typeof status === "string" && status !== OPEN && status !== CLOSED));
}

export const labelNames = (issue) => (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name));

export const statusOf = (issue, labels) => (issue.state === CLOSED ? CLOSED : (labelNames(issue).find((name) => labels.has(name)) ?? OPEN));

export const typeOf = (issue) => issue.type?.name ?? "Issue";

export function readIssue(repo, number) {
  const issue = api(`repos/${repo}/issues/${number}`);
  if (issue.pull_request) throw new Error(`#${number} in ${repo} is a pull request, not an issue`);
  return issue;
}

export const describe = (issue, labels) => `#${issue.number} "${issue.title}" [${statusOf(issue, labels)}]`;

export function statusWrites(issue, status, labels) {
  const current = statusOf(issue, labels);
  const remove = labelNames(issue).filter((name) => labels.has(name) && name !== status);
  const add = status !== OPEN && status !== CLOSED && !labelNames(issue).includes(status) ? [status] : [];
  const state = status === CLOSED ? CLOSED : OPEN;
  return { current, remove, add, state: issue.state === state ? null : state };
}

export function writeStatus(repo, issue, status, labels) {
  const plan = statusWrites(issue, status, labels);
  if (plan.state) api(`repos/${repo}/issues/${issue.number}`, { method: "PATCH", body: plan.state === CLOSED ? { state: CLOSED, state_reason: "completed" } : { state: OPEN } });
  for (const name of plan.remove) api(`repos/${repo}/issues/${issue.number}/labels/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (plan.add.length) api(`repos/${repo}/issues/${issue.number}/labels`, { method: "POST", body: { labels: plan.add } });
}

export function missingLabels(repo, wanted) {
  return [...new Set(wanted)].filter((name) => !unlessMissing(() => api(`repos/${repo}/labels/${encodeURIComponent(name)}`)));
}

export const assignable = (repo, login) =>
  unlessMissing(() => {
    api(`repos/${repo}/assignees/${encodeURIComponent(login)}`);
    return true;
  }) === true;

export const RELATIONS = {
  parent: {
    current: (repo, from, to) => unlessMissing(() => api(`repos/${repo}/issues/${to}/parent`))?.number === from,
    shown: (repo, from, to) => `#${to} parent ${unlessMissing(() => api(`repos/${repo}/issues/${to}/parent`))?.number ?? "none"} → #${from}`,
    write: (repo, from, to) => api(`repos/${repo}/issues/${from}/sub_issues`, { method: "POST", body: { sub_issue_id: readIssue(repo, to).id, replace_parent: true } }),
  },
  relates: {
    current: (repo, from, to) => apiPages(`repos/${repo}/issues/${from}/relates_to?per_page=100`).some((one) => one.number === to),
    shown: (repo, from, to) => `#${from} relates to #${to}`,
    write: (repo, from, to) => api(`repos/${repo}/issues/${from}/relates_to`, { method: "POST", body: { issue_id: readIssue(repo, to).id } }),
  },
  blocks: {
    current: (repo, from, to) => apiPages(`repos/${repo}/issues/${to}/dependencies/blocked_by?per_page=100`).some((one) => one.number === from),
    shown: (repo, from, to) => `#${from} blocks #${to}`,
    write: (repo, from, to) => api(`repos/${repo}/issues/${to}/dependencies/blocked_by`, { method: "POST", body: { issue_id: readIssue(repo, from).id } }),
  },
};

export const prBodyFrom = (repo, issue) => [`${repo}#${issue.number}`, "", `Task read at ${issue.updated_at}`, "", `## ${issue.title}`, "", (issue.body ?? "").trim()].join("\n").trim() + "\n";

const prBodyRecord = (body) => join(STATE_DIR, "pr-bodies", createHash("sha256").update(body.trim()).digest("hex"));

export function recordPrBody(body, number) {
  const path = prBodyRecord(body);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, String(number));
}

export const generatedPrBodyIssue = (body) => {
  const path = prBodyRecord(body);
  return existsSync(path) ? readFileSync(path, "utf8").trim() : null;
};

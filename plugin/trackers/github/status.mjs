import { refsIn } from "./adapter.mjs";
import { api, apiPages, unlessMissing } from "./gh.mjs";
import { repoOf, statusLabels, statusOf, typeOf } from "./issues.mjs";
export { generatedPrBodyIssue as generatedFor } from "./issues.mjs";

const prRepo = (pr) => pr.url?.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1].toLowerCase() ?? null;

export const linksIssue = (pr, repo, number) => refsIn(pr.body).some((found) => found.number === number && (found.repo ?? prRepo(pr)) === repo.toLowerCase());

export function connect() {
  return { request: async (path) => api(path), me: async () => api("user").id };
}

export const itemOf = (issue, labels) => ({
  id: issue.number,
  subject: issue.title,
  lock: statusOf(issue, labels),
  author: issue.user?.login ?? null,
  assigneeId: issue.assignees?.[0]?.id ?? null,
});

export async function gatherFacts(id, { request, listPrs, repos, tracker, started, merging = null, now = new Date().toISOString() }) {
  const repo = repoOf(tracker);
  const issue = await request(`repos/${repo}/issues/${id}`);
  if (issue.pull_request) throw new Error(`#${id} in ${repo} is a pull request, not an issue`);
  const labels = statusLabels(tracker);
  const prs = repos.flatMap((checkout) =>
    listPrs(checkout, id)
      .filter((pr) => linksIssue(pr, repo, Number(id)))
      .map((pr) => ({ repo: checkout.name, number: pr.number, state: pr.state.toLowerCase(), base: pr.baseRefName, integration: checkout.integration, title: pr.title, mergedAt: pr.mergedAt, url: pr.url }))
      .map((pr) => (merging?.repo === pr.repo && merging.number === pr.number && pr.state === "open" ? { ...pr, state: "merged", mergedAt: now } : pr)),
  );
  const author = issue.user?.login;
  const facts = { type: typeOf(issue), status: statusOf(issue, labels), authorRoles: [issue.author_association].filter(Boolean), started, assigneeIsAuthor: (issue.assignees ?? []).some((assignee) => assignee.login === author), prs };
  return { item: itemOf(issue, labels), facts };
}

export const statusPreview = (item, status, assignee) => `node <plugin>/scripts/github-issues.mjs set ${item.id} --status "${status}"${assignee ? ` --assignee "${assignee}"` : ""}`;

export const statusItem = (update, status, assignee, step) => ["github-issues.mjs", "set", String(update.id), "--status", status, ...(assignee ? ["--assignee", assignee] : []), "--apply", "--lock", [update.from, ...(update.via ?? []), update.to][step]];

export function doctor(tracker) {
  let repo;
  try {
    repo = repoOf(tracker);
  } catch (error) {
    return [{ check: "tracker repo", status: "fail", detail: error.message }];
  }
  let found;
  try {
    found = unlessMissing(() => api(`repos/${repo}`));
  } catch (error) {
    return [{ check: "tracker repo", status: "fail", detail: `${repo}: ${error.message}` }];
  }
  if (!found) return [{ check: "tracker repo", status: "fail", detail: `${repo} not found, or gh's account cannot read it` }];
  if (!found.has_issues) return [{ check: "tracker repo", status: "fail", detail: `${repo} has issues turned off` }];
  const have = new Set(apiPages(`repos/${repo}/labels?per_page=100`).map((label) => label.name));
  const missing = [...statusLabels(tracker)].filter((name) => !have.has(name));
  return [
    { check: "tracker repo", status: "ok", detail: `${found.full_name ?? repo} issues on` },
    missing.length ? { check: "status labels", status: "warn", detail: `${repo} lacks ${missing.join(", ")}; a status move to one of them is refused until the label exists` } : { check: "status labels", status: "ok", detail: `${statusLabels(tracker).size} in ${repo}` },
  ];
}

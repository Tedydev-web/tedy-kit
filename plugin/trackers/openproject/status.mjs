import { loadConfig } from "./client.mjs";
import { linkedIds } from "./adapter.mjs";
export { generatedPrBodyOp as generatedFor } from "./cli.mjs";

const userId = (link) => link?.href?.split("/").pop() ?? null;

export function connect() {
  const client = loadConfig();
  return { request: (path) => client.request(path), me: async () => (await client.request("/api/v3/users/me")).id };
}

export const itemOf = (workPackage) => ({
  id: workPackage.id,
  subject: workPackage.subject,
  lock: workPackage.lockVersion,
  author: workPackage._links.author?.title ?? null,
  assigneeId: Number(userId(workPackage._links.assignee)) || null,
});

export async function gatherFacts(id, { request, listPrs, repos, project, started, merging = null, now = new Date().toISOString() }) {
  const workPackage = await request(`/api/v3/work_packages/${id}`);
  const author = userId(workPackage._links.author);
  const filters = encodeURIComponent(JSON.stringify([{ project: { operator: "=", values: [String(project)] } }, { principal: { operator: "=", values: [author] } }]));
  const members = await request(`/api/v3/memberships?filters=${filters}`);
  const authorRoles = [...new Set(members._embedded.elements.flatMap((member) => (member._links.roles ?? []).map((role) => role.title)))];
  const prs = repos.flatMap((repo) =>
    listPrs(repo, id)
      .filter((pr) => linkedIds(pr.body).includes(Number(id)))
      .map((pr) => ({ repo: repo.name, number: pr.number, state: pr.state.toLowerCase(), base: pr.baseRefName, integration: repo.integration, title: pr.title, mergedAt: pr.mergedAt, url: pr.url }))
      .map((pr) => (merging?.repo === pr.repo && merging.number === pr.number && pr.state === "open" ? { ...pr, state: "merged", mergedAt: now } : pr)),
  );
  const facts = { type: workPackage._links.type.title, status: workPackage._links.status.title, authorRoles, started, assigneeIsAuthor: userId(workPackage._links.assignee) === author, prs };
  return { item: itemOf(workPackage), facts };
}

export const statusPreview = (item, status, assignee) => `node <plugin>/scripts/openproject.mjs set ${item.id} --status "${status}"${assignee ? ` --assignee "${assignee}"` : ""}`;

export const statusItem = (update, status, assignee, step) => ["openproject.mjs", "set", String(update.id), "--status", status, ...(assignee ? ["--assignee", assignee] : []), "--apply", "--lock", String(update.lock + step)];

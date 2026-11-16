import { loadConfig } from "./client.mjs";
export { generatedPrBodyOp as generatedFor } from "./cli.mjs";
import { linkedIds } from "./adapter.mjs";
import { planStatus } from "../../lib/status-flow.mjs";

const userId = (link) => link?.href?.split("/").pop() ?? null;

export function connect() {
  const client = loadConfig();
  return { request: (path) => client.request(path), me: async () => (await client.request("/api/v3/users/me")).id };
}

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
  return { workPackage, facts };
}

export function planLines({ workPackage, facts }, tracker) {
  const plan = planStatus(facts, tracker);
  const head = `#${workPackage.id} ${facts.type} [${facts.status}]`;
  if (plan.skip) return [`${head} skip: ${plan.skip} · ${workPackage.subject}`];
  const author = workPackage._links.author.title;
  const prs = facts.prs.filter((pr) => pr.base === pr.integration && pr.state !== "closed").map((pr) => `${pr.repo}#${pr.number}`);
  const assign = plan.assign === "author" ? `, assign ${author}` : "";
  const steps = [...(plan.via ?? []), plan.to];
  return [
    `${head} → ${steps.join(" → ")}${assign} · ${plan.event}${prs.length ? `: ${prs.join(", ")}` : ""} · ${workPackage.subject}`,
    ...steps.map((status) => `node <plugin>/scripts/openproject.mjs set ${workPackage.id} --status "${status}"${status === plan.to && plan.assign === "author" ? ` --assignee "${author}"` : ""}`),
  ];
}

const assigneeId = (workPackage) => Number(workPackage._links.assignee?.href?.split("/").pop()) || null;

export function sweepPlan({ gathered, meId, tracker }) {
  const updates = [];
  const skipped = [];
  for (const { id, workPackage, facts } of [...gathered].sort((a, b) => a.id - b.id)) {
    if (!workPackage) {
      skipped.push({ id, why: "not found" });
      continue;
    }
    if (assigneeId(workPackage) !== meId) {
      skipped.push({ id, why: "assigned to someone else" });
      continue;
    }
    const plan = planStatus(facts, tracker);
    if (plan.skip) skipped.push({ id, why: plan.skip });
    else {
      const prs = facts.prs.filter((pr) => pr.base === pr.integration && pr.state !== "closed");
      updates.push({ id, subject: workPackage.subject, type: facts.type, from: facts.status, via: plan.via ?? [], to: plan.to, assign: plan.assign === "author" ? workPackage._links.author.title : null, lock: workPackage.lockVersion, event: plan.event, prs });
    }
  }
  return { updates, skipped };
}

export const batchItems = (updates) =>
  updates.flatMap((update) => {
    const steps = [...(update.via ?? []), update.to];
    return steps.map((status, step) => ["openproject.mjs", "set", String(update.id), "--status", status, ...(status === update.to && update.assign ? ["--assignee", update.assign] : []), "--apply", "--lock", String(update.lock + step)]);
  });


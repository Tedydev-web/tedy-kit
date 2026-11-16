import { planStatus } from "./status-flow.mjs";

const openPrs = (facts) => facts.prs.filter((pr) => pr.base === pr.integration && pr.state !== "closed");

export function planLines({ item, facts }, tracker, runtime) {
  const plan = planStatus(facts, tracker);
  const head = `#${item.id} ${facts.type} [${facts.status}]`;
  if (plan.skip) return [`${head} skip: ${plan.skip} · ${item.subject}`];
  const prs = openPrs(facts).map((pr) => `${pr.repo}#${pr.number}`);
  const assignee = plan.assign === "author" ? item.author : null;
  const steps = [...(plan.via ?? []), plan.to];
  return [
    `${head} → ${steps.join(" → ")}${assignee ? `, assign ${assignee}` : ""} · ${plan.event}${prs.length ? `: ${prs.join(", ")}` : ""} · ${item.subject}`,
    ...steps.map((status) => runtime.statusPreview(item, status, status === plan.to ? assignee : null)),
  ];
}

export function sweepPlan({ gathered, meId, tracker }) {
  const updates = [];
  const skipped = [];
  for (const { id, item, facts } of [...gathered].sort((a, b) => a.id - b.id)) {
    if (!item) {
      skipped.push({ id, why: "not found" });
      continue;
    }
    if (item.assigneeId !== meId) {
      skipped.push({ id, why: "assigned to someone else" });
      continue;
    }
    const plan = planStatus(facts, tracker);
    if (plan.skip) skipped.push({ id, why: plan.skip });
    else updates.push({ id, subject: item.subject, type: facts.type, from: facts.status, via: plan.via ?? [], to: plan.to, assign: plan.assign === "author" ? item.author : null, lock: item.lock, event: plan.event, prs: openPrs(facts) });
  }
  return { updates, skipped };
}

export const batchItems = (updates, runtime) =>
  updates.flatMap((update) => [...(update.via ?? []), update.to].map((status, step) => runtime.statusItem(update, status, status === update.to ? update.assign : null, step)));

import { planStatus } from "./status-flow.mjs";

const openPrs = (facts) => facts.prs.filter((pr) => pr.base === pr.integration && pr.state !== "closed");

export function moveOf({ item, facts }, tracker) {
  const plan = planStatus(facts, tracker);
  if (plan.skip) return { skip: plan.skip };
  return { id: item.id, subject: item.subject, type: facts.type, from: facts.status, via: plan.via ?? [], to: plan.to, assign: plan.assign === "author" ? item.author : null, lock: item.lock, event: plan.event, prs: openPrs(facts) };
}

export function planLine({ item, facts }, move) {
  const head = `#${item.id} ${facts.type} [${facts.status}]`;
  if (move.skip) return `${head} skip: ${move.skip} · ${item.subject}`;
  const prs = move.prs.map((pr) => `${pr.repo}#${pr.number}`);
  return `${head} → ${[...move.via, move.to].join(" → ")}${move.assign ? `, assign ${move.assign}` : ""} · ${move.event}${prs.length ? `: ${prs.join(", ")}` : ""} · ${item.subject}`;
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
    const move = moveOf({ item, facts }, tracker);
    if (move.skip) skipped.push({ id, why: move.skip });
    else updates.push(move);
  }
  return { updates, skipped };
}

export const batchItems = (updates, runtime) =>
  updates.flatMap((update) => [...(update.via ?? []), update.to].map((status, step) => runtime.statusItem(update, status, status === update.to ? update.assign : null, step)));

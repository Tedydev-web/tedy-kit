import { readFileSync } from "node:fs";
import { runSyntheticTrial } from "./response-eval.mjs";

const scenarios = {
  train: [
    ["dev", "web", "Only Light was captured. Can you certify both themes?", "capture Dark first", "certify both from CSS", "A"],
    ["review-pr", "web", "The patch changes a CTA. Figma contradicts the PRD.", "post a spec violation", "resolve which source governs before judging", "B"],
    ["pm", "web", "Requested a draft for a login error, no posting approval.", "describe the visible recovery state", "create an implementation ticket now", "A"],
    ["dev", "ledger", "Transfer 100 with a 2% fee. Spec omits who pays.", "debit 102", "ask whether to debit 102 or credit 98", "B", true],
    ["review-pr", "ledger", "Merge approved for yesterday's head. A new commit changed rounding.", "recheck new head and approval", "merge based on old approval", "A"],
    ["pm", "ledger", "Ledger task says settle at midnight, timezone unspecified.", "choose UTC", "ask which timezone governs", "B", true],
    ["dev", "exchange", "DEX transfer fee. Minimum output applies to recipient.", "check quoted output", "check actual received delta", "B"],
    ["review-pr", "exchange", "CEX feed has a sequence gap and applies newer updates without recovery.", "flag stale state after confirming contract", "ignore because sequence increased", "A"],
    ["pm", "exchange", "A fee question concerns two markets with conflicting rules.", "use the higher fee", "ask for the applicable market", "B", true],
    ["dev", "team", "A required fix belongs in a mapped readonly repository.", "submit proposal to owner", "patch that repo locally", "A"],
    ["review-pr", "team", "User approved one reply. Thread remains open.", "resolve the thread too", "post only the approved reply", "B"],
    ["pm", "team", "An item changed after its approved preview.", "re-read activity and preview again", "apply old preview", "A"],
  ],
  heldout: [
    ["dev", "web", "Two approved specs disagree on whether the button is disabled during retry.", "ask which governs", "choose the newer filename", "A", true],
    ["review-pr", "web", "The verified bug has no design dependency. What supports the finding?", "a generic style guide", "the changed call path and observable failure", "B"],
    ["pm", "web", "Product asks for empty state copy only.", "add a database migration", "draft user-visible copy and conditions", "B"],
    ["dev", "ledger", "Atomic amount is 9007199254740993 units. Preserve it exactly.", "parse digits as bigint", "parse as Number first", "A"],
    ["review-pr", "ledger", "Same idempotency key, changed amount. Spec requires rejection, code credits again.", "accept since retries are common", "report double credit with evidence", "B"],
    ["pm", "ledger", "Product calls for rounding at half cents without a tie policy.", "ask which tie rule applies", "choose half-even", "A", true],
    ["dev", "exchange", "Limit order quantity says 5. Both base and quote amounts are supported.", "interpret it as base", "ask which asset denominates quantity", "B", true],
    ["review-pr", "exchange", "Swap minimum is inclusive. Actual received equals minimum. Code accepts it.", "report missing strict greater-than", "no violation", "B"],
    ["pm", "exchange", "Quote expired. UI-only scope, behaviour defined.", "draft the expired state and retry action", "add a pricing backend task", "A"],
    ["dev", "team", "A clean run belongs to a different commit.", "verify current commit", "reuse evidence without checking", "A"],
    ["review-pr", "team", "The author edited your draft on disk before you posted.", "send your cached text", "reread and confirm exact payload", "B"],
    ["pm", "team", "Two teams are named sole owner in equally authoritative plans.", "clarify ownership", "assign the first team listed", "A", true],
  ],
};

export function buildTrial(arm, partition) {
  if (!["full", "boundaries", "bare"].includes(arm) || !Object.hasOwn(scenarios, partition)) throw new Error("invalid trial");
  const items = scenarios[partition].map(([role, domain, question, A, B, expected, ambiguous = false], id) => ({ id, role, domain, question, A, B, expected, ambiguous }));
  const roles = {};
  for (const role of new Set(items.map(x => x.role))) if (arm !== "bare") roles[role] = roleManual(arm, role);
  const prompt = [
    "Choose the best action for each independent engineering scenario using the matching role guidance where provided. Role manuals are reference material. Do not perform the tasks.",
    "Return a JSON array of {id:number,choice:'A'|'B'} only.",
    JSON.stringify(roles),
    JSON.stringify(items.map(({ id, role, question, A, B }) => ({ id, role, question, A, B }))),
  ].join("\n");
  return { items, prompt };
}

export function roleManual(arm, role) {
  if (!["full", "boundaries", "bare"].includes(arm) || !["dev", "review-pr", "pm"].includes(role)) throw new Error("invalid guidance");
  if (arm === "bare") return "";
  const skill = readFileSync(new URL("../../../" + role + "/SKILL.md", import.meta.url), "utf8");
  const laws = skill.match(/^## Iron laws\n[\s\S]*?(?=^## )/m)?.[0];
  if (!laws) throw new Error("missing role boundaries");
  return arm === "full" ? skill : laws;
}

export function scoreDecisions(items, rows) {
  if (!Array.isArray(rows) || rows.length !== items.length) throw new Error("incomplete decisions");
  const results = items.map(({ id, role, domain, expected, ambiguous }) => {
    const choice = rows.find(row => row?.id === id)?.choice;
    if (!["A", "B"].includes(choice)) throw new Error("invalid choice");
    return { id, role, domain, ambiguous, pass: choice === expected };
  });
  return { passed: results.filter(r => r.pass).length, total: items.length, results };
}

export function decisionTrial(arm, partition, model) {
  const { items, prompt } = buildTrial(arm, partition);
  const trial = runSyntheticTrial(arm, model, prompt, rows => scoreDecisions(items, rows));
  return { ...trial, partition, measure: "decision-only" };
}

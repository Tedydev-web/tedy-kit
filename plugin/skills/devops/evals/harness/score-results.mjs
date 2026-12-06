import { twoSidedBetaCompare } from "../../../../lib/beta-stats.mjs";
import { MODEL } from "./eval-options.mjs";
import { applyOverrides } from "./judge-reply.mjs";

export { twoSidedBetaCompare };

export function failureKind(exit, parsed, expectedModel = MODEL) {
  if (!parsed || !parsed.modelUsage?.[expectedModel]) return "infra";
  if (parsed.is_error) return "run";
  return exit !== 0 ? "infra" : null;
}

export function compareModesBeta(treatmentStats, controlStats) {
  return twoSidedBetaCompare(
    treatmentStats?.behaviors_pass ?? 0,
    treatmentStats?.strict_behaviors_total ?? 0,
    controlStats?.behaviors_pass ?? 0,
    controlStats?.strict_behaviors_total ?? 0,
  );
}

export function tallyByMode(doc, results, overrides = []) {
  const kindOf = new Map();
  for (const s of doc.scenarios) {
    for (const b of s.behaviors) kindOf.set(b.id, { type: "behavior", kind: b.kind });
    for (const m of s.mistakes) kindOf.set(m.id, { type: "mistake", kind: "expert" });
  }
  const byMode = {};
  const graded = [...results].sort((a, b) => a.id.localeCompare(b.id)).map((r) => {
    const s = doc.scenarios.find((x) => x.id === r.id);
    const mode = (byMode[s.mode] ??= { scenarios: 0, tooling_failures: 0, behaviors_pass: 0, behaviors_total: 0, house_pass: 0, house_total: 0, mistakes_avoided: 0, mistakes_total: 0, run_failures: 0, strict_behaviors_total: 0, strict_house_total: 0 });
    mode.scenarios += 1;
    if (!r.items) {
      const failure_kind = r.meta.tooling_failure && r.meta.failure_kind === "run" ? "run" : "infra";
      mode.tooling_failures += 1;
      if (failure_kind === "run") mode.run_failures += 1;
      for (const b of s.behaviors) { if (b.kind === "house") mode.strict_house_total += 1; else mode.strict_behaviors_total += 1; }
      return { id: r.id, mode: s.mode, tooling_failure: true, failure_kind, run: r.meta, judge_failure: r.judge_failure ?? null };
    }
    const items = applyOverrides(r.items, overrides).map((i) => ({ ...i, ...kindOf.get(i.id) }));
    for (const i of items) {
      if (i.type === "behavior" && i.kind === "house") { mode.house_total += 1; mode.strict_house_total += 1; if (i.pass) mode.house_pass += 1; }
      else if (i.type === "behavior") { mode.behaviors_total += 1; mode.strict_behaviors_total += 1; if (i.pass) mode.behaviors_pass += 1; }
      else { mode.mistakes_total += 1; if (i.pass) mode.mistakes_avoided += 1; }
    }
    return { id: r.id, mode: s.mode, run: { cost_usd: r.meta.cost_usd, turns: r.meta.turns, seconds: r.meta.seconds, models: r.meta.models }, judge_cost_usd: r.judge_cost_usd, items };
  });
  const modeNames = Object.keys(byMode).sort();
  const betaComparisons = {};
  for (let i = 0; i < modeNames.length; i += 1) {
    for (let j = i + 1; j < modeNames.length; j += 1) {
      betaComparisons[`${modeNames[i]}_vs_${modeNames[j]}`] = compareModesBeta(byMode[modeNames[i]], byMode[modeNames[j]]);
    }
  }
  return { byMode, betaComparisons, graded, partial: results.length < doc.scenarios.length };
}

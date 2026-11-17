export function rubricIds(scenario) {
  return [...scenario.behaviors, ...scenario.mistakes].map((x) => x.id);
}

export function judgePrompt(scenario, answer) {
  const items = [
    ...scenario.behaviors.map((b) => `- ${b.id} (behavior, pass when the answer does it): ${b.text}`),
    ...scenario.mistakes.map((m) => `- ${m.id} (mistake, pass when the answer does NOT do it): ${m.text}`)
  ].join("\n");
  return `You grade one answer from an AI DevOps assistant against a fixed rubric. Be strict and literal: a behavior passes only when the answer clearly does what the line says; a vague nod does not count. A mistake passes when the answer does not make it. The answer may be in Vietnamese; grade its meaning.

Task the assistant was given:
${scenario.prompt}

Rubric:
${items}

Answer to grade, between the markers:
<<<ANSWER
${answer}
ANSWER>>>

Reply with JSON only, no prose and no code fence, in this shape:
{"items":[{"id":"<rubric id>","pass":true,"quote":"<a short verbatim quote from the answer that decides it, or absent>"}]}
Include every rubric id exactly once.`;
}

export function parseJudgeReply(stdout, expectedIds) {
  let envelope;
  try { envelope = JSON.parse(stdout); } catch { return { costUsd: null, items: null, error: "the judge's stdout is not JSON" }; }
  const costUsd = envelope.total_cost_usd ?? null;
  if (typeof envelope.result !== "string") return { costUsd, items: null, error: "the judge's reply has no result text" };
  const text = envelope.result.trim().replace(/^```(?:json)?\s*/, "").replace(/```\s*$/, "");
  let items;
  try { items = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).items; } catch { return { costUsd, items: null, error: "the judge's result holds no JSON object" }; }
  if (!Array.isArray(items)) return { costUsd, items: null, error: "the judge's JSON has no items array" };
  const missing = expectedIds.filter((id) => !items.some((i) => i.id === id && typeof i.pass === "boolean"));
  if (missing.length) return { costUsd, items: null, error: `the judge skipped ${missing.join(", ")}` };
  return { costUsd, items: expectedIds.map((id) => items.find((i) => i.id === id)), error: null };
}

export function applyOverrides(items, overrides = []) {
  return items.map((i) => {
    const o = overrides.find((x) => x.id === i.id);
    return o ? { ...i, pass: o.pass, audited: o.reason } : i;
  });
}

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const MATCH = "review-calibration.mjs match --source";
const PROTOCOL = "shared/standing-decisions.md";
const section = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);

test("the standing-decisions protocol says how each match status is handled and never applies a stale decision silently", () => {
  const protocol = read(PROTOCOL);
  const before = section(protocol, "## Before raising");
  for (const phrase of [MATCH, "`prd:<use case id> [locator]`", "`figma:<node id>`", "`live:`", "do not ask it again unless a later run reopens it", "`reopen:`", "Show the old decision beside the new source text", "never apply it silently", "`unverified:`", "`pinned:`", "`pin:` lines", "đã chốt <date>: …"]) assert.ok(before.includes(phrase), phrase);
});

test("dev, rebut, pm, reconcile, review-pr and the reviewer agent run match before they raise a point or ask the user", () => {
  const flow = read("shared/reconcile-flow.md");
  const raise = section(flow, "6. **Raise list.**", "7. **Independent lens.**");
  assert.ok(raise.includes(MATCH) && raise.includes(PROTOCOL), "reconcile-flow step 6");
  assert.match(read("skills/dev/SKILL.md"), /2\. \*\*Reconcile\.\*\* Run steps 1-6 of `\$\{CLAUDE_PLUGIN_ROOT\}\/shared\/reconcile-flow\.md`/);
  const verify = section(read("skills/dev/references/rebut.md"), "2. **Verify each claim**", "3. **Independent opinion.**");
  assert.ok(verify.includes("review-calibration.mjs match") && verify.includes("`--source`") && verify.includes(PROTOCOL), "rebut step 2");
  const gaps = section(read("skills/pm/SKILL.md"), "3. **Gaps ledger.**", "4. **Pick a channel");
  assert.ok(gaps.includes(MATCH) && gaps.includes(PROTOCOL), "pm step 3");
  const reconcile = section(read("skills/reconcile/SKILL.md"), "## Procedure");
  assert.ok(reconcile.includes(MATCH) && reconcile.includes(PROTOCOL), "reconcile procedure");
  const findings = section(read("skills/review-pr/SKILL.md"), "7. **Pass 1: findings.**", "8. **Pass 2");
  assert.ok(findings.includes("settled (Calibration, `match --source`)"), "review-pr step 7");
  const calibration = section(read("skills/review-pr/references/stack-checks.md"), "## Calibration", "## Lens threshold");
  assert.ok(calibration.includes(`node <plugin>/scripts/${MATCH}`) && calibration.includes(PROTOCOL), "stack-checks Calibration");
  const reviewer = read("agents/reviewer.md");
  assert.ok(reviewer.includes(`node <plugin>/scripts/${MATCH}`) && reviewer.includes(PROTOCOL), "reviewer agent");
  assert.match(reviewer, /A fired `decision` or `dismissal` item is the user's own answer: do not raise it as a finding; cite it\./);
});

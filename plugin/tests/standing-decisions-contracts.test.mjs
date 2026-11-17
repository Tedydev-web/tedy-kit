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

test("the protocol records a decision or dismissal on one answer, never a lesson, and every role records right after the user settles a point", () => {
  const after = section(read(PROTOCOL), "## After the user settles it");
  for (const phrase of ["node <plugin>/scripts/review-calibration.mjs record --kind decision --title '", "Put every value in single quotes, so a `$` or a backtick in the user's answer or a pasted claim stays text", "One answer is enough", "Never for a lesson: a lesson needs two real occurrences, a trigger and the user's yes", "`pin:` lines of the `match --source` run made before asking", "names the item from the `recorded:` line", "Changing or deleting an item needs the user's yes"]) assert.ok(after.includes(phrase), phrase);
  const asking = section(read("shared/decision-points.md"), "## Asking", "## Labels");
  assert.ok(asking.includes("review-calibration.mjs record") && asking.includes(PROTOCOL), "decision-points");
  assert.match(asking, /A recommended option taken on a timeout is not the user's answer and is not recorded\./);
  const raise = section(read("shared/reconcile-flow.md"), "6. **Raise list.**", "7. **Independent lens.**");
  assert.ok(raise.includes("review-calibration.mjs record"), "reconcile-flow step 6");
  const stop = section(read("skills/dev/references/rebut.md"), "5. **Stop for the user.**", "6. **Apply");
  assert.ok(stop.includes("review-calibration.mjs record --kind dismissal"), "rebut step 5");
  assert.ok(section(read("skills/pm/SKILL.md"), "3. **Gaps ledger.**", "4. **Pick a channel").includes("review-calibration.mjs record"), "pm step 3");
  const calibration = section(read("skills/review-pr/references/stack-checks.md"), "## Calibration", "## Lens threshold");
  assert.ok(calibration.includes("node <plugin>/scripts/review-calibration.mjs record --kind dismissal"), "stack-checks Calibration");
  const trim = read("skills/review-pr/references/draft-format.md").split("\n").find((line) => line.startsWith('- "No" at the prompt with a note')) ?? "";
  assert.ok(trim.includes("Each comment the user cut is a dismissal") && trim.includes("node <plugin>/scripts/review-calibration.mjs record --kind dismissal"), "draft-format trim path");
});

test("the Calibration section, the profile layout, the map schema and the README describe the three kinds and the one-answer rule", () => {
  const calibration = section(read("skills/review-pr/references/stack-checks.md"), "## Calibration", "## Lens threshold");
  for (const phrase of ["- Kind: decision | dismissal | lesson", "- Decision:", "- Pin:", "- Revisit:", "`prd:<use case id> [locator]`", "`figma:<node id>`", "A decision or a dismissal is recorded on the user's one answer", "A new lesson needs two real occurrences, a trigger the diff can show, and the user's yes", "only for lessons", "revisit date has passed", "pin no longer matches"]) assert.ok(calibration.includes(phrase), phrase);
  assert.ok(!calibration.includes("A new item needs two real occurrences"), "the old two-occurrence rule for every item");
  assert.match(read("shared/profile-layout.md"), /projects\/<name>\/ +notes too long for a map, such as review-calibration\.md: stack lessons and the decisions and dismissals the user settled/);
  assert.match(read("shared/project-map-schema.md"), /`review-calibration\.md` is how the project's stack really works and what the user settled \(decisions and dismissals\), read by every role/);
  assert.match(read("../README.md"), /`record` writes a decision or dismissal the user settled on one answer/);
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

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const devStep = (n) => {
  const dev = read("skills/dev/SKILL.md");
  return dev.slice(dev.indexOf("## Task procedure")).split("\n").find((line) => line.startsWith(`${n}. `)) ?? "";
};

test("dev runs the affected flow through the repository's own verify recipe, found from the main checkout, and records evidence or none with a reason", () => {
  assert.match(devStep(6), /`references\/running-the-app\.md`/);
  assert.ok(existsSync(new URL("../skills/dev/references/running-the-app.md", import.meta.url)));
  const run = read("skills/dev/references/running-the-app.md");
  for (const phrase of [
    "<main checkout>/.claude/skills/verify/SKILL.md",
    "git -C <worktree> rev-parse --path-format=absolute --git-common-dir",
    "the repository being changed, not the folder the session started in",
    "on the worktree's commit",
    "what ran (the commands), what was seen",
    "screenshot path",
    "`<main checkout>/.git/info/exclude`",
    "in the main checkout, never in a worktree",
    "`none: <reason>`",
    "the dev report and the PR's Verification section",
    "AskUserQuestion",
  ]) assert.ok(run.includes(phrase), phrase);
  assert.match(run, /never put a token, password or signing secret in the recipe/);
});

test("the PR body ends with a Verification section that dev writes, the refresh re-attaches, and no work item is named in", () => {
  assert.match(devStep(8), /then append its `## Verification` section \(`references\/opening-the-pr\.md`\)/);
  const opening = read("skills/dev/references/opening-the-pr.md");
  const section = opening.slice(opening.indexOf("## Verification section"));
  for (const phrase of ["`## Verification`", "the last section of the body", "typecheck, lint and test", "with their counts", "the app flow", "`none: <reason>`", "flaky", "deleted", "`language.pr_body`", "stays in English", "no work item reference or link", "no-tracker"]) assert.ok(section.includes(phrase), phrase);
  const refresh = read("skills/dev/references/pr-body-refresh.md");
  assert.match(refresh, /append the PR's current `## Verification` section/);
  assert.match(refresh, /refuses a body that drops it/);
});

test("a re-review from round two covers only the diff since the last posted head and never posts a finding twice", () => {
  const followUp = read("skills/review-pr/references/follow-up.md");
  const section = followUp.slice(followUp.indexOf("## Re-review"), followUp.indexOf("## Requests from other reviewers and bots"));
  assert.ok(section.length > 40, "follow-up.md has no Re-review section before the other reviewers' section");
  for (const phrase of ["`original_commit_id`", "gh api --paginate repos/<owner>/<repo>/pulls/<n>/comments", "in_reply_to_id == null", "git merge-base --is-ancestor <last> <head>", "a full review", "git diff <last>..<head>", "Blast radius", "never posted again", "still open", "The PR's base SHA does not change", "rule files are still read at it", "diff start"]) assert.ok(section.includes(phrase), phrase);
  assert.doesNotMatch(followUp, /New findings on the new head are a new review: run the main procedure again with the new head SHA\./);
  assert.match(read("agents/reviewer.md"), /a re-review: also a diff start, the last posted head; review only the range from it to the head SHA/);
  assert.doesNotMatch(read("agents/reviewer.md") + section, /last posted head as the base SHA|with `<last>` as the base SHA/);
});

test("calibration items fire on a diff trigger: the format, the read-only match every lens runs, the stamp the skill runs and the stale proposal the user decides", () => {
  const checks = read("skills/review-pr/references/stack-checks.md");
  const section = checks.slice(checks.indexOf("## Calibration"), checks.indexOf("## Lens threshold"));
  for (const phrase of ["### <title>", "- Trigger:", "- Check:", "- Source:", "- Last matched:", "path glob in backticks", "added-line pattern between slashes", "free-form", "review-calibration.mjs match --base <base sha> --head <head sha>", "review-calibration.mjs stamp --base <base sha> --head <head sha>", "The main review runs the same `match` at the pre-pass", "review-calibration.mjs stale", "90 days", "the user decides", "never deleted"]) assert.ok(section.includes(phrase), phrase);
  const reviewer = read("agents/reviewer.md");
  assert.match(reviewer, /review-calibration\.mjs match --base <base> --head <head>/);
  assert.doesNotMatch(reviewer, /When `review-calibration\.md` sits in the folder named after the printed map file/);
  assert.match(read("skills/review-pr/SKILL.md"), /^1\. \*\*Context\.\*\* .*Calibration: `references\/stack-checks\.md`\./m);
});

test("follow-up records each teammate reply with its class through lens-yield, which reads GitHub only", () => {
  const followUp = read("skills/review-pr/references/follow-up.md");
  assert.match(followUp, /node <plugin>\/scripts\/lens-yield\.mjs replies <n> --repo <owner\/repo> --classes <comment databaseId>=<fixed\|not-fixed\|fixed-differently\|argued>/);
  assert.match(read("../README.md"), /lens-yield\.mjs report/);
});

test("dev proposes property tests only where the repository already installs a library for them, and reports a flaky test instead of counting it green", () => {
  assert.match(devStep(4), /Property tests: `references\/flaky-and-property-tests\.md`\./);
  const dev = read("skills/dev/SKILL.md");
  assert.match(dev, /Never weaken, skip or delete a deterministic failing test to get green; flaky ones: `references\/flaky-and-property-tests\.md`\./);
  assert.doesNotMatch(dev, /Never weaken, skip or delete a test to get green\./);
  const tests = read("skills/dev/references/flaky-and-property-tests.md");
  for (const phrase of ["money, decimals, encode/decode or idempotency", "round-trip", "`fast-check`", "already in `package.json`", "never add the dependency", "a fixed seed", "fails, then passes on unchanged code", "flaky, not green", "both outputs", "No sleep, no retry loop", "root cause", "may be deleted", "the commit message and in the PR's Verification section", "deterministic failing test", "stays forbidden"]) assert.ok(tests.includes(phrase), phrase);
  assert.ok(read("skills/dev/references/opening-the-pr.md").includes("(`flaky-and-property-tests.md`)"));
  assert.doesNotMatch(read("skills/dev/references/opening-the-pr.md"), /--body ""/);
  assert.match(read("shared/tracker-contract.md"), /takes only an unedited body for the work item it already points to, followed by its `## Verification` section/);
});

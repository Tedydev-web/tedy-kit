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
  assert.match(devStep(6), /`\$\{CLAUDE_PLUGIN_ROOT\}\/shared\/app-run\.md`/);
  assert.ok(existsSync(new URL("../shared/app-run.md", import.meta.url)));
  const run = read("shared/app-run.md");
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
    "in the dev report",
    "AskUserQuestion",
  ]) assert.ok(run.includes(phrase), phrase);
  assert.match(run, /never put a token, password or signing secret in the recipe/);
});

test("trusted recipe setup and launch take precedence over generic worktree copies", () => {
  const run = read("shared/app-run.md").split("### Local environment files")[1].split("\n## ")[0];
  assert.match(run, /Outside PR review.*trusted main checkout recipe.*before.*copy/);
  assert.match(run, /same validated.*preflight.*launch/);
  assert.match(run, /Never ask the user to edit/);
  assert.match(run, /Only when the recipe has no setup helper/);
  assert.doesNotMatch(run, /cp <main-checkout>/);
});

test("an app run ends in an evidence report and a record for the branch, and review recommends the app run when the diff changes code the app runs", () => {
  const run = read("shared/app-run.md");
  for (const phrase of [
    "`<plugin>/scripts/evidence.mjs` builds it",
    "never into `/tmp`",
    "no video, and no screenshot, of a sign-in, PIN, one-time code or recovery screen",
    "add `--repo <worktree>` to the build command",
    "evidence.mjs none --repo <worktree> --reason",
    "goes back to you, with no question to the user, when the branch has no record on a commit under HEAD",
    "Over a failed run it asks the user",
    "A locked store or a missing environment file is settled first and is no reason to skip the run",
    "the reply says so first: the app was not run, and why",
    "The check is on the PR, not on the role",
    "the findings cite what was seen and its path",
  ]) assert.ok(run.includes(phrase), phrase);
  const checkout = read("skills/review-pr/references/checkout.md");
  assert.match(read("shared/app-run.md"), /For review worktrees.*confirmed `run.app`.*main checkout recipe/);
  for (const phrase of [
    "`run.app`: offered whenever the main checkout has a verify recipe",
    "final `run question fields` JSON line",
    "records scope `app` for the approved head before setup",
    "Never ask the user to copy a file",
    "The description says first that it installs and runs this PR's code",
    "never makes `run.lint` or `run.all` the recommendation",
    "App-run rule: recommend `run.app` when the main checkout has a verify recipe and the diff changes code the app runs",
    "The rule holds whatever the surface lists",
    "A `run.app` run ends in an evidence report beside the findings file",
  ]) assert.ok(checkout.includes(phrase), phrase);
  assert.doesNotMatch(checkout, /never makes a run the recommendation/);
  assert.match(read("shared/reconcile-flow.md"), /with the path of the evidence report the run ends in/);
  assert.match(read("skills/devops/references/operate.md"), /with the path of the evidence report/);
});

test("the PR body is the reference, a hidden read time, a short what and why and notes only when needed; evidence stays in the dev report", () => {
  assert.match(devStep(8), /append the summary and any notes \(`references\/opening-the-pr\.md`\)/);
  assert.doesNotMatch(devStep(8), /## Verification/);
  const opening = read("skills/dev/references/opening-the-pr.md");
  const section = opening.slice(opening.indexOf("## Body"));
  for (const phrase of ["`<!-- task read at <time> -->`", "The task itself stays in the tracker", "Two to four sentences", "what the change does and why", "No command output, counts or baselines", "only when", "an env name", "`language.pr_body`", "dev report"]) assert.ok(section.includes(phrase), phrase);
  assert.doesNotMatch(opening, /## Verification/);
  const refresh = read("skills/dev/references/pr-body-refresh.md");
  assert.match(refresh, /`<!-- task read at <time> -->`/);
  assert.match(refresh, /keep the summary and notes below it/);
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
  for (const phrase of ["money, decimals, encode/decode or idempotency", "round-trip", "`fast-check`", "already in `package.json`", "never add the dependency", "a fixed seed", "fails, then passes on unchanged code", "flaky, not green", "both outputs", "No sleep, no retry loop", "root cause", "may be deleted", "the commit message and in the dev report", "deterministic failing test", "stays forbidden"]) assert.ok(tests.includes(phrase), phrase);
  assert.ok(read("skills/dev/references/opening-the-pr.md").includes("(`flaky-and-property-tests.md`)"));
  assert.doesNotMatch(read("skills/dev/references/opening-the-pr.md"), /--body ""/);
  assert.match(read("shared/tracker-contract.md"), /takes only a body that starts with an unedited header for the work item it already points to/);
});

test("the scripted checks have one owner page that dev and review-pr point to instead of restating the list", () => {
  const checks = read("shared/scripted-checks.md");
  for (const phrase of ["typecheck, lint and test scripts from `package.json`", "format script in check mode", "`verify_gotchas`", "A test run meant to cover the change that executed 0 tests, or skipped a test in a file the change touched, is not green", "`/tedy:dev`", "`/tedy:review-pr`"]) assert.ok(checks.includes(phrase), phrase);
  assert.match(devStep(6), /`\$\{CLAUDE_PLUGIN_ROOT\}\/shared\/scripted-checks\.md`/);
  assert.doesNotMatch(read("skills/dev/SKILL.md"), /format script in check mode|executed 0 tests/);
  for (const phrase of ["`node <plugin>/scripts/weakened-tests.mjs --base origin/<integration branch>`", "not green unless the commit message or the dev report names that file and why", "The step 7 reviewer gets the list with each reason (`<plugin>/shared/reviewer-reply.md`)"]) assert.ok(checks.includes(phrase), phrase);
  assert.match(devStep(7), /the weakened-tests list/);
  assert.ok(read("shared/reviewer-reply.md").includes("the lens reports a listed file whose reason is missing or does not hold as a finding"));
  const checkout = read("skills/review-pr/references/checkout.md");
  const runLine = (key) => checkout.split("\n").find((line) => line.includes(`- \`${key}\`:`)) ?? "";
  for (const key of ["run.lint", "run.all"]) assert.match(runLine(key), /`<plugin>\/shared\/scripted-checks\.md`/, key);
  assert.match(runLine("run.all"), /format check/);
  assert.match(checkout, /3\. Run only what the answer or the rule allows from `<plugin>\/shared\/scripted-checks\.md`/);
});

test("dev's verify step requires the untracked red test to pass after the fix, or to be fixed or deleted and reported", () => {
  assert.match(devStep(6), /untracked red test passes too; fix it or delete it and say so in the report/);
});

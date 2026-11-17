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
  for (const phrase of ["`commit_id`", "gh api repos/<owner>/<repo>/pulls/<n>/reviews", "git merge-base --is-ancestor <last> <head>", "a full review", "git diff <last>..<head>", "Blast radius", "never posted again", "still open", "base SHA"]) assert.ok(section.includes(phrase), phrase);
  assert.doesNotMatch(followUp, /New findings on the new head are a new review: run the main procedure again with the new head SHA\./);
  assert.match(read("agents/reviewer.md"), /a re-review: the last posted head as the base SHA; review only that range/);
});

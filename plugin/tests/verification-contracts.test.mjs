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

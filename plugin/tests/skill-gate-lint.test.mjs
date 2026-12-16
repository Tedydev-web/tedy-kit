import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { lintSkillGates } from "../lib/skill-gate-lint.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const scan = (text, file = "plugin/skills/dev/SKILL.md") => lintSkillGates([{ file, text }]);
const fence = (...lines) => ["```bash", ...lines, "```"].join("\n");

test("skill examples exercise gate predicates without executing commands or echoing their text", () => {
  const path = join(tempDir("tedy-docs-"), "marker");
  const result = scan(fence("touch " + path, "git stash push", "gh pr create --title private", "cat ~/.local/state/tedy/grants/staged/private"));
  assert.equal(existsSync(path), false);
  assert.equal(scan(fence("git -C <worktree> stash push", "gh -R org/repo pr create")).errors.length, 2);
  assert.deepEqual(scan(fence("gh pr create --help", "gh --repo org/repo pr create --draft")).errors, []);
  assert.equal(result.errors.length, 3);
  assert.match(result.errors[0], /:3: W110 .*git-gate/);
  assert.match(result.errors[2], /profile-guard-gate/);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.match(scan("Allowed: `gh pr merge 33`").errors[0], /W112/);
  assert.match(scan("allowed-tools: Bash(gh pr merge:*)").errors[0], /W112/);
  assert.match(scan("Safe to run `echo x > ~/.claude/settings.json`").errors[0], /W112 .*profile/);
});

test("reviewer is read-only even with examples, negative guidance and other fenced languages stay out", () => {
  const text = ["Never use `git stash`.", "Allowed: `git commit -m x`", fence("node <plugin>/scripts/project-map.mjs resolve", "git diff", "node ../../unknown.mjs"), "```text", "gh pr create", "```"].join("\n");
  const { errors, checked } = scan(text, "plugin/agents/reviewer.md");
  assert.equal(checked, 4);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /W112 .*reviewer-gate/);
  assert.match(errors[1], /W110 .*reviewer-gate/);
  assert.deepEqual(scan(fence("gh pr create --draft", "git stash push -m example")).errors, []);
});

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../gates/git-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const cwd = tempDir("tedy-shared-local-");
const verdict = (command) => {
  const result = evaluate(command, cwd);
  return result.allow ? "allow" : result.ask ? "ask" : "deny";
};

test("a stash without a message is refused, and the refusal names the two ways to keep the work", () => {
  for (const command of ["git stash", "git stash -u", "git stash --include-untracked", "git stash push", "git stash push -u", "git stash push -- src/a.ts", "git stash push -- -m", "git stash save", "git stash save -u", "git -C ../other stash", "cd x && git stash && git checkout main", "git stash; git pull"]) {
    assert.equal(verdict(command), "deny", command);
  }
  const { reason } = evaluate("git stash", cwd);
  assert.match(reason, /git stash push -m <tag>/);
  assert.match(reason, /WIP commit/);
});

test("a named stash and the stash commands that delete nothing pass", () => {
  for (const command of ["git stash push -m wip-123", "git stash -m wip-123", "git stash push -um wip-123", "git stash push -u --message=wip-123", "git stash push --message wip-123 -- src/a.ts", "git stash save wip-123", "git stash list", "git stash show -p stash@{0}", "git stash apply stash@{1}", "git stash --help"]) {
    assert.equal(verdict(command), "allow", command);
  }
});

test("dropping or clearing stash entries and pruning worktrees ask the user", () => {
  for (const command of ["git stash drop", "git stash drop stash@{2}", "git stash clear", "git worktree prune", "git worktree prune --expire now", "git -C /srv/repo worktree prune", "git fetch -q origin && git worktree prune"]) {
    assert.equal(verdict(command), "ask", command);
  }
  assert.match(evaluate("git worktree prune", cwd).reason, /git worktree remove <path>/);
  assert.match(evaluate("git stash clear", cwd).reason, /every worktree and session/);
});

test("a prune that only reports, other worktree commands and text that merely names these commands pass", () => {
  for (const command of ["git worktree prune --dry-run", "git worktree prune -n", "git worktree list", "git worktree remove ../tedy-kit-wt-x", "git worktree add -b fix/x ../x main", "git commit -m 'never git stash here'", "echo git worktree prune", "rg -n 'git stash' docs"]) {
    assert.equal(verdict(command), "allow", command);
  }
});

test("an unnamed stash next to a push is refused, not asked", () => {
  assert.equal(verdict("git stash && git push origin main"), "deny");
});

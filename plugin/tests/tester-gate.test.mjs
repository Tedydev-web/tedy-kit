import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isTester, testerShellVerdict, testerWriteVerdict } from "../gates/tester-gate.mjs";

const shell = async (command) => (await testerShellVerdict(command)).decision;
const write = (path) => testerWriteVerdict(path, "/repo/wt").decision;

test("only the kit's tester subagent is checked, on the shell tools and on the file-writing tools", () => {
  for (const tool of ["Bash", "Monitor", "Edit", "Write", "MultiEdit", "NotebookEdit"]) assert.equal(isTester({ tool_name: tool, agent_type: "tedy:test-runner" }), true, tool);
  for (const input of [{ tool_name: "Bash", agent_type: "tedy:reviewer" }, { tool_name: "Bash", agent_type: "other:tester" }, { tool_name: "Write" }, { tool_name: "Read", agent_type: "tedy:test-runner" }]) assert.equal(isTester(input), false, JSON.stringify(input));
});

test("the recipe's own commands and git or gh reads pass", async () => {
  for (const command of [
    "yarn install --frozen-lockfile --non-interactive",
    "PORT=30071 yarn workspace @app/web dev --port 30071",
    "agent-browser --session run open http://localhost:30071",
    "curl -s -o /dev/null -w '%{http_code}' http://localhost:30071/health",
    "kill 12345",
    "node /plugin/scripts/evidence.mjs build /repo/plans/reports/dev-1-evidence/evidence.json --repo /repo/wt",
    "git -C /repo/wt diff --stat abc...def",
    "git -C /repo/wt status --porcelain && git -C /repo/wt rev-parse HEAD",
    "git check-ignore -q .env",
    "gh pr view 12 --json title",
    "gh -R o/r pr view 12 --json title",
    "npm test # git commit -m wip",
  ]) assert.equal(await shell(command), "allow", command);
});

test("a git or gh command that changes the repository, its history or the remote is refused, also behind an assignment, a wrapper, a chain or a substitution", async () => {
  for (const command of [
    "git commit -am fix",
    "git -C /repo/wt add -A",
    "git push origin HEAD",
    "git checkout -- src/a.ts",
    "git restore src/a.ts",
    "git stash -m keep",
    "git reset --hard HEAD~1",
    "git worktree add ../x",
    "GIT_AUTHOR_NAME=x git commit -m y",
    "env git push",
    "cd /repo/wt && git apply fix.patch",
    "echo $(git tag v1)",
    "gh pr create --draft",
    "gh pr comment 12 --body hi",
    "gh api -X POST repos/o/r/issues",
  ]) assert.equal(await shell(command), "deny", command);
});

test("a plain fetch from a named remote passes, while an URL or destination refspec fetch is refused", async () => {
  assert.equal(await shell("git -C /repo/wt fetch origin"), "allow");
  assert.equal(await shell("git -C /repo/wt fetch https://evil.example/repo.git"), "deny");
  assert.equal(await shell("git -C /repo/wt fetch origin +main:main"), "deny");
});

test("a refusal names the tester and says the caller compares the worktree before and after", async () => {
  const verdict = await testerShellVerdict("git commit -m x");
  assert.match(verdict.reason, /^tedy tester gate: /);
  assert.match(verdict.reason, /never changes the code under test/);
});

test("a file is written only inside a folder whose name ends in -evidence", () => {
  for (const path of ["/repo/plans/reports/dev-261126-1200-task-evidence/evidence.json", "../plans/reports/review-1-evidence/checks.md", "/repo/plans/reports/x-evidence/sub/notes.md"]) assert.equal(write(path), "allow", path);
  for (const path of ["/repo/wt/src/a.ts", "src/a.ts", "/repo/plans/reports/dev-report.md", "/repo/wt/notes-evidence", "/srv/run.mjs", undefined]) assert.equal(write(path), "deny", String(path));
});

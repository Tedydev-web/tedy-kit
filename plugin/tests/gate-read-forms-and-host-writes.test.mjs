import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { evaluate } from "../gates/git-gate.mjs";
import { evaluate as hostWrite } from "../gates/host-write-gate.mjs";

const verdictOf = (result) => (result.allow ? "allow" : result.ask ? "ask" : "deny");

test("a git config read of an alias or core key passes, and every write of one stays refused", () => {
  for (const command of ["git config --get core.hooksPath", "git config core.hooksPath", "git config get core.hooksPath", "git config --get-all alias.p", "git config --list", "git config --get-regexp '^alias\\.'"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
  }
  for (const command of [
    "git config core.hooksPath /tmp/hooks",
    "git config --add core.hooksPath /tmp/hooks",
    "git config set core.hooksPath /tmp/hooks",
    "git config --unset core.hooksPath",
    "git config --replace-all core.hooksPath /tmp/hooks",
    "git config alias.p push",
    "git config --get core.hooksPath && git config core.hooksPath /tmp/hooks",
    "git -c core.hooksPath=/tmp/hooks status",
    "git --git-dir x config alias.p '!git push -f'",
  ]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "deny", command);
  }
});

test("a .github path in interpreter code is not read as GitHub, while GitHub in the code stays refused", () => {
  for (const command of [`node -e 'console.log(require("fs").readdirSync(".github"))'`, `node -e 'require("fs").readFileSync(".github/workflows/ci.yml","utf8")'`]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
  }
  for (const command of [
    `node -e 'fetch("https://api.github.com/repos/o/r/pulls/1/merge",{method:"PUT"})'`,
    `node -e "require('child_process').execSync('gh pr merge 1')"`,
    `node -e 'const githubToken = process.env.T'`,
    `node -e 'console.log(process.env.GITHUB_TOKEN)'`,
    `node -e 'fetch("https://api.github.example.com/repos/o/r/pulls")'`,
    `node -e 'require("fs").readdirSync(".github"); fetch("https://api.github.com/user")'`,
    `python3 -c 'import urllib.request; urllib.request.urlopen("https://github.com")'`,
  ]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "deny", command);
  }
});

test("a host tool that writes a pull request, an issue or a review is refused and pointed at the gh command the kit gates", () => {
  for (const tool of ["mcp__t3-code__pull_request_create", "mcp__t3-code__pull_request_merge", "mcp__t3-code__pull_request_review", "mcp__t3-code__pull_request_respond", "mcp__t3-code__pull_request_update", "mcp__t3-code__comment_on_issue", "mcp__t3-code__set_issue_state", "mcp__t3-code__create_issue", "mcp__github__create_pull_request", "mcp__github__merge_pull_request", "mcp__github__add_issue_comment", "mcp__github__update_issue"]) {
    const verdict = hostWrite(tool);
    assert.equal(verdict?.deny, true, tool);
    assert.match(verdict.reason, /writes a pull request, an issue, a review or a comment outside the kit's gates/, tool);
    assert.match(verdict.reason, /gh pr create --draft/, tool);
  }
  for (const tool of ["mcp__t3-code__pull_request_read", "mcp__t3-code__pull_request_list", "mcp__t3-code__read_issue", "mcp__t3-code__list_issues", "mcp__t3-code__link_pull_request", "mcp__t3-code__watch_pull_request", "mcp__t3-code__read_pull_request_guide", "mcp__github__get_pull_request_reviews", "mcp__github__search_issues", "mcp__plugin_context-mode_context-mode__ctx_execute", "Bash"]) {
    assert.equal(hostWrite(tool), null, tool);
  }
});

test("hooks.json runs the host write gate on every tool name the gate refuses, and on no plain tool", () => {
  const rows = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks.PreToolUse;
  const row = rows.find((entry) => entry.hooks.some((hook) => hook.command.includes("host-write-gate.mjs")));
  assert.ok(row, "no hook row for host-write-gate.mjs");
  assert.equal(row.hooks[0].onFailure, "block");
  const matcher = new RegExp(row.matcher);
  for (const tool of ["mcp__t3-code__pull_request_create", "mcp__t3-code__comment_on_issue", "mcp__github__add_issue_comment", "mcp__github__merge_pull_request", "mcp__t3-code__set_issue_state", "mcp__t3-code__tool_call", "mcp__github__tool_call"]) assert.match(tool, matcher);
  for (const tool of ["Bash", "Read", "Edit", "mcp__plugin_context-mode_context-mode__ctx_execute", "mcp__plugin_figma_figma__get_metadata"]) assert.doesNotMatch(tool, matcher);
  const noComments = new RegExp(rows.find((entry) => entry.hooks.some((hook) => hook.command.includes("no-comments-gate.mjs"))).matcher);
  assert.doesNotMatch("TodoWrite", noComments);
  assert.doesNotMatch("NotebookEdit", noComments);
  const tokenGate = new RegExp(rows.find((entry) => entry.hooks.some((hook) => hook.command.includes("tracker-token-gate.mjs"))).matcher);
  assert.doesNotMatch("TodoRead", tokenGate);
});

test("the host write gate's shim refuses a real hook call for a write tool and stays silent for a read tool", () => {
  const shim = new URL("../scripts/host-write-gate.mjs", import.meta.url).pathname;
  const call = (tool_name, tool_input = {}) => spawnSync(process.execPath, [shim], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-host-write-state-") } });
  const refused = call("mcp__t3-code__pull_request_create");
  assert.equal(refused.status, 0, refused.stderr);
  assert.equal(JSON.parse(refused.stdout).hookSpecificOutput.permissionDecision, "deny");
  const deferredWrite = call("mcp__t3-code__tool_call", { name: "pull_request_merge", arguments: { number: 1 } });
  assert.equal(deferredWrite.status, 0, deferredWrite.stderr);
  assert.equal(JSON.parse(deferredWrite.stdout).hookSpecificOutput.permissionDecision, "deny");
  const deferredMalformed = call("mcp__t3-code__tool_call", {});
  assert.equal(deferredMalformed.status, 0, deferredMalformed.stderr);
  assert.equal(JSON.parse(deferredMalformed.stdout).hookSpecificOutput.permissionDecision, "ask");
  for (const ok of [["mcp__t3-code__pull_request_read", {}], ["mcp__t3-code__tool_call", { name: "pull_request_read" }], ["mcp__t3-code__tool_call", { name: "link_pull_request" }], ["mcp__t3-code__tool_call", { name: "html_preview" }]]) {
    const read = call(ok[0], ok[1]);
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.stdout, "");
  }
});

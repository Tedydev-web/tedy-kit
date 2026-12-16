import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KIT_PUBLISH_ASK_RULES } from "../lib/publish-approval-settings.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const GATE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "../gates/git-gate.mjs");

function gate(command, { mode, rules = [], tool = "Bash", toolInput = { command } } = {}) {
  const dir = tempDir("tedy-publish-ask-gate-");
  const settings = join(dir, "settings.json");
  writeFileSync(settings, JSON.stringify({ permissions: { ask: rules } }));
  writeFileSync(join(dir, "t.jsonl"), "");
  const input = JSON.stringify({ tool_name: tool, tool_input: toolInput, cwd: dir, transcript_path: join(dir, "t.jsonl") });
  const env = { ...process.env, TEDY_STATE_DIR: tempDir("tedy-state-"), TEDY_CLAUDE_SETTINGS: settings, TEDY_PROFILE_DIR: profileWith({ gates: mode ? { publishApproval: mode } : {}, language: { chat: "vi" } }) };
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env });
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

test("kit publish ask rules in settings.json are retired under ADR 0067", () => {
  assert.equal(KIT_PUBLISH_ASK_RULES.length, 0);
});

test("git-gate marks every one-way kit publish as ask directly without consulting settings.json, while dry-run and reversible pr-body pass", () => {
  for (const mode of ["ask", "answer", null]) {
    assert.equal(gate("node /k/github-write.mjs post d.md --dry-run", { mode }), null, String(mode));
    assert.equal(gate("node /k/github-write.mjs pr-body 12 --body-file b.md --repo o/r", { mode })?.permissionDecision, undefined, String(mode));
    const post = gate("node /k/github-write.mjs post d.md", { mode });
    assert.equal(post?.permissionDecision, "ask", String(mode));
    assert.match(post.permissionDecisionReason, /approve to publish/);
    assert.equal(gate("timeout 60 node /k/github-write.mjs post d.md", { mode })?.permissionDecision, "ask", String(mode));
    assert.equal(gate("node /k/openproject.mjs comment 5 --apply --body-file c.md", { mode })?.permissionDecision, "ask", String(mode));
  }
});

test("context-mode code in a non-shell language that names a kit writer and a publish verb is denied, with the plain Bash route in the reason", () => {
  const tool = "mcp__plugin_context-mode_context-mode__ctx_execute";
  for (const [language, code] of [
    ["javascript", 'require("node:child_process").execFileSync(process.execPath, ["/k/scripts/github-write.mjs", "post", "d.md", "--repo", "o/r"]);'],
    ["python", 'import subprocess\nsubprocess.run(["node", "/k/scripts/openproject.mjs", "set", "12", "--status", "X", "--apply", "--lock", "1"])'],
    ["typescript", 'Bun.spawn(["node", "/k/plugin/scripts/figma-comments.mjs", "reply", "1", "--body-file", "b.md"]);'],
  ]) {
    const decision = gate("", { tool, toolInput: { language, code } });
    assert.equal(decision?.permissionDecision, "deny", language);
    assert.match(decision.permissionDecisionReason, /kit publish script .* plain Bash command/, language);
  }
  const file = gate("", { tool: "mcp__plugin_context-mode_context-mode__ctx_execute_file", toolInput: { path: "/w/x.json", language: "javascript", code: 'require("child_process").execSync("node /k/scripts/gdoc-comments.mjs anchor --doc D")' } });
  assert.equal(file?.permissionDecision, "deny");
  assert.equal(gate("", { tool, toolInput: { language: "javascript", code: 'console.log("github-write.mjs is the writer")' } }), null);
  assert.equal(gate("", { tool, toolInput: { language: "python", code: 'print(len(open("notes.md").read()))' } }), null);
});

test("the gate's other checks hold", () => {
  const merge = gate("gh pr merge 12");
  assert.equal(merge?.permissionDecision, "ask");
  assert.match(merge.permissionDecisionReason, /belongs to the user/);
  assert.equal(gate("node /k/github-write.mjs reply 1 2 --body ok; git push --force origin x", { rules: KIT_PUBLISH_ASK_RULES })?.permissionDecision, "ask");
  assert.equal(gate("git status"), null);
});

test("a failed check never crashes the gate: a command it cannot even read is refused, any other asks", async () => {
  const { checkFailed } = await import("../gates/git-gate.mjs");
  const unreadable = { toString() { throw new Error("boom"); } };
  const result = checkFailed(unreadable, "Bash", new Error("first"));
  assert.equal(result.allow, false);
  assert.notEqual(result.ask, true);
  assert.match(result.reason, /could not read this command/);
  assert.equal(checkFailed("git status", "Bash", new Error("first")).ask, true);
  const publish = checkFailed("node /k/github-write.mjs reply 1 2 --body x", "Bash", new Error("first"));
  assert.equal(publish.ask, true);
  assert.match(publish.reason, /could not check this publish command/);
});

test("a failed check names a non-Error throw by its own text", async () => {
  const { checkFailed } = await import("../gates/git-gate.mjs");
  assert.match(checkFailed("git status", "Bash", "plain text failure").reason, /plain text failure/);
  assert.match(checkFailed({ toString() { throw new Error("boom"); } }, "Bash", 42).reason, /could not read this command \(boom\)/);
  assert.match(checkFailed("node /k/github-write.mjs reply 1 2 --body x", "Bash", "odd").reason, /\(odd\)/);
});

test("publish-batch.mjs strips shell redirection tokens like 2>&1 before reading batch arguments", async () => {
  const { evaluate } = await import("../gates/git-gate.mjs");
  const { batchSummary } = await import("../lib/publish-batch.mjs");
  const dir = tempDir("tedy-batch-redir-");
  const batchFile = join(dir, "batch.json");
  const items = [["github-write.mjs", "reply", "1", "2", "--body", "ok", "--repo", "o/r"]];
  writeFileSync(batchFile, JSON.stringify({ items }));
  const summary = batchSummary(items, dir);
  const quotedSummary = `'${summary.replace(/'/g, "'\\''")}'`;
  const leadingRedir = evaluate(`node /k/scripts/publish-batch.mjs 2>&1 ${batchFile} --shows ${quotedSummary}`, dir);
  assert.equal(leadingRedir.ask, true);
  assert.equal(leadingRedir.reason, summary);
  const trailingRedir = evaluate(`node /k/scripts/publish-batch.mjs ${batchFile} --shows ${quotedSummary} 2>&1`, dir);
  assert.equal(trailingRedir.ask, true);
  assert.equal(trailingRedir.reason, summary);
  const devNullRedir = evaluate(`node /k/scripts/publish-batch.mjs ${batchFile} --shows ${quotedSummary} 2> /dev/null`, dir);
  assert.equal(devNullRedir.ask, true);
  assert.equal(devNullRedir.reason, summary);
  const summaryWithRedir = evaluate(`node /k/scripts/publish-batch.mjs 2>&1 ${batchFile} --summary`, dir);
  assert.equal(summaryWithRedir.allow, true);
});

test("batch usage and help stay readable with redirects, but missing inputs cannot publish", async () => {
  const { evaluate } = await import("../gates/git-gate.mjs");
  const dir = tempDir("tedy-batch-usage-");
  const base = "node /k/scripts/publish-batch.mjs";
  for (const arg of ["", "--help", "-h"]) assert.equal(evaluate(`${base} ${arg} 2>&1 | head -10`, dir).allow, true);
  for (const arg of ["--shows summary", "--moves summary", "'2>&1'", "--help --shows summary"]) {
    assert.equal(evaluate(`${base} ${arg}`, dir).allow, false);
  }
  assert.equal(evaluate(`xargs ${base} 2>&1`, dir).allow, false);
});

import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  defaultCodexSessionDirs,
  extractCodexMessageText,
  extractCodexSessionIdFromName,
  formatCodexShellCommand,
  isContextualCodexUserText,
  listCodexTranscriptFiles,
  normalizeCodexRow,
} from "../lib/codex-transcripts.mjs";
import { activeRole, buildCompactionCarryover } from "../lib/session-hooks.mjs";
import { getSessionTurnWindow, listRecentSessions, recapSession, runSessionCli, searchPastSessions } from "../lib/session-search.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

function makeCodexSessionFile(root, relDir, name, rows) {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");
  return file;
}

test("session-search indexes Codex main and subagent transcripts across homes with --no-tools, recap, around, lineage, and Unicode NFC", () => {
  const scratch = tempDir("tedy-codex-search-");
  const fakeHome = join(scratch, "home");
  const state = join(scratch, "state");
  const extraCodexHome = join(scratch, "codex-cliproxy");
  const t3Settings = join(scratch, "t3-settings.json");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(
    t3Settings,
    JSON.stringify({
      providerInstances: {
        codexCliproxy: { driver: "codex", config: { homePath: extraCodexHome } },
      },
    }),
    "utf8",
  );

  const nfdProject = `/work/d\u0065\u0301mo-wallet-service`;
  makeCodexSessionFile(fakeHome, ".codex/sessions/2026/12/18", "custom-codex-file.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cxmain01", cwd: "", source: "vscode" } },
    { timestamp: "2026-12-18T08:00:00Z", type: "turn_context", payload: { cwd: nfdProject } },
    {
      timestamp: "2026-12-18T08:00:00Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /work\n<INSTRUCTIONS>\nBOILERPLATE_AGENTS_SENTINEL\n</INSTRUCTIONS>" }] },
    },
    {
      timestamp: "2026-12-18T08:00:01Z",
      type: "response_item",
      payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "DEV_SYSTEM_SECRET_SENTINEL_XYZ" }] },
    },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Investigate quasarledger settlement reconciliation timeout" }] },
    },
    {
      timestamp: "2026-12-18T08:00:03Z",
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "t1", name: "exec", input: JSON.stringify({ command: ["rg", "toolonlysentinel", "src/settle.ts"] }) },
    },
    {
      timestamp: "2026-12-18T08:00:04Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Verified quasarledger timeout root cause in src/settle.ts." }] },
    },
    {
      timestamp: "2026-12-18T08:01:00Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Confirm second turn quasarfollowup check" }] },
    },
    {
      timestamp: "2026-12-18T08:01:05Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Second turn completed cleanly." }] },
    },
  ]);

  makeCodexSessionFile(extraCodexHome, "sessions/2026/12/18", "rollout-2026-12-18T08-05-00-cxsub02.jsonl", [
    {
      timestamp: "2026-12-18T08:05:00Z",
      type: "session_meta",
      payload: {
        id: "cxsub02",
        cwd: nfdProject,
        forked_from_id: "cxmain01",
        source: { subagent: { thread_spawn: { parent_thread_id: "cxmain01", depth: 1, agent_path: "/root/review" } } },
      },
    },
    {
      timestamp: "2026-12-18T08:05:01Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Audit subagentonlyquasar finding" }] },
    },
  ]);

  const env = { HOME: fakeHome, TEDY_T3_SETTINGS: t3Settings };
  const mainHit = searchPastSessions("quasarledger", { home: fakeHome, state, env });
  assert.equal(mainHit.status, "COMPLETE");
  assert.equal(mainHit.results.length, 1, JSON.stringify(mainHit));
  assert.equal(mainHit.results[0].host, "codex");
  assert.equal(mainHit.results[0].sessionId, "cxmain01");
  assert.equal(mainHit.results[0].project, nfdProject.normalize("NFC"));

  const agentsSkipped = searchPastSessions("BOILERPLATE_AGENTS_SENTINEL", { home: fakeHome, state, env });
  assert.equal(agentsSkipped.results.length, 0);

  const devSkipped = searchPastSessions("DEV_SYSTEM_SECRET_SENTINEL_XYZ", { home: fakeHome, state, env });
  assert.equal(devSkipped.results.length, 0);

  const toolHit = searchPastSessions("toolonlysentinel", { home: fakeHome, state, env, noTools: false });
  assert.equal(toolHit.results.length, 1);
  const proseOnly = searchPastSessions("toolonlysentinel", { home: fakeHome, state, env, noTools: true });
  assert.equal(proseOnly.results.length, 0);

  const subHidden = searchPastSessions("subagentonlyquasar", { home: fakeHome, state, env, includeSubagents: false });
  assert.equal(subHidden.results.length, 0);
  const subShown = searchPastSessions("subagentonlyquasar", { home: fakeHome, state, env, includeSubagents: true });
  assert.equal(subShown.results.length, 1);
  assert.equal(subShown.results[0].host, "codex");
  assert.equal(subShown.results[0].isSubagent, true);
  assert.equal(subShown.results[0].lineageId, "cxmain01");

  const recent = listRecentSessions({ home: fakeHome, state, env, project: "d\u00e9mo-wallet" });
  assert.equal(recent.sessions.length, 1);
  assert.equal(recent.sessions[0].host, "codex");

  const recap = recapSession("cxmain01", { home: fakeHome, state, env });
  assert.ok(recap);
  assert.equal(recap.host, "codex");
  assert.match(recap.lastAsk, /quasarfollowup/);
  assert.match(recap.lastReply, /Second turn completed cleanly/);
  assert.ok(recap.topTools.some((t) => t.name === "exec" && t.count === 1));

  const win = getSessionTurnWindow("cxmain01", 2, { radius: 1, home: fakeHome, state, env });
  assert.ok(win);
  assert.equal(win.turns.length, 2);
  assert.match(win.turns[1].body, /quasarfollowup/);

  const statsExit = runSessionCli(["stats", "--json"], { env: { ...env, TEDY_STATE_DIR: state } });
  assert.equal(statsExit, 0);
});

test("codex-transcripts unit boundaries: contextual filter, array args, function_call, and multi-home isolation", () => {
  assert.equal(isContextualCodexUserText("# AGENTS.md instructions for /x"), true);
  assert.equal(isContextualCodexUserText("<environment_context><cwd>/x</cwd></environment_context>"), true);
  assert.equal(isContextualCodexUserText("<skill><name>tedy-dev</name></skill>"), true);
  assert.equal(isContextualCodexUserText("<subagent_notification>done</subagent_notification>"), true);
  assert.equal(isContextualCodexUserText("<turn_aborted/>"), true);
  assert.equal(isContextualCodexUserText("$tedy-dev fix timeout"), false);

  assert.equal(formatCodexShellCommand({ cmd: ["git", "commit", "-m", "hi there"] }), "git commit -m 'hi there'");
  assert.equal(extractCodexSessionIdFromName("rollout-2026-12-18T08-00-00-abc-123.jsonl"), "abc-123");
  assert.equal(extractCodexSessionIdFromName("arbitrary-session.jsonl"), "arbitrary-session");
  assert.equal(
    extractCodexMessageText([
      { type: "encrypted_content", text: "SECRET" },
      { type: "output_text", text: "visible" },
    ]),
    "visible",
  );

  const fnRow = normalizeCodexRow({
    type: "response_item",
    payload: { type: "function_call", call_id: "fc1", name: "apply_patch", arguments: "*** Begin Patch\n*** End Patch" },
  });
  assert.equal(fnRow?.kind, "tool_use");
  assert.equal(fnRow?.rawName, "apply_patch");
  assert.match(fnRow?.input?.command ?? "", /Begin Patch/);

  const claudeNotHijacked = activeRole([
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "tedy:dev" } }] } },
    { type: "user", message: { role: "user", content: "Compare with Codex $tedy-advisor docs" } },
  ]);
  assert.equal(claudeNotHijacked, "tedy:dev");

  const emptyAnswersCarry = buildCompactionCarryover([
    { type: "assistant", message: { content: [{ type: "tool_use", id: "a1", name: "AskUserQuestion", input: { questions: [{ question: "Q?" }] } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a1", content: '{"answers":{}}' }] } },
  ]);
  assert.equal(emptyAnswersCarry, "");

  const scratch = tempDir("tedy-cx-unit-");
  const deepDir = join(scratch, "s", "a", "b", "c", "d", "e");
  mkdirSync(deepDir, { recursive: true });
  writeFileSync(join(deepDir, "too-deep.jsonl"), "{}\n", "utf8");
  const readErrs = [];
  assert.equal(listCodexTranscriptFiles([join(scratch, "s")], 0, readErrs).length, 0);
  const lockedDir = join(scratch, "locked");
  mkdirSync(lockedDir, { recursive: true });
  chmodSync(lockedDir, 0o000);
  try {
    listCodexTranscriptFiles([lockedDir], 0, readErrs);
    assert.ok(readErrs.length >= 1 || process.getuid?.() === 0);
  } finally {
    chmodSync(lockedDir, 0o700);
  }

  const fakeHome = join(scratch, "iso-home");
  const extraHome = join(scratch, "codex-alt");
  mkdirSync(join(fakeHome, ".codex", "sessions"), { recursive: true });
  mkdirSync(join(extraHome, "sessions"), { recursive: true });
  const prevCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = extraHome;
  try {
    const isolated = defaultCodexSessionDirs({ home: fakeHome, env: { ...process.env, HOME: fakeHome } });
    assert.deepEqual(isolated, [join(fakeHome, ".codex", "sessions")]);
    const explicitBoth = defaultCodexSessionDirs({ home: fakeHome, env: { HOME: fakeHome, CODEX_HOME: "~/../codex-alt" } });
    assert.equal(explicitBoth.length, 2);
  } finally {
    if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodexHome;
  }
});

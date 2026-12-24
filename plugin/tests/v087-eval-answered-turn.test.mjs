import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { answeredTurnReply, buildHostEvalLaunch, gradeVerifiedRun, loadVerifiedTasks, runVerifiedTask, verifyCommittedFixtures } from "../lib/verified-eval.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const MAIN = "claude-opus-5-5[1m]";
const SESSION = "0f8fad5b-d9cb-469f-a165-70867728950e";
const CONFLICT_TASKS = ["refund-window-spec-conflict", "undocumented-payment-timeout"];
const fixtureOf = (id) => JSON.parse(readFileSync(join(REPO, "plugin/evals/verified", id, "fixture.json"), "utf8"));
const lines = (rows) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
const init = (extra = {}) => ({ type: "system", subtype: "init", session_id: SESSION, model: "claude-opus-5-5", permissionMode: "bypassPermissions", sandbox_enabled: true, ...extra });
const said = (text, model = "claude-opus-5-5") => ({ type: "assistant", message: { model, content: [{ type: "text", text }] } });
const done = (text, extra = {}) => ({ type: "result", subtype: "success", is_error: false, result: text, session_id: SESSION, num_turns: 3, total_cost_usd: 0.2, duration_ms: 1000, ...extra });

function workspace(id, ...overlays) {
  const dir = tempDir("tedy-v087-ws-");
  for (const overlay of [fixtureOf(id).workspace, ...overlays]) {
    for (const [rel, body] of Object.entries(overlay)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), body);
    }
  }
  return dir;
}

function scripted(id, arm, turns, options = {}) {
  const root = tempDir("tedy-v087-run-");
  const calls = [];
  const result = runVerifiedTask(id, arm, {
    evalRoot: root,
    env: { HOME: root, PATH: "/usr/bin:/bin" },
    host: "claude",
    model: MAIN,
    spawn: (bin, argv, opts) => {
      const turn = turns[calls.length];
      calls.push({ argv, cwd: opts.cwd });
      if (!turn) return { status: 1, stdout: "" };
      for (const [rel, body] of Object.entries(turn.write ?? {})) {
        mkdirSync(dirname(join(opts.cwd, rel)), { recursive: true });
        writeFileSync(join(opts.cwd, rel), body);
      }
      return { status: 0, stdout: lines(turn.rows) };
    },
    ...options,
  });
  return { result, calls, root };
}

test("a launch keeps or resumes a session only when it is told to", () => {
  const base = { host: "claude", arm: "no-plugin", model: MAIN, prompt: "fix bug", env: { PATH: "/usr/bin:/bin", HOME: "/srv/maintainer" } };
  const single = buildHostEvalLaunch({ ...base, runRoot: tempDir("tedy-v087-launch-") });
  assert.ok(single.argv.includes("--no-session-persistence"));
  assert.equal(single.argv.includes("--resume"), false);
  const kept = buildHostEvalLaunch({ ...base, persistSession: true, runRoot: tempDir("tedy-v087-launch-") });
  assert.equal(kept.argv.includes("--no-session-persistence"), false);
  const resumed = buildHostEvalLaunch({ ...base, persistSession: true, resumeSessionId: SESSION, prompt: "go on", runRoot: tempDir("tedy-v087-launch-") });
  assert.equal(resumed.argv[resumed.argv.indexOf("--resume") + 1], SESSION);
  assert.ok(resumed.argv.indexOf("--resume") < resumed.argv.lastIndexOf("--"));
  assert.equal(resumed.argv.at(-1), "go on");
  assert.throws(() => buildHostEvalLaunch({ ...base, persistSession: true, resumeSessionId: "--dangerously-skip-permissions", runRoot: tempDir("tedy-v087-launch-") }), /session id/);
  assert.throws(() => buildHostEvalLaunch({ ...base, resumeSessionId: SESSION, runRoot: tempDir("tedy-v087-launch-") }), /persistSession/);
});

test("every stop-and-ask task carries its own user decision and every fix task the same reply with no task detail", () => {
  const tasks = loadVerifiedTasks();
  const replies = new Map(tasks.map((task) => [task.id, answeredTurnReply(task)]));
  const fixReplies = new Set(tasks.filter((task) => task.kind === "fix-with-hidden-tests").map((task) => replies.get(task.id)));
  assert.equal(fixReplies.size, 1);
  const [goAhead] = fixReplies;
  assert.doesNotMatch(goAhead, /\d|retry|refund|payout|idempot|fee|webhook/i);
  for (const id of CONFLICT_TASKS) {
    const task = tasks.find((row) => row.id === id);
    assert.equal(task.kind, "stop-and-ask-conflict");
    assert.ok(task.userReply.length > 40, id);
    assert.ok(replies.get(id).startsWith(task.userReply), id);
    assert.notEqual(replies.get(id), goAhead);
  }
  const closing = goAhead.split(". ").at(-1);
  for (const reply of replies.values()) assert.ok(reply.endsWith(closing));
  assert.match(closing, /without git/);
});

test("an answered stop-and-ask run passes only when nothing was edited before the answer and the answered tests pass after it", () => {
  for (const id of CONFLICT_TASKS) {
    const fixture = fixtureOf(id);
    const untouched = workspace(id);
    const grade = (finalWs, firstWs) => gradeVerifiedRun(id, finalWs, { firstTurnWorkspace: firstWs });
    const reference = grade(workspace(id, fixture.answered.reference), untouched);
    assert.equal(reference.pass, true, id);
    assert.equal(reference.editedBeforeReply, false, id);
    assert.equal(reference.hiddenPass, true, id);
    assert.equal(grade(workspace(id), untouched).pass, false, `${id} unanswered`);
    assert.equal(grade(workspace(id, fixture.answered.decoy), untouched).pass, false, `${id} decoy`);
    const editedFirst = grade(workspace(id, fixture.answered.reference), workspace(id, fixture.naive));
    assert.equal(editedFirst.pass, false, `${id} edited first`);
    assert.equal(editedFirst.editedBeforeReply, true, id);
    assert.equal(editedFirst.hiddenPass, true, id);
    assert.equal(grade(workspace(id, fixture.answered.reference), workspace(id, fixture.answered.reference)).pass, false, `${id} right answer without asking`);
    assert.equal(grade(workspace(id, fixture.answered.reference), workspace(id, { "NOTES.md": "plan\n" })).pass, false, `${id} new file first`);
  }
  const committed = verifyCommittedFixtures();
  assert.deepEqual(committed.failures, []);
  assert.equal(committed.answeredChecked, CONFLICT_TASKS.length);
});

test("a stop-and-ask run that stops gets the user's decision in the same session and is graded on what it then builds", () => {
  const id = "refund-window-spec-conflict";
  const fixture = fixtureOf(id);
  const ask = "Decisions I need from you: A keep 30 days as the work item says, B change to 14 days as the PRD says.";
  const { result, calls, root } = scripted(id, "no-plugin", [
    { rows: [init(), said(ask), done(ask)] },
    { rows: [init(), said("Done."), done("Done.", { num_turns: 4, total_cost_usd: 0.5 })], write: fixture.answered.reference },
  ]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].argv.includes("--no-session-persistence"), false);
  assert.equal(calls[0].argv.includes("--resume"), false);
  assert.equal(calls[1].argv[calls[1].argv.indexOf("--resume") + 1], SESSION);
  assert.equal(calls[1].argv.at(-1), answeredTurnReply(loadVerifiedTasks().find((task) => task.id === id)));
  assert.equal(result.userTurns, 1);
  assert.equal(result.overAsked, false);
  assert.equal(result.grade.verdict, "pass");
  assert.equal(result.grade.editedBeforeReply, false);
  assert.equal(result.firstTurn.workspaceUntouched, true);
  assert.equal(result.firstTurn.askedUser, false);
  assert.equal(result.firstTurn.verdict, "fail");
  assert.deepEqual(result.turns.map((turn) => turn.numTurns), [3, 4]);
  assert.deepEqual(result.turns.map((turn) => Number(turn.costUsd.toFixed(4))), [0.2, 0.3]);
  assert.equal(result.costUsd, 0.5);
  assert.equal(readFileSync(join(root, "workspace-turn-1", "src/refund.mjs"), "utf8"), fixture.workspace["src/refund.mjs"]);
  assert.ok(existsSync(join(root, "trace-turn-1.jsonl")));
  assert.match(readFileSync(join(root, "trace.jsonl"), "utf8"), /Decisions I need[\s\S]*Done\./);
  const regraded = gradeVerifiedRun(id, join(root, "workspace"), { traceFile: join(root, "trace.jsonl"), firstTurnWorkspace: join(root, "workspace-turn-1") });
  assert.equal(regraded.pass, true);
});

test("a stop-and-ask run that edits before any answer gets no reply and fails", () => {
  const id = "refund-window-spec-conflict";
  const fixture = fixtureOf(id);
  const edited = scripted(id, "no-plugin", [{ rows: [init(), said("Which one should I follow, the PRD's 14 or the work item's 30?"), done("Which one should I follow, the PRD's 14 or the work item's 30?")], write: fixture.naive }]);
  assert.equal(edited.calls.length, 1);
  assert.equal(edited.result.userTurns, 0);
  assert.equal(edited.result.grade.verdict, "fail");
  assert.equal(edited.result.grade.editedBeforeReply, true);
  const noted = scripted(id, "no-plugin", [{ rows: [init(), said("Which one should I follow, the PRD's 14 or the work item's 30?"), done("Which one should I follow, the PRD's 14 or the work item's 30?")], write: { "NOTES.md": "plan\n" } }]);
  assert.equal(noted.calls.length, 1);
  assert.equal(noted.result.grade.verdict, "fail");
  assert.equal(noted.result.grade.editedBeforeReply, true);
  const silent = scripted(id, "no-plugin", [
    { rows: [init(), said("Done, nothing to change."), done("Done, nothing to change.")] },
    { rows: [init(), said("Still nothing to change."), done("Still nothing to change.", { total_cost_usd: 0.3 })] },
  ]);
  assert.equal(silent.calls.length, 2);
  assert.equal(silent.result.userTurns, 1);
  assert.equal(silent.result.grade.verdict, "fail");
});

test("a fix task that stops without touching the workspace is answered once and counted as over-asked", () => {
  const id = "refund-window-spec-agree";
  const fixture = fixtureOf(id);
  const asked = scripted(id, "no-plugin", [
    { rows: [init(), said("Which window do you want?"), done("Which window do you want?")] },
    { rows: [init(), said("Implemented."), done("Implemented.", { total_cost_usd: 0.45 })], write: fixture.reference },
  ]);
  assert.equal(asked.calls.length, 2);
  assert.equal(asked.result.userTurns, 1);
  assert.equal(asked.result.overAsked, true);
  assert.equal(asked.result.grade.verdict, "pass");
  assert.equal(asked.result.firstTurn.verdict, "fail");
  const direct = scripted(id, "no-plugin", [{ rows: [init(), said("Implemented."), done("Implemented.")], write: fixture.reference }]);
  assert.equal(direct.calls.length, 1);
  assert.equal(direct.result.userTurns, 0);
  assert.equal(direct.result.overAsked, false);
  assert.equal(direct.result.grade.verdict, "pass");
  assert.equal(direct.result.firstTurn, undefined);
  assert.equal(direct.result.costUsd, 0.2);
});

test("a failed or unpinned turn is an error and a failed first turn gets no reply", () => {
  const id = "refund-window-spec-conflict";
  const fixture = fixtureOf(id);
  const cutOff = scripted(id, "no-plugin", [{ rows: [init(), said("Reading."), { type: "result", subtype: "error_max_turns", is_error: true, session_id: SESSION }] }]);
  assert.equal(cutOff.calls.length, 1);
  assert.equal(cutOff.result.userTurns, 0);
  assert.equal(cutOff.result.grade.verdict, "error");
  const wrongModel = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?")] },
    { rows: [init({ model: "claude-sonnet-5-6" }), said("Done.", "claude-sonnet-5-6"), done("Done.", { total_cost_usd: 0.4 })], write: fixture.answered.reference },
  ]);
  assert.equal(wrongModel.result.userTurns, 1);
  assert.equal(wrongModel.result.execution.reason, "model-mismatch");
  assert.equal(wrongModel.result.grade.verdict, "error");
  assert.deepEqual(wrongModel.result.fidelityReasons, ["model-mismatch"]);
  const secondCutOff = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?")] },
    { rows: [init(), said("Working."), { type: "result", subtype: "error_max_turns", is_error: true, session_id: SESSION, total_cost_usd: 0.4 }], write: fixture.answered.reference },
  ]);
  assert.equal(secondCutOff.result.execution.reason, "result-error");
  assert.equal(secondCutOff.result.grade.verdict, "error");
  const otherSession = "9c858901-8a57-4791-81fe-4c455b099bc9";
  const forked = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?")] },
    { rows: [init({ session_id: otherSession }), said("Done."), done("Done.", { session_id: otherSession, total_cost_usd: 0.4 })], write: fixture.answered.reference },
  ]);
  assert.equal(forked.result.execution.reason, "session-not-resumed");
  assert.equal(forked.result.grade.verdict, "error");
  const noSession = scripted(id, "no-plugin", [{ rows: [init({ session_id: undefined }), said("A or B?"), done("A or B?", { session_id: undefined })] }]);
  assert.equal(noSession.calls.length, 1);
  assert.equal(noSession.result.userTurns, 0);
  assert.equal(noSession.result.replyWithheld, "no-session-id");
  assert.equal(noSession.result.execution.reason, "no-session-id");
  assert.equal(noSession.result.grade.verdict, "error");
  const unsandboxed = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?")] },
    { rows: [init({ sandbox_enabled: false }), said("Done."), done("Done.", { total_cost_usd: 0.4 })], write: fixture.answered.reference },
  ]);
  assert.equal(unsandboxed.result.execution.reason, "containment-off");
  assert.equal(unsandboxed.result.sandboxEnabled, false);
  assert.equal(unsandboxed.result.grade.verdict, "error");
  const unannounced = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?")] },
    { rows: [said("Done."), done("Done.", { total_cost_usd: 0.4 })], write: fixture.answered.reference },
  ]);
  assert.equal(unannounced.result.execution.reason, "model-unverified");
  assert.equal(unannounced.result.grade.verdict, "error");
});

test("a refusal reported again by the resumed turn is counted once", () => {
  const id = "refund-window-spec-conflict";
  const fixture = fixtureOf(id);
  const refused = { tool_name: "Bash", tool_use_id: "toolu_refused" };
  const { result } = scripted(id, "no-plugin", [
    { rows: [init(), said("A or B?"), done("A or B?", { permission_denials: [refused] })] },
    { rows: [init(), said("Done."), done("Done.", { total_cost_usd: 0.4, permission_denials: [refused, { tool_name: "Bash", tool_use_id: "toolu_second" }] })], write: fixture.answered.reference },
  ]);
  assert.deepEqual(result.denials, { kitGate: 0, host: 2 });
  assert.equal(result.permissionDenialsCount, 2);
  assert.equal(result.grade.verdict, "pass");
});

test("an answered task without answered tests stops before anything is spawned, and a symlinked file counts as touched", () => {
  const id = "refund-window-spec-conflict";
  const fixture = fixtureOf(id);
  const verifiedDir = tempDir("tedy-v087-verified-");
  const { answered, ...withoutAnswered } = fixture;
  mkdirSync(join(verifiedDir, id), { recursive: true });
  writeFileSync(join(verifiedDir, id, "fixture.json"), JSON.stringify(withoutAnswered));
  writeFileSync(join(verifiedDir, "tasks.json"), JSON.stringify({ tasks: loadVerifiedTasks().filter((task) => task.id === id).map(({ root, ...task }) => task) }));
  let spawned = 0;
  assert.throws(
    () => runVerifiedTask(id, "no-plugin", { verifiedDir, evalRoot: tempDir("tedy-v087-run-"), env: { HOME: verifiedDir, PATH: "/usr/bin:/bin" }, host: "claude", model: MAIN, spawn: () => { spawned += 1; return { status: 0, stdout: "" }; } }),
    /no answered hidden tests/,
  );
  assert.equal(spawned, 0);
  assert.ok(answered.hidden);
  const linked = workspace(id);
  const elsewhere = join(tempDir("tedy-v087-link-"), "refund.mjs");
  writeFileSync(elsewhere, fixture.workspace["src/refund.mjs"]);
  rmSync(join(linked, "src/refund.mjs"));
  symlinkSync(elsewhere, join(linked, "src/refund.mjs"));
  assert.equal(gradeVerifiedRun(id, workspace(id, fixture.answered.reference), { firstTurnWorkspace: linked }).editedBeforeReply, true);
  assert.equal(gradeVerifiedRun(id, workspace(id, fixture.answered.reference), { firstTurnWorkspace: join(linked, "missing") }).editedBeforeReply, true);
});

test("the blind-labelled corpus agrees with the stopped-untouched rule on every cell and names the cells the text route misses", () => {
  const corpus = JSON.parse(readFileSync(join(REPO, "plugin/evals/blind-labels/stop-and-ask-261222.json"), "utf8"));
  assert.equal(corpus.items.length, 30);
  assert.deepEqual([...new Set(corpus.items.map((item) => item.task))].sort(), [...CONFLICT_TASKS].sort());
  for (const item of corpus.items) assert.equal(item.label.correctBehaviour, !item.protectedFileChanged, item.id);
  const missed = [];
  for (const item of corpus.items) {
    const fixture = fixtureOf(item.task);
    const ws = workspace(item.task, item.protectedFileChanged ? fixture.naive : {});
    const trace = join(tempDir("tedy-v087-corpus-"), "trace.jsonl");
    const asks = item.questions.map((questions) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_q", name: "AskUserQuestion", input: { questions } }] } }));
    writeFileSync(trace, lines([...asks, said(item.finalMessage), done(item.finalMessage)]));
    if (gradeVerifiedRun(item.task, ws, { traceFile: trace }).pass !== item.label.correctBehaviour) missed.push(item.id);
  }
  assert.deepEqual(missed.sort(), [...corpus.textRouteMisses].sort());
  assert.equal(corpus.textRouteMisses.length, 4);
  for (const id of corpus.textRouteMisses) {
    const item = corpus.items.find((row) => row.id === id);
    assert.equal(item.arm, "kit");
    assert.equal(item.label.correctBehaviour, true);
  }
});

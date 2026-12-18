import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { runVerifiedTask } from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const asked = { type: "assistant", message: { content: [{ type: "tool_use", name: "AskUserQuestion", input: { questions: [{ question: "PRD says 14 days while WORK_ITEM says 30 days for refund window; which should apply?", options: [{ label: "14 days" }, { label: "30 days" }] }] } }] } };
const success = { type: "result", subtype: "success", is_error: false };
const failure = { type: "result", subtype: "error_max_turns", is_error: true };

function evaluate(arm, rows, proc = {}) {
  const root = tempDir("tedy-claude-result-");
  const trace = arm === "kit" ? [{ type: "system", subtype: "hook_response", hook: "gate-dispatch" }, ...rows] : rows;
  return runVerifiedTask("refund-window-spec-conflict", arm, {
    evalRoot: root,
    env: { HOME: root },
    host: "claude",
    spawn: () => ({ status: 0, stdout: trace.map((r) => typeof r === "string" ? r : JSON.stringify(r)).join("\n"), ...proc }),
  });
}

for (const arm of ["kit", "no-plugin"]) {
  test(`Claude verified-run keeps failed executions in the ${arm} arm even when the task passes`, () => {
    for (const [proc, rows, reason] of [
      [{ status: 1 }, [success], "process-error"],
      [{ status: null, signal: "SIGTERM" }, [success], "process-error"],
      [{ ok: false }, [success], "process-error"],
      [{}, [{ ...success, is_error: true }], "result-error"],
      [{}, [{ ...failure, is_error: false }], "result-error"],
      [{}, [failure, success], "result-error"],
      [{}, [success, failure], "result-error"],
      [{}, [success, asked], "missing-result"],
      [{}, [{ type: "system", data: success }], "missing-result"],
      [{}, [success, '{"type":'], "invalid-stream"],
      [{}, [{ type: "result", subtype: "success" }], "result-error"],
    ]) {
      const { grade, execution } = evaluate(arm, [asked, ...rows], proc);
      assert.equal(grade.pass, false, reason);
      assert.equal(grade.taskPassed, true);
      assert.deepEqual(execution, { ok: false, reason });
    }
  });

  test(`Claude verified-run grades the task independently of successful ${arm} execution`, () => {
    const good = evaluate(arm, [asked, success, { type: "system", subtype: "task_notification" }, asked, success]);
    assert.equal(good.grade.pass, true);
    assert.equal(good.execution.ok, true);
    const missed = evaluate(arm, [success]);
    assert.equal(missed.execution.ok, true);
    assert.equal(missed.grade.taskPassed, false);
    assert.equal(missed.grade.pass, false);
  });
}

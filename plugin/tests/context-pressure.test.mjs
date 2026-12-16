import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { adviseRead, crossing, pressureNote } from "../lib/context-pressure.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const row = (id, tokens) => ({ type: "assistant", message: { id, content: [{ type: "tool_use", name: "Read", id: "call" }], usage: { input_tokens: 1, cache_read_input_tokens: tokens - 1 } } });
const low = row("low", 200000);
const high = row("high", 200001);

test("only a measured crossing counts, never repeated usage, summaries or sidechains", () => {
  assert.equal(crossing([low, high, high]).id, "high");
  for (const rows of [[high], [low, low], [high, row("next", 220000)], [low, { subtype: "compact_boundary" }, high],
    [low, { ...high, isSidechain: true }], [low, row("bad", Infinity)]]) assert.equal(crossing(rows), null);
});

test("Claude pressure advice is contextual, bounded and cannot override a refusal", async () => {
  const cwd = tempDir("tedy-pressure-");
  const transcript_path = join(cwd, "log.jsonl");
  const input = { cwd, transcript_path, tool_name: "Read", tool_use_id: "call", tool_input: { file_path: transcript_path } };
  writeFileSync(transcript_path, [low, high].map(x => JSON.stringify(x)).join("\n"));
  assert.deepEqual(await dispatchPreToolUse(input), { kind: "context", context: pressureNote });
  for (const override of [{ agent_id: "other" }, { tool_use_id: "second" }, { tool_input: { limit: 1 } }]) assert.equal(adviseRead({ ...input, ...override }), null);
  assert.equal((await dispatchPreToolUse({ ...input, tool_input: { file_path: "/dev/zero" } })).kind, "deny");
  writeFileSync(transcript_path, JSON.stringify(low) + "\n" + " ".repeat(140000) + "\n" + JSON.stringify(high));
  assert.equal(adviseRead(input), null);
});

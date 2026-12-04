import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../lib/profile.mjs";
import { KIT_PUBLISH_ASK_RULES } from "../lib/publish-approval-settings.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const gatesOf = (gates) => loadConfig(profileWith({ gates })).gates;

test("noComments takes off, observe or enforce, and true and false still mean enforce and off", () => {
  assert.equal(gatesOf({ noComments: "observe" }).noComments, "observe");
  assert.equal(gatesOf({ noComments: "enforce" }).noComments, true);
  assert.equal(gatesOf({ noComments: "off" }).noComments, false);
  assert.equal(gatesOf({ noComments: true }).noComments, true);
  assert.equal(gatesOf({ noComments: false }).noComments, false);
  assert.throws(() => gatesOf({ noComments: "yes" }), /gates\.noComments must be true, false, "off", "observe" or "enforce"/);
});

test("an ownership switch refuses observe and keeps its boolean, and observe on any other key names what always enforces", () => {
  for (const key of ["draftPrOnly", "ghWrites", "publishQuote"]) {
    assert.throws(() => gatesOf({ [key]: "observe" }), new RegExp(`gates\\.${key} is an ownership gate: true or false, never "observe", because in observe the agent could do what belongs to the user \\(ADR 0027\\)`), key);
    assert.throws(() => gatesOf({ [key]: "enforce" }), new RegExp(`gates\\.${key} must be a boolean`), key);
  }
  for (const key of ["gitGate", "trackerToken", "profileGuard", "push"]) {
    assert.throws(() => gatesOf({ [key]: "observe" }), /gates\.\S+ cannot observe: only gates\.noComments may\. git-gate's push, merge, PR-body and tracker issue-write checks, the tracker token gate, the profile guard, the review-run gate, the reviewer and tester gates, the infra and infra-secrets gates, and the host-write gate always enforce and take no key \(ADR 0027\)/, key);
  }
});

test("in observe mode the no-comments hook allows the edit and logs what it would have refused", () => {
  const file = join(tempDir("tedy-observe-"), "a.ts");
  const input = JSON.stringify({ tool_name: "Write", tool_input: { file_path: file, content: "// why\nexport const a = 1;\n" } });
  const state = tempDir("tedy-observe-state-");
  const result = spawnSync(process.execPath, [new URL("../gates/no-comments-gate.mjs", import.meta.url).pathname], { input, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profileWith({ gates: { noComments: "observe" } }), TEDY_STATE_DIR: state } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  const entries = readFileSync(join(state, "gate-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(entries.map((entry) => [entry.hook, entry.decision, entry.file]), [["no-comments-edit", "observe", file]]);
  assert.match(entries[0].reason, /this edit adds comments/);
});

test("doctor names a gate that observes", () => {
  const settings = join(tempDir("tedy-observe-settings-"), "settings.json");
  writeFileSync(settings, JSON.stringify({ permissions: { ask: KIT_PUBLISH_ASK_RULES } }));
  const profile = profileWith({ gates: { noComments: "observe", ghWrites: true } });
  writeFileSync(join(profile, "rules.md"), "r\n");
  const env = { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_CLAUDE_VERSION: "2.1.302", TEDY_CLAUDE_SETTINGS: settings };
  const result = spawnSync(process.execPath, [new URL("../lib/profile.mjs", import.meta.url).pathname, "doctor"], { encoding: "utf8", env });
  assert.match(result.stdout, /^ok config: personal gates on: noComments \(observe\), ghWrites$/m);
});

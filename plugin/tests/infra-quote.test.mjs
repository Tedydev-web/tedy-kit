import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/infra-gate.mjs";
import { KIT_INFRA_ASK_RULES } from "../lib/publish-approval-settings.mjs";
import { shownArgv, writeRecord } from "../lib/infra-run-preview.mjs";
import { infraInventory } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const RUNNER = "node /k/plugin/scripts/infra-run.mjs";
const HASH = "0123abcd4567ef89";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const LIVE = "fedcba9876543210fedcba9876543210fedcba98";
const ARGV = ["aws", "s3", "rm", "s3://shop-assets/old.txt"];
const DEPLOY = ["jenkins", "build", "Shop/api-promote", "-p", "PROMOTE_TO=main", "-p", "IMAGE_TAG=0123456"];
const PREVIEWED = Date.parse("2026-11-17T06:00:00.000Z");

function setup({ cls = "D", argv = ARGV, shas = null, spec = "shop/dev", tier = "dev", replies = [] } = {}) {
  const root = tempDir("tedy-infra-quote-");
  const state = join(root, "state");
  writeRecord(state, { hash: HASH, at: new Date(PREVIEWED).toISOString(), spec, tier, cls, argv, shown: shownArgv(argv), sha: shas ? SHA : null, deploy: Boolean(shas), shas });
  const transcript = join(root, "session.jsonl");
  const line = ([at, content]) => JSON.stringify({ type: "assistant", timestamp: new Date(PREVIEWED + at).toISOString(), message: { content } });
  writeFileSync(transcript, `${replies.map(line).join("\n")}\n`);
  const settingsFile = join(root, "settings.json");
  writeFileSync(settingsFile, JSON.stringify({ permissions: { ask: KIT_INFRA_ASK_RULES } }));
  const command = `${RUNNER} run ${spec} --preview ${HASH}${shas ? ` --sha ${SHA}` : ""} -- ${shownArgv(argv)}`;
  const check = (override = {}) => evaluate(override.command ?? command, "/", infraInventory(), { settingsFile, state, input: { transcript_path: transcript, ...override.input } });
  return { check, transcript };
}

const text = (body) => [{ type: "text", text: body }];
const QUOTED = `Preview for the user:\n> environment: shop/dev (tier dev)\n> argv: ${shownArgv(ARGV)}\n> preview: ${HASH}`;

test("a P or D run passes the quote check and moves to one-way door ask once the reply shows environment, tier, argv and hash", () => {
  const verdict = setup({ replies: [[1000, text(QUOTED)]] }).check();
  assert.equal(verdict.ask, true);
  assert.doesNotMatch(verdict.reason, /infra-quote/);
});

test("a P or D run is refused while the reply leaves out the hash, the argv or the tier", () => {
  for (const [quote, missing] of [
    [QUOTED.replace(`> preview: ${HASH}`, ""), /preview hash 0123abcd4567ef89/],
    [QUOTED.replace(`> argv: ${shownArgv(ARGV)}`, ""), /argv `aws s3 rm s3:\/\/shop-assets\/old\.txt`/],
    [QUOTED.replace(" (tier dev)", ""), /tier dev/],
  ]) {
    const verdict = setup({ replies: [[1000, text(quote)]] }).check();
    assert.equal(verdict.allow, false);
    assert.equal(verdict.ask, undefined);
    assert.match(verdict.reason, /^tedy infra gate \(infra-quote\): refused, nothing ran\./);
    assert.match(verdict.reason, missing);
  }
});

test("only reply text written after the preview counts, never thinking or a tool's input", () => {
  assert.match(setup({ replies: [[-1000, text(QUOTED)]] }).check().reason, /infra-quote/);
  assert.match(setup({ replies: [[1000, [{ type: "thinking", thinking: QUOTED }]]] }).check().reason, /infra-quote/);
  assert.match(setup({ replies: [[1000, [{ type: "tool_use", name: "Bash", input: { command: QUOTED } }]]] }).check().reason, /infra-quote/);
});

test("a preview shown through the host's send_to_user tool counts once the call returned", () => {
  const shownThrough = (failed, tool = "mcp__t3-code__send_to_user", input = { message: QUOTED }) => {
    const run = setup({ replies: [[1000, [{ type: "tool_use", id: "s1", name: tool, input }]]] });
    appendFileSync(run.transcript, `${JSON.stringify({ type: "user", timestamp: new Date(PREVIEWED + 1100).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "s1", content: failed ? "refused" : "Shown to the user.", ...(failed ? { is_error: true } : {}) }] } })}\n`);
    return run.check();
  };
  assert.equal(shownThrough(false).ask, true);
  assert.equal(shownThrough(false, "mcp__t3-code__tool_call", { name: "send_to_user", arguments: { message: QUOTED } }).ask, true);
  assert.match(shownThrough(false, "mcp__other__tool_call", { name: "send_to_user", arguments: { message: QUOTED } }).reason, /infra-quote/);
  assert.match(shownThrough(true).reason, /infra-quote/);
});

test("duplicate or missing --preview flags are refused so an M hash cannot mask an unquoted P or D hash", () => {
  const root = tempDir("tedy-infra-dup-");
  const state = join(root, "state");
  const mHash = "1111111111111111";
  writeRecord(state, { hash: mHash, at: new Date(PREVIEWED).toISOString(), spec: "shop/dev", tier: "dev", cls: "M", argv: ["docker", "restart", "api"], shown: "docker restart api", sha: null, deploy: false, shas: null });
  writeRecord(state, { hash: HASH, at: new Date(PREVIEWED).toISOString(), spec: "shop/dev", tier: "dev", cls: "D", argv: ARGV, shown: shownArgv(ARGV), sha: null, deploy: false, shas: null });
  const transcript = join(root, "session.jsonl");
  writeFileSync(transcript, "");
  const settingsFile = join(root, "settings.json");
  writeFileSync(settingsFile, JSON.stringify({ permissions: { ask: KIT_INFRA_ASK_RULES } }));
  const dup = evaluate(`${RUNNER} run shop/dev --preview ${mHash} --preview ${HASH} -- ${shownArgv(ARGV)}`, "/", infraInventory(), { settingsFile, state, input: { transcript_path: transcript } });
  assert.equal(dup.allow, false);
  assert.equal(dup.ask, undefined);
});

test("a deploy also needs the live, to-deploy and branch-head SHAs in the reply", () => {
  const shas = { live: LIVE, deploy: "0123456", head: SHA };
  const base = `> environment: shop/prod (tier prod)\n> argv: ${shownArgv(DEPLOY)}\n> preview: ${HASH}`;
  const options = { cls: "P", argv: DEPLOY, shas, spec: "shop/prod", tier: "prod" };
  const missing = setup({ ...options, replies: [[1000, text(`${base}\n> to deploy: 0123456\n> branch head: ${SHA}`)]] }).check();
  assert.match(missing.reason, new RegExp(`live SHA ${LIVE}`));
  assert.equal(setup({ ...options, replies: [[1000, text(`${base}\n> live: ${LIVE}\n> to deploy: 0123456\n> branch head: ${SHA}`)]] }).check().ask, true);
});

test("an M run needs no quote, a missing preview record is refused and an unreadable transcript asks", () => {
  assert.equal(setup({ cls: "M" }).check().ask, true);
  const unknown = setup({ replies: [[1000, text(QUOTED)]] }).check({ command: `${RUNNER} run shop/dev --preview ffffffffffffffff -- ${shownArgv(ARGV)}` });
  assert.match(unknown.reason, /no preview ffffffffffffffff was recorded/);
  const blind = setup({ replies: [[1000, text(QUOTED)]] }).check({ input: { transcript_path: undefined } });
  assert.equal(blind.ask, true);
  assert.match(blind.reason, /cannot read this session's transcript/);
});

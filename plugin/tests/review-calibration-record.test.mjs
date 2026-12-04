import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCalibration } from "../lib/review-calibration.mjs";
import { recordItem } from "../lib/review-calibration-record.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = new URL("../scripts/review-calibration.mjs", import.meta.url).pathname;
const LEDGER = "# Calibration\n\n## Settled decisions\n\n### Older\n- Kind: dismissal\n- Trigger: `src/old/**`\n- Decision: \"Not a finding\"\n- Source: review cut, 2026-10-01\n\n## Deliberate patterns\n\n- Placeholder data matches Figma.\n";
const DECISION = { kind: "decision", title: "Wallet card copy", trigger: "prd:UC_AB_01 BR2; figma:12-34", decision: "Follow the PRD", source: "AskUserQuestion", pin: "prd:UC_AB_01 BR2 0123456789ab; figma:12:34 abcdef012345", today: "2026-11-17" };

test("record appends a decision at the end of the Settled decisions section, backticks the terms, quotes the answer and dates the source", () => {
  const { text, title } = recordItem(LEDGER, DECISION);
  assert.equal(title, "Wallet card copy");
  assert.ok(text.includes('- Source: review cut, 2026-10-01\n\n### Wallet card copy\n- Kind: decision\n- Trigger: `prd:UC_AB_01 BR2`; `figma:12:34`\n- Decision: "Follow the PRD"\n- Source: AskUserQuestion, 2026-11-17\n- Pin: `prd:UC_AB_01 BR2` 0123456789ab; `figma:12:34` abcdef012345\n\n## Deliberate patterns'), text);
  const item = parseCalibration(text).items.find((entry) => entry.title === "Wallet card copy");
  assert.deepEqual(item.pins, { "prd:UC_AB_01 BR2": "0123456789ab", "figma:12:34": "abcdef012345" });
});

test("record opens a Settled decisions section when the file has none, keeps a path glob and a pattern, and takes a revisit date", () => {
  const { text } = recordItem("# Calibration\n\n- Free-form note.\n", { kind: "dismissal", title: "Amounts", trigger: "src/send/**; /parseFloat\\(/", decision: '"Not a finding here"', source: "PR review, 2026-11-02", revisit: "2027-01-01", today: "2026-11-17" });
  assert.equal(text, '# Calibration\n\n- Free-form note.\n\n## Settled decisions\n\n### Amounts\n- Kind: dismissal\n- Trigger: `src/send/**`; /parseFloat\\(/\n- Decision: "Not a finding here"\n- Source: PR review, 2026-11-02\n- Revisit: 2027-01-01\n');
});

test("record refuses a lesson, a duplicate trigger, a source term without a pin, a missing field and a value with a backtick", () => {
  assert.throws(() => recordItem(LEDGER, { ...DECISION, kind: "lesson" }), /a lesson needs two real occurrences, a trigger and the user's yes/);
  assert.throws(() => recordItem(LEDGER, { ...DECISION, kind: "dismissal", trigger: "src/old/**", pin: undefined }), /### Older already has the trigger `src\/old\/\*\*`; show it to the user/);
  assert.throws(() => recordItem(LEDGER, { ...DECISION, pin: "prd:UC_AB_01 BR2 0123456789ab" }), /`figma:12:34` has no pin/);
  assert.throws(() => recordItem(LEDGER, { ...DECISION, decision: " " }), /--decision is required/);
  assert.throws(() => recordItem(LEDGER, { ...DECISION, title: "a `b`" }), /--title cannot hold a backtick/);
});

test("a pasted answer over several lines stays one line and cannot open a new item", () => {
  const { text } = recordItem(LEDGER, { ...DECISION, title: "Copy\n### Injected", decision: "Keep it\n### Other\n- Kind: lesson" });
  assert.equal(parseCalibration(text).items.length, 2);
  assert.ok(text.includes('### Copy ### Injected\n'));
  assert.ok(text.includes('- Decision: "Keep it ### Other - Kind: lesson"\n'));
});

function mapped(calibration) {
  const profile = tempDir("tedy-record-profile-");
  const repo = tempDir("tedy-record-repo-");
  mkdirSync(join(profile, "projects"), { recursive: true });
  writeFileSync(join(profile, "projects", "w.json"), JSON.stringify({ name: "w", paths: [repo] }));
  const file = join(profile, "projects", "w", "review-calibration.md");
  if (calibration !== undefined) {
    mkdirSync(join(profile, "projects", "w"));
    writeFileSync(file, calibration);
  }
  const cli = (args, cwd = repo) => spawnSync(process.execPath, [SCRIPT, "record", ...args], { cwd, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile } });
  return { profile, repo, file, cli };
}

const ARGS = ["--kind", "dismissal", "--title", "Empty name", "--trigger", "src/wallet/create/**", "--decision", "Drop the empty-name comment", "--source", "review cut, 2026-10-29"];

test("the record command replaces the synced file through a rename, leaves no temporary file, and names the item it wrote", () => {
  const world = mapped(LEDGER);
  const before = statSync(world.file).ino;
  const result = world.cli(ARGS);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^recorded: ### Empty name \(dismissal\) in .*review-calibration\.md; to undo, delete that item$/m);
  assert.notEqual(statSync(world.file).ino, before);
  assert.deepEqual(readdirSync(join(world.profile, "projects", "w")), ["review-calibration.md"]);
  assert.ok(readFileSync(world.file, "utf8").startsWith(LEDGER.slice(0, LEDGER.indexOf("## Deliberate"))));
  const again = world.cli(ARGS);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /### Empty name already has the trigger/);
});

test("the record command creates the calibration file next to the map, and without a map it fails", () => {
  const world = mapped();
  const result = world.cli(ARGS);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(world.file));
  assert.match(readFileSync(world.file, "utf8"), /^# Calibration\n\n## Settled decisions\n\n### Empty name\n/);
  const outside = world.cli(ARGS, tempDir("tedy-record-none-"));
  assert.equal(outside.status, 1);
  assert.match(outside.stderr, /record needs a project map or --file/);
});

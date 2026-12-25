import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffChanges, matchCalibration, parseCalibration, stampCalibration, staleItems } from "../lib/review-calibration.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = new URL("../scripts/review-calibration.mjs", import.meta.url).pathname;

const CALIBRATION = `# Calibration

## Stack

- The app reads window.Telegram.WebApp directly.

## Recurring risks

### Amounts use BigInt
- Trigger: \`src/**/send/**\`; /\\bparseFloat\\(/
- Check: a token amount is computed with BigInt or toNano, never Number.
- Source: PR #912, 2026-10-14
- Last matched: 2026-10-20

### Effects abort stale fetches
- Trigger: /useEffect\\(/
- Check: a fetch inside an effect aborts or ignores a stale result.
- Source: incident 2026-06-01

### Migrations keep a down step
- Trigger: \`migrations/*.ts\`
- Check: every migration has a down step.
- Source: PR #301, 2026-11-01

## Deliberate patterns

- Placeholder data matches Figma in UI-only PRs.
`;

const DIFF = `diff --git a/src/wallet/send/amount.ts b/src/wallet/send/amount.ts
--- a/src/wallet/send/amount.ts
+++ b/src/wallet/send/amount.ts
@@ -1,2 +1,3 @@
 const fee = 1n;
+const shown = format(value);
diff --git a/src/home/list.tsx b/src/home/list.tsx
--- a/src/home/list.tsx
+++ b/src/home/list.tsx
@@ -4,1 +4,2 @@
+  useEffect(() => load(), []);
-  const old = parseFloat(x);
`;

test("a calibration file parses into triggered items and the free-form parts that always load", () => {
  const { items } = parseCalibration(CALIBRATION);
  assert.deepEqual(items.map((item) => item.title), ["Amounts use BigInt", "Effects abort stale fetches", "Migrations keep a down step"]);
  assert.deepEqual(items[0].trigger, { paths: ["src/**/send/**"], patterns: [/\bparseFloat\(/] });
  assert.equal(items[0].lastMatched, "2026-10-20");
  assert.equal(items[1].lastMatched, null);
  assert.equal(items[1].sourceDate, "2026-06-01");
});

test("the diff gives the changed paths and only the added lines", () => {
  assert.deepEqual(diffChanges(DIFF), { paths: ["src/wallet/send/amount.ts", "src/home/list.tsx"], added: ["const shown = format(value);", "  useEffect(() => load(), []);"] });
});

test("match keeps the items whose path glob or added-line pattern hits the diff, drops the rest, and keeps every free-form part", () => {
  const { text, matched, triggered } = matchCalibration(CALIBRATION, diffChanges(DIFF));
  assert.deepEqual(matched.map((item) => item.title), ["Amounts use BigInt", "Effects abort stale fetches"]);
  assert.equal(triggered, 3);
  assert.ok(text.includes("### Amounts use BigInt"));
  assert.ok(text.includes("### Effects abort stale fetches"));
  assert.ok(!text.includes("Migrations keep a down step"));
  for (const kept of ["## Stack", "window.Telegram.WebApp", "## Deliberate patterns", "Placeholder data matches Figma"]) assert.ok(text.includes(kept), kept);
});

test("a removed line never triggers an added-line pattern, and a legacy file with no triggers loads whole", () => {
  const { matched } = matchCalibration("### Floats\n- Trigger: /parseFloat/\n- Check: x\n", diffChanges(DIFF));
  assert.deepEqual(matched, []);
  const legacy = "## Stack\n\n- Every route needs the guard its siblings use.\n";
  assert.equal(matchCalibration(legacy, diffChanges(DIFF)).text, legacy);
});

test("a trigger with no term, or a pattern that is not a valid regex, fails loudly and names the item", () => {
  assert.throws(() => parseCalibration("### Broken\n- Trigger: nothing here\n"), /### Broken: Trigger needs a `path glob` or an \/added-line pattern\//);
  assert.throws(() => parseCalibration("### Broken\n- Trigger: /(/\n"), /### Broken: \/\(\/ is not a valid pattern/);
});

const SETTLED = `### Wallet card copy
- Kind: decision
- Trigger: \`prd:UC_AB_01   BR2\`; \`figma:12-34\`
- Decision: "Follow the PRD"
- Source: AskUserQuestion, 2026-11-05
- Pin: \`prd:UC_AB_01 BR2\` 0123456789ab; \`figma:12:34\` abcdef012345
- Revisit: 2027-02-01

### Empty name is not a finding
- Kind: dismissal
- Trigger: \`src/wallet/create/**\`
- Decision: "Drop the empty-name comment"
- Source: review cut, 2026-10-29
`;

test("an old file parses unchanged: every item is a lesson with no sources, pins or revisit date, and match prints the same text", () => {
  const { items } = parseCalibration(CALIBRATION);
  for (const item of items) {
    assert.equal(item.kind, "lesson");
    assert.deepEqual(item.sources, []);
    assert.deepEqual(item.pins, {});
    assert.equal(item.decision, null);
    assert.equal(item.revisit, null);
  }
  assert.deepEqual(items[0].trigger, { paths: ["src/**/send/**"], patterns: [/\bparseFloat\(/] });
  const everything = { paths: ["src/wallet/send/a.ts", "migrations/1.ts"], added: ["useEffect("] };
  assert.equal(matchCalibration(CALIBRATION, everything).text, CALIBRATION);
});

test("a decision carries its kind, quoted answer, PRD and Figma terms, a pin per source term and a revisit date", () => {
  const [decision, dismissal] = parseCalibration(SETTLED).items;
  assert.equal(decision.kind, "decision");
  assert.equal(decision.decision, '"Follow the PRD"');
  assert.deepEqual(decision.trigger, { paths: [], patterns: [] });
  assert.deepEqual(decision.sources, ["prd:UC_AB_01 BR2", "figma:12:34"]);
  assert.deepEqual(decision.pins, { "prd:UC_AB_01 BR2": "0123456789ab", "figma:12:34": "abcdef012345" });
  assert.equal(decision.revisit, "2027-02-01");
  assert.equal(decision.sourceDate, "2026-11-05");
  assert.equal(dismissal.kind, "dismissal");
  assert.deepEqual(dismissal.trigger.paths, ["src/wallet/create/**"]);
  assert.deepEqual(dismissal.pins, {});
});

test("a source term without a pin, a pin for no term, a bad kind, a settled item without its answer or trigger, and a bad revisit date fail loudly and name the item", () => {
  const item = (lines) => `### Copy\n${lines.join("\n")}\n`;
  const base = ["- Kind: decision", "- Trigger: `prd:UC_AB_01 BR2`", '- Decision: "x"'];
  assert.throws(() => parseCalibration(item(base)), /### Copy: `prd:UC_AB_01 BR2` has no pin/);
  assert.throws(() => parseCalibration(item(["- Trigger: `figma:1:2`", "- Check: x"])), /### Copy: `figma:1:2` has no pin/);
  assert.throws(() => parseCalibration(item([...base, "- Pin: `prd:UC_AB_01 BR2` 0123456789ab; `figma:9:9` 0123456789ab"])), /### Copy: Pin names `figma:9:9`, which is not a Trigger term/);
  assert.throws(() => parseCalibration(item([...base, "- Pin: `prd:UC_AB_01 BR2` 0123"])), /### Copy: Pin needs `<term>` and a 12-character hash/);
  assert.throws(() => parseCalibration(item(["- Kind: rule", "- Trigger: `a/**`"])), /### Copy: Kind must be decision, dismissal or lesson/);
  assert.throws(() => parseCalibration(item(["- Kind: dismissal", "- Trigger: `a/**`"])), /### Copy: a dismissal needs a Decision: line/);
  assert.throws(() => parseCalibration(item(["- Kind: decision", '- Decision: "x"'])), /### Copy: a decision needs a Trigger: line/);
  assert.throws(() => parseCalibration(item(["- Kind: dismissal", "- Trigger: `a/**`", '- Decision: "x"', "- Revisit: soon"])), /### Copy: Revisit must be a YYYY-MM-DD date/);
});

test("stamp writes today's date into the matched items only, and changes nothing when the date is already there", () => {
  const changes = diffChanges(DIFF);
  const stamped = stampCalibration(CALIBRATION, changes, "2026-11-17");
  assert.equal(stamped.changed, 2);
  assert.match(stamped.text, /### Amounts use BigInt\n[\s\S]*?- Last matched: 2026-11-17\n/);
  assert.match(stamped.text, /- Source: incident 2026-06-01\n- Last matched: 2026-11-17\n/);
  assert.match(stamped.text, /- Source: PR #301, 2026-11-01\n\n## Deliberate patterns/);
  assert.equal(stampCalibration(stamped.text, changes, "2026-11-17").changed, 0);
});

test("stale lists triggered items whose last match, or else source date, is older than the window, and never edits the file", () => {
  const stale = staleItems(CALIBRATION, "2026-11-17", 90);
  assert.deepEqual(stale.map((item) => [item.title, item.since, item.days]), [["Effects abort stale fetches", "2026-06-01", 169]]);
  assert.deepEqual(staleItems(CALIBRATION, "2026-11-17", 20).map((item) => item.title), ["Amounts use BigInt", "Effects abort stale fetches"]);
  assert.deepEqual(staleItems("### Undated\n- Trigger: `a/**`\n- Check: x\n", "2026-11-17", 90).map((item) => item.since), [null]);
});

test("stale lists a decision or dismissal past its revisit date, and never one for age alone, because stamp dates diff matches only", () => {
  const listed = staleItems(SETTLED, "2027-03-01", 90);
  assert.deepEqual(listed.map((item) => [item.title, item.reason, item.revisit ?? null]), [["Wallet card copy", "revisit", "2027-02-01"]]);
  assert.deepEqual(staleItems(SETTLED, "2027-01-31", 90), []);
});

function profileWithCalibration() {
  const profile = tempDir("tedy-calibration-profile-");
  const repo = tempDir("tedy-calibration-repo-");
  mkdirSync(join(profile, "projects", "w"), { recursive: true });
  writeFileSync(join(profile, "projects", "w.json"), JSON.stringify({ name: "w", paths: [repo] }));
  writeFileSync(join(profile, "projects", "w", "review-calibration.md"), CALIBRATION);
  writeFileSync(join(repo, "d.diff"), DIFF);
  return { profile, repo, file: join(profile, "projects", "w", "review-calibration.md") };
}

const cli = (args, { profile, repo }) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile } });

test("the command finds the calibration next to the map of the current repository and match never writes it", () => {
  const world = profileWithCalibration();
  const before = statSync(world.file).mtimeMs;
  const result = cli(["match", "--diff", "d.diff"], world);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^calibration: .*review-calibration\.md: 2 of 3 triggered items match this diff; free-form parts always load$/m);
  assert.ok(result.stdout.includes("### Effects abort stale fetches"));
  assert.ok(!result.stdout.includes("Migrations keep a down step"));
  assert.equal(statSync(world.file).mtimeMs, before);
  const stale = cli(["stale", "--today", "2026-11-17"], world);
  assert.equal(stale.status, 0, stale.stderr);
  assert.match(stale.stdout, /^stale: ### Effects abort stale fetches \(last matched or sourced 2026-06-01, 169 days ago\)$/m);
  assert.match(stale.stdout, /propose each removal to the user; nothing is deleted/);
  const stamp = cli(["stamp", "--diff", "d.diff", "--today", "2026-11-17"], world);
  assert.equal(stamp.status, 0, stamp.stderr);
  assert.match(stamp.stdout, /^stamped 2 items with 2026-11-17$/m);
  assert.match(readFileSync(world.file, "utf8"), /- Source: incident 2026-06-01\n- Last matched: 2026-11-17\n/);
});

test("a base that looks like an option reaches git as a revision, so it writes no file", () => {
  const world = profileWithCalibration();
  execFileSync("git", ["init", "-q"], { cwd: world.repo });
  const result = cli(["match", "--base", "--output=OUT", "--head", "HEAD"], world);
  assert.notEqual(result.status, 0);
  assert.deepEqual(readdirSync(world.repo).filter((name) => name.startsWith("OUT")), []);
});

test("without a calibration file or a map, match says so and succeeds, so a lens never stops on it", () => {
  const world = profileWithCalibration();
  const empty = tempDir("tedy-calibration-none-");
  writeFileSync(join(empty, "d.diff"), DIFF);
  const result = cli(["match", "--diff", "d.diff"], { profile: world.profile, repo: empty });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^calibration: none \(no project map covers /m);
  const missing = cli(["match"], world);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /--diff <file> or --base <ref> --head <ref>/);
});

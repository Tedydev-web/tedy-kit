import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sourceHits, pinVerdict } from "../lib/review-calibration-settled.mjs";
import { sectionPin } from "../lib/review-calibration-sources.mjs";
import { findSections } from "../lib/prd-section.mjs";
import { subtreeHash } from "../lib/figma-read.mjs";
import { world } from "./fake-services-for-tests.mjs";

const TAB = "UC_AB_01: Wallet card\nBusiness Rules\n• BR2 (Copy): The card shows the balance in {currency}.\n• BR3 (Limit): At most 3 vaults.\n";
const CHANGED = TAB.replace("the balance in {currency}", "the balance in the main currency only");
const NODE = { document: { id: "12:34", type: "FRAME", name: "Card", absoluteBoundingBox: { x: 5, y: 5, width: 100, height: 40 }, children: [{ id: "12:35", type: "TEXT", characters: "Balance" }] } };
const prdPin = (text) => sectionPin(findSections(text, "UC_AB_01 BR2").hits);
const figmaPin = subtreeHash(NODE.document).slice(0, 12);

const ledger = (prd = prdPin(TAB), figma = figmaPin) => `# Calibration

## Settled decisions

### Wallet card copy
- Kind: decision
- Trigger: \`prd:UC_AB_01 BR2\`; \`figma:12:34\`
- Decision: "Follow the PRD"
- Source: AskUserQuestion, 2026-11-05
- Pin: \`prd:UC_AB_01 BR2\` ${prd}; \`figma:12:34\` ${figma}

### Send amounts
- Kind: dismissal
- Trigger: \`src/send/**\`; \`prd:UC_AB_02\`
- Decision: "Not a finding"
- Source: review cut, 2026-10-29
- Pin: \`prd:UC_AB_02\` 0123456789ab

### Lesson on effects
- Trigger: /useEffect\\(/
- Check: x
`;

test("a source query fires the items whose PRD term is the same section or nested in it, and Figma terms by node id only", () => {
  const titles = (queries) => sourceHits(ledger(), queries).map((item) => item.title);
  assert.deepEqual(titles(["prd:UC_AB_01 BR2"]), ["Wallet card copy"]);
  assert.deepEqual(titles(["prd:UC_AB_01"]), ["Wallet card copy"]);
  assert.deepEqual(titles(["prd:UC_AB_02 BR1"]), ["Send amounts"]);
  assert.deepEqual(titles(["prd:UC_AB_0"]), []);
  assert.deepEqual(titles(["figma:12-34"]), ["Wallet card copy"]);
  assert.deepEqual(titles(["figma:12:3"]), []);
});

test("a hit is live when every pin matches the source, reopened when one changed or is gone, and unverified when a source could not be read", () => {
  const [item] = sourceHits(ledger("0123456789ab"), ["figma:12:34"]);
  const now = { "figma:12:34": { pin: figmaPin } };
  assert.equal(pinVerdict(item, { ...now, "prd:UC_AB_01 BR2": { pin: "0123456789ab" } }).status, "live");
  const changed = pinVerdict(item, { ...now, "prd:UC_AB_01 BR2": { pin: "ffffffffffff" } });
  assert.equal(changed.status, "reopen");
  assert.deepEqual(changed.notes, ["`prd:UC_AB_01 BR2` was 0123456789ab, now ffffffffffff"]);
  assert.deepEqual(pinVerdict(item, { ...now, "prd:UC_AB_01 BR2": { pin: null, reason: "0 hits" } }).notes, ["`prd:UC_AB_01 BR2` was 0123456789ab, now gone (0 hits)"]);
  const unread = pinVerdict(item, { ...now, "prd:UC_AB_01 BR2": { error: "not readable without login" } });
  assert.equal(unread.status, "unverified");
  assert.deepEqual(unread.notes, ["`prd:UC_AB_01 BR2` could not be read (not readable without login)"]);
});

test("the PRD pin is the sha256 of the section text with whitespace collapsed, and a section cut at 400 words is refused", () => {
  assert.match(prdPin(TAB), /^[0-9a-f]{12}$/);
  assert.equal(prdPin(TAB), prdPin(TAB.replace("BR2 (Copy):", "BR2 (Copy):   ")));
  assert.notEqual(prdPin(TAB), prdPin(CHANGED));
  assert.throws(() => sectionPin([{ label: "UC_AB_01", text: "a … [cut at 400 words; narrow with a locator such as BR3, step 2, AF1]" }]), /cut at 400 words; narrow the locator/);
  assert.throws(() => sectionPin([]), /0 hits/);
});

const MAP = { name: "p", repos: [{ path: ".", role: "FE" }], prd: { doc: "D", tabs: { "01": { tab: "t.1", title: "Wallet", uc: "UC_AB" }, "02": { tab: "t.2", title: "Other", uc: "UC_ABC" } } }, figma: { file: "F" } };

function settledWorld(text = ledger()) {
  const w = world({ web: { tabs: { "t.1": TAB }, figmaNodes: { "12:34": NODE } }, map: MAP });
  const file = join(w.env.TEDY_PROFILE_DIR, "projects", "p", "review-calibration.md");
  mkdirSync(join(w.env.TEDY_PROFILE_DIR, "projects", "p"), { recursive: true });
  writeFileSync(file, text);
  const web = (change) => writeFileSync(w.env.FAKE_WEB, JSON.stringify(change(JSON.parse(readFileSync(w.env.FAKE_WEB, "utf8")))));
  return { ...w, ledgerFile: file, web };
}

test("match --source prints each term's current pin and a live hit with its decision, then a reopen once the PRD section changed", async () => {
  const w = settledWorld();
  const live = await w.run("review-calibration", ["match", "--source", "prd:UC_AB_01 BR2; figma:12-34"]);
  assert.equal(live.code, 0, live.out);
  assert.match(live.out, /^calibration: .*review-calibration\.md: 1 item fires for prd:UC_AB_01 BR2; figma:12:34$/m);
  assert.ok(live.out.includes(`pin: \`prd:UC_AB_01 BR2\` ${prdPin(TAB)}`), live.out);
  assert.ok(live.out.includes(`pin: \`figma:12:34\` ${figmaPin}`), live.out);
  assert.match(live.out, /^live: ### Wallet card copy \(decision, settled 2026-11-05\): "Follow the PRD"; apply it and cite it, do not ask again$/m);
  assert.match(live.out, /^Prior ruling applied: Wallet card copy \(2026-11-05\)$/m);
  assert.ok(live.out.includes("- Trigger: `prd:UC_AB_01 BR2`; `figma:12:34`"));
  assert.ok(!live.out.includes("### Send amounts"));
  w.web((web) => ({ ...web, tabs: { "t.1": CHANGED } }));
  const reopen = await w.run("review-calibration", ["match", "--source", "figma:12:34"]);
  assert.equal(reopen.code, 0, reopen.out);
  assert.match(reopen.out, new RegExp(`^reopen: ### Wallet card copy \\(decision, settled 2026-11-05\\): "Follow the PRD"; \`prd:UC_AB_01 BR2\` was ${prdPin(TAB)}, now ${prdPin(CHANGED)}; show the old decision beside the new source text and let the user choose$`, "m"));
  assert.doesNotMatch(reopen.out, /^Prior ruling applied:/m);
});

test("an unreadable Figma frame makes the hit unverified, never live", async () => {
  const w = settledWorld();
  w.web((web) => ({ ...web, figma429: true }));
  const result = await w.run("review-calibration", ["match", "--source", "prd:UC_AB_01 BR2"]);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /^unverified: ### Wallet card copy \(decision, settled 2026-11-05\): "Follow the PRD"; `figma:12:34` could not be read \(.+\); ask the user$/m);
  assert.match(result.out, /^pin: `prd:UC_AB_01 BR2` [0-9a-f]{12}$/m);
});

test("match --source with no item that fires still prints the pins a record needs, and a use case no tab covers is unreadable", async () => {
  const w = settledWorld("# Calibration\n");
  const result = await w.run("review-calibration", ["match", "--source", "prd:UC_AB_01 BR3; prd:UC_ZZ_01"]);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /: 0 items fire for prd:UC_AB_01 BR3; prd:UC_ZZ_01$/m);
  assert.match(result.out, /^pin: `prd:UC_AB_01 BR3` [0-9a-f]{12}$/m);
  assert.match(result.out, /^pin: `prd:UC_ZZ_01` \(unreadable: no tab of prd\.tabs has a uc prefix for UC_ZZ_01; set uc on that epic's tab in the map\)$/m);
});

test("on the diff path a fired item that carries a pin adds one line telling the role to check it by source first", async () => {
  const w = settledWorld();
  w.file("d.diff", "diff --git a/src/send/a.ts b/src/send/a.ts\n+++ b/src/send/a.ts\n+const x = 1;\n");
  const result = await w.run("review-calibration", ["match", "--diff", "d.diff"]);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /: 1 of 3 triggered items match this diff; free-form parts always load$/m);
  assert.match(result.out, /^pinned: 1 fired item carries a PRD or Figma pin; run match --source "prd:UC_AB_02" before applying it$/m);
});

test("stale reads the pinned sources and lists each decision or dismissal whose pin no longer matches, never one that still holds, and deletes nothing", async () => {
  const w = settledWorld();
  const before = readFileSync(w.ledgerFile, "utf8");
  const quiet = await w.run("review-calibration", ["stale", "--today", "2026-11-17"]);
  assert.equal(quiet.code, 0, quiet.out);
  assert.ok(!quiet.out.includes("### Wallet card copy"), quiet.out);
  assert.match(quiet.out, /^reopen: ### Send amounts \(dismissal, settled 2026-10-29\): "Not a finding"; `prd:UC_AB_02` was 0123456789ab, now gone \(0 hits; tried: .+\); show the old decision beside the new source text and let the user choose$/m);
  assert.match(quiet.out, /^1 settled item to show the user \(revisit date passed or source changed\); the user decides each one, and nothing is deleted without their yes$/m);
  w.web((web) => ({ ...web, tabs: { "t.1": CHANGED } }));
  const changed = await w.run("review-calibration", ["stale", "--today", "2026-11-17"]);
  assert.match(changed.out, /^reopen: ### Wallet card copy \(decision, settled 2026-11-05\): "Follow the PRD"; `prd:UC_AB_01 BR2` was [0-9a-f]{12}, now [0-9a-f]{12}; show the old decision/m);
  assert.match(changed.out, /^2 settled items to show the user/m);
  assert.equal(readFileSync(w.ledgerFile, "utf8"), before);
});

test("a Figma frame whose content changed reopens the decision, while a rename of the frame alone keeps it live", async () => {
  const w = settledWorld();
  const renamed = { document: { ...NODE.document, name: "Card v2" } };
  w.web((web) => ({ ...web, figmaNodes: { "12:34": renamed } }));
  const live = await w.run("review-calibration", ["match", "--source", "figma:12:34"]);
  assert.match(live.out, /^live: ### Wallet card copy /m);
  const edited = { document: { ...NODE.document, children: [{ id: "12:35", type: "TEXT", characters: "Main balance" }] } };
  w.web((web) => ({ ...web, figmaNodes: { "12:34": edited } }));
  const reopen = await w.run("review-calibration", ["match", "--source", "figma:12:34"]);
  assert.match(reopen.out, new RegExp(`^reopen: ### Wallet card copy \\(decision, settled 2026-11-05\\): "Follow the PRD"; \`figma:12:34\` was ${figmaPin}, now ${subtreeHash(edited.document).slice(0, 12)}; show the old decision`, "m"));
});

test("a map with one PRD tab and no uc prefix still pins a PRD term from that tab", async () => {
  const w = world({ web: { tabs: { "t.1": TAB } }, map: { ...MAP, prd: { doc: "D", tabs: { "01": { tab: "t.1", title: "Wallet" } } } } });
  const result = await w.run("review-calibration", ["match", "--source", "prd:UC_AB_01 BR2"]);
  assert.equal(result.code, 0, result.out);
  assert.ok(result.out.includes(`pin: \`prd:UC_AB_01 BR2\` ${prdPin(TAB)}`), result.out);
});

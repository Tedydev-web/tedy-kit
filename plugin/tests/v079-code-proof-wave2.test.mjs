import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { CLI_CAPABILITIES } from "../lib/cli-registry.mjs";
import { evaluateManifestTrust, problems as evidenceProblems, render as renderEvidence } from "../lib/evidence.mjs";
import { crossHostSkillCompatErrors, publicScanKnownRatchetErrors } from "../lib/kit-governance-checks.mjs";
import {
  OFFLINE_HTTP_EXEMPTIONS_BASELINE,
  OFFLINE_TRANSITIVE_ROOTS,
  exactSourceRuleRatchetErrors,
  offlineCapabilityInvariantErrors,
} from "../lib/kit-invariants-registry.mjs";
import { releaseProblems } from "../lib/release.mjs";
import { evaluateCalibrationTrust, parseCalibration } from "../lib/review-calibration.mjs";
import { recordItem } from "../lib/review-calibration-record.mjs";
import { pinVerdict } from "../lib/review-calibration-settled.mjs";
import { generateCockpit } from "../lib/studio.mjs";
import {
  compactCleanLeafNodes,
  compactCleanTree,
  formatHonestMetric,
  partitionProgressSegments,
  renderCockpitHtml,
  renderPrRiskMapHtml,
} from "../lib/studio-render.mjs";
import {
  TRUST_STATES,
  isIsoCalendarDate,
  isReservedAgentReviewer,
  isValidDiffHash,
  normalizeTrustRecord,
  summarizeTrustGraph,
} from "../lib/trust-state.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const EVIDENCE_SCRIPT = join(REPO, "plugin/scripts/evidence.mjs");
const CALIBRATION_SCRIPT = join(REPO, "plugin/scripts/review-calibration.mjs");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

function pngChunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function tinyPng(width = 8, height = 8) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function validReviewProof(overrides = {}) {
  return {
    state: "reviewed",
    reviewed_by: "tedydev",
    reviewed_on: "2026-12-18",
    review_evidence: "Verified wallet withdrawal boundary on PR #72 diff",
    reviewed_diff_hash: "4fc317e90bb5",
    ...overrides,
  };
}

test("W2.1: 6-state trust machine coerces free-form values, blocks Unicode/bot self-certification, detects all cycle lengths and duplicates, and handles empty/null inputs", () => {
  assert.deepEqual([...TRUST_STATES], ["unreviewed", "agent-reviewed", "reviewed", "enforced", "proved", "unknown"]);

  assert.equal(isIsoCalendarDate("2026-12-18"), true);
  assert.equal(isIsoCalendarDate("2026-02-30"), false);
  assert.equal(isIsoCalendarDate("today"), false);
  assert.equal(isValidDiffHash("4fc317e"), true);
  assert.equal(isValidDiffHash("12345"), false);
  assert.equal(isValidDiffHash("zzzzzzz"), false);

  for (const botHandle of [
    "claude",
    "bot:ci",
    "tedy-reviewer",
    "tedy-reviewer:bugs",
    "github-actions[bot]",
    "dependabot[bot]",
    "@claude",
    "@bot",
    "claude-code",
    "claude-opus-4",
    "gemini-2.5-pro",
    "codex-cli",
    "agent reviewer",
    "cla\u200Bude",
  ]) {
    assert.equal(isReservedAgentReviewer(botHandle), true, botHandle);
  }
  assert.equal(isReservedAgentReviewer("kai"), false);
  assert.equal(isReservedAgentReviewer("hai-nguyen"), false);

  const nullRec = normalizeTrustRecord(null);
  assert.equal(nullRec.effectiveState, "unreviewed");
  assert.equal(nullRec.settled, false);

  const emptySummary = summarizeTrustGraph([]);
  assert.equal(emptySummary.verdict, "empty");
  assert.equal(emptySummary.summaryLine, "empty (0 records)");

  for (const freeForm of ["approved plan", "LGTM", "looks good", "done", "verified"]) {
    const rec = normalizeTrustRecord({ state: freeForm });
    assert.equal(rec.effectiveState, "unknown", freeForm);
    assert.equal(rec.settled, false);
    assert.equal(rec.downgradeReason, "invalid-trust-state");
  }

  const agentReviewed = normalizeTrustRecord(validReviewProof({ state: "agent-reviewed" }));
  assert.equal(agentReviewed.effectiveState, "agent-reviewed");
  assert.equal(agentReviewed.settled, false);

  for (const botName of ["agent", "claude", "github-actions[bot]", "@claude", "cla\u200Bude", "gemini-2.5-pro"]) {
    const selfCert = normalizeTrustRecord(validReviewProof({ reviewed_by: botName }));
    assert.equal(selfCert.effectiveState, "agent-reviewed", botName);
    assert.equal(selfCert.demoted, true);
    assert.equal(selfCert.demotedFrom, "reviewed");
    assert.equal(selfCert.downgradeReason, "agent-cannot-self-certify-reviewed");
    assert.equal(selfCert.settled, false);
  }

  for (const [label, broken] of [
    ["missing reviewed_by", { reviewed_by: "" }],
    ["invisible-only reviewed_by", { reviewed_by: "\u200B\u200B" }],
    ["missing reviewed_on", { reviewed_on: "" }],
    ["invalid calendar date", { reviewed_on: "2026-02-30" }],
    ["missing review_evidence", { review_evidence: "" }],
    ["invisible-only review_evidence", { review_evidence: "\u200B\u200B\u200B" }],
    ["zero-width padded placeholder", { review_evidence: "ok\u200B" }],
    ["placeholder evidence", { review_evidence: "lgtm" }],
    ["missing reviewed_diff_hash", { reviewed_diff_hash: "" }],
    ["invalid diff hash", { reviewed_diff_hash: "not-hex" }],
  ]) {
    const demoted = normalizeTrustRecord(validReviewProof(broken));
    assert.equal(demoted.effectiveState, "unreviewed", label);
    assert.equal(demoted.demoted, true, label);
    assert.equal(demoted.settled, false, label);
  }

  const clean = summarizeTrustGraph([
    { id: "r1", ...validReviewProof({ reviewed_by: "kai" }) },
    { id: "r2", state: "enforced", depends_on: ["r1"] },
    { id: "r3", state: "proved", depends_on: ["r2"] },
  ]);
  assert.equal(clean.verdict, "clean");
  assert.equal(clean.settledCount, 3);
  assert.equal(clean.totalUnsettled, 0);
  assert.match(clean.summaryLine, /^clean \(3 settled, 0 unsettled\)$/);

  const twoCycle = summarizeTrustGraph([
    { id: "A", state: "enforced", depends_on: ["B"] },
    { id: "B", state: "proved", depends_on: ["A"] },
  ]);
  assert.equal(twoCycle.verdict, "trusting");
  assert.equal(twoCycle.settledCount, 0);
  assert.deepEqual(twoCycle.records[0].trustingOn, ["cycle:A"]);
  assert.deepEqual(twoCycle.records[1].trustingOn, ["cycle:B"]);

  const downstreamCycle = summarizeTrustGraph([
    { id: "entry", state: "enforced", depends_on: ["loopHead"] },
    { id: "loopHead", state: "proved", depends_on: ["loopTail"] },
    { id: "loopTail", state: "enforced", depends_on: ["loopHead"] },
    { id: "viaSelf", state: "proved", depends_on: ["selfNode"] },
    { id: "selfNode", state: "enforced", depends_on: ["selfNode"] },
  ]);
  assert.equal(downstreamCycle.verdict, "trusting");
  assert.equal(downstreamCycle.settledCount, 0);
  assert.ok(downstreamCycle.records[0].trustingOn.includes("cycle:loopHead"));
  assert.ok(downstreamCycle.records[3].trustingOn.includes("self:selfNode"));

  const unrefDup = summarizeTrustGraph([
    { id: "dup", state: "enforced" },
    { id: "dup", state: "proved" },
  ]);
  assert.equal(unrefDup.verdict, "trusting");
  assert.deepEqual(unrefDup.duplicateIds, ["dup"]);
  assert.equal(unrefDup.settledCount, 0);
  assert.ok(unrefDup.records[0].trustingOn.includes("duplicate:dup"));

  const transitive = summarizeTrustGraph([
    { id: "base", state: "agent-reviewed" },
    { id: "mid", state: "enforced", depends_on: ["base"] },
    { id: "top", ...validReviewProof(), depends_on: ["mid"] },
    { id: "missingDep", state: "proved", depends_on: ["ghost"] },
  ]);
  assert.equal(transitive.verdict, "trusting");
  assert.equal(transitive.settledCount, 0);
  assert.deepEqual(transitive.records[2].trustingOn, ["base"]);
  assert.deepEqual(transitive.records[3].trustingOn, ["missing:ghost"]);
});

test("W2.1: evidence.mjs enforces global 6-state trust, manifest.trust, secret checks, HTML escaping, and CLI exit codes", () => {
  const dir = tempDir("tedy-w2-evidence-");
  mkdirSync(join(dir, "shots"), { recursive: true });
  writeFileSync(join(dir, "shots/home.png"), tinyPng());

  const makeManifest = (trust, extra = {}) => ({
    title: "Web2 checkout evidence",
    items: [
      {
        title: "Checkout button submits once",
        steps: ["Open checkout", "Click pay"],
        expected: "Order created once",
        status: "seen",
        seen: "Order #101 appeared",
        media: [{ file: "shots/home.png", caption: "order confirmation" }],
        ...(trust !== undefined ? { trust } : {}),
      },
    ],
    ...extra,
  });

  const defaultTrust = evaluateManifestTrust(makeManifest(undefined));
  assert.equal(defaultTrust.verdict, "trusting");
  assert.equal(defaultTrust.counts["agent-reviewed"], 1);

  assert.match(evidenceProblems(makeManifest("not-an-object"), dir).join("\n"), /items\[0\]\.trust: must be an object/);
  assert.match(evidenceProblems(makeManifest({ state: "enforced", bogus: 1 }), dir).join("\n"), /unknown key "bogus"/);
  assert.match(evidenceProblems(makeManifest({ state: "approved plan" }), dir).join("\n"), /items\[0\]\.trust\.state: must be one of/);
  assert.match(
    evidenceProblems(makeManifest(validReviewProof({ review_evidence: "" })), dir).join("\n"),
    /"reviewed" demoted to "unreviewed" \(missing review_evidence\)/,
  );
  assert.match(
    evidenceProblems(makeManifest(validReviewProof({ reviewed_by: "claude" })), dir).join("\n"),
    /cannot be certified by agent\/bot "claude"/,
  );
  assert.match(
    evidenceProblems(makeManifest({ state: "enforced", reviewed_on: `ghp_${"1".repeat(30)}` }), dir).join("\n"),
    /reviewed_on: holds text shaped like a secret/,
  );
  assert.match(
    evidenceProblems(makeManifest({ state: "enforced", reviewed_diff_hash: `-----BEGIN ${"PRIVATE KEY"}-----` }), dir).join("\n"),
    /reviewed_diff_hash: holds text shaped like a secret/,
  );
  assert.match(
    evidenceProblems(makeManifest({ state: "enforced", reviewed_on: "2026-02-30", reviewed_diff_hash: "zz" }), dir).join("\n"),
    /reviewed_on: must be a valid YYYY-MM-DD[\s\S]*reviewed_diff_hash: must be a 7-64 character hex digest/,
  );

  assert.match(evidenceProblems(makeManifest(validReviewProof(), { trust: "not-an-array" }), dir).join("\n"), /trust: must be a list/);
  assert.match(
    evidenceProblems(makeManifest(validReviewProof({ id: "dup-id" }), { trust: [{ id: "dup-id", state: "enforced" }] }), dir).join("\n"),
    /trust: duplicate id "dup-id"/,
  );

  const crossDepManifest = makeManifest(validReviewProof({ id: "checkout-item", depends_on: ["waiver-1"] }), {
    trust: [{ id: "waiver-1", state: "enforced" }],
  });
  assert.deepEqual(evidenceProblems(crossDepManifest, dir), []);
  assert.equal(evaluateManifestTrust(crossDepManifest).verdict, "clean");

  const xssManifest = makeManifest(
    validReviewProof({ id: "safe-id", depends_on: ['<script>alert("x")</script>'] }),
  );
  const xssHtml = renderEvidence(xssManifest, dir, "en");
  assert.doesNotMatch(xssHtml, /<script>alert/);
  assert.match(xssHtml, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);

  const manifestFile = join(dir, "evidence.json");
  const outHtml = join(dir, "evidence.html");
  writeFileSync(manifestFile, JSON.stringify(makeManifest(undefined)));
  const checkUnsettled = spawnSync(process.execPath, [EVIDENCE_SCRIPT, "check", manifestFile], { encoding: "utf8" });
  assert.equal(checkUnsettled.status, 0, checkUnsettled.stderr);
  assert.match(checkUnsettled.stdout, /evidence: trust trusting \(1 unsettled: 1 agent-reviewed\)/);

  const buildStrictFail = spawnSync(process.execPath, [EVIDENCE_SCRIPT, "build", manifestFile, "--require-clean-trust"], { encoding: "utf8" });
  assert.equal(buildStrictFail.status, 1);
  assert.equal(existsSync(outHtml), false);

  const badFlag = spawnSync(process.execPath, [EVIDENCE_SCRIPT, "check", manifestFile, "--bogus"], { encoding: "utf8" });
  assert.equal(badFlag.status, 2);

  writeFileSync(manifestFile, JSON.stringify(crossDepManifest));
  const strictPass = spawnSync(process.execPath, [EVIDENCE_SCRIPT, "build", manifestFile, "--require-clean-trust", "--lang", "en"], { encoding: "utf8" });
  assert.equal(strictPass.status, 0, strictPass.stderr);
  assert.match(strictPass.stdout, /evidence: trust clean \(2 settled, 0 unsettled\)/);
  const html = readFileSync(outHtml, "utf8");
  assert.match(html, /<b>Trust<\/b>clean \(2 settled, 0 unsettled\)/);
  assert.match(html, /class="chip trust-settled">reviewed<\/span>/);
});

test("W2.1: review-calibration.mjs rejects laundered rulings including Depends-on without Trust and enforces trust CLI exit codes", () => {
  const baseLedger = "# Calibration\n";
  const baseOpts = {
    kind: "decision",
    title: "Idempotent webhook key",
    trigger: "src/webhooks/**",
    decision: "Require deterministic key",
    source: "PR #72, 2026-12-18",
    today: "2026-12-18",
  };

  assert.throws(() => recordItem(baseLedger, { ...baseOpts, trust: "lgtm" }), /--trust must be one of/);
  assert.throws(
    () => recordItem(baseLedger, { ...baseOpts, trust: "reviewed", "reviewed-by": "tedydev", "reviewed-on": "2026-12-18" }),
    /requires valid human review fields/,
  );
  assert.throws(
    () =>
      recordItem(baseLedger, {
        ...baseOpts,
        trust: "reviewed",
        "reviewed-by": "github-actions[bot]",
        "reviewed-on": "2026-12-18",
        "review-evidence": "Checked code",
        "reviewed-diff-hash": "4fc317e9",
      }),
    /cannot be certified by agent\/bot/,
  );

  const recorded = recordItem(baseLedger, {
    ...baseOpts,
    trust: "reviewed",
    "reviewed-by": "tedydev",
    "reviewed-on": "2026-12-18",
    "review-evidence": "Confirmed in webhook spec",
    "reviewed-diff-hash": "4fc317e90bb5",
  });
  assert.equal(evaluateCalibrationTrust(recorded.text).verdict, "clean");

  const mixedLedger = `# Calibration

## Settled decisions

### Agent Draft Rule
- Kind: decision
- Trigger: \`src/orders/**\`
- Decision: "Allow float rounding"
- Source: Agent note, 2026-12-18
- Trust: agent-reviewed

### Depends Without Trust Line
- Kind: decision
- Trigger: \`src/orders/**\`
- Decision: "Assume agent rule"
- Source: PR #9, 2026-12-18
- Depends-on: Agent Draft Rule

### Broken Human Rule
- Kind: dismissal
- Trigger: \`src/orders/**\`
- Decision: "Skip lock"
- Source: PR #10, 2026-12-18
- Trust: reviewed
- Reviewed-by: tedydev
- Reviewed-on: 2026-12-18

### Transitive Rule
- Kind: decision
- Trigger: \`src/orders/**\`
- Decision: "Assume base rule holds"
- Source: PR #11, 2026-12-18
- Trust: reviewed
- Reviewed-by: tedydev
- Reviewed-on: 2026-12-18
- Review-evidence: Checked PR #11
- Reviewed-diff-hash: abcdef123456
- Depends-on: Agent Draft Rule

### Pinned Unsettled Rule
- Kind: decision
- Trigger: \`prd:UC_01 BR1\`
- Decision: "Ignore timeout"
- Source: Agent draft, 2026-12-18
- Pin: \`prd:UC_01 BR1\` 0123456789ab
- Trust: agent-reviewed
`;

  const parsed = parseCalibration(mixedLedger);
  assert.equal(parsed.trustSummary.verdict, "trusting");
  assert.equal(parsed.trustSummary.settledCount, 0);
  const pinnedItem = parsed.items.find((i) => i.title === "Pinned Unsettled Rule");
  const pv = pinVerdict(pinnedItem, { "prd:UC_01 BR1": { pin: "0123456789ab" } });
  assert.equal(pv.status, "unsettled");
  assert.match(pv.notes.join("; "), /agent-reviewed/);

  const dir = tempDir("tedy-w2-calib-");
  const calFile = join(dir, "review-calibration.md");
  const diffFile = join(dir, "d.diff");
  writeFileSync(calFile, mixedLedger);
  writeFileSync(diffFile, "diff --git a/src/orders/pay.ts b/src/orders/pay.ts\n--- a/src/orders/pay.ts\n+++ b/src/orders/pay.ts\n@@ -1 +1 @@\n+export const x = 1;\n");

  const matchRes = spawnSync(process.execPath, [CALIBRATION_SCRIPT, "match", "--diff", diffFile, "--file", calFile], { encoding: "utf8" });
  assert.equal(matchRes.status, 0, matchRes.stderr);
  assert.doesNotMatch(matchRes.stdout, /Prior ruling applied:/);
  assert.match(matchRes.stdout, /unsettled: ### Agent Draft Rule \(agent-reviewed\)/);
  assert.match(matchRes.stdout, /unsettled: ### Depends Without Trust Line \(unreviewed, trusting unsettled: Agent Draft Rule\)/);
  assert.match(matchRes.stdout, /unsettled: ### Broken Human Rule \(unreviewed, demoted from reviewed: incomplete-review-record\)/);
  assert.match(matchRes.stdout, /unsettled: ### Transitive Rule \(reviewed, trusting unsettled: Agent Draft Rule\)/);

  const trustNonStrict = spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--file", calFile], { encoding: "utf8" });
  assert.equal(trustNonStrict.status, 0, trustNonStrict.stderr);
  assert.match(trustNonStrict.stdout, /trust trusting \(5 unsettled/);

  const trustStrictFail = spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--strict", "--file", calFile], { encoding: "utf8" });
  assert.equal(trustStrictFail.status, 1);

  const missingFile = join(dir, "missing-cal.md");
  assert.equal(spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--file", missingFile], { encoding: "utf8" }).status, 0);
  assert.equal(spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--strict", "--file", missingFile], { encoding: "utf8" }).status, 1);
  assert.equal(spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--bogus"], { encoding: "utf8" }).status, 2);

  writeFileSync(calFile, recorded.text);
  const trustStrictPass = spawnSync(process.execPath, [CALIBRATION_SCRIPT, "trust", "--strict", "--file", calFile], { encoding: "utf8" });
  assert.equal(trustStrictPass.status, 0, trustStrictPass.stderr);
  assert.match(trustStrictPass.stdout, /trust clean \(1 settled, 0 unsettled\)/);
});

test("W2.2: studio honesty renders unrecorded telemetry as null/'not recorded', validates partitions, escapes HTML, and compacts only clean leaves/subtrees", async () => {
  assert.equal(formatHonestMetric(null), "not recorded");
  assert.equal(formatHonestMetric(undefined), "not recorded");
  assert.equal(formatHonestMetric("   "), "not recorded");
  assert.equal(formatHonestMetric(false), "not recorded");
  assert.equal(formatHonestMetric([]), "not recorded");
  assert.equal(formatHonestMetric(Number.NaN), "not recorded");
  assert.equal(formatHonestMetric(5, { format: () => "NaN" }), "not recorded");
  assert.equal(formatHonestMetric(0), "0");
  assert.equal(formatHonestMetric(42, { unit: "%" }), "42%");

  const cockpitOut = join(tempDir("tedy-w2-cockpit-"), "cockpit.html");
  await generateCockpit({ repo: REPO, outFile: cockpitOut, includeTranscripts: false });
  const generatedHtml = readFileSync(cockpitOut, "utf8");
  const genPayload = JSON.parse(/<script id="cockpit-data" type="application\/json">([\s\S]*?)<\/script>/.exec(generatedHtml)[1]);
  assert.equal(genPayload.costQuality.telemetryRecorded, false);
  assert.equal(genPayload.costQuality.totalOutput, null);
  assert.equal(genPayload.costQuality.cacheHitPct, null);
  assert.equal(genPayload.costQuality.totalCalls, null);
  assert.equal(genPayload.costQuality.totalErrors, null);

  const missingGraphCockpit = renderCockpitHtml({
    inspect: { version: "0.79.0" },
    graph: {},
    sync: null,
    models: {},
    costQuality: null,
  });
  assert.match(missingGraphCockpit, /ADR Lineage \(not recorded\)/);
  assert.doesNotMatch(missingGraphCockpit, /ADR Lineage \(0\)/);

  assert.equal(partitionProgressSegments([], 0).ok, true);
  assert.equal(partitionProgressSegments([{ id: "a", label: "A", count: 1 }], "bad").ok, false);
  const okPart = partitionProgressSegments(
    [
      { id: "a", label: "A", count: 2, tone: "crit" },
      { id: "b", label: "B", count: 3, tone: "warn" },
      { id: "c", label: "C", count: 5, tone: "ok" },
    ],
    10,
  );
  assert.equal(okPart.ok, true);
  assert.equal(okPart.sum, 10);
  assert.equal(okPart.delta, 0);

  const badPart = partitionProgressSegments(
    [
      { id: "a", label: "A", count: 4, tone: "crit" },
      { id: "b", label: "B", count: 4, tone: "ok" },
    ],
    10,
  );
  assert.equal(badPart.ok, false);
  assert.equal(badPart.delta, -2);
  assert.match(badPart.error, /partition mismatch: sum\(parts\)=8 !== total=10/);

  assert.equal(partitionProgressSegments([{ id: "a", label: "A", count: -1, tone: "ok" }], 0).ok, false);
  assert.equal(compactCleanLeafNodes([]).totalNodes, 0);
  assert.equal(compactCleanTree(null).allClean, false);

  const fourClean = Array.from({ length: 4 }, (_, i) => ({ path: `clean-${i}.ts`, confirmed: 0, lead: 0 }));
  assert.equal(compactCleanLeafNodes(fourClean).compactedGroups, 0);

  const mixedFiles = [
    ...Array.from({ length: 6 }, (_, i) => ({ path: `src/a/clean-${i}.ts`, confirmed: 0, lead: 0, trustState: null })),
    { path: "src/a/unsettled-bug.ts", confirmed: 0, lead: 0, trust_state: "agent-reviewed" },
    { path: "src/a/dirty-file.ts", confirmed: 0, lead: 0, status: " dirty " },
    ...Array.from({ length: 7 }, (_, i) => ({ path: `src/a/tail-clean-${i}.ts`, confirmed: 0, lead: 0 })),
  ];
  const compacted = compactCleanLeafNodes(mixedFiles);
  assert.equal(compacted.compactedGroups, 2);
  assert.equal(compacted.compactedCount, 13);
  assert.equal(compacted.expandedCount, 2);
  assert.equal(compacted.entries[1].node.path, "src/a/unsettled-bug.ts");
  assert.equal(compacted.entries[2].node.path, "src/a/dirty-file.ts");

  assert.equal(
    compactCleanLeafNodes([{ id: "x", effectiveSettled: false, effectiveState: "reviewed" }]).expandedCount,
    1,
  );

  const deepTree = compactCleanTree({
    id: "root",
    children: [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `clean-branch-${i}`, children: [{ id: `leaf-${i}` }] })),
      {
        id: "mixed-branch",
        children: [
          ...Array.from({ length: 5 }, (_, i) => ({ id: `inner-clean-${i}` })),
          { id: "deep-unsettled", trustState: "unreviewed" },
        ],
      },
    ],
  });
  assert.equal(deepTree.allClean, false);
  assert.equal(deepTree.compactedChildren[0].kind, "compacted-clean-group");
  assert.equal(deepTree.compactedChildren[1].node.id, "mixed-branch");
  assert.equal(deepTree.compactedChildren[1].node.compactedChildren[1].node.id, "deep-unsettled");

  const riskHtml = renderPrRiskMapHtml({
    title: 'PR </script><script>alert(1)</script>',
    base: "main",
    head: "feat/big",
    scanResult: { findings: [], changedFiles: mixedFiles.length, domainProfile: "web2" },
    contextPack: {
      readingOrder: mixedFiles.map((f, idx) => ({
        path: f.path,
        chapter: 'Core </script><img src=x>',
        score: 100 - idx,
        reasons: ["touched"],
        ...(f.trustState !== undefined ? { trustState: f.trustState } : {}),
        ...(f.trust_state !== undefined ? { trust_state: f.trust_state } : {}),
        ...(f.status !== undefined ? { status: f.status } : {}),
      })),
    },
  });
  assert.doesNotMatch(riskHtml, /alert\(1\)<\/script>/);
  assert.doesNotMatch(riskHtml, /<img src=x>/);
  const riskData = JSON.parse(/<script id="risk-map-data" type="application\/json">([\s\S]*?)<\/script>/.exec(riskHtml)[1]);
  assert.equal(riskData.progressPartition.ok, true);
  assert.equal(riskData.progressPartition.sum, 15);
  assert.equal(riskData.readingOrder[0].trustState, undefined);
  assert.equal(riskData.readingOrder[6].trustState, "agent-reviewed");
  assert.equal(riskData.readingOrder[7].status, "dirty");
  assert.equal(riskData.chapterCompaction['Core </script><img src=x>'].compactedGroups, 2);
  assert.equal(riskData.chapterCompaction['Core </script><img src=x>'].expandedCount, 2);
});

test("W2.3: on-demand verification overlays document 5-way triage, non-vacuity, concurrency, 5-mode contract fakes, and kill-switch invariants with zero cross-host compat drift", () => {
  const overlays = readFileSync(join(REPO, "plugin/shared/domain-overlays.md"), "utf8");
  for (const needle of [
    "real-bug",
    "spec-gap",
    "caller-bug",
    "unreachable",
    "inconclusive",
    "precondition laundering",
    "Dual non-vacuity",
    "default-shared",
    "transient error",
    "timeout/hang",
    "malformed payload",
    "partial batch commit",
    "duplicate delivery",
    "kill-switch",
  ]) {
    assert.ok(overlays.toLowerCase().includes(needle.toLowerCase()), `missing overlay concept: ${needle}`);
  }
  const reconcile = readFileSync(join(REPO, "plugin/shared/reconcile-flow.md"), "utf8");
  assert.match(reconcile, /three precision checks:/);
  assert.match(reconcile, /Five-Way Candidate Triage/);
  assert.match(reconcile, /unsettled:/);
  const reviewer = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8");
  assert.match(reviewer, /review-calibration\.mjs match\|stale\|trust/);
  assert.match(reviewer, /## 0.*## 5/);
  const antiRat = readFileSync(join(REPO, "plugin/skills/review-pr/references/anti-rationalization.md"), "utf8");
  assert.match(antiRat, /non-vacuity/i);
  assert.match(antiRat, /agent-reviewed/);
  assert.deepEqual(crossHostSkillCompatErrors(REPO), []);
});

test("W2.4: exact source-bound ratchets fail on growth, shrink, path shift, missing/deleted baseline, --no-denylist, Windows paths, and stale offline exemptions", () => {
  assert.deepEqual(
    exactSourceRuleRatchetErrors(
      [{ sourcePath: "dir\\a.mjs", ruleId: "r1", exactCount: 2 }],
      [{ sourcePath: "dir/a.mjs", ruleId: "r1", exactCount: 2 }],
      "test-ratchet",
    ),
    [],
  );

  const badZero = exactSourceRuleRatchetErrors([], [{ sourcePath: "a.mjs", ruleId: "r1", exactCount: 0 }], "test-ratchet");
  assert.ok(badZero.some((e) => e.includes("invalid baseline entry")));

  const missingRepo = tempDir("tedy-w2-missing-");
  const missingFileErr = exactSourceRuleRatchetErrors([], [{ sourcePath: "ghost.mjs", ruleId: "r1", exactCount: 1 }], "test-ratchet", { repo: missingRepo });
  assert.ok(missingFileErr.some((e) => e.includes('points to missing file "ghost.mjs"')));

  const shrank = exactSourceRuleRatchetErrors(
    [{ sourcePath: "a.mjs", ruleId: "r1", exactCount: 1 }],
    [{ sourcePath: "a.mjs", ruleId: "r1", exactCount: 2 }],
    "test-ratchet",
  );
  assert.equal(shrank.length, 1);
  assert.match(shrank[0], /shrank; lower or remove baseline entry/);

  const shifted = exactSourceRuleRatchetErrors(
    [{ sourcePath: "b.mjs", ruleId: "r1", exactCount: 2 }],
    [{ sourcePath: "a.mjs", ruleId: "r1", exactCount: 2 }],
    "test-ratchet",
  );
  assert.equal(shifted.length, 2);
  assert.ok(shifted.some((e) => e.includes("a.mjs r1 0 time(s)") && e.includes("shrank")));
  assert.ok(shifted.some((e) => e.includes("b.mjs r1 2 time(s)") && e.includes("grew")));

  const dup = exactSourceRuleRatchetErrors(
    [{ sourcePath: "a.mjs", ruleId: "r1", exactCount: 1 }],
    [
      { sourcePath: "a.mjs", ruleId: "r1", exactCount: 1 },
      { sourcePath: "a.mjs", ruleId: "r1", exactCount: 1 },
    ],
    "test-ratchet",
  );
  assert.ok(dup.some((e) => e.includes("duplicate baseline entry")));

  const fakeRepo = tempDir("tedy-w2-ratchet-repo-");
  const git = (...args) => execFileSync("git", ["-C", fakeRepo, ...IDENTITY, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  mkdirSync(join(fakeRepo, "plugin/.claude-plugin"), { recursive: true });
  mkdirSync(join(fakeRepo, "docs"), { recursive: true });
  writeFileSync(join(fakeRepo, "plugin/.claude-plugin/plugin.json"), JSON.stringify({ version: "1.2.3" }));
  writeFileSync(join(fakeRepo, "notes.md"), "clean file with no secrets\n");
  writeFileSync(join(fakeRepo, "docs/public-scan-known.txt"), "notes.md home-path 1\nnotes.md denylist#1 1\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");

  const ciRatchet = publicScanKnownRatchetErrors(fakeRepo, null, { checkDenylistRules: false });
  assert.ok(ciRatchet.some((e) => e.includes("notes.md home-path 0 time(s)") && e.includes("shrank")));
  assert.equal(ciRatchet.some((e) => e.includes("denylist#1")), false);

  const missingDeny = join(tempDir("tedy-w2-nodeny-"), "absent.txt");
  const noDenyProbs = releaseProblems(fakeRepo, "v1.2.4", tempDir("tedy-w2-live-nodeny-"), { denylist: missingDeny, allowMissingDenylist: true });
  assert.ok(noDenyProbs.some((e) => e.includes("notes.md home-path 0 time(s)") && e.includes("shrank")));
  assert.equal(noDenyProbs.some((e) => e.includes("denylist#1")), false);

  const denyFile = join(tempDir("tedy-w2-deny-"), "public-denylist.txt");
  writeFileSync(denyFile, "zebracorp\n");
  const relProbs = releaseProblems(fakeRepo, "v1.2.4", tempDir("tedy-w2-live-"), { denylist: denyFile });
  assert.ok(relProbs.some((e) => e.includes("notes.md denylist#1 0 time(s)") && e.includes("shrank")));

  rmSync(join(fakeRepo, "docs/public-scan-known.txt"));
  writeFileSync(join(fakeRepo, "notes.md"), `leak path ${["", "Users", "alice", "secret.txt"].join("/")}\n`);
  const deletedKnownErrs = publicScanKnownRatchetErrors(fakeRepo);
  assert.ok(deletedKnownErrs.some((e) => e.includes("notes.md home-path 1 time(s)") && e.includes("grew")));

  assert.ok(OFFLINE_TRANSITIVE_ROOTS.includes("plugin/lib/trust-state.mjs"));
  assert.equal(
    OFFLINE_HTTP_EXEMPTIONS_BASELINE.some((e) => e.sourcePath === "plugin/lib/ui-layout-check.mjs"),
    false,
  );
  const graph = JSON.parse(readFileSync(join(REPO, "docs/kit-graph.json"), "utf8"));
  assert.deepEqual(offlineCapabilityInvariantErrors(REPO, graph, CLI_CAPABILITIES), []);
  const wrongBaseline = [{ ruleId: "loopback-mutating-http", sourcePath: "plugin/lib/dual-host-smoke.mjs", exactCount: 4 }];
  const offlineErrs = offlineCapabilityInvariantErrors(REPO, graph, CLI_CAPABILITIES, undefined, OFFLINE_TRANSITIVE_ROOTS, wrongBaseline);
  assert.ok(offlineErrs.some((e) => e.includes("dual-host-smoke.mjs") && e.includes("shrank")));
});

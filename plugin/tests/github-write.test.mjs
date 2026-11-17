import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { alreadyOnPr, buildReviewPayload, replyExists, threadMutation, verifyComment } from "../lib/github-write.mjs";

const c = (path, line, body) => ({ path, line, body });

test("the review payload posts inline comments only, as COMMENT, pinned to the commit", () => {
  const payload = buildReviewPayload([c("a.ts", 1, "x ạ.")], "f".repeat(40));
  assert.deepEqual(payload, { commit_id: "f".repeat(40), event: "COMMENT", comments: [{ path: "a.ts", line: 1, side: "RIGHT", body: "x ạ." }] });
  assert.equal("body" in payload, false);
});

const PRD = "\tUC_SW_08: Hand Over Ownership\r\n\tOrdinary Sequence\r\n3. System — Confirm sheet; button Ask the group.\r\n";
const sources = { prd: { "09": PRD }, diff: '+  <Button>Ask the team</Button>\n+  title="Hint"', inRepo: (text) => text === "propose" };

test("a verbatim PRD quote, a known use case and copy found in the diff pass", () => {
  const result = verifyComment(c("a.ts", 1, 'Nút đang là "Ask the team" ạ.\n\nPRD EPIC 09 · UC_SW_08 step 3:\n> button Ask the group.'), sources);
  assert.deepEqual(result, { refusals: [], unverified: [] });
});

test("a paraphrased quote, an unknown use case or a missing PRD tab is refused", () => {
  const body = (header, quote) => `Nút sai ạ.\n\n${header}\n> ${quote}`;
  assert.match(verifyComment(c("a.ts", 1, body("PRD EPIC 09 · UC_SW_08 step 3:", "button Ask the team.")), sources).refusals[0], /not verbatim/);
  assert.match(verifyComment(c("a.ts", 1, body("PRD EPIC 09 · UC_SW_99 step 3:", "button Ask the group.")), sources).refusals[0], /UC_SW_99/);
  assert.match(verifyComment(c("a.ts", 1, body("PRD EPIC 07 · UC_LG_01 step 1:", "x")), sources).refusals[0], /EPIC 07/);
});

test("a PRD header without an epic is checked against the map's one PRD source with prd.heading, and refused where the map splits the PRD by epic", () => {
  const format = { heading: /^(FR-\d+): (\S.*)$/, fields: ["Rules"] };
  const doc = "FR-12: Refunds\nRules\nRefunds lower the total, see FR-99.\n";
  const body = (id, quote = "Refunds lower the total, see FR-99.") => `The total ignores refunds.\n\nPRD · ${id} rule 1:\n> ${quote}`;
  const fromDoc = { prd: { doc }, diff: "", inRepo: () => false, format };
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), fromDoc), { refusals: [], unverified: [] });
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-99")), fromDoc).refusals, ["FR-99 is not a use case in the PRD"]);
  assert.match(verifyComment(c("a.ts", 1, body("FR-12", "Refunds lower it.")), fromDoc).refusals[0], /the quote under "PRD · FR-12 rule 1:" is not verbatim in the PRD/);
  const fromFiles = { prd: { "*": doc }, diff: "", inRepo: () => false, format };
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), fromFiles), { refusals: [], unverified: [] });
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-99")), fromFiles).refusals, ["FR-99 is not a use case in the PRD"]);
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), { ...fromDoc, prd: { doc, "*": "FR-12: Other\n" } }), { refusals: [], unverified: [] });
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), { ...fromDoc, byEpic: true }).refusals, ['"PRD · FR-12 rule 1:" names no epic, but the project map splits the PRD into epic tabs; write "PRD EPIC <nn> · FR-12 <locator>:"']);
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), { ...fromDoc, prd: {} }).refusals, ['"PRD · FR-12 rule 1:" has no source: the project map has no prd.doc or prd.files; add it with /tedy:setup update']);
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), { ...fromDoc, format: undefined }).refusals, ["FR-12 is not a use case in the PRD: no heading in it matches ^(UC_[A-Z]{2,}_[A-Z0-9]+): (\\S.*)$; set prd.heading in the project map when the PRD names its use cases another way"]);
});

test("a PRD EPIC header is refused where the map's PRD is one document, a prd.doc without tabs or prd.files, and the refusal names the PRD · form", () => {
  const format = { heading: /^(FR-\d+): (\S.*)$/, fields: ["Rules"] };
  const doc = "FR-12: Refunds\nRules\nRefunds lower the total.\n";
  const body = `The total ignores refunds.\n\nPRD EPIC 03 · FR-12 rule 1:\n> Refunds lower the total.`;
  const refusal = ['"PRD EPIC 03 · FR-12 rule 1:" names an epic, but the project map does not split the PRD into epic tabs; write "PRD · FR-12 <locator>:"'];
  for (const prd of [{ doc }, { "*": doc }]) assert.deepEqual(verifyComment(c("a.ts", 1, body), { prd, diff: "", inRepo: () => false, format, wholePrd: true }).refusals, refusal);
  assert.deepEqual(verifyComment(c("a.ts", 1, body), { prd: { "03": doc }, diff: "", inRepo: () => false, format, byEpic: true }), { refusals: [], unverified: [] });
});

test("the PRD header's id is checked against the use cases the map's prd.heading finds, not only UC ids", () => {
  const format = { heading: /^(FR-\d+): (\S.*)$/, fields: ["Rules"] };
  const fr = { prd: { "03": "FR-12: Refunds\nRules\nRefunds lower the total.\n" }, diff: "", inRepo: () => false, format };
  const body = (id) => `The total ignores refunds.\n\nPRD EPIC 03 · ${id} rule 1:\n> Refunds lower the total.`;
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-12")), fr), { refusals: [], unverified: [] });
  assert.deepEqual(verifyComment(c("a.ts", 1, body("FR-99")), fr).refusals, ["FR-99 is not a use case in PRD EPIC 03"]);
});

test("quoted copy must come from the diff, the repository or the PRD unless the sentence links its Figma frame", () => {
  const frame = "https://www.figma.com/design/FakeFigmaKeyyyyyyyyyyy/Sample-App-UI?node-id=3846-8503&m=dev";
  assert.deepEqual(verifyComment(c("a.ts", 1, 'Câu lỗi lại ghi "propose" ạ.'), sources).refusals, []);
  assert.match(verifyComment(c("a.ts", 1, 'Nút đang là "Ask the crew" ạ.'), sources).refusals[0], /Ask the crew/);
  assert.deepEqual(verifyComment(c("a.ts", 1, `Ô tên chưa có counter, [Figma](${frame}) có "10/30" ạ.`), sources), { refusals: [], unverified: ['"10/30" (Figma 3846:8503)'] });
  assert.match(verifyComment(c("a.ts", 1, 'Ô tên chưa có counter, Figma 3846:8503 có "10/30" ạ.'), sources).refusals[0], /10\/30/);
});

test("draft comments already on the PR are found by path and text, wherever the line moved", () => {
  const existing = [
    { id: 901, path: "a.ts", line: 14, body: "Nút đang sai ạ.\n\nPRD EPIC 09 · UC_SW_08 step 3:\n> button Ask the group." },
    { id: 902, path: "b.ts", line: 5, body: "Sheet đóng sớm ạ.", in_reply_to_id: 800 },
  ];
  const draft = [c("a.ts", 12, "Nút đang sai ạ.\n\nPRD EPIC 09 · UC_SW_08 step 3:\n>  button Ask the group."), c("b.ts", 5, "Sheet đóng sớm ạ."), c("a.ts", 20, "Toast dư dấu chấm ạ.")];
  assert.deepEqual(alreadyOnPr(existing, draft).map((twin) => [twin.comment.line, twin.id]), [[12, 901]]);
  assert.equal(replyExists(existing, 800, "Sheet  đóng sớm ạ."), 902);
  assert.equal(replyExists(existing, 801, "Sheet đóng sớm ạ."), null);
});

test("resolve and unresolve send their own thread mutation and read back isResolved", () => {
  assert.deepEqual(threadMutation(true), { name: "resolveReviewThread", verb: "resolve", query: "mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }" });
  assert.deepEqual(threadMutation(false), { name: "unresolveReviewThread", verb: "unresolve", query: "mutation($id: ID!) { unresolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }" });
});

test("a SPEC block passes only when its file is in the map's prd.files and the quote is verbatim there", () => {
  const spec = { "research/docs/adr/0001-ledger.md": "# ADR 0001\n\n- **Status:** Accepted\n\nThe ledger is double-entry\non Postgres.\n" };
  const body = (header, quote) => `Ledger đang ghi một bút toán ạ.\n\n${header}\n> ${quote}`;
  assert.deepEqual(verifyComment(c("a.ts", 1, body("SPEC research/docs/adr/0001-ledger.md:5:", "The ledger is double-entry on Postgres.")), { ...sources, spec }), { refusals: [], unverified: [] });
  assert.match(verifyComment(c("a.ts", 1, body("SPEC research/docs/adr/0001-ledger.md:5:", "The ledger is single-entry.")), { ...sources, spec }).refusals[0], /not verbatim in research\/docs\/adr\/0001-ledger\.md/);
  assert.match(verifyComment(c("a.ts", 1, body("SPEC research/docs/adr/0009-x.md:1:", "x")), { ...sources, spec }).refusals[0], /not in the project map's prd\.files/);
  assert.match(verifyComment(c("a.ts", 1, body("SPEC research/docs/adr/0001-ledger.md:5:", "The ledger is double-entry on Postgres.")), sources).refusals[0], /not in the project map's prd\.files/);
});

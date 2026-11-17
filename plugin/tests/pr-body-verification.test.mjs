import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { prBodyRefusal, trackerPart, verificationSection } from "../lib/github-write.mjs";
import * as OPENPROJECT from "../trackers/openproject/adapter.mjs";
import { prBodyFrom, recordPrBody } from "../trackers/openproject/cli.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";
import { runWithFakeGh } from "./fake-gh-for-tests.mjs";

const SCRIPT = new URL("../lib/github-write.mjs", import.meta.url).pathname;
const SECTION = "## Verification\n\n- npm run typecheck: passed\n- npm test: 41/41\n- app: opened /send, the confirm sheet asks before sending; screenshot /tmp/send.png\n";
const withSection = (body) => `${body.trimEnd()}\n\n${SECTION}`;

test("the Verification section is the body's last `## Verification` heading to the end, and the tracker part is what comes before it", () => {
  const tracker = prBodyFrom({ id: 21453, updatedAt: "2026-11-17T01:00:00Z", subject: "Send asks first", description: { raw: "## Goal\nAsk.\n\n## Verification\nQA checks the sheet." } });
  const body = withSection(tracker);
  assert.equal(verificationSection(body), SECTION.trim());
  assert.equal(trackerPart(body), tracker.trim());
  assert.equal(verificationSection("OP#1\n\nno section"), null);
  assert.equal(trackerPart("OP#1\n\nno section\n"), "OP#1\n\nno section");
  assert.equal(verificationSection("OP#1\n\n## Verifications\nx"), null);
});

test("an appended Verification section keeps the tracker reference, the no-item line and the kit header readable", () => {
  const tracker = prBodyFrom({ id: 21453, updatedAt: "2026-11-17T01:00:00Z", subject: "S", description: { raw: "goal" } });
  assert.equal(OPENPROJECT.ref.hasRef(withSection(tracker)), true);
  assert.equal(OPENPROJECT.ref.first(withSection(tracker)), "21453");
  assert.deepEqual(OPENPROJECT.linkedIds(withSection(tracker)), [21453]);
  assert.equal(OPENPROJECT.ref.hasNone(withSection("OP#none: a spike with no work package")), true);
});

test("prBodyRefusal accepts the tracker output followed by its section, and refuses a body that drops the section the PR already has", () => {
  const draft = { number: 744, isDraft: true, author: { login: "tedy" }, body: withSection("OP#21453\n\nold") };
  const ready = { ...draft, isDraft: false };
  assert.equal(prBodyRefusal(draft, "tedy", withSection("OP#21453\n\nnew"), null, OPENPROJECT), null);
  assert.equal(prBodyRefusal(ready, "tedy", withSection("OP#21453\n\nnew"), "21453", OPENPROJECT), null);
  assert.equal(prBodyRefusal(ready, "tedy", withSection("OP#21453\n\nhand-edited"), null, OPENPROJECT), "#744 is ready; its body is replaced only with the unedited output of openproject.mjs pr-body 21453");
  for (const pr of [draft, ready]) assert.equal(prBodyRefusal(pr, "tedy", "OP#21453\n\nnew", "21453", OPENPROJECT), "#744 has a ## Verification section and the new body drops it; append it again below the tracker output (skills/dev/references/pr-body-refresh.md)");
  assert.equal(prBodyRefusal({ ...draft, body: "OP#21453\n\nold" }, "tedy", "OP#21453\n\nnew", null, OPENPROJECT), null);
});

test("pr-body on a ready PR takes the recorded pr-body output with a Verification section appended, and refuses it once the tracker part is edited", () => {
  const dir = tempDir("tedy-ghcwd-");
  const body = prBodyFrom({ id: 21453, updatedAt: "2026-11-17T01:00:00Z", subject: "Ready refresh with section", description: { raw: "- [ ] goal" } });
  recordPrBody(body);
  const fixture = { prView: { number: 744, isDraft: false, author: { login: "tedy" }, body: withSection("OP#21453\n\nTask read at earlier") }, login: "tedy" };
  const options = { fixture, cwd: dir, stateDir: process.env.TEDY_STATE_DIR, profileDir: mappedProfile(dir, undefined, { tracker: { type: "openproject" } }) };
  const args = ["pr-body", "744", "--repo", "o/r", "--body-file", "b.md", "--dry-run"];
  writeFileSync(join(dir, "b.md"), withSection(body));
  const generated = runWithFakeGh(SCRIPT, args, options);
  assert.equal(generated.status, 0, generated.out);
  assert.match(generated.out, /^WRITE → o\/r#744 : PR body$/m);
  assert.equal(generated.writes.length, 0);
  writeFileSync(join(dir, "b.md"), withSection(body.replace("- [ ] goal", "- [x] goal")));
  const edited = runWithFakeGh(SCRIPT, args, options);
  assert.equal(edited.status, 1);
  assert.match(edited.out, /^refused: #744 is ready; its body is replaced only with the unedited output of openproject\.mjs pr-body 21453$/m);
  assert.equal(edited.writes.length, 0);
});

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { headerPart, prBodyRefusal } from "../lib/github-write.mjs";
import * as OPENPROJECT from "../trackers/openproject/adapter.mjs";
import * as GITHUB from "../trackers/github/adapter.mjs";
import { prBodyFrom as opBody } from "../trackers/openproject/cli.mjs";
import { prBodyFrom as issueBody } from "../trackers/github/issues.mjs";

const SUMMARY = "\nGift Card screens move to one shared module, used by both apps.\n\n## Cần chú ý\n- Not run on a device: the cold-start link.\n";

test("pr-body prints only the reference and a hidden read time, never the task text", () => {
  const op = opBody({ id: 21453, updatedAt: "2026-11-19T03:46:25Z", subject: "[FE] Gift Card", description: { raw: "## Goal\nSame Gift Card.\n\n## AC\n- [ ] works" } });
  assert.equal(op, "OP#21453\n<!-- task read at 2026-11-19T03:46:25Z -->\n");
  const issue = issueBody("acme/app", { number: 5, updated_at: "2026-11-16T00:00:00Z", title: "[FE] Issue 5", body: "task text" });
  assert.equal(issue, "acme/app#5\n<!-- task read at 2026-11-16T00:00:00Z -->\n");
});

test("the header part is the reference and the read-time line, and only the header counts as linked", () => {
  const body = `OP#21453\n<!-- task read at 2026-11-19T03:46:25Z -->\n${SUMMARY}Depends on OP#21300.\n`;
  assert.equal(headerPart(body), "OP#21453\n<!-- task read at 2026-11-19T03:46:25Z -->");
  assert.deepEqual(OPENPROJECT.linkedIds(body), [21453]);
  assert.deepEqual(OPENPROJECT.linkedIds(body.replaceAll("\n", "\r\n")), [21453]);
  assert.deepEqual(GITHUB.linkedIds(`acme/app#5\n<!-- task read at 2026-11-16T00:00:00Z -->\n\nmentions #13`), [5]);
  assert.deepEqual(OPENPROJECT.linkedIds("OP#5\n\nTask read at 2026-11-01\n\nmentions OP#6"), [5]);
});

test("a ready PR takes a body whose header is the unedited pr-body output, with any summary and notes below it", () => {
  const ready = { number: 744, isDraft: false, author: { login: "tedy" }, body: "OP#21453\n<!-- task read at 2026-11-18T00:00:00Z -->\n\nold summary" };
  const draft = { ...ready, isDraft: true };
  const body = `OP#21453\n<!-- task read at 2026-11-19T03:46:25Z -->\n${SUMMARY}`;
  assert.equal(prBodyRefusal(ready, "tedy", body, "21453", OPENPROJECT), null);
  assert.equal(prBodyRefusal(ready, "tedy", body, null, OPENPROJECT), "#744 is ready; its body starts with the unedited output of openproject.mjs pr-body 21453");
  assert.equal(prBodyRefusal(draft, "tedy", "OP#21453\n\nshort", null, OPENPROJECT), null);
  assert.equal(prBodyRefusal({ ...draft, body: `OP#21453\n\n## Verification\n- tsc 0` }, "tedy", body, null, OPENPROJECT), null);
});

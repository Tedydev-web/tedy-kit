import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_TRACKER, registeredTypes, TRACKERS, trackerOf } from "../lib/tracker.mjs";
import { fakeTracker } from "./fake-tracker-for-tests.mjs";
import { publishTables } from "../lib/publish-approval-settings.mjs";

const isVerbList = (value) => Array.isArray(value) && value.every((verb) => typeof verb === "string" && /^[a-z-]+$/.test(verb));

function assertAdapter(adapter) {
  assert.match(adapter.type, /^[a-z]+$/);
  assert.equal(typeof adapter.label, "string");
  assert.equal(typeof adapter.linkedIds, "function");
  assert.ok(isVerbList(adapter.writeVerbs) && isVerbList(adapter.applyVerbs), `${adapter.type}: verbs`);
  if (adapter.ref === null) {
    assert.equal(adapter.cli, null);
    assert.deepEqual([...adapter.writeVerbs, ...adapter.applyVerbs], []);
    assert.deepEqual(adapter.linkedIds("OP#1 GH-2 /work_packages/3"), []);
    return;
  }
  assert.match(adapter.cli, /^[a-z-]+\.mjs$/);
  for (const field of ["example", "noneExample"]) assert.equal(typeof adapter.ref[field], "string", `${adapter.type}: ref.${field}`);
  for (const field of ["hasRef", "hasNone", "first", "format"]) assert.equal(typeof adapter.ref[field], "function", `${adapter.type}: ref.${field}`);
  assert.equal(adapter.ref.hasNone(adapter.ref.noneExample.replace("<reason>", "spike only")), true);
  assert.equal(adapter.ref.hasNone(`text first\n${adapter.ref.noneExample.replace("<reason>", "x")}`), false);
  assert.equal(adapter.ref.hasRef("no reference at all"), false);
  assert.ok(adapter.token === null || (typeof adapter.token.file === "string" && adapter.token.patterns.every((pattern) => pattern instanceof RegExp)), `${adapter.type}: token`);
  if (adapter.token) {
    assert.equal(typeof adapter.token.host, "function", `${adapter.type}: token.host`);
    assert.match(adapter.token.reason, /^tedy gate: /, `${adapter.type}: token.reason`);
  }
  assert.equal(typeof adapter.summarize, "function", `${adapter.type}: summarize`);
  assert.equal(typeof adapter.summarize("get", ["1"], {}, { body: "", excerpt: (text) => text, readJson: () => null }), "string", `${adapter.type}: summarize returns text`);
  assert.equal(typeof adapter.runtime, "function", `${adapter.type}: runtime`);
}

test("a pack with only apply verbs, or none at all, still builds the approval tables and retired ask rules", () => {
  const applyOnly = { ...fakeTracker, type: "applyonly", cli: "apply-only.mjs", writeVerbs: Object.freeze([]), applyVerbs: Object.freeze(["move"]) };
  const { write, apply, ask, legacyPublishAsk } = publishTables({ ...TRACKERS, applyonly: applyOnly, fake: fakeTracker });
  assert.equal(write["apply-only.mjs"], undefined);
  assert.deepEqual(apply["apply-only.mjs"], ["move"]);
  assert.deepEqual(ask, []);
  assert.ok(legacyPublishAsk.includes("Bash(*apply-only.mjs*move*--apply*)"));
  assert.ok(legacyPublishAsk.includes("Bash(*fake-tracker.mjs*create*)"));
  assert.deepEqual(publishTables({}).legacyPublishAsk.filter((rule) => /openproject/.test(rule)), []);
});

test("every registered adapter, the none adapter and a fake one meet the port's data contract", () => {
  for (const adapter of [...Object.values(TRACKERS), NO_TRACKER, fakeTracker]) assertAdapter(adapter);
});

test("a map without a tracker, or with tracker: false, gets the none adapter; a registered type gets its pack", () => {
  assert.equal(trackerOf({}), NO_TRACKER);
  assert.equal(trackerOf({ tracker: false }), NO_TRACKER);
  assert.equal(trackerOf(null), NO_TRACKER);
  assert.equal(trackerOf({ tracker: { type: "openproject" } }).type, "openproject");
  assert.equal(trackerOf({ tracker: { type: "github" } }).type, "github");
  assert.deepEqual(registeredTypes(), ["openproject", "github"]);
});

test("an unknown or missing tracker type is refused with the registered types, so no caller guesses", () => {
  assert.throws(() => trackerOf({ tracker: { type: "jira" } }), /unsupported tracker jira; registered: openproject, github/);
  assert.throws(() => trackerOf({ tracker: { instance: "https://x" } }), /the map's tracker has no type; registered: openproject, github/);
});

test("a new tracker is one registry entry: the fake pack resolves and parses its own references", () => {
  const registry = { ...TRACKERS, fake: fakeTracker };
  const adapter = trackerOf({ tracker: { type: "fake" } }, registry);
  assert.equal(adapter, fakeTracker);
  assert.deepEqual(adapter.linkedIds("Fixes GH-12 and GH-7, again GH-12; OP#99 is not ours"), [12, 7]);
  assert.equal(adapter.ref.hasRef("GH-12 first"), true);
  assert.deepEqual(registeredTypes(registry), ["openproject", "github", "fake"]);
});

test("the OpenProject pack reads OP#<id>, work package links and the kit's own PR body header", () => {
  const openproject = TRACKERS.openproject;
  assert.deepEqual(openproject.linkedIds("OP#21298\nSee https://task.example.com/work_packages/21299 and OP#21298 again"), [21298, 21299]);
  assert.deepEqual(openproject.linkedIds("OP#5\n\nTask read at 2026-11-01\n\nmentions OP#6"), [5]);
  assert.deepEqual(openproject.linkedIds("Fixes #712 and refs 21298"), []);
  assert.equal(openproject.ref.first("body OP#44 and OP#45"), "44");
  assert.equal(openproject.ref.hasNone("OP#none:"), false);
});

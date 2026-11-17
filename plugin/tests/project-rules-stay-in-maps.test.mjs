import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const PLUGIN = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, PLUGIN), "utf8");
const markdownIn = (dir, { recursive = true, ext = ".md" } = {}) => readdirSync(new URL(dir, PLUGIN), { recursive }).filter((name) => name.endsWith(ext)).map((name) => `${dir}${name}`);
const SHARED_TEXT = [
  ...markdownIn("skills/"),
  ...markdownIn("skills/", { ext: ".json" }),
  ...markdownIn("shared/", { recursive: false }),
  ...markdownIn("shared/style/"),
  ...markdownIn("agents/"),
  ...readdirSync(new URL("trackers/", PLUGIN)).map((pack) => `trackers/${pack}/reference.md`).filter((path) => existsSync(new URL(path, PLUGIN))),
];
const ONE_PROJECT_TERMS = [/family-<slug>/, /sibling apps/i, /senior frontend/i, /halved/i, /Ready for QA/i, /8 hours a day/i, /UI and wir(?:e|ing)/i, /split UI and wire/i, /\btonpass\b/i, /\btontv\b/i, /\btoncorp\b/i, /\bplaygroundvina\b/i, /\bclassroomhub\b/i, /\bonedollar\b/i, /\b1dollar\b/i, /\bonewallet\b/i, /\bfamily\b/i, /\bluong\b/i, /\bmotcaigido\b/i, /\bhost (?:86|88|89)\b/i];

test("shared skills, references, agents and tracker references name no one project's process; a project's rules live in its map", () => {
  assert.ok(SHARED_TEXT.length > 20, String(SHARED_TEXT.length));
  for (const path of SHARED_TEXT) {
    const text = read(path);
    for (const term of ONE_PROJECT_TERMS) assert.doesNotMatch(text, term, `${path} names a project-only rule (${term}); move it into that project map's tracker.rules or truth_overrides and point the skill at the map`);
  }
});

test("dev and pm follow the map's tracker.rules and truth_overrides, and the tracker reference defers estimates and status limits to them", () => {
  const dev = read("skills/dev/SKILL.md");
  assert.match(dev, /the map's `tracker\.rules` and `truth_overrides` bind this work/);
  assert.match(dev, /a branch named after the work as the map's `tracker\.rules` name it, else `fix\/<slug>` or `feat\/<slug>`/);
  const pm = read("skills/pm/SKILL.md");
  assert.match(pm, /^3\. The map's `tracker\.rules` bind every draft: how work splits into tasks, how it is estimated and scheduled, and who gets it\. Backend tasks only when the user asks\.$/m);
  assert.match(pm, /tracker task\(s\), split as the map's `tracker\.rules` say/);
  const reference = read("trackers/openproject/reference.md");
  assert.match(reference, /How to estimate and schedule comes from the map's `tracker\.rules`/);
  assert.match(reference, /which statuses the API token may set depends on the instance's workflow; the map's `tracker\.rules` name the limit/);
});

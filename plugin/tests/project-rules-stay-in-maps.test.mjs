import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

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
const filesIn = (dir) =>
  readdirSync(new URL(dir, PLUGIN), { recursive: true })
    .map((name) => `${dir}${name}`)
    .filter((path) => statSync(new URL(path, PLUGIN)).isFile());
const SHARED_CODE = [
  ...["lib/", "scripts/", "gates/", "trackers/", "agents/", "hooks/"].flatMap(filesIn),
  ...["skills/", "shared/"].flatMap(filesIn).filter((path) => !path.endsWith(".md")),
];
const PUBLIC_IPV4 = /(?<![\d.])(?!127\.|0\.0\.0\.0(?![\d.])|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/;
const ONE_PROJECT_TERMS = [
  /family-<slug>/,
  /sibling apps/i,
  /senior frontend/i,
  /halved/i,
  /Ready for QA/i,
  /8 hours a day/i,
  /UI and wir(?:e|ing)/i,
  /split UI and wire/i,
  /\btonpass\b/i,
  /family-wallet/i,
  /playgroundvina/i,
  /\bluong\b/i,
  /\btontv\b/i,
  /\btoncorp\b/i,
  /\bmarbl\b/i,
  /\b(?:1|one)dollar\b/i,
  /\bclassroomhub\b/i,
  /\bonewallet\b/i,
  /\bmotcaigido\b/i,
  /\bhost (?:86|88|89)\b/i,
  PUBLIC_IPV4,
];

test("shared skills, references, agents and tracker references name no one project's process; a project's rules live in its map", () => {
  assert.ok(SHARED_TEXT.length > 20, String(SHARED_TEXT.length));
  for (const path of SHARED_TEXT) {
    const text = read(path);
    for (const term of ONE_PROJECT_TERMS) assert.doesNotMatch(text, term, `${path} names a project-only rule (${term}); move it into that project map's tracker.rules or truth_overrides and point the skill at the map`);
  }
});

test("shared code, gates, tracker packs, agents, hooks and the files of skills and shared that are not markdown name no client project, person, host or project-only rule; a pack names only its own tracker product", () => {
  assert.ok(SHARED_CODE.length > 80, String(SHARED_CODE.length));
  assert.ok(SHARED_CODE.includes("lib/draft-lint.mjs") && SHARED_CODE.includes("trackers/openproject/adapter.mjs") && SHARED_CODE.includes("shared/project-map.schema.json"), SHARED_CODE.slice(0, 5).join(", "));
  for (const path of SHARED_CODE) {
    const text = read(path);
    for (const term of ONE_PROJECT_TERMS) assert.doesNotMatch(text, term, `${path} names a client project, person, host or project-only rule (${term}); read it from the project map instead`);
  }
});

test("the public-host pattern flags a routable IPv4 address and lets loopback, the unspecified address and the documentation ranges through", () => {
  for (const host of ["42.112.0.9", "10.0.0.4", "100.64.1.2", "8.8.8.8"]) assert.match(`ssh ${host}`, PUBLIC_IPV4, host);
  for (const host of ["127.0.0.1", "0.0.0.0", "192.0.2.10", "198.51.100.7", "203.0.113.5", "v2.1.325"]) assert.doesNotMatch(`ssh ${host}`, PUBLIC_IPV4, host);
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

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KIT_INFRA_ASK_RULES, KIT_PUBLISH_ASK_RULES } from "../lib/publish-approval-settings.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/profile.mjs", import.meta.url));
const SWITCH = "CLAUDE_CODE_DISABLE_SHIP";
const ON = /^ok ship-command: the built-in \/ship and \/steward are on$/m;
const WARN = /^warn ship-command: /m;

function doctor(version, settings, extra = {}) {
  const file = join(tempDir("tedy-ship-settings-"), "settings.json");
  if (settings) writeFileSync(file, JSON.stringify(settings));
  const env = { ...process.env, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_INSTALLED_PLUGINS: join(tempDir("tedy-ship-plugins-"), "installed_plugins.json"), TEDY_PROFILE_DIR: tempDir("tedy-ship-profile-"), TEDY_CLAUDE_VERSION: version, TEDY_CLAUDE_SETTINGS: file };
  delete env[SWITCH];
  const run = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: { ...env, ...extra } });
  return { ...run, file };
}

test("doctor reports no /ship below Claude Code 2.1.330 and prints no line for an unreadable version", () => {
  const old = doctor("2.1.329 (Claude Code)", {});
  assert.match(old.stdout, /^ok ship-command: Claude Code 2\.1\.329 has no built-in \/ship$/m);
  assert.doesNotMatch(old.stdout, WARN);
  const unread = doctor("unknown", {});
  assert.match(unread.stdout, /^fail claude-version: /m);
  assert.doesNotMatch(unread.stdout, /ship-command/);
});

test("doctor warns, without changing its exit status, while the built-in /ship is on", () => {
  const on = doctor("2.1.332 (Claude Code)", { permissions: { ask: [...KIT_PUBLISH_ASK_RULES, ...KIT_INFRA_ASK_RULES] } });
  assert.match(on.stdout, ON);
  assert.equal(on.status, 0);
  assert.match(on.stdout, /^warn ship-command: .*do not pass through the kit's gates.*"CLAUDE_CODE_DISABLE_SHIP": "1" under env in /m);
  assert.ok(on.stdout.includes(on.file));
  const half = doctor("2.1.332 (Claude Code)", { skillOverrides: { "ship-local": "off" } });
  assert.match(half.stdout, ON);
  assert.match(half.stdout, WARN);
  const other = doctor("2.1.332 (Claude Code)", { env: { [SWITCH]: "0" } });
  assert.match(other.stdout, WARN);
  const bundled = doctor("2.1.332 (Claude Code)", { disableBundledSkills: true });
  assert.match(bundled.stdout, WARN);
  const missing = doctor("2.1.332 (Claude Code)", null);
  assert.match(missing.stdout, /^warn ship-command: .*not readable as JSON/m);
});

test("doctor reads each off switch", () => {
  const cases = [
    [doctor("2.1.332 (Claude Code)", { env: { [SWITCH]: "1" } }), /^ok ship-command: \/ship and \/steward are off \(CLAUDE_CODE_DISABLE_SHIP=1 under env in .*settings\.json\)$/m],
    [doctor("2.1.332 (Claude Code)", {}, { [SWITCH]: "1" }), /^ok ship-command: \/ship and \/steward are off \(CLAUDE_CODE_DISABLE_SHIP=1 in the environment\)$/m],
    [doctor("2.1.332 (Claude Code)", null, { [SWITCH]: "1" }), /^ok ship-command: \/ship and \/steward are off \(CLAUDE_CODE_DISABLE_SHIP=1 in the environment\)$/m],
    [doctor("2.1.332 (Claude Code)", { skillOverrides: { "ship-local": "off", steward: "off" } }), /^ok ship-command: \/ship and \/steward are off \(skillOverrides in .*settings\.json\)$/m],
  ];
  for (const [run, line] of cases) {
    assert.match(run.stdout, line);
    assert.doesNotMatch(run.stdout, WARN);
  }
});

test("doctor names skillOverrides on 2.1.330, where the variable does not work yet", () => {
  const run = doctor("2.1.330 (Claude Code)", { env: { [SWITCH]: "1" } });
  assert.match(run.stdout, ON);
  assert.match(run.stdout, /^warn ship-command: .*"ship-local" and "steward" to "off" under skillOverrides in .*CLAUDE_CODE_DISABLE_SHIP needs Claude Code 2\.1\.331/m);
  const overridden = doctor("2.1.330 (Claude Code)", { skillOverrides: { "ship-local": "off", steward: "off" } });
  assert.doesNotMatch(overridden.stdout, WARN);
});

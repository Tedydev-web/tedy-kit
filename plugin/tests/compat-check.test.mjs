import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agendaTriggers, aliasHash, changelogEntries, compatRows, decide, check } from "../lib/compat-check.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const COMPAT = `# Platform compatibility rows

version: 2.1.325

| id | assumption | proof | runs | terms |
|---|---|---|---|---|
| H1 | hook events used | hook tests | 3 | hook, SessionStart, PreToolUse |
| L1 | eval launch flags | launch-flags.test.mjs | 3 | --allowedTools, setting-sources, plugin-dir |
| R1 | plugin reload caching | memory note | 1 | /reload-plugins, plugin cache |
`;
const CHANGELOG = `# Changelog

## 2.1.327

- Added a confirmation before \`/install-github-app\` changes a repository

## 2.1.326

- Added a startup warning when an \`--allowedTools\`, \`--disallowedTools\` or \`--tools\` value has an entry that doesn't look like a complete rule
- Fixed PreToolUse hooks in managed settings leaving no OpenTelemetry event
- Fixed a shortcut that hooked the wrong key

## 2.1.325

- Fixed an older thing in SessionStart
`;
const base = { compat: compatRows(COMPAT), changelog: CHANGELOG, fetchError: null, aliases: "a1", today: "2026-11-18" };

test("compat rows and changelog entries parse into their parts", () => {
  assert.equal(compatRows(COMPAT).stamp, "2.1.325");
  assert.deepEqual(compatRows(COMPAT).rows.map((row) => [row.id, row.terms]), [["H1", ["hook", "SessionStart", "PreToolUse"]], ["L1", ["--allowedTools", "setting-sources", "plugin-dir"]], ["R1", ["/reload-plugins", "plugin cache"]]]);
  assert.deepEqual(changelogEntries(CHANGELOG).map((entry) => [entry.version, entry.lines.length]), [["2.1.327", 1], ["2.1.326", 3], ["2.1.325", 1]]);
  assert.throws(() => compatRows("no stamp here"), /version:/);
});

test("a version move writes one stub naming only the rows whose terms appear, on word boundaries, in the new entries", () => {
  const { stubs, last } = decide({ ...base, installed: "2.1.326", last: { aliases: "a1" } });
  assert.equal(stubs.length, 1);
  assert.equal(stubs[0].title, "compat: Claude Code 2.1.325→2.1.326, re-check rows: H1, L1");
  assert.match(stubs[0].body, /H1 hook events used:\n- 2\.1\.326: Fixed PreToolUse hooks/);
  assert.doesNotMatch(stubs[0].body, /hooked the wrong key/);
  assert.doesNotMatch(stubs[0].body, /older thing/);
  assert.equal(last.version, "2.1.326");
});

test("a term with a capital letter matches its case exactly, so Stop does not match stop", () => {
  const compat = compatRows(COMPAT.replace("hook, SessionStart, PreToolUse", "Stop").replace("--allowedTools, setting-sources, plugin-dir", "nothing-like-this").replace("/reload-plugins, plugin cache", "settings"));
  const changelog = "## 2.1.326\n\n- Added an `esc to stop` hint\n- Fixed Stop hooks firing twice\n- Fixed SETTINGS and Settings files\n";
  const { stubs } = decide({ ...base, compat, changelog, installed: "2.1.326", last: { aliases: "a1" } });
  assert.match(stubs[0].body, /H1 hook events used:\n- 2\.1\.326: Fixed Stop hooks firing twice$/m);
  assert.doesNotMatch(stubs[0].body, /esc to stop/);
  assert.match(stubs[0].body, /R1 plugin reload caching:\n- 2\.1\.326: Fixed SETTINGS and Settings files/);
});

test("the same move is never stubbed twice, and an installed version equal to the stamp writes nothing", () => {
  assert.deepEqual(decide({ ...base, installed: "2.1.326", last: { version: "2.1.326", aliases: "a1" } }).stubs, []);
  assert.deepEqual(decide({ ...base, installed: "2.1.325", last: { aliases: "a1" } }).stubs, []);
});

test("a move with no matching row still writes a stub, so the user bumps the stamp", () => {
  const compat = compatRows(COMPAT.replace("| H1 | hook events used | hook tests | 3 | hook, SessionStart, PreToolUse |\n", "").replace("--allowedTools, setting-sources, plugin-dir", "nothing-like-this"));
  const { stubs } = decide({ ...base, compat, installed: "2.1.326", last: { aliases: "a1" } });
  assert.equal(stubs[0].title, "compat: Claude Code 2.1.325→2.1.326, no matched rows; bump the stamp after a glance");
});

test("a fetch failure writes one failure stub per reason per 7 days and does not mark the version notified", () => {
  const first = decide({ ...base, changelog: null, fetchError: "HTTP 503", installed: "2.1.326", last: { aliases: "a1" } });
  assert.deepEqual(first.stubs.map((stub) => stub.title), ["compat-check failed: HTTP 503"]);
  assert.equal(first.last.version, undefined);
  assert.equal(first.failed, true);
  assert.deepEqual(decide({ ...base, changelog: null, fetchError: "HTTP 503", installed: "2.1.326", last: first.last, today: "2026-11-24" }).stubs, []);
  assert.equal(decide({ ...base, changelog: null, fetchError: "HTTP 503", installed: "2.1.326", last: first.last, today: "2026-11-26" }).stubs.length, 1);
});

test("the model alias hash is recorded on first sight and stubbed once when it changes", () => {
  assert.deepEqual(decide({ ...base, installed: "2.1.325", last: {} }), { stubs: [], last: { aliases: "a1" }, failed: false });
  const changed = decide({ ...base, aliases: "b2", installed: "2.1.325", last: { aliases: "a1" } });
  assert.deepEqual(changed.stubs.map((stub) => stub.title), ["compat: the model aliases in settings env changed; rebaseline the dev eval and ablate model-gap rules"]);
  assert.deepEqual(decide({ ...base, aliases: "b2", installed: "2.1.325", last: changed.last }).stubs, []);
});

test("aliasHash covers only model keys of the settings env, never a token", () => {
  const settings = (env) => JSON.stringify({ env, permissions: {} });
  const one = aliasHash(settings({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5", ANTHROPIC_AUTH_TOKEN: "x" }));
  assert.equal(one, aliasHash(settings({ ANTHROPIC_AUTH_TOKEN: "y", ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5" })));
  assert.notEqual(one, aliasHash(settings({ ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-4-8" })));
  assert.equal(aliasHash("not json"), aliasHash("{}"));
});

test("run writes the stub into the repo's plans/drafts through its project map and keeps the state between runs", async () => {
  const repo = tempDir("tedy-compat-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  writeFileSync(join(repo, "docs/prior-art/private/compat.md"), COMPAT);
  const projects = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "compat-kit.json"), JSON.stringify({ name: "compat-kit", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  const state = join(tempDir("tedy-compat-state-"), "last.json");
  const deps = { installed: () => "2.1.326", fetchChangelog: async () => CHANGELOG, settingsText: () => "{}", stateFile: state, today: () => "2026-11-18" };
  assert.equal(await check(["--repo", repo], deps), 0);
  const drafts = readdirSync(join(repo, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(repo, "plans/drafts", drafts[0]), "utf8"), /^compat: Claude Code 2\.1\.325→2\.1\.326, re-check rows: H1, L1\n\nH1 hook events used:/);
  assert.equal(await check(["--repo", repo], deps), 0);
  assert.equal(readdirSync(join(repo, "plans/drafts")).length, 1);
  assert.equal(await check(["--repo", repo], { ...deps, installed: () => "2.1.327", fetchChangelog: async () => { throw new Error("HTTP 503"); } }), 1);
  assert.equal(readdirSync(join(repo, "plans/drafts")).length, 2);
  assert.ok(existsSync(state));
  assert.equal(await check([], deps), 2);
});

const AGENDA = `# Research agenda

| id | question | asked | surface | status | tier | answer | next | keywords |
|---|---|---|---|---|---|---|---|---|
| Q03 | q | 261027 | s | open | - | - | release | a, b |
| Q06 | q | 261018 | s | answered | note | [x](x) | 261202 | a, b |
| Q07 | q | 261020 | s | answered | note | [x](x) | release | a, b |
| Q40 | q | 261119 | s | answered | note | [x](x) | model | a, b |
`;

test("agendaTriggers lists the rows whose next is release or model", () => {
  assert.deepEqual(agendaTriggers(AGENDA), { release: ["Q03", "Q07"], model: ["Q40"] });
  assert.deepEqual(agendaTriggers(""), { release: [], model: [] });
});

test("a version move names the release rows and an alias change names the model rows", () => {
  const agenda = { release: ["Q03", "Q07"], model: ["Q40"] };
  const moved = decide({ ...base, agenda, installed: "2.1.326", last: { aliases: "a1" } });
  assert.match(moved.stubs[0].body, /\n\nAgenda rows due on a Claude Code release: Q03, Q07$/);
  const bare = compatRows(COMPAT.replace("hook, SessionStart, PreToolUse", "x-none").replace("--allowedTools, setting-sources, plugin-dir", "y-none").replace("/reload-plugins, plugin cache", "z-none"));
  assert.equal(decide({ ...base, compat: bare, agenda, installed: "2.1.326", last: { aliases: "a1" } }).stubs[0].body, "Agenda rows due on a Claude Code release: Q03, Q07");
  const changed = decide({ ...base, agenda, aliases: "b2", installed: "2.1.325", last: { aliases: "a1" } });
  assert.equal(changed.stubs[0].body, "Agenda rows due on a model change: Q40");
  assert.equal(decide({ ...base, installed: "2.1.326", last: { aliases: "a1" } }).stubs[0].body.includes("Agenda"), false);
});

function handledRepo() {
  const repo = tempDir("tedy-compat-handled-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  writeFileSync(join(repo, "docs/prior-art/private/compat.md"), COMPAT);
  mkdirSync(join(repo, "plans/drafts"), { recursive: true });
  writeFileSync(join(repo, "plans/drafts/261118-0900-compat-a.md"), "compat: Claude Code 2.1.325→2.1.326, re-check rows: H1\n");
  writeFileSync(join(repo, "plans/drafts/261119-0900-compat-b.md"), "compat: Claude Code 2.1.326→2.1.328, no matched rows; bump the stamp after a glance\n");
  writeFileSync(join(repo, "plans/drafts/261119-0901-other.md"), "compat: the model aliases in settings env changed; rebaseline the dev eval and ablate model-gap rules\n");
  const projects = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "compat-handled.json"), JSON.stringify({ name: "compat-handled", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  return repo;
}

test("--handled bumps the stamp and archives only the version stubs it covers", async () => {
  const repo = handledRepo();
  const deps = { installed: () => "2.1.328", settingsText: () => "{}", stateFile: join(tempDir("tedy-compat-state-"), "last.json"), today: () => "2026-11-22" };
  assert.equal(await check(["--repo", repo, "--handled", "2.1.326"], deps), 0);
  assert.match(readFileSync(join(repo, "docs/prior-art/private/compat.md"), "utf8"), /^version: 2\.1\.326$/m);
  assert.deepEqual(readdirSync(join(repo, "plans/drafts")).sort(), ["261119-0900-compat-b.md", "261119-0901-other.md"]);
  assert.ok(existsSync(join(repo, "plans/archive/drafts/261118-0900-compat-a.md")));
  assert.equal(await check(["--repo", repo, "--handled", "2.1.328"], deps), 0);
  assert.deepEqual(readdirSync(join(repo, "plans/drafts")), ["261119-0901-other.md"]);
});

test("--handled refuses a version that is not above the stamp, is above the installed one, or is malformed", async () => {
  const repo = handledRepo();
  const deps = { installed: () => "2.1.327", settingsText: () => "{}", stateFile: join(tempDir("tedy-compat-state-"), "last.json"), today: () => "2026-11-22" };
  for (const version of ["2.1.325", "2.1.324", "2.1.328", "2.1", "latest"]) assert.equal(await check(["--repo", repo, "--handled", version], deps), 2, version);
  assert.match(readFileSync(join(repo, "docs/prior-art/private/compat.md"), "utf8"), /^version: 2\.1\.325$/m);
  assert.equal(readdirSync(join(repo, "plans/drafts")).length, 3);
});

test("run reads the agenda beside compat.md into the stub", async () => {
  const repo = handledRepo();
  writeFileSync(join(repo, "docs/prior-art/private/agenda.md"), AGENDA);
  const deps = { installed: () => "2.1.326", fetchChangelog: async () => CHANGELOG, settingsText: () => "{}", stateFile: join(tempDir("tedy-compat-state-"), "last.json"), today: () => "2026-11-22" };
  assert.equal(await check(["--repo", repo], deps), 0);
  const fresh = readdirSync(join(repo, "plans/drafts")).filter((file) => !/^26111[89]/.test(file));
  assert.equal(fresh.length, 1);
  assert.match(readFileSync(join(repo, "plans/drafts", fresh[0]), "utf8"), /Agenda rows due on a Claude Code release: Q03, Q07\n$/);
});

test("--agy parses Antigravity CLI changelog blocks, writes an Antigravity compat stub, and --handled --agy bumps agy-compat.md", async () => {
  const agyChangelog = [
    "1.5.24:",
    "· Added the `/theme` slash command.",
    "· Fixed non-strict CLI modes (`default`, `accept-edits`, and `auto`) bypassing `force_ask` hooks during file reads and writes.",
    "",
    "1.5.23:",
    "· Added adaptive color scheme.",
    "",
  ].join("\n");
  assert.deepEqual(changelogEntries(agyChangelog).map((entry) => [entry.version, entry.lines.length]), [["1.5.24", 2], ["1.5.23", 1]]);

  const repo = tempDir("tedy-compat-agy-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  writeFileSync(
    join(repo, "docs/prior-art/private/agy-compat.md"),
    ["# Antigravity compatibility rows", "", "version: 1.5.23", "", "| id | assumption | proof | runs | terms |", "|---|---|---|---|---|", "| A1 | PreToolUse force_ask prompts | antigravity-hook.test.mjs | 8 | force_ask, PreToolUse, hooks.json |", ""].join("\n"),
  );
  const projects = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "compat-agy.json"), JSON.stringify({ name: "compat-agy", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));

  const stateFile = join(tempDir("tedy-compat-agy-state-"), "agy-last.json");
  const deps = { installed: () => "1.5.24", fetchChangelog: async () => agyChangelog, stateFile, today: () => "2026-12-04" };
  assert.equal(await check(["--repo", repo, "--agy"], deps), 0);

  const drafts = readdirSync(join(repo, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(repo, "plans/drafts", drafts[0]), "utf8"), /^compat: Antigravity 1\.5\.23→1\.5\.24, re-check rows: A1\n\nA1 PreToolUse force_ask prompts:\n- 1\.5\.24: Fixed non-strict CLI modes/);

  assert.equal(await check(["--repo", repo, "--agy", "--handled", "1.5.24"], deps), 0);
  assert.match(readFileSync(join(repo, "docs/prior-art/private/agy-compat.md"), "utf8"), /^version: 1\.5\.24$/m);
  assert.deepEqual(readdirSync(join(repo, "plans/drafts")), []);
  assert.equal(readdirSync(join(repo, "plans/archive/drafts")).length, 1);
});

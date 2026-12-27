import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, initProfile, loadConfig, overrides, profileDir, resolveShared } from "../lib/profile.mjs";
import { RETIRED_ASK_RULES, grantDenyRules } from "../lib/publish-approval-settings.mjs";
import { stateDir } from "../lib/state-dir.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = new URL("../lib/profile.mjs", import.meta.url).pathname;
const SHARED = new URL("../shared/", import.meta.url).pathname;
const settingsWith = (ask = [], deny = grantDenyRules()) => {
  const file = join(tempDir("tedy-doctor-settings-"), "settings.json");
  writeFileSync(file, JSON.stringify({ permissions: { ask, deny } }));
  return file;
};
const FULL_SETTINGS = settingsWith();
const doctorEnv = (extra) => ({ ...process.env, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_CLAUDE_VERSION: "2.1.332", TEDY_CLAUDE_SETTINGS: FULL_SETTINGS, ...extra });
const runDoctor = (extra) => spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: doctorEnv(extra) });

function profileWith(files) {
  const dir = tempDir("tedy-profile-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test("the profile directory comes from TEDY_PROFILE_DIR, else ~/.config/tedy", () => {
  assert.equal(profileDir({ TEDY_PROFILE_DIR: "/p/me" }), "/p/me");
  assert.equal(profileDir({}), join(homedir(), ".config", "tedy"));
});

test("an absolute XDG_CONFIG_HOME and XDG_STATE_HOME are honored after the TEDY_ variables; a relative or empty one is ignored", () => {
  assert.equal(profileDir({ XDG_CONFIG_HOME: "/x/config" }), "/x/config/tedy");
  assert.equal(profileDir({ TEDY_PROFILE_DIR: "/p/me", XDG_CONFIG_HOME: "/x/config" }), "/p/me");
  assert.equal(profileDir({ XDG_CONFIG_HOME: "x/config" }), join(homedir(), ".config", "tedy"));
  assert.equal(profileDir({ XDG_CONFIG_HOME: "" }), join(homedir(), ".config", "tedy"));
  assert.equal(stateDir({ XDG_STATE_HOME: "/x/state" }), "/x/state/tedy");
  assert.equal(stateDir({ TEDY_STATE_DIR: "/s/me", XDG_STATE_HOME: "/x/state" }), "/s/me");
  assert.equal(stateDir({ XDG_STATE_HOME: "x/state" }), join(homedir(), ".local", "state", "tedy"));
  assert.equal(stateDir({}), join(homedir(), ".local", "state", "tedy"));
});

test("a missing config gives the defaults, with every personal gate off", () => {
  const config = loadConfig(profileWith({}));
  assert.deepEqual(config, DEFAULT_CONFIG);
  assert.deepEqual(config.gates, { noComments: false, draftPrOnly: false, ghWrites: false, publishQuote: false, pushExempt: [], approvals: "standard", reviewRuns: "ask" });
  assert.equal(config.language.chat, "en");
});

test("a partial config keeps the defaults it does not set and expands ~ in pushExempt", () => {
  const dir = profileWith({ "config.json": JSON.stringify({ gates: { noComments: true, pushExempt: ["~/work/kit", "/abs/profile"] }, language: { chat: "vi" } }) });
  assert.deepEqual(loadConfig(dir), { gates: { noComments: true, draftPrOnly: false, ghWrites: false, publishQuote: false, pushExempt: [join(homedir(), "work/kit"), "/abs/profile"], approvals: "standard", reviewRuns: "ask" }, language: { chat: "vi" }, voice: { userAddress: "", agentSelf: "" } });
});

test("a config that still holds gates.roleGate loads, the key is ignored whatever its value, and init no longer writes it", () => {
  for (const value of [true, false, "on"]) assert.deepEqual(loadConfig(profileWith({ "config.json": JSON.stringify({ gates: { roleGate: value, ghWrites: true } }) })).gates, { ...DEFAULT_CONFIG.gates, ghWrites: true });
  const dir = join(tempDir("tedy-profile-no-rolegate-"), "profile");
  initProfile(dir);
  assert.equal("roleGate" in JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).gates, false);
});

test("an invalid config fails loudly, naming the file and the field", () => {
  const cases = [
    [{ gates: { noComments: "yes" } }, /gates\.noComments must be true, false, "off", "observe" or "enforce"/],
    [{ gates: { ghWrites: 1 } }, /gates\.ghWrites must be a boolean/],
    [{ gates: { publishQuote: "yes" } }, /gates\.publishQuote must be a boolean/],
    [{ gates: { publishApproval: "maybe" } }, /gates\.publishApproval is obsolete and, while it stays, must be "ask" or "answer"/],
    [{ gates: { publishApproval: true } }, /gates\.publishApproval is obsolete and, while it stays, must be "ask" or "answer"/],
    [{ gates: { pushExempt: "/one" } }, /gates\.pushExempt must be an array of strings/],
    [{ gate: {} }, /unknown key "gate"/],
    [{ gates: { noComment: true } }, /unknown key "gates\.noComment"/],
    [{ language: { chat: "" } }, /language\.chat must be a non-empty string/],
    [[], /must be a JSON object/],
  ];
  for (const [config, message] of cases) {
    const dir = profileWith({ "config.json": JSON.stringify(config) });
    assert.throws(() => loadConfig(dir), (error) => error.message.includes(join(dir, "config.json")) && message.test(error.message));
  }
  const broken = profileWith({ "config.json": "{ nope" });
  assert.throws(() => loadConfig(broken), /config\.json.*JSON/);
});

test("a profile file overrides the engine file of the same relative path, and paths cannot leave either root", () => {
  const dir = profileWith({ "style/pr-comment.md": "mine\n" });
  assert.equal(resolveShared("style/pr-comment.md", dir), join(dir, "style/pr-comment.md"));
  assert.equal(resolveShared("status-flow.md", dir), join(SHARED, "status-flow.md"));
  assert.deepEqual(overrides(dir), ["style/pr-comment.md"]);
  assert.throws(() => resolveShared("../rules/working-style.md", dir), /relative path inside/);
  assert.throws(() => resolveShared("/etc/passwd", dir), /relative path inside/);
  assert.throws(() => resolveShared("style/none.md", dir), /neither .* nor /);
});

test("init creates the config and rules from the template, and never overwrites them", () => {
  const dir = join(tempDir("tedy-profile-init-"), "profile");
  assert.deepEqual(initProfile(dir), { created: ["config.json", "rules.md", "projects/"], kept: [] });
  const written = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  assert.equal("publishApproval" in written.gates, false);
  assert.deepEqual(loadConfig(dir).gates, { ...DEFAULT_CONFIG.gates, ghWrites: true, publishQuote: true });
  assert.equal(readFileSync(join(dir, "rules.md"), "utf8"), readFileSync(join(SHARED, "rules-template.md"), "utf8"));
  writeFileSync(join(dir, "rules.md"), "edited\n");
  assert.deepEqual(initProfile(dir), { created: [], kept: ["config.json", "rules.md", "projects/"] });
  assert.equal(readFileSync(join(dir, "rules.md"), "utf8"), "edited\n");
});

test("init turns on the team conventions it is given, and the command refuses any other argument", () => {
  const dir = join(tempDir("tedy-profile-conventions-"), "profile");
  initProfile(dir, ["noComments", "draftPrOnly"]);
  assert.deepEqual(loadConfig(dir).gates, { ...DEFAULT_CONFIG.gates, noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true });
  assert.throws(() => initProfile(join(tempDir("tedy-profile-bad-"), "profile"), ["ghWrites"]), /noComments.*draftPrOnly/);
  const cli = join(tempDir("tedy-profile-cli-"), "profile");
  const ok = spawnSync(process.execPath, [SCRIPT, "init", "draftPrOnly"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: cli } });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(loadConfig(cli).gates.draftPrOnly, true);
  assert.equal(loadConfig(cli).gates.noComments, false);
  const bad = spawnSync(process.execPath, [SCRIPT, "init", "roleGate"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: join(tempDir("tedy-profile-cli-bad-"), "profile") } });
  assert.equal(bad.status, 2);
});

test("doctor reports the profile, config, rules, overrides and maps, and exits 1 on an invalid config", () => {
  const dir = profileWith({ "config.json": JSON.stringify({ gates: { noComments: true, ghWrites: true } }), "rules.md": "r\n", "style/pr-comment.md": "mine\n", "projects/a.md": "x\n" });
  const ok = runDoctor({ TEDY_PROFILE_DIR: dir });
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, new RegExp(`^ok profile-dir: ${dir}$`, "m"));
  assert.match(ok.stdout, /^ok config: personal gates on: noComments, ghWrites$/m);
  assert.match(ok.stdout, /^rules: present$/m);
  assert.match(ok.stdout, /^overrides: style\/pr-comment\.md$/m);
  assert.match(ok.stdout, /^projects: 1 map \(1 legacy \.md\)$/m);
  for (const name of ["claude-md-imports", "claude-version", "release-worktree"]) assert.match(ok.stdout, new RegExp(`^ok ${name}: `, "m"));
  const empty = runDoctor({ TEDY_PROFILE_DIR: join(dir, "none") });
  assert.equal(empty.status, 0);
  assert.match(empty.stdout, /^ok config: missing, defaults apply \(personal gates off\)$/m);
  assert.match(empty.stdout, /^rules: missing; run profile\.mjs init$/m);
  const bad = profileWith({ "config.json": JSON.stringify({ gates: { ghWrites: 1 } }) });
  const invalid = runDoctor({ TEDY_PROFILE_DIR: bad });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^fail config: invalid: .*gates\.ghWrites must be a boolean/m);
});

test("doctor verifies zero retired kit ask rules and reports grant-guard deny rules", () => {
  const dir = profileWith({ "config.json": "{}", "rules.md": "r\n" });
  const full = runDoctor({ TEDY_PROFILE_DIR: dir });
  assert.equal(full.status, 0, full.stdout);
  assert.match(full.stdout, /^ok retired-ask-rules: 0 retired kit ask rules in .*settings\.json$/m);
  assert.match(full.stdout, /^ok grant-guard-rules: 2\/2 in .*settings\.json$/m);
  const stale = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_CLAUDE_SETTINGS: settingsWith(RETIRED_ASK_RULES.slice(0, 2)) });
  assert.equal(stale.status, 1, stale.stdout);
  assert.match(stale.stdout, /^fail retired-ask-rules: 2 retired kit Bash ask rule\(s\) in .*settings\.json, which force raw shell prompts; run profile\.mjs publish-approval ask$/m);
  const missing = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_CLAUDE_SETTINGS: "/nonexistent/settings.json" });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^fail retired-ask-rules: \/nonexistent\/settings\.json: not readable as JSON .*; run profile\.mjs publish-approval ask$/m);
});

test("doctor names the settings guard, which holds an edit to the user settings, settings.local.json and CLAUDE.md beside it", () => {
  const dir = profileWith({ "config.json": "{}", "rules.md": "r\n" });
  const run = runDoctor({ TEDY_PROFILE_DIR: dir });
  assert.equal(run.status, 0, run.stdout);
  const file = FULL_SETTINGS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(run.stdout, new RegExp(`^ok settings-guard: profile-guard-gate holds an edit to ${file}, settings\\.local\\.json and CLAUDE\\.md beside it$`, "m"));
});

test("doctor prints one obsolete line, and still passes, for a config that says publishApproval answer", () => {
  const answer = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": JSON.stringify({ gates: { publishApproval: "answer" } }), "rules.md": "r\n" }) });
  assert.equal(answer.status, 0, answer.stdout);
  assert.equal(answer.stdout.match(/^obsolete: .*$/gm).length, 1);
  assert.match(answer.stdout, /^obsolete: gates\.publishApproval "answer" is obsolete under ADR 0067; run profile\.mjs publish-approval ask/m);
  const ask = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": JSON.stringify({ gates: { publishApproval: "ask" } }), "rules.md": "r\n" }) });
  assert.doesNotMatch(ask.stdout, /obsolete/);
});

test("doctor fails when rules.md is over 6400 bytes", () => {
  const within = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": "{}", "rules.md": "r".repeat(6400) }) });
  assert.equal(within.status, 0, within.stdout);
  assert.match(within.stdout, /^ok rules-size: 6400 bytes$/m);
  const over = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": "{}", "rules.md": "r".repeat(6401) }) });
  assert.equal(over.status, 1);
  assert.match(over.stdout, /^fail rules-size: 6401 bytes, over 6400$/m);
  const none = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": "{}" }) });
  assert.doesNotMatch(none.stdout, /rules-size/);
});

test("doctor fails on a relative profile dir, a missing CLAUDE.md import and an old Claude Code", () => {
  const dir = profileWith({ "config.json": "{}" });
  const relative = runDoctor({ TEDY_PROFILE_DIR: "relative/profile" });
  assert.equal(relative.status, 1);
  assert.match(relative.stdout, /^fail profile-dir: /m);
  const claudeMd = join(tempDir("tedy-claude-md-"), "CLAUDE.md");
  writeFileSync(claudeMd, `@${join(dir, "config.json")}\n@${join(dir, "missing-rules.md")}\n`);
  const imports = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_CLAUDE_MD: claudeMd });
  assert.equal(imports.status, 1);
  assert.match(imports.stdout, /^fail claude-md-imports: .*missing-rules\.md/m);
  const old = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_CLAUDE_VERSION: "2.1.300 (Claude Code)" });
  assert.equal(old.status, 1);
  assert.match(old.stdout, /^fail claude-version: 2\.1\.300/m);
});

function releaseFixture() {
  const root = tempDir("tedy-release-");
  const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, "add", "a.txt");
  git(repo, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "a");
  git(repo, "tag", "v0.1.0");
  const release = join(root, "release");
  git(repo, "worktree", "add", "-q", "--detach", release, "v0.1.0");
  const known = (path) => {
    const file = join(root, `known-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(file, JSON.stringify({ "tedy-kit": { source: { source: "directory", path }, installLocation: path } }));
    return file;
  };
  return { repo, release, known };
}

const stateWith = (tag) => profileWith(tag === undefined ? {} : { "release-tag": `${tag}\n` });

test("doctor checks a release worktree against the release tag in the state dir", () => {
  const { repo, release, known } = releaseFixture();
  const dir = profileWith({ "config.json": "{}" });
  const state = stateWith("v0.1.0");
  const matching = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(matching.status, 0, matching.stdout);
  assert.match(matching.stdout, /^ok release-worktree: .*v0\.1\.0/m);
  assert.doesNotMatch(matching.stdout, /release-tag/);
  const plain = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(repo) });
  assert.equal(plain.status, 0, plain.stdout);
  assert.match(plain.stdout, /^ok release-worktree: .*not a linked worktree/m);
  const wrongTag = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_STATE_DIR: stateWith("v0.2.0"), TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(wrongTag.status, 1);
  assert.match(wrongTag.stdout, /^fail release-worktree: .*at v0\.1\.0, .*release-tag says v0\.2\.0/m);
  const stateWins = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": "{}", "release-tag": "v0.2.0\n" }), TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(stateWins.status, 0, stateWins.stdout);
  assert.doesNotMatch(stateWins.stdout, /^warn release-tag/m);
  writeFileSync(join(release, "a.txt"), "changed\n");
  const dirty = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(dirty.status, 1);
  assert.match(dirty.stdout, /^fail release-worktree: .*uncommitted/m);
});

test("doctor still reads a release tag left in the profile, with a warning to move it, and fails naming the state dir when there is none", () => {
  const { release, known } = releaseFixture();
  const state = stateWith();
  const dir = profileWith({ "config.json": "{}", "release-tag": "v0.1.0\n" });
  const fallback = runDoctor({ TEDY_PROFILE_DIR: dir, TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(fallback.status, 0, fallback.stdout);
  assert.match(fallback.stdout, /^ok release-worktree: .*v0\.1\.0/m);
  assert.ok(fallback.stdout.includes(`warn release-tag: read ${join(dir, "release-tag")}; move it to ${join(state, "release-tag")}, because the profile path is read for one more release only\n`), fallback.stdout);
  const missing = runDoctor({ TEDY_PROFILE_DIR: profileWith({ "config.json": "{}" }), TEDY_STATE_DIR: state, TEDY_KNOWN_MARKETPLACES: known(release) });
  assert.equal(missing.status, 1);
  assert.ok(missing.stdout.includes(`fail release-worktree: ${join(state, "release-tag")} is missing; write the tag the release worktree sits on there\n`), missing.stdout);
});

test("path prints the file a skill should read", () => {
  const dir = profileWith({ "style/pr-comment.md": "mine\n" });
  const result = spawnSync(process.execPath, [SCRIPT, "path", "style/pr-comment.md"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: dir } });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${join(dir, "style/pr-comment.md")}\n`);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "path"], { encoding: "utf8" }).status, 2);
});

test("antigravity-sync populates ~/.gemini, GEMINI.md and T3 provider symlinks, and doctor verifies all five Antigravity checks", () => {
  const root = tempDir("tedy-agy-sync-");
  const home = join(root, "home");
  const gemini = join(home, ".gemini");
  const t3 = join(home, ".t3", "userdata", "providers", "antigravity");
  mkdirSync(join(home, ".agents"), { recursive: true });
  writeFileSync(join(home, ".agents", "shared-core.md"), "# Shared core\n");
  mkdirSync(join(t3, "prov-abc", "config"), { recursive: true });
  const dir = profileWith({
    "config.json": "{}",
    "rules.md": "# Personal rules\nUse AskUserQuestion and /tedy:review-pr or /tedy:pm.\n",
  });

  const env = doctorEnv({
    HOME: home,
    TEDY_PROFILE_DIR: dir,
    TEDY_GEMINI_DIR: gemini,
    TEDY_T3_PROVIDERS_DIR: t3,
    TEDY_AGY_VERSION: "1.5.23",
  });

  const sync = spawnSync(process.execPath, [SCRIPT, "antigravity-sync"], { encoding: "utf8", env });
  assert.equal(sync.status, 0, sync.stderr);
  assert.match(readFileSync(join(gemini, "GEMINI.md"), "utf8"), /@\[shared-core\]\(/);
  assert.match(readFileSync(join(gemini, "GEMINI.md"), "utf8"), /@\[tedy-rules\]\(.*tedy-rules\.agy\.md\)/);
  const compiledRules = readFileSync(join(gemini, "tedy-rules.agy.md"), "utf8");
  assert.match(compiledRules, /ask_question/);
  assert.match(compiledRules, /\/tedy-review-pr/);
  assert.doesNotMatch(compiledRules, /AskUserQuestion|\/tedy:review-pr/);

  const ok = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env });
  assert.equal(ok.status, 0, ok.stdout);
  for (const name of ["agy-version", "agy-plugin", "agy-gemini-md", "agy-t3-links", "agy-settings-guard"]) {
    assert.match(ok.stdout, new RegExp(`^ok ${name}: `, "m"), `${name}\n${ok.stdout}`);
  }

  writeFileSync(join(dir, "rules.md"), "# Personal rules\nUpdated rule for /tedy:dev.\n");
  const staleRules = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env });
  assert.equal(staleRules.status, 1);
  assert.match(staleRules.stdout, /^fail agy-gemini-md: .*out of sync/m);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "antigravity-sync"], { encoding: "utf8", env }).status, 0);

  const oldVer = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: { ...env, TEDY_AGY_VERSION: "1.5.13" } });
  assert.equal(oldVer.status, 1);
  assert.match(oldVer.stdout, /^fail agy-version: 1\.5\.13, below 1\.5\.23$/m);

  writeFileSync(join(gemini, "config", "plugins", "tedy", "drift.txt"), "drift\n");
  const drifted = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env });
  assert.equal(drifted.status, 1);
  assert.match(drifted.stdout, /^fail agy-plugin: /m);
});

test("doctor runs cleanly from inside the compiled Antigravity plugin bundle without crashing on missing .claude-plugin or hooks/hooks.json", () => {
  const root = tempDir("tedy-agy-bundled-doctor-");
  const home = join(root, "home");
  const gemini = join(home, ".gemini");
  const t3 = join(home, ".t3", "userdata", "providers", "antigravity");
  mkdirSync(join(home, ".agents"), { recursive: true });
  writeFileSync(join(home, ".agents", "shared-core.md"), "# Shared core\n");
  const dir = profileWith({ "config.json": "{}", "rules.md": "# Personal rules\n" });
  const repoRoot = new URL("../..", import.meta.url).pathname;
  const env = doctorEnv({
    HOME: home,
    TEDY_PROFILE_DIR: dir,
    TEDY_GEMINI_DIR: gemini,
    TEDY_T3_PROVIDERS_DIR: t3,
    TEDY_AGY_VERSION: "1.5.23",
    TEDY_RELEASE_DIR: repoRoot,
  });

  const sync = spawnSync(process.execPath, [SCRIPT, "antigravity-sync"], { encoding: "utf8", env });
  assert.equal(sync.status, 0, sync.stderr);

  const bundledScript = join(gemini, "config", "plugins", "tedy", "scripts", "profile.mjs");
  const bundledOk = spawnSync(process.execPath, [bundledScript, "doctor"], { encoding: "utf8", env });
  assert.equal(bundledOk.status, 0, `stdout=${bundledOk.stdout}\nstderr=${bundledOk.stderr}`);
  assert.match(bundledOk.stdout, /^ok settings-guard: /m);
  assert.match(bundledOk.stdout, /^ok host-tools: /m);
  assert.match(bundledOk.stdout, /^ok agy-plugin: /m);
  assert.match(bundledOk.stdout, /^ok agy-settings-guard: /m);
});

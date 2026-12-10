import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkClaudePluginCache, resolveExpectedClaudePluginDir, saveTargetHashes, syncClaudePluginCache } from "../lib/host-sync.mjs";
import { release, rollback } from "../lib/release.mjs";
import { generateCockpit } from "../lib/studio.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PROFILE_SCRIPT = fileURLToPath(new URL("../scripts/profile.mjs", import.meta.url));
const TEDY_BIN = fileURLToPath(new URL("../../bin/tedy.mjs", import.meta.url));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

function writePluginTree(dir, version, skills = ["advisor", "dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup", "tester"]) {
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), `${JSON.stringify({ name: "tedy", version }, null, 2)}\n`);
  for (const skill of skills) {
    mkdirSync(join(dir, "skills", skill), { recursive: true });
    writeFileSync(join(dir, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: test\n---\n`);
  }
}

function writeInstalled(file, entries) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 2, plugins: entries }, null, 2)}\n`);
}

function makePublishedRepo(version = "1.2.3") {
  const repo = tempDir("tedy-cache-rel-kit-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writePluginTree(join(repo, "plugin"), version);
  writeFileSync(join(repo, "README.md"), `/plugin marketplace add o/kit#v${version}\n`);
  git("add", ".");
  git("commit", "-q", "-m", "init");
  git("tag", "-a", `v${version}`, "-m", `v${version}`);
  const origin = join(tempDir("tedy-cache-rel-origin-"), "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main", `v${version}`);
  const live = join(tempDir("tedy-cache-rel-live-"), "live");
  execFileSync("git", ["clone", "-q", origin, live]);
  execFileSync("git", ["-C", live, "checkout", "-q", "--detach", `v${version}`]);
  git("commit", "-q", "--allow-empty", "-m", "fix: next");
  return { repo, git, live, state: tempDir("tedy-cache-rel-state-") };
}

test("checkClaudePluginCache classifies absent, unrelated, unreadable/malformed schemas, invalid scopes/keys, stale caches, CLAUDE_CONFIG_DIR, and synced caches", () => {
  const root = tempDir("tedy-claude-cache-check-");
  const installedFile = join(root, "installed_plugins.json");
  const livePlugin = join(root, "live-plugin");
  writePluginTree(livePlugin, "9.9.9");

  const absent = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(absent.ok, true);
  assert.equal(absent.status, "absent");

  writeInstalled(installedFile, { "figma@claude-plugins-official": [{ scope: "user", version: "2.2.211", installPath: root }] });
  const unrelated = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(unrelated.ok, true);
  assert.equal(unrelated.status, "not-installed");

  for (const malformed of ["{not json\n", "null\n", "[]\n", '{"plugins":[]}\n', '{"plugins":{"tedy@tedy-kit":null}}\n', '{"plugins":{"tedy@tedy-kit":[null]}}\n', '{"plugins":{"tedy@--help":[{"scope":"user","version":"9.9.9","installPath":"/tmp"}]}}\n']) {
    writeFileSync(installedFile, malformed);
    const broken = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
    assert.equal(broken.ok, false, malformed);
    assert.equal(broken.status, "unreadable", malformed);
  }

  const oldCache = join(root, "cache", "0.22.2");
  writePluginTree(oldCache, "0.22.2", ["dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup"]);
  writeInstalled(installedFile, {
    "tedy@tedy-kit": [{ scope: "user", version: "0.22.2", installPath: oldCache }],
  });
  const stale = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(stale.ok, false);
  assert.equal(stale.status, "stale");
  assert.equal(stale.stale.length, 1);
  assert.equal(stale.stale[0].pluginId, "tedy@tedy-kit");
  assert.equal(stale.stale[0].marketplace, "tedy-kit");
  assert.equal(stale.stale[0].cachedVersion, "0.22.2");
  assert.equal(stale.fixCommand, "claude plugin marketplace update tedy-kit && claude plugin update tedy@tedy-kit --scope user");

  const missingPath = join(root, "cache", "missing-9.9.9");
  writeInstalled(installedFile, {
    "tedy@tedy-kit": [{ scope: "user", version: "9.9.9", installPath: missingPath }],
  });
  const missingRes = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.stale[0].reason, /missing installPath/);

  const partialCache = join(root, "cache", "partial-9.9.9");
  writePluginTree(partialCache, "9.9.9", ["dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup"]);
  writeInstalled(installedFile, {
    "tedy@tedy-kit": [{ scope: "user", version: "9.9.9", installPath: partialCache }],
  });
  const partialRes = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(partialRes.ok, false);
  assert.match(partialRes.stale[0].reason, /skills mismatch/);

  const freshCache = join(root, "cache", "9.9.9");
  writePluginTree(freshCache, "9.9.9");
  const projDir = join(root, "proj-a");
  mkdirSync(projDir, { recursive: true });
  writeInstalled(installedFile, {
    "tedy@tedy-kit": [
      { scope: "user", version: "9.9.9", installPath: freshCache },
      { scope: "project", projectPath: projDir, version: "0.22.2", installPath: oldCache },
    ],
  });
  const multi = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(multi.ok, false);
  assert.equal(multi.stale.length, 1);
  assert.equal(multi.stale[0].scope, "project");
  assert.equal(multi.stale[0].projectPath, projDir);
  assert.match(multi.fixCommand, /--scope project/);
  assert.ok(multi.fixCommand.includes(JSON.stringify(projDir)), multi.fixCommand);

  writeInstalled(installedFile, {
    "tedy@tedy-kit": [{ scope: "enterprise", version: "9.9.9", installPath: freshCache }],
  });
  const badScope = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(badScope.ok, false);
  assert.match(badScope.stale[0].reason, /invalid scope "enterprise"/);
  assert.doesNotMatch(badScope.fixCommand, /claude plugin update/);

  const agyBundle = join(root, "agy-bundle");
  mkdirSync(join(agyBundle, "skills", "tedy-dev"), { recursive: true });
  writeFileSync(join(agyBundle, "plugin.json"), '{"name":"tedy","version":"9.9.9"}\n');
  writeFileSync(join(agyBundle, "skills", "tedy-dev", "SKILL.md"), "---\nname: tedy-dev\n---\n");
  writeInstalled(installedFile, {
    "tedy@tedy-kit": [{ scope: "user", version: "9.9.9", installPath: freshCache }],
  });
  const agyRes = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedPluginDir: agyBundle });
  assert.equal(agyRes.ok, true);

  const customClaudeDir = join(root, "custom-claude");
  const customInstalled = join(customClaudeDir, "plugins", "installed_plugins.json");
  writeInstalled(customInstalled, { "tedy@tedy-kit": [{ scope: "user", version: "0.22.2", installPath: oldCache }] });
  const envCfg = checkClaudePluginCache({ env: { CLAUDE_CONFIG_DIR: customClaudeDir }, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(envCfg.ok, false);
  assert.equal(envCfg.file, customInstalled);

  const ok = checkClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "ok");
  assert.equal(ok.stale.length, 0);
});

test("resolveExpectedClaudePluginDir prefers known_marketplaces.json and TEDY_RELEASE_DIR over fallbackDir and ignores Antigravity bundles", () => {
  const root = tempDir("tedy-expected-src-");
  const marketRoot = join(root, "market");
  const releaseRoot = join(root, "release");
  const devFallback = join(root, "dev");
  const agyFallback = join(root, "agy");
  const knownFile = join(root, "known_marketplaces.json");
  writePluginTree(join(marketRoot, "plugin"), "2.0.0");
  writePluginTree(join(releaseRoot, "plugin"), "1.9.0");
  writePluginTree(devFallback, "1.0.0");
  mkdirSync(agyFallback, { recursive: true });
  writeFileSync(join(agyFallback, "plugin.json"), '{"name":"tedy"}\n');
  writeFileSync(knownFile, `${JSON.stringify({ "tedy-kit": { source: { source: "directory", path: marketRoot } } })}\n`);

  assert.equal(resolveExpectedClaudePluginDir({ TEDY_KNOWN_MARKETPLACES: knownFile, TEDY_RELEASE_DIR: releaseRoot }, devFallback), join(marketRoot, "plugin"));
  assert.equal(resolveExpectedClaudePluginDir({ TEDY_KNOWN_MARKETPLACES: join(root, "none.json"), TEDY_RELEASE_DIR: releaseRoot }, devFallback), join(releaseRoot, "plugin"));
  assert.equal(resolveExpectedClaudePluginDir({ TEDY_KNOWN_MARKETPLACES: join(root, "none.json"), TEDY_RELEASE_DIR: join(root, "no-rel") }, devFallback), devFallback);
  assert.equal(resolveExpectedClaudePluginDir({ TEDY_KNOWN_MARKETPLACES: join(root, "none.json"), TEDY_RELEASE_DIR: join(root, "no-rel") }, agyFallback), null);
});

test("syncClaudePluginCache handles multi-scope updates, non-dir projectPath, partial failures, ETIMEDOUT/stdout, post-marketplace ENOENT, and non-updatable scopes", () => {
  const root = tempDir("tedy-claude-cache-sync-");
  const installedFile = join(root, "installed_plugins.json");
  const livePlugin = join(root, "live-plugin");
  const oldCache = join(root, "cache", "0.22.2");
  const freshCache = join(root, "cache", "9.9.9");
  const projDir = join(root, "proj-b");
  const fileNotDir = join(root, "not-a-dir.txt");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(fileNotDir, "file\n");
  writePluginTree(livePlugin, "9.9.9");
  writePluginTree(oldCache, "0.22.2", ["dev", "pm"]);
  writePluginTree(freshCache, "9.9.9");

  const skippedAbsent = syncClaudePluginCache({ installedPluginsFile: installedFile, expectedVersion: "9.9.9", expectedPluginDir: livePlugin, runCli: () => assert.fail("should not invoke CLI") });
  assert.equal(skippedAbsent.ok, true);
  assert.equal(skippedAbsent.skipped, true);

  writeInstalled(installedFile, {
    "tedy@tedy-kit": [
      { scope: "managed", version: "0.22.2", installPath: oldCache },
      { scope: "project", projectPath: fileNotDir, version: "0.22.2", installPath: oldCache },
    ],
  });
  const nonUpdatable = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: () => assert.fail("must not invoke marketplace update when zero runnable targets"),
  });
  assert.equal(nonUpdatable.ok, false);
  assert.equal(nonUpdatable.reason, "non-updatable");
  assert.equal(nonUpdatable.warnings.length, 2);

  writeInstalled(installedFile, {
    "tedy@tedy-kit": [
      { scope: "user", version: "0.22.2", installPath: oldCache },
      { scope: "project", projectPath: projDir, version: "0.22.2", installPath: oldCache },
    ],
  });
  const calls = [];
  const updated = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: (args, opts) => {
      calls.push({ args, cwd: opts?.cwd });
      if (args[0] === "plugin" && args[1] === "update" && args.includes("project")) {
        writeInstalled(installedFile, {
          "tedy@tedy-kit": [
            { scope: "user", version: "9.9.9", installPath: freshCache },
            { scope: "project", projectPath: projDir, version: "9.9.9", installPath: freshCache },
          ],
        });
      }
      return "";
    },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.skipped, false);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].args, ["plugin", "marketplace", "update", "tedy-kit"]);
  assert.deepEqual(calls[1].args, ["plugin", "update", "tedy@tedy-kit", "--scope", "user"]);
  assert.deepEqual(calls[2].args, ["plugin", "update", "tedy@tedy-kit", "--scope", "project"]);
  assert.equal(calls[2].cwd, projDir);

  writeInstalled(installedFile, {
    "tedy@tedy-kit": [
      { scope: "project", projectPath: projDir, version: "0.22.2", installPath: oldCache },
      { scope: "user", version: "0.22.2", installPath: oldCache },
    ],
  });
  const partialCalls = [];
  const partial = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: (args) => {
      partialCalls.push(args);
      if (args.includes("project")) {
        const err = new Error("spawnSync claude ENOENT");
        err.code = "ENOENT";
        throw err;
      }
      if (args.includes("user")) {
        writeInstalled(installedFile, {
          "tedy@tedy-kit": [
            { scope: "project", projectPath: projDir, version: "0.22.2", installPath: oldCache },
            { scope: "user", version: "9.9.9", installPath: freshCache },
          ],
        });
      }
      return "";
    },
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.reason, "cli-failed");
  assert.equal(partialCalls.length, 3);
  assert.equal(partial.updated.length, 1);
  assert.equal(partial.check.stale.length, 1);

  writeInstalled(installedFile, { "tedy@tedy-kit": [{ scope: "user", version: "0.22.2", installPath: oldCache }] });
  const missingCli = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: () => {
      const err = new Error("spawnSync claude ENOENT");
      err.code = "ENOENT";
      throw err;
    },
  });
  assert.equal(missingCli.ok, true);
  assert.equal(missingCli.skipped, true);
  assert.equal(missingCli.reason, "claude-missing");

  const timedOut = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: () => {
      const err = new Error("timed out");
      err.code = "ETIMEDOUT";
      err.stderr = "partial stderr";
      err.stdout = "stdout detail";
      throw err;
    },
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.reason, "cli-failed");
  assert.match(timedOut.warnings.join("\n"), /ETIMEDOUT.*partial stderr.*stdout detail/);

  const stillStale = syncClaudePluginCache({
    installedPluginsFile: installedFile,
    expectedVersion: "9.9.9",
    expectedPluginDir: livePlugin,
    runCli: () => "",
  });
  assert.equal(stillStale.ok, false);
  assert.equal(stillStale.reason, "still-stale");
  assert.match(stillStale.warnings.join("\n"), /claude plugin marketplace update tedy-kit/);
});

test("release() and rollback() refresh the Claude plugin cache when installed_plugins.json registers tedy@tedy-kit", () => {
  const { repo, live, state } = makePublishedRepo("1.2.3");
  const root = tempDir("tedy-claude-cache-rel-");
  const installedFile = join(root, "installed_plugins.json");
  const oldCache = join(root, "cache", "1.2.3");
  const nextCache = join(root, "cache", "1.3.0");
  writePluginTree(oldCache, "1.2.3");
  writePluginTree(nextCache, "1.3.0");
  writeInstalled(installedFile, { "tedy@tedy-kit": [{ scope: "user", version: "1.2.3", installPath: oldCache }] });

  const calls = [];
  const code = release("v1.3.0", {
    repo,
    live,
    state,
    gemini: join(root, "no-gemini"),
    installedPluginsFile: installedFile,
    smoke: () => {},
    claudeCli: (args) => {
      calls.push(args);
      if (args[0] === "plugin" && args[1] === "update") {
        writeInstalled(installedFile, { "tedy@tedy-kit": [{ scope: "user", version: "1.3.0", installPath: nextCache }] });
      }
      return "";
    },
  });
  assert.equal(code, 0);
  assert.deepEqual(calls, [
    ["plugin", "marketplace", "update", "tedy-kit"],
    ["plugin", "update", "tedy@tedy-kit", "--scope", "user"],
  ]);

  const rollbackCalls = [];
  assert.doesNotThrow(() => {
    rollback("v1.2.3", {
      repo,
      live,
      state,
      gemini: join(root, "no-gemini"),
      installedPluginsFile: installedFile,
      fetch: false,
      claudeCli: (args) => {
        rollbackCalls.push(args);
        return "";
      },
    });
  });
  assert.deepEqual(rollbackCalls, [
    ["plugin", "marketplace", "update", "tedy-kit"],
    ["plugin", "update", "tedy@tedy-kit", "--scope", "user"],
  ]);

  const { repo: repo2, live: live2, state: state2 } = makePublishedRepo("1.2.3");
  const installed2 = join(tempDir("tedy-claude-cache-enoent-"), "installed_plugins.json");
  writeInstalled(installed2, { "tedy@tedy-kit": [{ scope: "user", version: "1.2.3", installPath: oldCache }] });
  const enoentCode = release("v1.3.0", {
    repo: repo2,
    live: live2,
    state: state2,
    gemini: join(root, "no-gemini"),
    installedPluginsFile: installed2,
    smoke: () => {},
    claudeCli: () => {
      const err = new Error("spawnSync claude ENOENT");
      err.code = "ENOENT";
      throw err;
    },
  });
  assert.equal(enoentCode, 0);
});

test("tedy sync --check, studio cockpit, and profile.mjs doctor prefer TEDY_RELEASE_DIR/known_marketplaces over the repo checkout version", async () => {
  const root = tempDir("tedy-claude-cache-cli-");
  const gemini = join(root, "gemini");
  const t3 = join(root, "t3");
  const state = join(root, "state");
  const profile = join(root, "profile");
  const releaseRoot = join(root, "release");
  const knownFile = join(root, "known_marketplaces.json");
  const installedFile = join(root, "installed_plugins.json");
  const settingsFile = join(root, "settings.json");
  const claudeMd = join(root, "CLAUDE.md");
  const oldCache = join(root, "cache", "0.22.2");
  const freshCache = join(root, "cache", "9.9.9");

  mkdirSync(gemini, { recursive: true });
  mkdirSync(t3, { recursive: true });
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "rules.md"), "# rules\n");
  writePluginTree(join(releaseRoot, "plugin"), "9.9.9");
  writePluginTree(oldCache, "0.22.2", ["dev", "pm"]);
  writePluginTree(freshCache, "9.9.9");
  writeFileSync(knownFile, `${JSON.stringify({ "tedy-kit": { source: { source: "directory", path: releaseRoot }, installLocation: releaseRoot } }, null, 2)}\n`);
  writeFileSync(settingsFile, `${JSON.stringify({ permissions: { deny: [] } }, null, 2)}\n`);
  writeFileSync(claudeMd, `@${join(profile, "rules.md")}\n`);
  saveTargetHashes(state, { gemini, t3Providers: t3 });

  const env = {
    ...process.env,
    TEDY_GEMINI_DIR: gemini,
    TEDY_T3_PROVIDERS_DIR: t3,
    TEDY_STATE_DIR: state,
    TEDY_PROFILE_DIR: profile,
    TEDY_RELEASE_DIR: releaseRoot,
    TEDY_KNOWN_MARKETPLACES: knownFile,
    TEDY_SHARED_CORE: join(root, "no-shared-core.md"),
    TEDY_INSTALLED_PLUGINS: installedFile,
    TEDY_CLAUDE_SETTINGS: settingsFile,
    TEDY_CLAUDE_MD: claudeMd,
    TEDY_CLAUDE_VERSION: "2.1.341",
  };

  const absentDoctor = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], { cwd: REPO_ROOT, encoding: "utf8", env: { ...env, TEDY_GEMINI_DIR: join(root, "no-gemini") } });
  assert.match(absentDoctor.stdout, /^ok claude-plugin-cache: /m, absentDoctor.stdout);

  writeInstalled(installedFile, { "tedy@tedy-kit": [{ scope: "user", version: "0.22.2", installPath: oldCache }] });
  const staleSync = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { encoding: "utf8", env });
  assert.equal(staleSync.status, 1, staleSync.stdout + staleSync.stderr);
  const staleJson = JSON.parse(staleSync.stdout);
  assert.equal(staleJson.ok, false);
  assert.ok(staleJson.drifted.some((d) => /claude-plugin-cache.*0\.22\.2.*9\.9\.9/.test(d)), JSON.stringify(staleJson));

  const staleDoctor = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], { cwd: REPO_ROOT, encoding: "utf8", env: { ...env, TEDY_GEMINI_DIR: join(root, "no-gemini") } });
  assert.equal(staleDoctor.status, 1, staleDoctor.stdout);
  assert.match(staleDoctor.stdout, /^fail claude-plugin-cache: .*0\.22\.2.*9\.9\.9.*claude plugin marketplace update tedy-kit && claude plugin update tedy@tedy-kit --scope user/m, staleDoctor.stdout);

  const cockpitOut = join(root, "cockpit.html");
  await generateCockpit({ outFile: cockpitOut, repo: REPO_ROOT, env, includeTranscripts: false });
  const cockpitHtml = readFileSync(cockpitOut, "utf8");
  assert.match(cockpitHtml, /claude-plugin-cache/);

  writeInstalled(installedFile, { "tedy@tedy-kit": [{ scope: "user", version: "9.9.9", installPath: freshCache }] });
  const freshSync = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { encoding: "utf8", env });
  assert.equal(freshSync.status, 0, freshSync.stdout + freshSync.stderr);
  const freshJson = JSON.parse(freshSync.stdout);
  assert.equal(freshJson.ok, true);
  assert.deepEqual(freshJson.drifted, []);

  const freshDoctor = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], { cwd: REPO_ROOT, encoding: "utf8", env: { ...env, TEDY_GEMINI_DIR: join(root, "no-gemini") } });
  assert.match(freshDoctor.stdout, /^ok claude-plugin-cache: tedy@tedy-kit at 9\.9\.9/m, freshDoctor.stdout);
});

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stateDir } from "./state-dir.mjs";
import { buildAntigravityPlugin, precheckAntigravityTarget, syncAntigravity } from "./antigravity-build.mjs";
import { activeCodexDirs, syncCodex } from "./codex-build.mjs";
import { runArchiveExportSmoke } from "./distribution-acceptance.mjs";
import { checkClaudePluginCache, precheckAllHostTargets, saveTargetHashes, syncClaudePluginCache } from "./host-sync.mjs";
import { geminiDir, releaseDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { previousTag, releaseNotes, semverWarning, versionOf } from "./release-notes.mjs";
import { profileDir } from "./profile-config.mjs";
import { loadDenylist, scanText, scanTree } from "./public-scan.mjs";
import { parsePublicScanKnownFile, publicScanKnownRatchetErrors } from "./kit-governance-checks.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const NETWORK_GIT_ENV_KEYS = ["GIT_SSH", "GIT_SSH_COMMAND", "GIT_ASKPASS", "GIT_PROXY_COMMAND"];
const networkGitEnv = (env = process.env) => {
  const extra = {};
  for (const key of NETWORK_GIT_ENV_KEYS) {
    if (env?.[key] !== undefined) extra[key] = env[key];
  }
  return scrubGitEnv(env, extra);
};
const git = (dir, ...args) => execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"], env: scrubGitEnv(process.env) }).trim();
const gitNet = (dir, ...args) => execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: networkGitEnv(process.env) }).trim();

function tryGitNet(dir, ...args) {
  try {
    return gitNet(dir, ...args);
  } catch {
    return null;
  }
}

function tryGit(dir, ...args) {
  try {
    return git(dir, ...args);
  } catch {
    return null;
  }
}

function tagCommit(repo, tag) {
  try {
    return git(repo, "rev-parse", `${tag}^{commit}`);
  } catch {
    return null;
  }
}

const PLUGIN_JSON = "plugin/.claude-plugin/plugin.json";
const pluginVersion = (repo) => JSON.parse(readFileSync(join(repo, PLUGIN_JSON), "utf8")).version;

function above(a, b) {
  const [x, y] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export function bumpVersion(repo, tag) {
  const version = tag.slice(1);
  const pluginFile = join(repo, PLUGIN_JSON);
  writeFileSync(pluginFile, readFileSync(pluginFile, "utf8").replace(/"version":\s*"[^"]+"/, `"version": "${version}"`));
  const readme = join(repo, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace(/#v\d+\.\d+\.\d+/g, `#${tag}`));
  git(repo, "add", PLUGIN_JSON, "README.md");
  git(repo, "commit", "-q", "-m", `build: release ${version}`);
}

function fetchSingleTag(dir, tag) {
  try {
    gitNet(dir, "fetch", "--quiet", "--no-tags", "origin", `refs/tags/${tag}:refs/tags/${tag}`);
  } catch {
    if (!tagCommit(dir, tag)) {
      gitNet(dir, "fetch", "--quiet", "--no-tags", "origin", `+refs/tags/${tag}:refs/tags/${tag}`);
    }
  }
}

export function rollback(tag, { repo = REPO, live = releaseDir(), state = stateDir(), gemini = geminiDir(), t3Providers = t3ProvidersDir(), profile = profileDir(), agySourceDir, installedPluginsFile, claudeCli, env = process.env, fetch = true } = {}) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) throw new Error(`${tag || "no tag"} is not a vX.Y.Z tag`);
  if (fetch) fetchSingleTag(live, tag);
  if (!tagCommit(live, tag) && !tagCommit(repo, tag)) throw new Error(`no tag ${tag} in ${live}`);
  git(live, "checkout", "--quiet", "--detach", tag);
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "release-tag"), `${tag}\n`);
  const src = agySourceDir ?? join(live, "plugin");
  const codexRoots = activeCodexDirs(env);
  if (existsSync(join(src, "skills")) && (existsSync(gemini) || codexRoots.length)) {
    const pre = precheckAllHostTargets({
      sourceDir: src,
      gemini: existsSync(gemini) ? gemini : undefined,
      codex: codexRoots,
      env,
      installedPluginsFile,
      expectedPluginDir: src,
      extraChecks: existsSync(gemini) ? [() => precheckAntigravityTarget({ sourceDir: src, gemini, profile, env })] : [],
    });
    if (!pre.ok) throw new Error(`release host precheck failed: ${pre.errors.join("; ")}`);
  }
  if (existsSync(gemini) && existsSync(join(src, "skills"))) {
    syncAntigravity({ sourceDir: src, gemini, t3Providers, profile, env });
  }
  const syncedCodex = [];
  if (existsSync(join(src, "skills"))) {
    for (const codexRoot of codexRoots) {
      syncCodex({ sourceDir: src, codex: codexRoot, profile, env });
      syncedCodex.push(codexRoot);
    }
  }
  if (existsSync(gemini) || syncedCodex.length) {
    saveTargetHashes(state, { gemini, t3Providers, ...(syncedCodex.length ? { codex: syncedCodex } : {}) });
  }
  const claudeCheck = checkClaudePluginCache({ env, installedPluginsFile, expectedVersion: tag.slice(1), expectedPluginDir: src });
  if (claudeCheck.status !== "absent" && claudeCheck.status !== "not-installed") {
    const syncRes = syncClaudePluginCache({ env, installedPluginsFile, expectedVersion: tag.slice(1), expectedPluginDir: src, runCli: claudeCli });
    for (const warning of syncRes.warnings) process.stdout.write(`warn claude-plugin-cache: ${warning}\n`);
  }
}

const KNOWN_HITS = "docs/public-scan-known.txt";

function messageProblems(repo, tag, terms) {
  const previous = previousTag(repo, tag);
  const known = new Set(parsePublicScanKnownFile(repo, KNOWN_HITS).entries.map(({ sourcePath, ruleId }) => `${sourcePath} ${ruleId}`));
  const hits = git(repo, "log", "-z", "--format=%H%n%B", previous ? `${previous}..HEAD` : "HEAD")
    .split("\0")
    .flatMap((record) => scanText(`commit:${record.slice(0, 12)}`, record.slice(record.indexOf("\n") + 1), terms))
    .filter(({ rule }) => rule !== "long-hex")
    .map(({ label, rule }) => `${label} ${rule}`);
  return [...new Set(hits)].filter((hit) => !known.has(hit)).map((hit) => `${hit} in the commit message, whose first line also goes into the notes of the tag`);
}

function publicScanProblems(repo, tag, denylist, { allowMissingDenylist = false } = {}) {
  const hasDenylist = existsSync(denylist);
  if (!hasDenylist && !allowMissingDenylist) return [`no public-scan denylist at ${denylist}`];
  const terms = hasDenylist ? loadDenylist(denylist) : [];
  const hits = scanTree(repo, terms);
  return [...publicScanKnownRatchetErrors(repo, hits, { knownRel: KNOWN_HITS, checkDenylistRules: hasDenylist }), ...messageProblems(repo, tag, terms)];
}

export function releaseProblems(repo, tag, release = releaseDir(), { denylist = join(profileDir(), "public-denylist.txt"), fetch = true, allowMissingDenylist = false } = {}) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) return [`${tag ?? "no tag"} is not a vX.Y.Z tag`];
  const problems = [];
  const branch = git(repo, "branch", "--show-current");
  if (branch !== "main") problems.push(`the clone is on ${branch || "a detached HEAD"}, not main`);
  if (git(repo, "status", "--porcelain")) problems.push("the working tree is not clean");
  const version = pluginVersion(repo);
  if (above(`v${version}`, tag)) problems.push(`${tag} is not above plugin.json's ${version}`);
  const head = git(repo, "rev-parse", "HEAD");
  const tagged = tagCommit(repo, tag);
  if (tagged) {
    problems.push(
      tagged === head
        ? `${tag} is already tagged at HEAD; bump to a strictly higher version`
        : `${tag} already points at another commit`,
    );
  }
  const latestTag = (tryGit(repo, "tag", "--list", "v*") ?? "")
    .split("\n")
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .reduce((best, cur) => (!best || above(cur, best) ? cur : best), null);
  if (latestTag && !tagged && !above(tag, latestTag)) {
    problems.push(`${tag} is not strictly above the latest release tag ${latestTag}`);
  }
  if (resolve(release) === resolve(repo)) problems.push("this is the release worktree; release from the development clone");
  else if (existsSync(join(release, ".git")) && tryGit(release, "status", "--porcelain")) problems.push(`the release worktree ${release} has local changes, so it would keep running old code after the push; clean it first`);
  if (tryGit(repo, "remote", "get-url", "origin") !== null) {
    if (fetch && tryGitNet(repo, "fetch", "--quiet", "origin", "main") === null) problems.push("git fetch origin main failed, so whether main fast-forwards origin is unknown");
    const remote = tryGit(repo, "rev-parse", "--verify", "--quiet", "origin/main");
    if (remote && tryGit(repo, "merge-base", "--is-ancestor", remote, "HEAD") === null) problems.push("main does not fast-forward origin/main; pull or rebase first");
  }
  problems.push(...publicScanProblems(repo, tag, denylist, { allowMissingDenylist }));
  return problems;
}

function step(label, action) {
  process.stdout.write(`${label} … `);
  action();
  process.stdout.write("ok\n");
}

function quiet(command, args, cwd) {
  try {
    execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const tail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim().split("\n").slice(-15).join("\n");
    throw new Error(`${command} ${args.join(" ")} failed in ${cwd}:\n${tail}`);
  }
}

function hasCommand(name) {
  try {
    execFileSync(name, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function smokeChecks(dir) {
  step("smoke npm test", () => quiet("npm", ["test"], dir));
  step("smoke git archive + multi-host bundles", () => {
    const res = runArchiveExportSmoke(dir, { ref: "HEAD" });
    if (!res.ok) throw new Error(res.errors.join("; "));
  });
  if (hasCommand("claude")) {
    step("smoke plugin validate", () => quiet("claude", ["plugin", "validate", "plugin"], dir));
  }
  if (hasCommand("agy")) {
    const agyTmp = mkdtempSync(join(tmpdir(), "tedy-release-agy-smoke-"));
    try {
      const bundle = join(agyTmp, "tedy");
      step("smoke agy plugin validate", () => {
        buildAntigravityPlugin(bundle, { sourceDir: join(dir, "plugin") });
        quiet("agy", ["plugin", "validate", "--strict", bundle], dir);
      });
    } finally {
      rmSync(agyTmp, { recursive: true, force: true });
    }
  }
}

export function release(tag, { repo = REPO, live = releaseDir(), state = stateDir(), gemini = geminiDir(), t3Providers = t3ProvidersDir(), profile = profileDir(), agySourceDir, installedPluginsFile, claudeCli, env = process.env, smoke: checks = smokeChecks } = {}) {
  const smoke = mkdtempSync(join(tmpdir(), "tedy-release-smoke-"));
  const notesFile = `${smoke}-notes.txt`;
  const done = [];
  try {
    if (pluginVersion(repo) !== tag.slice(1)) {
      step(`bump to ${tag.slice(1)}`, () => bumpVersion(repo, tag));
      done.push("bumped and committed");
    }
    step("smoke worktree", () => git(repo, "worktree", "add", "--detach", smoke, "HEAD"));
    checks(smoke);
    if (!tagCommit(repo, tag)) {
      const notes = releaseNotes(repo, tag);
      const warning = semverWarning(notes.previous, tag, notes.level);
      if (warning) process.stdout.write(`${warning}\n`);
      writeFileSync(notesFile, notes.text);
      step(`tag ${tag} with notes since ${notes.previous ?? "the first commit"}`, () => git(repo, "tag", "-a", tag, "-F", notesFile));
    }
    done.push("tagged");
    step("push main", () => gitNet(repo, "push", "origin", "main"));
    done.push("pushed main");
    step(`push ${tag}`, () => gitNet(repo, "push", "origin", tag));
    done.push(`pushed ${tag}`);
    step(`live root at ${tag}`, () => {
      if (!existsSync(join(live, ".git"))) {
        mkdirSync(dirname(live), { recursive: true });
        git(repo, "worktree", "add", "--detach", live, tag);
      } else {
        fetchSingleTag(live, tag);
        git(live, "checkout", "--quiet", "--detach", tag);
      }
    });
    done.push("live root moved");
    step("release-tag", () => {
      mkdirSync(state, { recursive: true });
      writeFileSync(join(state, "release-tag"), `${tag}\n`);
    });
    const src = agySourceDir ?? join(live, "plugin");
    const codexRoots = activeCodexDirs(env);
    if (existsSync(join(src, "skills")) && (existsSync(gemini) || codexRoots.length)) {
      step("precheck hosts", () => {
        const pre = precheckAllHostTargets({
          sourceDir: src,
          gemini: existsSync(gemini) ? gemini : undefined,
          codex: codexRoots,
          env,
          installedPluginsFile,
          expectedPluginDir: src,
          extraChecks: existsSync(gemini) ? [() => precheckAntigravityTarget({ sourceDir: src, gemini, profile, env })] : [],
        });
        if (!pre.ok) throw new Error(pre.errors.join("; "));
      });
    }
    if (existsSync(gemini) && existsSync(join(src, "skills"))) {
      step("sync Antigravity", () => {
        syncAntigravity({ sourceDir: src, gemini, t3Providers, profile, env });
      });
      done.push("synced Antigravity");
    }
    const syncedCodex = [];
    if (codexRoots.length && existsSync(join(src, "skills"))) {
      step(`sync Codex (${codexRoots.length} home${codexRoots.length > 1 ? "s" : ""})`, () => {
        for (const codexRoot of codexRoots) {
          syncCodex({ sourceDir: src, codex: codexRoot, profile, env });
          syncedCodex.push(codexRoot);
        }
      });
      done.push("synced Codex");
    }
    if (existsSync(gemini) || syncedCodex.length) {
      saveTargetHashes(state, { gemini, t3Providers, ...(syncedCodex.length ? { codex: syncedCodex } : {}) });
    }
    const claudeCheck = checkClaudePluginCache({ env, installedPluginsFile, expectedVersion: tag.slice(1), expectedPluginDir: src });
    if (claudeCheck.status !== "absent" && claudeCheck.status !== "not-installed") {
      let claudeRes = null;
      step("sync Claude plugin cache", () => {
        claudeRes = syncClaudePluginCache({ env, installedPluginsFile, expectedVersion: tag.slice(1), expectedPluginDir: src, runCli: claudeCli });
        if (!claudeRes.ok) throw new Error(claudeRes.warnings.join("; ") || "Claude plugin cache sync failed");
      });
      for (const warning of claudeRes?.warnings ?? []) process.stdout.write(`warn claude-plugin-cache: ${warning}\n`);
      if (claudeRes && !claudeRes.skipped) done.push("synced Claude plugin cache");
    }
    return 0;
  } catch (error) {
    process.stdout.write(`failed\nrelease: ${error.message}\nrelease: done before the failure: ${done.join(", ") || "nothing"}\n`);
    return 1;
  } finally {
    if (existsSync(join(smoke, ".git"))) git(repo, "worktree", "remove", "--force", smoke);
    rmSync(notesFile, { force: true });
  }
}

export function run() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write("usage: release.mjs [--check] [--no-denylist] [--rollback] <vX.Y.Z>\n");
    return exitAfterOutput(0);
  }
  const knownFlags = new Set(["--check", "--no-denylist", "--rollback"]);
  const flags = args.filter((arg) => arg.startsWith("-"));
  const positionals = args.filter((arg) => !arg.startsWith("-"));
  if (flags.some((f) => !knownFlags.has(f)) || positionals.length > 1) {
    process.stderr.write("usage: release.mjs [--check] [--no-denylist] [--rollback] <vX.Y.Z>\n");
    return exitAfterOutput(2);
  }
  const check = args.includes("--check");
  const allowMissingDenylist = args.includes("--no-denylist");
  const tag = positionals[0];
  if (args.includes("--rollback")) {
    try {
      rollback(tag ?? "");
      process.stdout.write(`release: live root rolled back to ${tag}; run /reload-plugins in each open session\n`);
      return exitAfterOutput(0);
    } catch (error) {
      process.stdout.write(`release: rollback failed: ${error.message}\n`);
      return exitAfterOutput(1);
    }
  }
  const problems = releaseProblems(REPO, tag, releaseDir(), { allowMissingDenylist });
  if (problems.length) {
    process.stdout.write(`release: not ready for ${tag ?? "a tag"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n`);
    return exitAfterOutput(2);
  }
  if (check) {
    const version = pluginVersion(REPO);
    const notes = releaseNotes(REPO, tag);
    const warning = semverWarning(notes.previous, tag, notes.level);
    process.stdout.write(`release: ${tag} is ready: main is clean${version === tag.slice(1) ? " and plugin.json matches" : `; plugin.json and README will be bumped from ${version}`}\n${warning ? `${warning}\n` : ""}\n${notes.text}`);
    return exitAfterOutput(0);
  }
  const code = release(tag);
  if (code === 0) process.stdout.write(`release: ${tag} is live; Claude Code >=2.1.339 hot-loads new installs, while open sessions and Antigravity pick up local updates via /reload-plugins or a fresh session\n`);
  exitAfterOutput(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

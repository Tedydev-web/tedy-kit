import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/profile-guard-gate.mjs";
import { inAnotherHome } from "../lib/tedy-cli.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY = join(REPO, "bin/tedy.mjs");

function machine() {
  const home = tempDir("tedy-machine-");
  const at = { home, profile: join(home, "profile"), gemini: join(home, ".gemini"), providers: join(home, "providers"), codex: join(home, ".codex"), core: join(home, "core.md"), claudeMd: join(home, ".claude", "CLAUDE.md") };
  const env = {
    ...process.env,
    HOME: home,
    T3CODE_HOME: join(home, ".t3"),
    CODEX_HOME: at.codex,
    TEDY_PROFILE_DIR: at.profile,
    TEDY_STATE_DIR: join(home, "state"),
    TEDY_GEMINI_DIR: at.gemini,
    TEDY_T3_PROVIDERS_DIR: at.providers,
    TEDY_CLAUDE_SETTINGS: join(home, ".claude", "settings.json"),
    TEDY_CLAUDE_MD: at.claudeMd,
    TEDY_SHARED_CORE: at.core,
  };
  delete env.TEDY_CODEX_DIR;
  return { ...at, env, run: (...args) => spawnSync(process.execPath, [TEDY, ...args], { cwd: REPO, encoding: "utf8", env }) };
}

const gates = (at) => JSON.parse(readFileSync(join(at.profile, "config.json"), "utf8")).gates ?? {};

test("init on a machine without Antigravity writes nothing for it", () => {
  const at = machine();
  writeFileSync(at.core, "# My shared core\n");
  const made = at.run("init");
  assert.equal(made.status, 0, made.stderr);
  assert.equal(existsSync(at.gemini), false);
  assert.match(made.stdout, /Antigravity: not found here, left alone/);
  assert.equal(at.run("sync", "--check").status, 0);
  assert.equal(at.run("sync").status, 0);
  assert.equal(existsSync(at.gemini), false, "sync does not bring it either");

  const emptyFolder = machine();
  mkdirSync(emptyFolder.providers);
  writeFileSync(join(emptyFolder.providers, ".DS_Store"), "");
  assert.match(emptyFolder.run("init").stdout, /Antigravity: not found here, left alone/);
  assert.equal(existsSync(emptyFolder.gemini), false, "a provider folder without a provider is no installation");
});

test("what only Antigravity limits stops no machine without it, and what cannot be read stops init before it writes", () => {
  const at = machine();
  writeFileSync(at.core, "a".repeat(30_000));
  for (const verb of ["init", "sync"]) assert.equal(at.run(verb).status, 0, verb);
  mkdirSync(at.gemini);
  for (const verb of ["init", "sync"]) assert.match(at.run(verb).stderr, new RegExp(`^tedy ${verb} precheck failed: .*over Antigravity's \\d+-byte rule cap`), verb);

  for (const file of ["core", "claudeMd"]) {
    const odd = machine();
    for (const folder of [odd.codex, odd[file]]) mkdirSync(folder, { recursive: true });
    const held = odd.run("init");
    assert.equal(held.status, 1, file);
    assert.match(held.stderr, new RegExp(`^tedy init precheck failed: cannot (?:read|change) ${odd[file]}: EISDIR`, "m"), file);
    assert.equal(odd.run("init", "--dry-run").stderr, held.stderr, `${file}: a dry run says the same`);
    assert.equal(existsSync(odd.profile), false, `${file}: nothing is written`);
    mkdirSync(odd.gemini);
    const named = odd.run("init").stderr.split("\n").filter((line) => line.includes(odd[file]));
    assert.equal(named.length, 1, `${file}: told once, also where Antigravity's own check reads it`);
  }
});

test("the check asks for a sync when Antigravity is installed after init", () => {
  const at = machine();
  const made = at.run("init");
  assert.equal(made.status, 0, made.stderr);
  assert.doesNotMatch(made.stdout, /Set up in/);
  mkdirSync(at.gemini);
  const late = at.run("sync", "--check", "--json");
  assert.equal(late.status, 1, late.stdout);
  assert.deepEqual(JSON.parse(late.stdout).drifted, ["source-drift:antigravity plugin bundle missing (run tedy sync)"]);
  assert.match(at.run("sync", "--check").stdout, /^tedy sync --check: drift detected \(1 issue\(s\), 0 unlinked provider\(s\)\)\n  source-drift:antigravity plugin bundle missing \(run tedy sync\)\n$/);
  assert.equal(at.run("sync").status, 0);
  assert.equal(at.run("sync", "--check").status, 0);
  for (const name of ["a", "b", "c", "d", "e", "f", "g"]) writeFileSync(join(at.gemini, "config", "plugins", "tedy", `${name}.txt`), "x\n");
  assert.match(at.run("sync", "--check").stdout, /\(\d+ issue\(s\), .*\n(?:  \S.*\n){5}  and \d+ more, see --json\n$/);
});

test("init sets Antigravity up when its folder or its T3 Code provider is there", () => {
  for (const make of [(at) => mkdirSync(at.gemini), (at) => mkdirSync(join(at.providers, "one", "config"), { recursive: true })]) {
    const at = machine();
    make(at);
    const made = at.run("init");
    assert.equal(made.status, 0, made.stderr);
    assert.equal(existsSync(join(at.gemini, "config", "plugins", "tedy")), true);
  }
});

test("init leaves the two team rules off, says so, and switches on the ones it is given", () => {
  const plain = machine();
  const made = plain.run("init");
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual([Boolean(gates(plain).noComments), Boolean(gates(plain).draftPrOnly)], [false, false]);
  assert.match(made.stdout, /^Team rules off: noComments, draftPrOnly \(gates\.<name> in .*config\.json turns one on\)$/m);
  assert.match(plain.run("init", "noComments", "noComments").stdout, /^The config\.json that was there is kept, so noComments did not change/m);
  assert.equal(Boolean(gates(plain).noComments), false);

  const chosen = machine();
  assert.equal(chosen.run("init", "draftPrOnly").status, 0);
  assert.deepEqual([Boolean(gates(chosen).noComments), Boolean(gates(chosen).draftPrOnly)], [false, true]);

  const wrong = machine();
  const refused = wrong.run("init", "noComment");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /noComment\b.*noComments.*draftPrOnly/s);
  assert.equal(existsSync(wrong.profile), false, "a wrong word writes nothing");
});

test("init, sync and uninstall name every host folder they change, and a dry run changes nothing", () => {
  const bare = machine();
  assert.match(bare.run("init", "--dry-run").stdout, /^tedy init \(dry-run\): profile=.*\nNo other host found here\n$/);
  const at = machine();
  const provider = join(at.providers, "one");
  const folders = [at.gemini, provider, at.codex];
  for (const folder of folders) mkdirSync(folder, { recursive: true });
  assert.ok(at.run("init", "--dry-run").stdout.endsWith(`\nWould set up: ${folders.join(", ")}\n`));
  assert.deepEqual(JSON.parse(at.run("init", "--dry-run", "--json").stdout).folders, folders);
  assert.deepEqual([readdirSync(at.home).sort(), readdirSync(provider)], [[".codex", ".gemini", "providers"], []]);
  for (const verb of ["init", "sync"]) assert.ok(at.run(verb).stdout.includes(`\nSet up in: ${folders.join(", ")}\n`), verb);
  const places = [join(at.gemini, "config", "plugins", "tedy"), join(at.codex, "plugins", "tedy"), join(at.codex, "skills", "tedy-dev"), join(at.codex, "AGENTS.md")];
  for (const [args, stays] of [[["uninstall", "--dry-run"], true], [["uninstall"], false]]) {
    const gone = at.run(...args);
    assert.equal(gone.status, 0, gone.stderr);
    assert.match(gone.stdout, /profile preserved, and so is your own text in GEMINI\.md, AGENTS\.md and hooks\.json$/m);
    for (const place of places) {
      assert.match(gone.stdout, new RegExp(`^  ${place}$`, "m"));
      assert.equal(existsSync(place), stays, `${args.join(" ")}: ${place}`);
    }
  }
});

function accountWithTheKit() {
  const home = realpathSync(tempDir("tedy-account-"));
  const at = (path) => join(home, path);
  for (const folder of [".gemini", ".codex", ".codex-two", ".t3/userdata/providers/antigravity/one"]) mkdirSync(at(folder), { recursive: true });
  writeFileSync(at(".t3/userdata/settings.json"), JSON.stringify({ providerInstances: { two: { driver: "codex", config: { homePath: at(".codex-two") } } } }));
  const asAccount = `import os from "node:os"; import { syncBuiltinESMExports } from "node:module"; os.userInfo = () => ({ homedir: ${JSON.stringify(home)} }); syncBuiltinESMExports();`;
  const run = (env, ...args) =>
    spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(asAccount)}`, TEDY, ...args], { cwd: REPO, encoding: "utf8", env: { PATH: "/usr/bin:/bin", TMPDIR: at("tmp"), ...env } });
  const made = run({ HOME: home }, "init");
  assert.equal(made.status, 0, made.stderr);
  const files = () => readdirSync(home, { recursive: true }).sort().map((name) => { const { mtimeMs, size } = statSync(at(name)); return `${name} ${mtimeMs} ${size}`; });
  return { home, at, run, files };
}

test("a trial with a made-up HOME is refused when it would change the account's own folders, and only then", () => {
  const account = accountWithTheKit();
  const before = account.files();
  const [codex, two, gemini, provider, state, profile, settings, claudeMd] = [".codex", ".codex-two", ".gemini", ".t3/userdata/providers/antigravity/one", ".local/state/tedy", ".config/tedy", ".claude/settings.json", ".claude/CLAUDE.md"].map(account.at);
  const leads = [
    [{ T3CODE_HOME: account.at(".t3") }, [provider, two], [provider, two], [provider, two], [provider]],
    [{ TEDY_T3_PROVIDERS_DIR: dirname(provider) }, [provider], [provider], [provider], [provider]],
    [{ TEDY_GEMINI_DIR: gemini }, [gemini], [gemini], [gemini], [gemini]],
    [{ CODEX_HOME: codex }, [codex], [codex], [codex], null],
    [{ TEDY_CODEX_DIR: codex }, [codex], [codex], [codex], null],
    [{ XDG_STATE_HOME: account.at(".local/state") }, [state], [state], [state], [state]],
    [{ XDG_CONFIG_HOME: account.at(".config") }, [profile], null, null, null],
    [{ TEDY_CLAUDE_SETTINGS: settings }, [settings], null, null, null],
    [{ TEDY_CLAUDE_MD: claudeMd }, [claudeMd], null, null, null],
    [{ CLAUDE_CONFIG_DIR: account.at(".claude") }, null, null, null, null],
  ];
  for (const [variable, ...expected] of leads) {
    const commands = [["init"], ["sync"], ["uninstall"], ["clean-host", "--apply"]];
    for (const [index, args] of commands.entries()) {
      const home = tempDir("tedy-trial-");
      const result = account.run({ HOME: home, ...variable }, ...args);
      const what = `${Object.keys(variable)} ${args[0]}: ${result.stdout}${result.stderr}`;
      if (expected[index]) {
        assert.equal(result.status, 2, what);
        assert.ok(result.stderr.startsWith(`tedy ${args[0]}: HOME is "${home}", but this would change ${expected[index].join(", ")} in the home of this account. `), what);
        assert.deepEqual(readdirSync(home), [], what);
      } else assert.equal(result.status, 0, what);
    }
  }
  const linked = tempDir("tedy-trial-");
  symlinkSync(codex, join(linked, ".codex"));
  assert.ok(account.run({ HOME: linked }, "sync").stderr.includes(`this would change ${join(linked, ".codex")} (${codex}) in the home of this account. `), "a link in the trial is named with the place it leads to");
  const held = account.run({ HOME: tempDir("tedy-trial-"), CODEX_HOME: codex }, "uninstall", "--dry-run", "--json");
  assert.deepEqual([held.status, JSON.parse(held.stdout).ok], [2, false], "a dry run says what the real one would");
  assert.deepEqual(account.files(), before);
});

test("a trial that has a folder of its own for everything runs, whatever the shell around it says", () => {
  const account = accountWithTheKit();
  const before = account.files();
  const trial = machine();
  const around = { T3CODE_HOME: account.at(".t3"), CODEX_HOME: account.at(".codex"), CLAUDE_CONFIG_DIR: account.at(".claude"), XDG_CONFIG_HOME: account.at(".config"), XDG_STATE_HOME: account.at(".local/state") };
  for (const args of [["init"], ["sync"], ["uninstall"], ["clean-host", "--apply"]]) {
    const done = account.run({ ...trial.env, ...around, TEDY_CODEX_DIR: trial.codex }, ...args);
    assert.equal(done.status, 0, `${args[0]}: ${done.stderr}`);
  }
  assert.deepEqual(account.files(), before);
});

test("a trial whose temporary folder lies inside the account's home runs, and still leaves the account alone", () => {
  const account = accountWithTheKit();
  const before = account.files();
  const [home, codex] = ["home", "codex"].map((name) => join(account.at("tmp"), name));
  for (const folder of [home, codex]) mkdirSync(folder, { recursive: true });
  const made = account.run({ HOME: home, CODEX_HOME: codex }, "init");
  assert.equal(made.status, 0, made.stderr);
  assert.ok(existsSync(join(codex, "plugins", "tedy")));
  assert.equal(account.run({ HOME: home, CODEX_HOME: account.at(".codex") }, "uninstall").status, 2);
  assert.deepEqual(account.files().filter((line) => !line.startsWith("tmp")), before);
});

test("a plugin cache of the account that the command would update holds a trial back", () => {
  const account = accountWithTheKit();
  const plugins = account.at(".claude/plugins");
  mkdirSync(plugins, { recursive: true });
  writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "tedy@tedy-kit": [{ scope: "user", version: "0.0.1", installPath: join(plugins, "gone") }] } }));
  const trial = { HOME: tempDir("tedy-trial-"), CLAUDE_CONFIG_DIR: account.at(".claude") };
  const ownList = { ...trial, TEDY_INSTALLED_PLUGINS: join(trial.HOME, "installed_plugins.json") };
  copyFileSync(join(plugins, "installed_plugins.json"), ownList.TEDY_INSTALLED_PLUGINS);
  for (const env of [trial, ownList]) for (const verb of ["init", "sync"]) assert.ok(account.run(env, verb).stderr.includes(`this would change ${plugins} in`), verb);
  assert.equal(account.run(trial, "uninstall").status, 0);
});

test("two homes are told apart by where they are, not by how they are written", () => {
  const account = tempDir("tedy-account-");
  const link = join(tempDir("tedy-link-"), "me");
  const inner = join(account, "trial");
  symlinkSync(account, link);
  mkdirSync(join(inner, ".codex"), { recursive: true });
  const found = (home, ...paths) => inAnotherHome(paths, { HOME: home }, account, join(account, "tmp"));
  const outside = join(account, ".t3");
  assert.deepEqual(found(account, outside), []);
  assert.deepEqual(found(`${account}/`, outside), []);
  assert.deepEqual(found(link, outside, join(link, "new", "folder")), [], "a link to the account's home is that home");
  assert.deepEqual(found(inner, outside, join(inner, ".codex"), join(inner, "new"), outside), [outside]);
  assert.deepEqual(found(inner, join(link, "new", "folder")), [join(link, "new", "folder")], "also a folder that is not there yet");
  assert.deepEqual(found(inner, "/elsewhere/.t3", `${account}-two`, join(account, "tmp", "new")), []);
  for (const around of [account, dirname(account)]) assert.deepEqual(inAnotherHome([outside], { HOME: inner }, account, around), [outside], "a temporary folder that holds the whole home is no trial");
});

test("the question before a setup command names both hosts it changes besides Claude Code", () => {
  for (const verb of ["init", "sync", "uninstall"]) assert.match(evaluate({ tool_name: "Bash", tool_input: { command: `node bin/tedy.mjs ${verb}` }, cwd: REPO }), /Antigravity.*Codex/s, verb);
});

const importsOf = (at) => JSON.parse(at.run("uninstall", "--json").stdout).stillImported;

test("uninstall names the lines init set that still load, and leaves CLAUDE.md to the user", () => {
  const at = machine();
  assert.equal(at.run("init").status, 0);
  const before = readFileSync(at.claudeMd, "utf8");
  const set = before.split("\n").filter((line) => line.startsWith("@"));
  assert.equal(set.length, 2);
  const gone = at.run("uninstall");
  assert.equal(gone.status, 0, gone.stderr);
  assert.equal(readFileSync(at.claudeMd, "utf8"), before);
  assert.match(gone.stdout, /^Still loaded in every session through .*CLAUDE\.md; delete the lines you no longer want:$/m);
  for (const line of set) assert.ok(gone.stdout.includes(`\n  ${line}\n`), line);
  assert.deepEqual(importsOf(at), set);

  writeFileSync(at.claudeMd, "# My own notes\n");
  assert.doesNotMatch(at.run("uninstall").stdout, /Still loaded/);
});

test("uninstall leaves other imports out: a project's rules, another core, a file that is gone", () => {
  const at = machine();
  writeFileSync(at.core, "# My shared core\n");
  assert.equal(at.run("init").status, 0);
  const own = readFileSync(at.claudeMd, "utf8").trimEnd().split("\n");
  assert.deepEqual(own, [`@${at.core}`, `@${join(at.profile, "rules.md")}`]);
  const beside = dirname(at.claudeMd);
  mkdirSync(join(beside, "docs"));
  for (const file of ["docs/rules.md", "team-shared-core.md"]) writeFileSync(join(beside, file), "# Not from the kit\n");
  const others = ["@docs/rules.md", `@${join(beside, "docs/rules.md")}`, "@~/.claude/team-shared-core.md", "@/gone/plugin/shared/agent-core.md", "See @docs/rules.md", "write to me@../profile/rules.md"];
  const written = ["@../profile/rules.md", "My rules are in @../profile/rules.md for every project"];
  writeFileSync(at.claudeMd, `${[...others, ...own, ...written].join("\n")}\n`);
  assert.deepEqual(importsOf(at), [...own, ...written]);
});

test("uninstall finishes without a CLAUDE.md, and says so when it cannot read the one there is", () => {
  const none = machine();
  const gone = none.run("uninstall");
  assert.equal(gone.status, 0, gone.stderr);
  assert.doesNotMatch(gone.stdout, /CLAUDE\.md/);

  const odd = machine();
  mkdirSync(odd.claudeMd, { recursive: true });
  const unread = odd.run("uninstall");
  assert.equal(unread.status, 0, unread.stderr);
  assert.match(unread.stdout, /^Could not read .*CLAUDE\.md \(EISDIR.*\); any line there that imports the kit's rules still loads$/m);
  assert.match(JSON.parse(odd.run("uninstall", "--json").stdout).claudeMdUnread, /EISDIR/);
});

import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { rewriteMarkdownBodyForCodex, syncCodex } from "../lib/codex-build.mjs";
import { collectEffectiveConfig, formatEffectiveConfigText } from "../lib/config-explain.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const TEDY = join(PLUGIN, "scripts", "tedy.mjs");
const PROFILE = join(PLUGIN, "scripts", "profile.mjs");
const EVENTS = ["SessionStart", "PreToolUse", "PostToolUse", "PreCompact", "Stop"];
const FOREIGN = { matcher: "Bash", hooks: [{ type: "command", command: "node /srv/mine/tedy.mjs check" }] };

const oldHook = (codex, event) => ({ hooks: [{ type: "command", command: `node ${JSON.stringify(join(codex, "plugins", "tedy", "scripts", "tedy.mjs"))} codex-hook ${event}`, timeout: 15 }] });
const asWrittenByV091 = (codex, more = {}) => ({ description: "Codex lifecycle hooks (includes tedy-kit managed entries)", hooks: Object.fromEntries(EVENTS.map((event) => [event, [...(more[event] ?? []), oldHook(codex, event)]])) });

function codexHome(hooks) {
  const root = tempDir("tedy-codex-skills-");
  const codex = join(root, "codex");
  const profile = join(root, "profile");
  for (const dir of [codex, profile]) mkdirSync(dir, { recursive: true });
  const hooksFile = join(codex, "hooks.json");
  if (hooks) writeFileSync(hooksFile, JSON.stringify(hooks(codex)));
  return { root, codex, profile, hooksFile, sync: () => syncCodex({ sourceDir: PLUGIN, codex, profile, env: { HOME: root } }) };
}

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

test("a sync takes the kit's five hooks out of Codex and leaves the user's own hook as it was", () => {
  const home = codexHome((codex) => ({ ...asWrittenByV091(codex, { PreToolUse: [FOREIGN] }), $schema: "x" }));
  home.sync();
  assert.deepEqual(read(home.hooksFile), { $schema: "x", hooks: { PreToolUse: [FOREIGN] } });
  home.sync();
  assert.deepEqual(read(home.hooksFile), { $schema: "x", hooks: { PreToolUse: [FOREIGN] } });
});

test("a hooks file that held only the kit's hooks goes, one the user described stays, and none is made", () => {
  const only = codexHome((codex) => asWrittenByV091(codex));
  only.sync();
  assert.equal(existsSync(only.hooksFile), false);
  const described = codexHome((codex) => ({ ...asWrittenByV091(codex), description: "my hooks" }));
  described.sync();
  assert.deepEqual(read(described.hooksFile), { description: "my hooks", hooks: {} });
  const none = codexHome();
  none.sync();
  assert.equal(existsSync(none.hooksFile), false);
});

test("a hooks file without a hook of the kit is not rewritten", () => {
  const home = codexHome(() => ({ hooks: { Stop: [FOREIGN] } }));
  const before = readFileSync(home.hooksFile, "utf8");
  home.sync();
  assert.equal(readFileSync(home.hooksFile, "utf8"), before);
});

test("an uninstall takes out hooks that an older version left, and a dry run only names the file", () => {
  const home = codexHome((codex) => asWrittenByV091(codex, { Stop: [FOREIGN] }));
  const before = readFileSync(home.hooksFile, "utf8");
  const uninstall = (...args) => spawnSync(process.execPath, [TEDY, "uninstall", ...args], { encoding: "utf8", cwd: home.root, env: doctorEnv(home, { TEDY_T3_SETTINGS: join(home.root, "none.json") }) }).stdout;
  const named = new RegExp(`^  ${home.hooksFile}$`, "m");
  assert.match(uninstall("--dry-run"), named);
  assert.equal(readFileSync(home.hooksFile, "utf8"), before);
  assert.match(uninstall(), named);
  assert.deepEqual(read(home.hooksFile).hooks, { Stop: [FOREIGN] });
});

test("taking the hooks out keeps the user's link, the file's mode and every part that is not the kit's", () => {
  const notes = [{ matcher: "later", hooks: [] }];
  const shared = (codex) => [{ ...FOREIGN, hooks: [...FOREIGN.hooks, ...oldHook(codex, "PreToolUse").hooks] }, null];
  const home = codexHome((codex) => ({ hooks: { ...asWrittenByV091(codex, { Stop: notes, PreToolUse: shared(codex) }).hooks, Later: [], Odd: "text" } }));
  const real = join(home.root, "dotfiles-hooks.json");
  renameSync(home.hooksFile, real);
  chmodSync(real, 0o600);
  symlinkSync(real, home.hooksFile);
  home.sync();
  assert.equal(lstatSync(home.hooksFile).isSymbolicLink(), true);
  assert.equal(statSync(real).mode & 0o777, 0o600);
  assert.deepEqual(read(real), { hooks: { PreToolUse: [FOREIGN, null], Stop: notes, Later: [], Odd: "text" } });
});

test("a hooks file is replaced as a whole and never cut while it is written, also when it is read only", () => {
  const home = codexHome((codex) => asWrittenByV091(codex, { Stop: [FOREIGN] }));
  const text = readFileSync(home.hooksFile, "utf8");
  chmodSync(home.hooksFile, 0o444);
  const old = openSync(home.hooksFile, "r");
  home.sync();
  assert.equal(readFileSync(old, "utf8"), text);
  closeSync(old);
  assert.deepEqual(read(home.hooksFile), { hooks: { Stop: [FOREIGN] } });
  assert.equal(statSync(home.hooksFile).mode & 0o777, 0o444);
  assert.deepEqual(readdirSync(home.codex).filter((name) => name.startsWith("hooks.json")), ["hooks.json"]);
});

test("a hooks file behind a link that held only the kit's hooks is emptied, and the link stays", () => {
  const home = codexHome((codex) => asWrittenByV091(codex));
  const real = join(home.root, "dotfiles-hooks.json");
  renameSync(home.hooksFile, real);
  symlinkSync(real, home.hooksFile);
  home.sync();
  assert.equal(lstatSync(home.hooksFile).isSymbolicLink(), true);
  assert.deepEqual(read(real), { hooks: {} });
});

test("a sync takes the hooks out before it puts the new bundle in place", () => {
  const home = codexHome((codex) => asWrittenByV091(codex));
  writeFileSync(join(home.codex, "plugins"), "");
  assert.throws(() => home.sync());
  assert.equal(existsSync(home.hooksFile), false);
});

test("a sync that stops half way leaves no hook that calls a command which is gone", () => {
  const home = codexHome((codex) => asWrittenByV091(codex));
  writeFileSync(join(home.profile, "rules.md"), "- a rule\n");
  mkdirSync(join(home.codex, "tedy-rules.codex.md"));
  assert.throws(() => home.sync());
  assert.equal(existsSync(home.hooksFile), false);
});

test("a second sync does not change the user's text below the block", () => {
  const home = codexHome();
  const { agentsMd } = home.sync();
  writeFileSync(agentsMd, `${readFileSync(agentsMd, "utf8")}\nmy own line\n`);
  home.sync();
  const once = readFileSync(agentsMd, "utf8");
  home.sync();
  assert.equal(readFileSync(agentsMd, "utf8"), once);
  assert.match(once, /my own line\n$/);
});

test("the built bundle holds no hook, and its pages do not send anybody to approve one", () => {
  const home = codexHome();
  const { pluginDir } = home.sync();
  assert.deepEqual(["lib", "scripts"].flatMap((dir) => readdirSync(join(pluginDir, dir)).filter((name) => name.startsWith("codex-hook"))), []);
  const page = rewriteMarkdownBodyForCodex("Tell the user to run /reload-plugins in this session.", "/x");
  assert.doesNotMatch(page, /\/hooks|trust/);
});

test("the managed block says when to open each skill and that no gate runs in Codex", () => {
  const home = codexHome();
  const { agentsMd, skillsLinked } = home.sync();
  const text = readFileSync(agentsMd, "utf8");
  for (const skill of skillsLinked) {
    const line = text.split("\n").find((row) => row.includes(`\`$${skill}\`:`));
    assert.ok(line, `${skill} has no line`);
    const words = line.split("`:")[1].trim().split(/\s+/).length;
    assert.ok(words >= 4 && words <= 20, `${skill}: ${words} words`);
  }
  assert.match(text, /No hook and no gate of the kit runs in Codex/);
  assert.match(text, /somebody else's pull request/);
  assert.ok(text.includes(join(home.profile, "config.json")));
});

const doctorEnv = (home, more = {}) => ({
  ...process.env,
  HOME: home.root,
  TEDY_PROFILE_DIR: home.profile,
  TEDY_STATE_DIR: join(home.root, "state"),
  TEDY_GEMINI_DIR: join(home.root, "gemini"),
  TEDY_CODEX_DIR: home.codex,
  TEDY_CODEX_VERSION: "0.180.0",
  TEDY_CLAUDE_VERSION: "2.1.360",
  ...more,
});

const doctor = (home, more) => spawnSync(process.execPath, [PROFILE, "doctor"], { encoding: "utf8", cwd: home.root, env: doctorEnv(home, more) }).stdout;

test("doctor says that no gate runs in Codex, and warns while an older version's hooks are left", () => {
  const home = codexHome((codex) => asWrittenByV091(codex));
  const text = readFileSync(home.hooksFile, "utf8");
  const before = doctor(home);
  assert.equal(readFileSync(home.hooksFile, "utf8"), text);
  assert.match(before, /^ok codex-hooks: .*no gate.*Codex/m);
  assert.match(before, new RegExp(`^warn codex-hooks: ${home.hooksFile} still holds 5 hook.*tedy sync`, "m"));
  assert.doesNotMatch(before, /wired|\/hooks(?!\.json)|trust/);
  home.sync();
  const after = doctor(home);
  assert.match(after, /^ok codex-hooks: .*no gate.*Codex/m);
  assert.doesNotMatch(after, /^warn codex-hooks/m);
});

test("sync --check asks for a sync while an older version's hooks are left, and not for missing ones", () => {
  const home = codexHome((codex) => asWrittenByV091(codex));
  const env = doctorEnv(home, { TEDY_T3_SETTINGS: join(home.root, "none.json") });
  const check = () => JSON.parse(spawnSync(process.execPath, [TEDY, "sync", "--check", "--json"], { encoding: "utf8", cwd: home.root, env }).stdout);
  const problems = () => check().drifted.filter((line) => /hooks/.test(line));
  assert.equal(problems().length, 1, JSON.stringify(check()));
  assert.match(problems()[0], /5 hook/);
  home.sync();
  assert.deepEqual(problems(), []);
});

test("a hooks file that holds no JSON object is named by the check, the doctor and an uninstall, and stays as it was", () => {
  for (const content of ["[]", "{broken"]) {
    const home = codexHome(() => ({}));
    writeFileSync(home.hooksFile, content);
    const env = doctorEnv(home, { TEDY_T3_SETTINGS: join(home.root, "none.json") });
    const tedy = (...args) => spawnSync(process.execPath, [TEDY, ...args], { encoding: "utf8", cwd: home.root, env }).stdout;
    assert.match(tedy("sync", "--check"), /hooks\.json/, content);
    assert.match(doctor(home), /^fail codex-hooks: invalid Codex hooks file .*hooks\.json/m, content);
    assert.match(tedy("uninstall"), /Left as it was: invalid Codex hooks file .*hooks\.json/, content);
    assert.equal(readFileSync(home.hooksFile, "utf8"), content);
  }
});

test("doctor says whether the plugin is on in the folder it runs in, and what Claude Code could not load", () => {
  const home = codexHome();
  const kit = (more) => ({ id: "tedy@tedy-kit", ...more });
  const other = { id: "tedy-notes@x", enabled: true };
  const rows = [
    [[other, kit({ scope: "user", enabled: true }), kit({ scope: "local", enabled: false })], /^ok claude-plugin-here: on in /m],
    [[other, kit({ enabled: false })], /^ok claude-plugin-here: off in .*no gate/m],
    [[kit({})], /^ok claude-plugin-here: off in /m],
    [[other], /^ok claude-plugin-here: not installed/m],
    [{ installed: [kit({ enabled: true })] }, /^ok claude-plugin-here: unknown/m],
    [null, /^ok claude-plugin-here: unknown/m],
    [[kit({ enabled: true, errors: ["Hook load failed: JSON Parse error"] })], /^warn claude-plugin-here: .*Hook load failed: JSON Parse error/m],
  ];
  for (const [list, line] of rows) assert.match(doctor(home, { TEDY_CLAUDE_PLUGIN_LIST: JSON.stringify(list) }), line);
  const offWithError = [kit({ enabled: true }), kit({ enabled: false, errors: ["an old error"] })];
  assert.doesNotMatch(doctor(home, { TEDY_CLAUDE_PLUGIN_LIST: JSON.stringify(offWithError) }), /an old error/);
  assert.match(doctor(home, { TEDY_CLAUDE_PLUGIN_LIST: "not json" }), /^ok claude-plugin-here: unknown/m);
  assert.match(doctor(home), /^ok claude-plugin-here: unknown/m);
});

test("doctor asks Claude Code itself, in the folder it runs in", () => {
  const home = codexHome();
  const bin = join(home.root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\n[ "$*" = "plugin list --json" ] && [ "$(pwd -P)" = "${realpathSync(home.root)}" ] && echo '[{"id":"tedy@tedy-kit","enabled":true}]'\n`, { mode: 0o755 });
  assert.match(doctor(home, { PATH: `${bin}:${process.env.PATH}`, TEDY_CLAUDE_VERSION: undefined }), /^ok claude-plugin-here: on in /m);
});

test("doctor still prints its lines when its folder is gone or the gate log cannot be read", () => {
  const home = codexHome();
  mkdirSync(join(home.root, "state", "gate-log.jsonl"), { recursive: true });
  const { stdout } = spawnSync("sh", ["-c", 'mkdir gone && cd gone && rmdir ../gone && exec "$0" "$1" doctor', process.execPath, PROFILE], { encoding: "utf8", cwd: home.root, env: doctorEnv(home, { TEDY_CLAUDE_VERSION: undefined, TEDY_CLAUDE_PLUGIN_LIST: "[]" }) });
  assert.match(stdout, /^ok claude-plugin-here: unknown/m);
  assert.match(stdout, /^last-hook: unknown.*gate-log\.jsonl/m);
});

test("doctor names the latest row each host left in the gate log", () => {
  const home = codexHome();
  const state = join(home.root, "state");
  mkdirSync(state, { recursive: true });
  const row = (at, root) => JSON.stringify({ at, root, hook: "git-gate" });
  writeFileSync(join(state, "gate-log.1.jsonl"), `${row("2026-12-20T10:00:00.000Z", "/srv/providers/antigravity/a1/config/plugins/tedy")}\n${row("2026-12-20T11:00:00.000Z", "/srv/kit/plugin")}\n${row("2026-12-19T10:00:00.000Z", "/srv/one/.gemini/config/plugins/tedy")}\n`);
  writeFileSync(join(state, "gate-log.jsonl"), `${row("2026-12-26T09:46:03.502Z", "/srv/kit-antigravity-search/plugin")}\n${row("2026-12-26T08:00:00.000Z", "/srv/kit/plugin")}\nbroken\n${JSON.stringify({ at: "2026-12-26T12:00:00.000Z", hook: "x" })}\n`);
  assert.match(doctor(home), /^last-hook: Claude Code 2026-12-26 09:46 UTC, Antigravity 2026-12-20 10:00 UTC/m);
  assert.match(doctor(codexHome()), /^last-hook: none.*a hook that lets a call pass writes no row/m);
});

test("config explain names the version that a Codex home holds", () => {
  const home = codexHome();
  const { pluginDir } = home.sync();
  const { version } = read(join(pluginDir, ".codex-plugin", "plugin.json"));
  assert.ok(formatEffectiveConfigText(collectEffectiveConfig({ cwd: home.root, env: doctorEnv(home) })).includes(`codex(${version})`));
});

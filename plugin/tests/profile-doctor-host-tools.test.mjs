import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostTools } from "../lib/host-tools-check.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/profile.mjs", import.meta.url));
const KIT_HOOKS = new URL("../hooks/hooks.json", import.meta.url);

const SERVER_2_2 = `var TOOL_ORDER = Object.freeze(["ctx_execute", "ctx_batch", "ctx_index", "ctx_search"]);
var ctxSearchSchema = external_exports.object({
  queries: external_exports.array(external_exports.string()).optional()
}).strict();
var ctxBatchSchema = external_exports.object({
  commands: external_exports.array(external_exports.string().min(1)).min(1),
  queries: external_exports.array(external_exports.string().min(1)).min(1)
}, { error: unknownField }).strict();
var ctxExecuteSchema = external_exports.object({
  language: external_exports.string(),
  code: external_exports.string().min(1)
}, { error: unknownField }).strict();
var ctxIndexSchema = external_exports.object({
  path: external_exports.string().optional(),
  content: external_exports.string().optional()
}, { error: unknownField }).strict();
`;

function installed(server, { entry = "server.mjs", version = "2.2.0" } = {}) {
  const root = tempDir("tedy-host-tools-");
  const install = join(root, "cache", "context-mode", version);
  mkdirSync(join(install, ".claude-plugin"), { recursive: true });
  writeFileSync(join(install, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "context-mode", version, mcpServers: { "context-mode": { command: "node", args: [`\${CLAUDE_PLUGIN_ROOT}/${entry}`, "--agent", "claude-code"] } } }));
  if (server !== null) writeFileSync(join(install, entry), server);
  const file = join(root, "installed_plugins.json");
  writeFileSync(file, JSON.stringify({ version: 2, plugins: { "context-mode@context-mode": [{ scope: "user", installPath: install, version }] } }));
  return file;
}

const check = (file, hooksFile) => hostTools({ TEDY_INSTALLED_PLUGINS: file }, hooksFile);

test("host-tools passes when context-mode is not installed", () => {
  assert.deepEqual(check(join(tempDir("tedy-host-tools-none-"), "installed_plugins.json")), [true, "context-mode not found"]);
  const bad = join(tempDir("tedy-host-tools-bad-"), "installed_plugins.json");
  writeFileSync(bad, "{ not json");
  const [ok, detail, warning] = check(bad);
  assert.equal(ok, true);
  assert.equal(detail, "context-mode not found");
  assert.match(warning, /^warn host-tools: .*installed_plugins\.json/);
});

test("host-tools reads the context-mode 2.2 tool list and schemas and counts the shell tools the kit gates", () => {
  assert.deepEqual(check(installed(SERVER_2_2)), [true, "2 shell tools gated (ctx_execute, ctx_batch) in context-mode 2.2.0"]);
});

test("host-tools fails on a new shell tool, one whose schema takes code or commands, that no shell gate matches", () => {
  const server = SERVER_2_2.replace('"ctx_search"]', '"ctx_search", "ctx_shell", "ctx_run_all"]') + "var ctxShellSchema = external_exports.object({\n  code: external_exports.string()\n}).strict();\nvar ctxRunAllSchema = external_exports.object({\n  commands: external_exports.array(external_exports.string())\n}).strict();\n";
  assert.deepEqual(check(installed(server)), [false, "ctx_shell, ctx_run_all matches no shell gate"]);
});

test("host-tools fails on ctx_batch when the hook matchers name only ctx_batch_execute, as in 0.15.7", () => {
  const old = join(tempDir("tedy-host-tools-hooks-"), "hooks.json");
  const text = readFileSync(KIT_HOOKS, "utf8").replaceAll("batch_execute|batch", "batch_execute");
  assert.doesNotMatch(text, /\|batch[|)]/);
  writeFileSync(old, text);
  assert.deepEqual(check(installed(SERVER_2_2), old), [false, "ctx_batch matches no shell gate"]);
});

test("host-tools counts a tool as gated only when gate-dispatch's matcher and its CTX_TOOL pattern both cover it", () => {
  const hooks = JSON.parse(readFileSync(KIT_HOOKS, "utf8"));
  const gitGate = hooks.hooks.PreToolUse.find((entry) => entry.hooks.some((hook) => hook.command.includes("/gate-dispatch.mjs") || hook.command.includes("/git-gate.mjs")));
  const narrowed = join(tempDir("tedy-host-tools-hooks-"), "hooks.json");
  gitGate.matcher = "^(Bash|Monitor)$|^mcp__.*__ctx_(execute|execute_file|batch_execute)$";
  writeFileSync(narrowed, JSON.stringify(hooks));
  assert.deepEqual(check(installed(SERVER_2_2), narrowed), [false, "ctx_batch matches no shell gate"]);
  const widened = join(tempDir("tedy-host-tools-hooks-"), "hooks.json");
  gitGate.matcher = "^(Bash|Monitor)$|^mcp__.*__ctx_[a-z_]+$";
  writeFileSync(widened, JSON.stringify(hooks));
  const server = SERVER_2_2.replace('"ctx_search"]', '"ctx_search", "ctx_shell"]') + "var ctxShellSchema = external_exports.object({\n  code: external_exports.string()\n}).strict();\n";
  assert.deepEqual(check(installed(server), widened), [false, "ctx_shell matches no shell gate"]);
});

test("host-tools falls back to the known shell tool names, with a warning, when the tool list cannot be read", () => {
  for (const file of [installed("export const nothing = 1;\n", { entry: "start.mjs", version: "1.0.169" }), installed(null)]) {
    const [ok, detail, warning] = check(file);
    assert.equal(ok, true, file);
    assert.match(detail, /^4 known shell tools gated \(ctx_execute, ctx_execute_file, ctx_batch, ctx_batch_execute\)/, file);
    assert.match(warning, /^warn host-tools: could not read the context-mode tool list/, file);
  }
  const unknown = SERVER_2_2.replace('"ctx_search"]', '"ctx_search", "ctx_mystery"]');
  const [ok, detail, warning] = check(installed(unknown));
  assert.equal(ok, true);
  assert.equal(detail, "2 shell tools gated (ctx_execute, ctx_batch) in context-mode 2.2.0");
  assert.match(warning, /^warn host-tools: no input schema read for ctx_mystery/);
});

test("profile.mjs doctor prints the host-tools line and fails on an ungated shell tool", () => {
  const env = (file) => ({ ...process.env, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_CLAUDE_VERSION: "2.1.302", TEDY_PROFILE_DIR: tempDir("tedy-host-tools-profile-"), TEDY_INSTALLED_PLUGINS: file });
  const missing = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: env(join(tempDir("tedy-host-tools-none-"), "installed_plugins.json")) });
  assert.match(missing.stdout, /^ok host-tools: context-mode not found$/m);
  const gated = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: env(installed(SERVER_2_2)) });
  assert.match(gated.stdout, /^ok host-tools: 2 shell tools gated \(ctx_execute, ctx_batch\) in context-mode 2\.2\.0$/m);
  const server = SERVER_2_2.replace('"ctx_search"]', '"ctx_search", "ctx_shell"]') + "var ctxShellSchema = external_exports.object({\n  code: external_exports.string()\n}).strict();\n";
  const ungated = spawnSync(process.execPath, [SCRIPT, "doctor"], { encoding: "utf8", env: env(installed(server)) });
  assert.match(ungated.stdout, /^fail host-tools: ctx_shell matches no shell gate$/m);
  assert.equal(ungated.status, 1);
});

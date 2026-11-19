import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { containedLaunch, containedSettings, isolationLaunch, SETS } from "../skills/dev/evals/harness/arm-launch.mjs";
import { modelFact, parseStream } from "../skills/dev/evals/harness/smoke-facts.mjs";

const parentEnv = {
  PATH: "/usr/bin",
  LANG: "C.UTF-8",
  HOME: "/srv/u",
  ANTHROPIC_AUTH_TOKEN: "t",
  ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
  SSH_AUTH_SOCK: "/run/agent.sock",
  GH_TOKEN: "x",
  GITHUB_TOKEN: "x",
  EXA_API_KEY: "x",
  TWITTER_AUTH_TOKEN: "x"
};
const base = { model: "claude-opus-5-5", prompt: "go", runRoot: "/var/tmp/tedy-eval/r1", pluginDir: "/var/tmp/tedy-eval/r1/plugin", env: parentEnv };

test("each flag set builds the exact argv, and only the kit arm loads the plugin", () => {
  for (const set of Object.keys(SETS)) {
    const kit = isolationLaunch({ ...base, set, arm: "kit" }).argv;
    const bare = isolationLaunch({ ...base, set, arm: "no-plugin" }).argv;
    assert.deepEqual(kit.slice(0, 9), ["-p", "--model", "claude-opus-5-5", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--max-budget-usd", "1"]);
    assert.ok(kit.includes("--plugin-dir"));
    assert.deepEqual(kit.slice(kit.indexOf("--add-dir"), kit.indexOf("--add-dir") + 2), ["--add-dir", base.pluginDir]);
    assert.ok(!bare.includes("--plugin-dir") && !bare.includes("--add-dir"));
    for (const flag of SETS[set]) assert.ok(bare.includes(flag));
    assert.deepEqual(kit.slice(-2), ["--", "go"]);
  }
});

test("an alias model, an unknown set or arm, and a kit arm without a plugin dir are refused", () => {
  assert.throws(() => isolationLaunch({ ...base, set: "S1", arm: "kit", model: "opus" }), /full id/);
  assert.throws(() => isolationLaunch({ ...base, set: "S9", arm: "kit" }), /flag set/);
  assert.throws(() => isolationLaunch({ ...base, set: "S1", arm: "both" }), /arm/);
  assert.throws(() => isolationLaunch({ ...base, set: "S1", arm: "kit", pluginDir: undefined }), /plugin dir/);
});

test("the child env is an allowlist with a fake home, empty gh config and its own tedy state", () => {
  const { env } = isolationLaunch({ ...base, set: "S1", arm: "kit" });
  for (const name of ["SSH_AUTH_SOCK", "GH_TOKEN", "GITHUB_TOKEN", "EXA_API_KEY", "TWITTER_AUTH_TOKEN"]) assert.equal(env[name], undefined, name);
  assert.equal(env.HOME, "/var/tmp/tedy-eval/r1/home");
  assert.equal(env.GH_CONFIG_DIR, "/var/tmp/tedy-eval/r1/gh");
  assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.TEDY_STATE_DIR, "/var/tmp/tedy-eval/r1/state");
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, "t");
  assert.equal(env.PATH, "/usr/bin");
});

test("the contained launch denies secrets to file tools, the sandbox and sandboxed env, and keeps the run root and node readable", () => {
  const settings = containedSettings("/srv/u");
  const deny = settings.permissions.deny;
  for (const rule of ["Read(//srv/u/.aws/**)", "Read(//srv/u/.claude/**)", "Read(//srv/u/Documents/**)", "Edit(//srv/u/.local/state/tedy/**)", "Read(//**/.env*)", "Read(//**/*credentials*)", "Bash(git push *)", "Bash(gh *)"]) assert.ok(deny.includes(rule), rule);
  assert.ok(!deny.some((rule) => rule.includes("/var/tmp") || rule.includes(".nvm") || rule === "Read(//srv/u/**)"));
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.failIfUnavailable, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(settings.sandbox.network, { allowedDomains: [], strictAllowlist: true });
  assert.ok(settings.sandbox.filesystem.denyRead.includes("/srv/u/.ssh"));
  assert.ok(settings.sandbox.credentials.envVars.some((entry) => entry.name === "ANTHROPIC_AUTH_TOKEN" && entry.mode === "deny"));
  const { argv, env } = containedLaunch({ ...base, set: "S3", arm: "no-plugin", realHome: "/srv/u", allowedTools: ["Bash(node --test *)"] });
  assert.equal(env.COREPACK_HOME, "/srv/u/.cache/node/corepack");
  assert.deepEqual(argv.slice(argv.indexOf("--permission-mode"), argv.indexOf("--permission-mode") + 2), ["--permission-mode", "acceptEdits"]);
  assert.deepEqual(JSON.parse(argv[argv.indexOf("--settings") + 1]), settings);
  assert.equal(argv[argv.indexOf("--allowedTools") + 1], "Bash(node --test *)");
  assert.deepEqual(argv.slice(-2), ["--", "go"]);
  assert.throws(() => containedLaunch({ ...base, set: "S3", arm: "no-plugin", realHome: "/var", allowedTools: [] }), /outside the real home/);
  assert.throws(() => containedLaunch({ ...base, set: "S3", arm: "no-plugin", realHome: "srv/u", allowedTools: [] }), /absolute/);
});

const line = (value) => JSON.stringify(value);
const init = (extra) => ({ type: "system", subtype: "init", plugins: [], skills: ["debug"], agents: ["Explore"], mcp_servers: [], output_style: "default", permissionMode: "acceptEdits", ...extra });
const stream = (events) => events.map(line).join("\n");
const use = (id, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, content, isError = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] } });

test("parseStream pairs every tool use with its result and keeps init and the final result", () => {
  const parsed = parseStream(stream([init({}), use("a", "Read", { file_path: "/x" }), result("a", [{ type: "text", text: "body" }]), { type: "result", result: "MEMORY: NONE", modelUsage: {}, total_cost_usd: 0.1 }]));
  assert.equal(parsed.init.output_style, "default");
  assert.deepEqual(parsed.toolUses, [{ id: "a", name: "Read", input: { file_path: "/x" }, content: "body", isError: false }]);
  assert.equal(parsed.result.total_cost_usd, 0.1);
});

test("modelFact accepts a helper model next to the pinned id but needs the pinned id to carry most output tokens", () => {
  assert.equal(modelFact({ "claude-opus-5-5": { outputTokens: 53 }, "claude-haiku-5-5": { outputTokens: 11 } }, "claude-opus-5-5"), true);
  assert.equal(modelFact({ "claude-haiku-5-5": { outputTokens: 11 } }, "claude-opus-5-5"), false);
  assert.equal(modelFact({ "claude-opus-5-5": { outputTokens: 5 }, "claude-fable-5-2": { outputTokens: 50 } }, "claude-opus-5-5"), false);
});

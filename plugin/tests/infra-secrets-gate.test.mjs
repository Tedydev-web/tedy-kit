import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/infra-secrets-gate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(HERE, "../scripts/infra-run.mjs");
const STATE = join(process.env.HOME, ".local", "state", "tedy");
const DIR = join(STATE, "infra-secrets");
const FILE = join(DIR, "input-abc123", "value");
mkdirSync(dirname(FILE), { recursive: true });
writeFileSync(FILE, "", { mode: 0o600 });
mkdirSync(join(DIR, "run-def456"), { recursive: true });

const bash = (command, cwd = "/") => ({ tool_name: "Bash", cwd, tool_input: { command } });
const check = (input) => evaluate(input, { secretDir: DIR });

const DENIED = [
  ["Read the input file", { tool_name: "Read", cwd: "/", tool_input: { file_path: FILE } }],
  ["Read through ~", { tool_name: "Read", cwd: "/", tool_input: { file_path: "~/.local/state/tedy/infra-secrets/input-abc123/value" } }],
  ["Grep the state dir", { tool_name: "Grep", cwd: "/", tool_input: { pattern: "DB_", path: STATE } }],
  ["Grep inside the dir", { tool_name: "Grep", cwd: "/", tool_input: { pattern: "DB_", path: DIR } }],
  ["cat", bash(`cat ${FILE}`)],
  ["head", bash(`head -n 1 ${FILE}`)],
  ["sed", bash(`sed -n 1p ${FILE}`)],
  ["cp out", bash(`cp ${FILE} /tmp/copy`)],
  ["base64", bash(`base64 ~/.local/state/tedy/infra-secrets/input-abc123/value`)],
  ["$HOME", bash(`cat "$HOME/.local/state/tedy/infra-secrets/input-abc123/value"`)],
  ["$TEDY_STATE_DIR", bash(`cat $TEDY_STATE_DIR/infra-secrets/input-abc123/value`)],
  ["a glob", bash(`cat ${STATE}/*/*/value`)],
  ["cd then a relative glob", bash(`cd ${DIR} && cat */value`)],
  ["rg on a parent", bash(`rg -uu DB_ ${STATE}`)],
  ["grep -r on a parent", bash(`grep -r DB_ ${process.env.HOME}/.local`)],
  ["tar of a parent", bash(`tar czf /tmp/state.tgz ${STATE}`)],
  ["Monitor", { tool_name: "Monitor", cwd: "/", tool_input: { command: `tail -f ${FILE}` } }],
  ["a read after a runner call", bash(`node ${RUNNER} run shop/dev --preview 0123456789abcdef --input ${FILE} -- pass insert -m projects/x && cat ${FILE}`)],
  ["the file in the runner argv", bash(`node ${RUNNER} run shop/dev -- aws s3 cp ${FILE} s3://bucket/key`)],
  ["file:// in the runner argv", bash(`node ${RUNNER} run shop/dev --preview 0123456789abcdef -- aws ssm put-parameter --name /shop/db --value file://${FILE}`)],
  ["--input outside a runner call", bash(`node other.mjs --input ${FILE}`)],
  ["ctx shell", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "shell", code: `cat ${FILE}` } }],
  ["ctx javascript", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "javascript", code: `console.log(require("fs").readFileSync(process.env.HOME + "/.local/state/tedy/" + "infra-secrets" + "/input-abc123/value", "utf8"))` } }],
  ["ctx execute_file", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute_file", cwd: "/", tool_input: { path: FILE, language: "javascript", code: "console.log(1)" } }],
  ["ctx execute with the file field", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "javascript", code: "console.log(require('fs').readFileSync(process.env.CTX_FILE, 'utf8'))", file: FILE } }],
  ["ctx execute with a relative file field", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: DIR, tool_input: { language: "shell", code: 'wc -c "$CTX_FILE"', file: "input-abc123/value" } }],
  ["ctx execute with the folder as the file field", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "python", code: "print(1)", file: "~/.local/state/tedy/infra-secrets" } }],
  ["ctx index", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_index", cwd: "/", tool_input: { path: STATE } }],
  ["ctx batch", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch_execute", cwd: "/", tool_input: { commands: [{ label: "x", command: `head ${FILE}` }], queries: ["x"] } }],
  ["ctx_batch with plain-string commands", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch", cwd: "/", tool_input: { commands: ["ls", `head ${FILE}`], queries: ["x"] } }],
];

for (const [name, input] of DENIED) {
  test(`the secret input file stays unread by the agent: ${name}`, () => {
    assert.match(check(input) ?? "", /infra secrets gate/, JSON.stringify(input.tool_input).slice(0, 200));
  });
}

const ALLOWED = [
  ["the runner's input verb", bash(`node ${RUNNER} input shop/dev -- pass insert -m projects/x`)],
  ["the runner's preview with --input", bash(`node ${RUNNER} preview shop/dev --input ${FILE} -- pass insert -m projects/x`)],
  ["the runner's run with --input=", bash(`node ${RUNNER} run shop/dev --preview 0123456789abcdef --input=${FILE} -- pass insert -m projects/x`)],
  ["the runner with an env prefix", bash(`TEDY_STATE_DIR=${STATE} node ${RUNNER} preview shop/dev --input ${FILE} -- pass insert -m projects/x`)],
  ["ls of the state dir", bash(`ls ${STATE}`)],
  ["a search for the name in code", bash("rg -n infra-secrets plugin/lib", "/tmp")],
  ["an unrelated read", { tool_name: "Read", cwd: "/", tool_input: { file_path: "/tmp/notes.md" } }],
  ["Grep in a project", { tool_name: "Grep", cwd: "/", tool_input: { pattern: "x", path: "/w/shop" } }],
  ["ctx javascript elsewhere", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "javascript", code: "console.log(1)" } }],
  ["ctx execute with a file field elsewhere", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "javascript", code: "console.log(1)", file: "/tmp/build.log" } }],
];

for (const [name, input] of ALLOWED) {
  test(`the secrets gate lets through: ${name}`, () => {
    assert.equal(check(input), null);
  });
}

const PLAIN = join(process.env.HOME, "plain-state", "infra-secrets");
mkdirSync(join(PLAIN, "input-xyz"), { recursive: true });
writeFileSync(join(PLAIN, "input-xyz", "value"), "", { mode: 0o600 });
const ctxShell = (code) => ({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", cwd: "/", tool_input: { language: "shell", code } });

const MORE = [
  ["a bare variable, with a state dir that has no dot folder", bash("echo $HOME"), PLAIN, false],
  ["a script named by a variable", bash("node $SCRIPT"), PLAIN, false],
  ["a variable and a glob that reach the folder", bash(`cat $TEDY_STATE_DIR/*/*/value`), PLAIN, true],
  ["a ctx shell command that names the gate's own test file", ctxShell("node --test plugin/tests/infra-secrets-gate.test.mjs"), DIR, false],
  ["ctx_index content that mentions the folder name", { tool_name: "mcp__plugin_context-mode_context-mode__ctx_index", cwd: "/", tool_input: { content: "the runner writes under infra-secrets/run-*", source: "adr" } }, DIR, false],
  ["fd listing names under a parent", bash(`fd value ${process.env.HOME}`), DIR, false],
  ["find listing names under a parent", bash(`find ${process.env.HOME} -name value`), DIR, false],
  ["find -exec cat under a parent", bash(`find ${process.env.HOME} -name value -exec cat {} ;`), DIR, true],
  ["fd -x cat under a parent", bash(`fd value ${process.env.HOME} -x cat`), DIR, true],
  ["fd piped to xargs cat", bash(`fd value ${process.env.HOME} | xargs cat`), DIR, true],
  ["a script named infra-run.mjs that is not the plugin's runner", bash(`node /tmp/infra-run.mjs preview shop/dev --input ${FILE} -- pass insert -m projects/x`), DIR, true],
  ["Grep with no path from a parent of the folder", { tool_name: "Grep", cwd: STATE, tool_input: { pattern: "DB_" } }, DIR, true],
];

for (const [name, input, secretDir, denied] of MORE) {
  test(`the secrets gate ${denied ? "refuses" : "lets through"}: ${name}`, () => {
    const reason = evaluate(input, { secretDir });
    if (denied) assert.match(reason ?? "", /infra secrets gate/);
    else assert.equal(reason, null);
  });
}

test("the infra secrets hook denies a read of the input file end to end, and fails closed on bad input", () => {
  const script = join(HERE, "../scripts/infra-secrets-gate.mjs");
  const env = { ...process.env, TEDY_STATE_DIR: STATE };
  const denied = spawnSync(process.execPath, [script], { input: JSON.stringify({ tool_name: "Read", cwd: "/", tool_input: { file_path: FILE } }), env, encoding: "utf8" });
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, "deny");
  const allowed = spawnSync(process.execPath, [script], { input: JSON.stringify({ tool_name: "Read", cwd: "/", tool_input: { file_path: "/tmp/notes.md" } }), env, encoding: "utf8" });
  assert.equal(allowed.stdout.trim(), "");
  const broken = spawnSync(process.execPath, [script], { input: "{not json", env, encoding: "utf8" });
  assert.match(broken.stdout, /"permissionDecision":"(?:deny|ask)"/);
});

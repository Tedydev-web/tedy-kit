import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { real, realDeep } from "../lib/cli-registry.mjs";
import { commandHead, head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { withoutRedirects } from "../lib/shell-program-arguments.mjs";
import { walkCommands } from "../lib/shell-segments.mjs";
import { commandWords, processKillBroadcastCause } from "../lib/shell-unreadable.mjs";
import { ghVerdict, gitVerdict } from "./reviewer-gate.mjs";

const TESTER = "tedy:test-runner";
const SHELL_TOOLS = new Set(["Bash", "Monitor"]);
const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const TEMP_ROOTS = [...new Set([tmpdir(), "/tmp", "/var/tmp"].flatMap((root) => [root, real(root)]))];
const INSTEAD = "The tester never changes the code under test, its history or the remote: report what you saw, and the caller compares the worktree before and after your run.";

export const isTester = (input) => input.agent_type === TESTER && (SHELL_TOOLS.has(input.tool_name) || WRITE_TOOLS.has(input.tool_name));

const refuse = (what, why) => ({ decision: "deny", why, reason: `tedy tester gate: "${what}" is refused (${why}). ${INSTEAD}` });

export async function testerShellVerdict(command) {
  const { parts, tooDeep, unclosed } = walkCommands(command, "/");
  if (tooDeep) return refuse(command, "command substitutions nested too deeply, or function calls the gate cannot follow");
  if (unclosed) return refuse(command, "a quote, a substitution or an expansion never closes");
  let asked = null;
  for (const { text: segment, comment } of parts) {
    if (comment) continue;
    const killWhy = processKillBroadcastCause(segment);
    if (killWhy) return refuse(segment, `${killWhy}; use tedy runtime stop instead`);
    const { tokens, quoted } = commandWords(segment);
    const [program, ...args] = withoutRedirects(tokens, quoted);
    const word = basename(program ?? "");
    const verdict = word === "git" ? gitVerdict(segment, args) : word === "gh" ? ghVerdict(segment, args) : null;
    if (verdict?.decision === "deny") return refuse(segment, verdict.why);
    if (verdict?.decision === "ask") asked ??= { decision: "ask", reason: `tedy tester gate: "${segment}" reaches the network and moves refs in the repository under test. Allow it only if the run needs that ref.` };
  }
  return asked ?? { decision: "allow" };
}

const inSystemTemp = (candidate) => TEMP_ROOTS.some((root) => candidate.startsWith(`${root}${sep}`));

function insideGitWorktree(candidate) {
  for (let dir = dirname(candidate); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return true;
    if (dirname(dir) === dir) return false;
  }
}

export function testerWriteVerdict(path, cwd) {
  if (!path) return refuse("a write without a path", "the file cannot be checked");
  const resolved = resolve(cwd, path);
  const realTarget = realDeep(resolved);
  const inEvidence = (candidate) => dirname(candidate).split(sep).some((part) => part.endsWith("-evidence"));
  if (inEvidence(resolved) && inEvidence(realTarget)) return { decision: "allow" };
  const workspace = real(resolve(cwd));
  const home = real(homedir());
  const under = (root) => realTarget === root || realTarget.startsWith(`${root}${sep}`);
  const plainPath = !String(path).split(sep).includes("..");
  if (plainPath && inSystemTemp(resolved) && inSystemTemp(realTarget) && !under(workspace) && !under(home) && !insideGitWorktree(realTarget)) return { decision: "allow" };
  return refuse(path, "the tester writes files only inside the evidence folder, or in the system temp directory outside the workspace, the home directory and any git worktree");
}

export async function run() {
  const input = readHookInput({ askOnFailure: true });
  if (!isTester(input)) return;
  const cwd = input.cwd ?? process.cwd();
  const command = input.tool_input?.command ?? "";
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  const shell = SHELL_TOOLS.has(input.tool_name);
  try {
    const verdict = shell ? await testerShellVerdict(command) : testerWriteVerdict(path, cwd);
    const what = shell ? (verdict.decision === "allow" ? head(command) : commandHead(command, cwd)) : head(String(path));
    logGate({ hook: "tester-gate", decision: verdict.decision, agent: input.agent_id, tool: input.tool_name, command: what, ...(verdict.decision === "allow" ? {} : { reason: head(verdict.why ?? verdict.reason) }) });
    if (verdict.decision === "deny") deny(verdict.reason);
    if (verdict.decision === "ask") ask(verdict.reason);
  } catch (error) {
    logGate({ hook: "tester-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy tester gate: could not read this call (${error.message}), so the tester may not run it. ${INSTEAD}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

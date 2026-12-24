import { pathToFileURL } from "node:url";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";

const TESTER = "tedy:test-runner";
const NO_STORED_VALUES = /^[ \t*`-]*stored values:[ \t]*none[ \t.*`]*$/im;

export const isTesterSpawn = (input) => input?.tool_name === "Agent" && input?.tool_input?.subagent_type === TESTER;

const lockedReason = (entry) =>
  `tedy tester spawn gate: the personal verify store is locked (\`${entry}\` cannot be read without its passphrase), so a tester that signs in would end \`blocked\`. Unlock it from this session first with \`node <plugin>/scripts/verify-secret.mjs unlock ${entry} --json\` (step 3 of "Reusable dev values" in \`<plugin>/shared/app-run.md\`), then spawn the tester again. If this run reads no stored value, add the line \`Stored values: none\` to the tester prompt and spawn it again.`;

export async function testerSpawnVerdict(prompt, lockState) {
  if (NO_STORED_VALUES.test(prompt)) return { decision: "allow", why: "no-stored-values" };
  const state = await lockState((entries) => entries.filter((name) => prompt.includes(name)).sort((a, b) => b.length - a.length)[0]);
  if (state.status !== "locked") return { decision: "allow", why: state.status };
  return { decision: "deny", why: "locked", reason: lockedReason(state.entry) };
}

export async function run() {
  const input = readHookInput({ askOnFailure: true });
  if (!isTesterSpawn(input)) return;
  try {
    const { storeLockState } = await import("../lib/verify-secret.mjs");
    const verdict = await testerSpawnVerdict(String(input.tool_input?.prompt ?? ""), (pick) => storeLockState(pick));
    logGate({ hook: "tester-spawn-gate", decision: verdict.decision, tool: input.tool_name, cwd: input.cwd, reason: verdict.why });
    if (verdict.decision === "deny") deny(verdict.reason);
  } catch (error) {
    logGate({ hook: "tester-spawn-gate", decision: "allow-on-error", tool: input.tool_name, error: error.message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

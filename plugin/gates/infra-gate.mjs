import { fileURLToPath, pathToFileURL } from "node:url";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { classifyCommand, loadInventory, MEANING } from "../lib/infra-classify.mjs";
import { bashInputs, UNREADABLE_REASON } from "./git-gate.mjs";

export const RUNNER = fileURLToPath(new URL("../scripts/infra-run.mjs", import.meta.url));

const targetText = (finding) => (finding.target?.name ? `${finding.target.kind} ${finding.target.name}, tier ${finding.tier}` : finding.tier === "implicit" ? "no explicit target, so it counts as prod" : `tier ${finding.tier}`);

export function reasonFor(finding) {
  if (finding.cls === "X") return UNREADABLE_REASON;
  const shown = `\`${finding.segment.slice(0, 160)}\``;
  if (finding.refused) return `tedy infra gate: ${shown} is refused in every form, the runner included: ${finding.why}. Tell the user what you need and let them run it.`;
  const mode = finding.cls === "R1" ? "read" : "run";
  const argv = finding.argv.join(" ").slice(0, 160);
  const pinned = finding.cls === "P" || finding.cls === "D" ? `. A ${finding.cls} run first needs \`node ${RUNNER} preview <map>/<environment> -- ${argv}\`, its output quoted to the user, then \`run <map>/<environment> --preview <hash>${finding.deploy ? " --sha <40-hex>" : ""} -- …\`` : "";
  return `tedy infra gate: ${shown} is class ${finding.cls}, ${MEANING[finding.cls]} (${finding.why}; ${targetText(finding)}). Only metadata reads run raw. Run it through the runner with the deploy environment it targets: \`node ${RUNNER} ${mode} <map>/<environment> -- ${argv}\`${pinned}. Do not route around this gate.`;
}

export function evaluate(command, cwd, inventory) {
  const { worst, findings } = classifyCommand(command, cwd, inventory);
  if (!worst) return null;
  return worst.cls === "R0" ? { allow: true, cls: "R0", findings } : { allow: false, cls: worst.cls, reason: reasonFor(worst), findings };
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const tool = String(input.tool_name ?? "");
  try {
    const { inputs, malformed } = bashInputs(input);
    if (malformed) {
      const reason = `tedy infra gate: could not read this context-mode call (${malformed}), so it is refused unchecked.`;
      logGate({ hook: "infra-gate", decision: "deny", tool, cwd: input.cwd, reason });
      deny(reason);
      return;
    }
    const inventory = loadInventory();
    let refusal = null;
    for (const item of inputs ?? []) {
      const command = item.tool_input?.command ?? "";
      const verdict = evaluate(command, item.cwd ?? process.cwd(), inventory);
      if (!verdict) continue;
      logGate({ hook: "infra-gate", decision: verdict.allow ? "allow" : "deny", class: verdict.cls, tool, command: command.slice(0, 200), cwd: item.cwd, ...(inventory.error && { inventory: inventory.error }), ...(verdict.reason && { reason: verdict.reason }) });
      refusal ??= verdict.allow ? null : verdict.reason;
    }
    if (refusal) deny(refusal);
  } catch (error) {
    logGate({ hook: "infra-gate", decision: "deny-on-error", tool, error: error.message });
    deny(`tedy infra gate: could not check this command (${error.message}), so it is refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

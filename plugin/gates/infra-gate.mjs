import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deny, ask, logGate, readHookInput } from "../lib/hook-io.mjs";
import { classifyCommand, loadInventory, MEANING } from "../lib/infra-classify.mjs";
import { CLAUDE_SETTINGS } from "../lib/publish-approval-settings.mjs";
import { INTERPRETER, scriptOperand } from "../lib/shell-program-arguments.mjs";
import { tokenize, walkCommands } from "../lib/shell-segments.mjs";
import { bashInputs, CTX_TOOL, globMatches, loadAskRules, strippedWords, UNREADABLE_REASON } from "./git-gate.mjs";

export const RUNNER = fileURLToPath(new URL("../scripts/infra-run.mjs", import.meta.url));
const RUNNER_SCRIPT = /(?:^|\/)infra-run\.mjs$/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
export const CTX_RUNNER_REASON = "tedy infra gate: this calls infra-run.mjs from a context-mode tool, where the user's permission rules never ask. Run it as a plain Bash command of its own, `node <plugin>/scripts/infra-run.mjs <verb> <map>/<environment> -- …`, so the permission rule asks the user first.";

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

export function runnerCall(segment) {
  const { tokens } = strippedWords(segment);
  const [word = "", ...args] = tokens;
  const program = basename(word);
  let rest = null;
  if (RUNNER_SCRIPT.test(word)) rest = args;
  else if (INTERPRETER.test(program)) {
    const { script, index } = scriptOperand(program, args);
    if (script !== undefined && RUNNER_SCRIPT.test(script)) rest = args.slice(index + 1);
  }
  if (rest === null) return null;
  const first = tokenize(segment).find((token) => !ENV_ASSIGNMENT.test(token));
  return { verb: rest[0], spec: rest[1], args: rest, plain: first === "node" && program === "node" };
}

function runnerVerdicts(command, cwd, { settingsFile, fromContext }) {
  const verdicts = [];
  let rules;
  for (const { text, changesDir } of walkCommands(command, cwd).parts) {
    if (changesDir) continue;
    const call = runnerCall(text);
    if (!call) continue;
    if (fromContext) {
      verdicts.push({ allow: false, reason: CTX_RUNNER_REASON });
      continue;
    }
    if (!call.plain) {
      verdicts.push({ allow: false, ask: true, reason: `tedy infra gate: this runs infra-run.mjs in a form the permission rules do not match (\`${text.slice(0, 120)}\`). Allow it only if the user approved this exact command; otherwise run it as a plain \`node <plugin>/scripts/infra-run.mjs …\` command.` });
      continue;
    }
    if (call.verb === "preview") continue;
    rules ??= loadAskRules(settingsFile);
    if (rules === null) verdicts.push({ allow: false, ask: true, reason: "tedy infra gate: could not read the ask rules, so this infra-run.mjs call would run with no prompt; allow it only if the user asked for this exact command." });
    else if (!rules.some((glob) => globMatches(glob, text))) verdicts.push({ allow: false, ask: true, reason: `tedy infra gate: no permission rule covers this infra-run.mjs call (\`${text.slice(0, 120)}\`); allow it only if the user asked for this exact command, then run profile.mjs publish-approval ask.` });
  }
  return verdicts;
}

const strictest = (verdicts) => verdicts.find((verdict) => !verdict.allow && !verdict.ask) ?? verdicts.find((verdict) => verdict.ask) ?? verdicts[0] ?? null;

export function evaluate(command, cwd, inventory, { settingsFile = CLAUDE_SETTINGS, fromContext = false } = {}) {
  const { worst, findings } = classifyCommand(command, cwd, inventory);
  const classified = !worst ? null : worst.cls === "R0" ? { allow: true, cls: "R0", findings } : { allow: false, cls: worst.cls, reason: reasonFor(worst), findings };
  const runner = runnerVerdicts(command, cwd, { settingsFile, fromContext });
  if (!runner.length) return classified;
  const verdict = strictest([...(classified ? [classified] : []), ...runner]);
  return { ...verdict, cls: classified?.cls ?? "runner", findings };
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const tool = String(input.tool_name ?? "");
  try {
    const fromContext = CTX_TOOL.test(tool);
    const code = input.tool_input?.code;
    if (fromContext && input.tool_input?.language !== "shell" && typeof code === "string" && /infra-run\.mjs/.test(code)) {
      logGate({ hook: "infra-gate", decision: "deny", class: "runner", tool, cwd: input.cwd, reason: CTX_RUNNER_REASON });
      deny(CTX_RUNNER_REASON);
      return;
    }
    const { inputs, malformed } = bashInputs(input);
    if (malformed) {
      const reason = `tedy infra gate: could not read this context-mode call (${malformed}), so it is refused unchecked.`;
      logGate({ hook: "infra-gate", decision: "deny", tool, cwd: input.cwd, reason });
      deny(reason);
      return;
    }
    const inventory = loadInventory();
    const verdicts = [];
    for (const item of inputs ?? []) {
      const command = item.tool_input?.command ?? "";
      const verdict = evaluate(command, item.cwd ?? process.cwd(), inventory, { fromContext });
      if (!verdict) continue;
      logGate({ hook: "infra-gate", decision: verdict.allow ? "allow" : verdict.ask ? "ask" : "deny", class: verdict.cls, tool, command: command.slice(0, 200), cwd: item.cwd, ...(inventory.error && { inventory: inventory.error }), ...(verdict.reason && { reason: verdict.reason }) });
      verdicts.push(verdict);
    }
    const result = strictest(verdicts.filter((verdict) => !verdict.allow));
    if (result?.ask) ask(result.reason);
    else if (result) deny(result.reason);
  } catch (error) {
    logGate({ hook: "infra-gate", decision: "deny-on-error", tool, error: error.message });
    deny(`tedy infra gate: could not check this command (${error.message}), so it is refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

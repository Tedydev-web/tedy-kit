import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deny, ask, logGate, readHookInput } from "../lib/hook-io.mjs";
import { classifyArgv, classifyCommand, loadInventory, MEANING, UNREADABLE_WHY } from "../lib/infra-classify.mjs";
import { resolveEnvironment } from "../lib/infra-run-env.mjs";
import { readRecord } from "../lib/infra-run-preview.mjs";
import { CLAUDE_SETTINGS } from "../lib/publish-approval-settings.mjs";
import { stateDir } from "../lib/state-dir.mjs";
import { mainTranscript, shownSince, transcriptSince } from "./publish-quote-gate.mjs";
import { INTERPRETER, scriptOperand } from "../lib/shell-program-arguments.mjs";
import { tokenize, walkCommands } from "../lib/shell-segments.mjs";
import { bashInputs, CTX_TOOL, globMatches, loadAskRules, REWRITE, strippedWords, UNREADABLE_REASON } from "./git-gate.mjs";

export const RUNNER = fileURLToPath(new URL("../scripts/infra-run.mjs", import.meta.url));
const RUNNER_SCRIPT = /(?:^|\/)infra-run\.mjs$/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
export const CTX_RUNNER_REASON = "tedy infra gate: this calls infra-run.mjs from a context-mode tool, where the user's permission rules never ask. Run it as a plain Bash command of its own, `node <plugin>/scripts/infra-run.mjs <verb> <map>/<environment> -- …`, so the permission rule asks the user first.";

const NO_RUNNER = {
  pass: "the runner reads a pass entry itself only for a secret sync the map pairs with it, and writes one only through pass insert -m",
  kubectl: "the inventory names no kube context to pin it to",
  curl: "the runner cannot authenticate it; a CI server is reached through the command its deployer pack names",
  wget: "the runner cannot authenticate it; a CI server is reached through the command its deployer pack names",
  java: "a CI client runs through the command its deployer pack names on PATH",
};

const targetText = (finding) => (finding.target?.name ? `${finding.target.kind} ${finding.target.name}, tier ${finding.tier}` : finding.tier === "implicit" ? "no explicit target, so it counts as prod" : `tier ${finding.tier}`);

export function reasonFor(finding) {
  if (finding.cls === "X") return finding.unchecked ? `tedy infra gate: the gate cannot check this command: ${finding.why}. ${REWRITE}` : UNREADABLE_REASON;
  const shown = finding.secretInArgv ? `\`${finding.argv[0]} …\` (its secret value is not repeated here)` : `\`${finding.segment.slice(0, 160)}\``;
  if (finding.prodRefused) return `tedy infra gate: ${shown} is ${finding.prodRefused} on ${targetText(finding)}. The gate and the runner both refuse it on a prod-tier or unknown target, in every form. Draft the exact command and its preview for the user to run by hand, quote both in the reply, and do not route around this gate.`;
  if (finding.refused) return `tedy infra gate: ${shown} is refused in every form, the runner included: ${finding.why}. Tell the user what you need and let them run it.`;
  const [program, verb] = finding.argv;
  if (program === "pass" && verb === "git" && finding.argv.includes("push")) return `tedy infra gate: ${shown} publishes the pass store. Never run it through pass: run \`git -C <pass store> push\` as a plain command of its own; git-gate asks the user for it.`;
  if (program === "pass" && verb === "insert") return `tedy infra gate: ${shown} is class ${finding.cls}, ${MEANING[finding.cls]} (${finding.why}). Write a mapped pass entry through the runner: \`node ${RUNNER} input <map>/<environment> -- ${finding.argv.join(" ").slice(0, 160)}\` makes a 0600 file and the user fills it in their own editor, then \`preview <map>/<environment> --input <file> -- …\`, its output quoted to the user, then \`run <map>/<environment> --preview <hash> --input <file> -- …\`. Do not route around this gate.`;
  const blocked = NO_RUNNER[program];
  if (blocked) return `tedy infra gate: ${shown} is class ${finding.cls}, ${MEANING[finding.cls]} (${finding.why}; ${targetText(finding)}), and infra-run.mjs has no path for ${finding.argv[0]}: ${blocked}. Tell the user what you need and let them run it; do not route around this gate.`;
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

const collapse = (text) => String(text).replace(/\s+/g, " ").trim();

function quoteVerdict(call, { state, input }) {
  if (call.verb !== "run") return null;
  const options = call.args.slice(0, call.args.includes("--") ? call.args.indexOf("--") : undefined);
  const previews = options.flatMap((word, index) => (word === "--preview" ? [options[index + 1]] : word.startsWith("--preview=") ? [word.slice("--preview=".length)] : []));
  if (!previews.length) return null;
  if (previews.length > 1 || !previews[0] || previews[0].startsWith("-")) return { allow: false, reason: "tedy infra gate (infra-quote): refused, nothing ran, because --preview must be given once with its hash." };
  const [hash] = previews;
  const record = readRecord(state, hash);
  if (!record) return { allow: false, reason: `tedy infra gate (infra-quote): refused, nothing ran, because no preview ${hash} was recorded; run preview first and quote its output to the user.` };
  if (record.cls !== "P" && record.cls !== "D") return null;
  const transcript = mainTranscript(input ?? {});
  if (!transcript) return { allow: false, ask: true, reason: "tedy infra gate: cannot read this session's transcript to confirm the user saw the preview of this run; allow only if they did." };
  const since = Date.parse(record.at);
  const shown = shownSince(transcriptSince(transcript, since), since);
  const shas = Object.entries({ live: record.shas?.live, "to-deploy": record.shas?.deploy, "branch-head": record.shas?.head }).filter(([, sha]) => sha);
  const needs = [[`environment ${record.spec}`, record.spec], [`tier ${record.tier}`, `tier ${record.tier}`], [`argv \`${record.shown}\``, record.shown], [`preview hash ${hash}`, hash], ...shas.map(([label, sha]) => [`${label} SHA ${sha}`, sha])];
  const missing = needs.filter(([, needle]) => !shown.includes(collapse(needle))).map(([label]) => label);
  if (!missing.length) return null;
  return { allow: false, reason: `tedy infra gate (infra-quote): refused, nothing ran. The user has not seen this ${record.cls} run's preview since it was taken; missing from the reply: ${missing.join(", ")}. Only a text block of the reply, or the message of a send_to_user call that returned without an error, counts; thinking, AskUserQuestion and every other tool's input do not. Quote the preview's environment, tier, argv, preview and SHA lines verbatim, in the reply or through send_to_user where the host shows text before a tool call only as a summary, then run the command in the same turn; its permission prompt is the approval.` };
}

function runnerRefusal(call, inventory) {
  const at = call.args.indexOf("--");
  const argv = at < 0 ? [] : call.args.slice(at + 1);
  if (!argv.length) return null;
  const context = resolveEnvironment(inventory, call.spec);
  const found = classifyArgv(argv, inventory, { contextTier: context.tier ?? "prod", env: context.aws ? { AWS_PROFILE: context.aws.profile } : {} });
  return found?.prodRefused ? reasonFor(found) : null;
}

function runnerVerdicts(command, cwd, { settingsFile, fromContext, state, input, inventory }) {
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
    const refusal = runnerRefusal(call, inventory);
    if (refusal) {
      verdicts.push({ allow: false, reason: refusal });
      continue;
    }
    if (!call.plain) {
      verdicts.push({ allow: false, ask: true, reason: `tedy infra gate: this runs infra-run.mjs in a form the permission rules do not match (\`${text.slice(0, 120)}\`). Allow it only if the user approved this exact command; otherwise run it as a plain \`node <plugin>/scripts/infra-run.mjs …\` command.` });
      continue;
    }
    if (call.verb === "preview" || call.verb === "input") continue;
    const quoted = quoteVerdict(call, { state, input });
    if (quoted) verdicts.push(quoted);
    if (input?.agy) {
      verdicts.push({ allow: false, ask: true, reason: `tedy infra gate: approve to ${call.verb} (\`${text.slice(0, 120)}\`).` });
      continue;
    }
    rules ??= loadAskRules(settingsFile);
    if (rules === null) verdicts.push({ allow: false, ask: true, reason: "tedy infra gate: could not read the ask rules, so this infra-run.mjs call would run with no prompt; allow it only if the user asked for this exact command." });
    if (rules === null) continue;
    if (!rules.some((glob) => globMatches(glob, text))) verdicts.push({ allow: false, ask: true, reason: `tedy infra gate: no permission rule covers this infra-run.mjs call (\`${text.slice(0, 120)}\`); allow it only if the user asked for this exact command, then run profile.mjs publish-approval ask.` });
  }
  return verdicts;
}

const strictest = (verdicts) => verdicts.find((verdict) => !verdict.allow && !verdict.ask) ?? verdicts.find((verdict) => verdict.ask) ?? verdicts[0] ?? null;

export function evaluate(command, cwd, inventory, { settingsFile = CLAUDE_SETTINGS, fromContext = false, state = stateDir(), input = {} } = {}) {
  const { worst, findings } = classifyCommand(command, cwd, inventory);
  const classified = !worst ? null : worst.cls === "R0" ? { allow: true, cls: "R0", findings } : { allow: false, cls: worst.cls, reason: reasonFor(worst), findings };
  const runner = runnerVerdicts(command, cwd, { settingsFile, fromContext, state, input, inventory });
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
      const verdict = evaluate(command, item.cwd ?? process.cwd(), inventory, { fromContext, input });
      if (!verdict) continue;
      verdicts.push(verdict);
      if (verdict.cls === "X" && verdict.findings?.length && verdict.findings.every((finding) => finding.why === UNREADABLE_WHY)) continue;
      logGate({ hook: "infra-gate", decision: verdict.allow ? "allow" : verdict.ask ? "ask" : "deny", class: verdict.cls, tool, command: verdict.findings?.some((finding) => finding.secretInArgv) ? "(withheld: the command holds a secret value)" : command.slice(0, 200), cwd: item.cwd, ...(inventory.error && { inventory: inventory.error }), ...(verdict.reason && { reason: verdict.reason }) });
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

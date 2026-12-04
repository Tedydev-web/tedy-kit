import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { xdgDir } from "./state-dir.mjs";
import { expandHome } from "./shell-segments.mjs";

export const PERSONAL_GATES = ["noComments", "draftPrOnly", "ghWrites", "publishQuote"];
const OBSERVABLE_GATES = ["noComments"];
const OWNERSHIP_SWITCHES = ["draftPrOnly", "ghWrites", "publishQuote"];
const GATE_MODES = Object.freeze({ off: false, enforce: true, observe: "observe" });
const ALWAYS_ENFORCED = "git-gate's push, merge, PR-body and tracker issue-write checks, the tracker token gate, the profile guard, the review-run gate, the reviewer and tester gates, the infra and infra-secrets gates, and the host-write gate always enforce and take no key";
const OBSOLETE_PUBLISH_APPROVAL = Object.freeze(["ask", "answer"]);
export const APPROVAL_MODES = Object.freeze(["strict", "standard", "light"]);

export const DEFAULT_CONFIG = Object.freeze({
  gates: Object.freeze({ noComments: false, draftPrOnly: false, ghWrites: false, publishQuote: false, pushExempt: Object.freeze([]), approvals: "standard" }),
  language: Object.freeze({ chat: "en" }),
});

export const profileDir = (env = process.env) => env.TEDY_PROFILE_DIR || xdgDir(env.XDG_CONFIG_HOME, join(homedir(), ".config"));

function checkKeys(file, value, allowed, prefix) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${file}: unknown key "${prefix}${key}"`);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function loadConfig(dir = profileDir()) {
  const file = join(dir, "config.json");
  if (!existsSync(file)) return structuredClone(DEFAULT_CONFIG);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: not valid JSON (${error.message})`);
  }
  if (!isObject(raw)) throw new Error(`${file}: must be a JSON object`);
  checkKeys(file, raw, ["gates", "language"], "");
  const gates = raw.gates ?? {};
  const language = raw.language ?? {};
  if (!isObject(gates)) throw new Error(`${file}: gates must be an object`);
  if (!isObject(language)) throw new Error(`${file}: language must be an object`);
  for (const [key, value] of Object.entries(gates)) {
    if (value !== "observe" || OBSERVABLE_GATES.includes(key)) continue;
    if (OWNERSHIP_SWITCHES.includes(key)) throw new Error(`${file}: gates.${key} is an ownership gate: true or false, never "observe", because in observe the agent could do what belongs to the user (ADR 0027)`);
    throw new Error(`${file}: gates.${key} cannot observe: only gates.${OBSERVABLE_GATES.join(", gates.")} may. ${ALWAYS_ENFORCED} (ADR 0027)`);
  }
  checkKeys(file, gates, [...PERSONAL_GATES, "publishApproval", "roleGate", "pushExempt", "approvals"], "gates.");
  if ("approvals" in gates && !APPROVAL_MODES.includes(gates.approvals)) throw new Error(`${file}: gates.approvals must be "strict", "standard" or "light"`);
  checkKeys(file, language, ["chat"], "language.");
  for (const key of OBSERVABLE_GATES) if (key in gates && typeof gates[key] !== "boolean" && !(gates[key] in GATE_MODES)) throw new Error(`${file}: gates.${key} must be true, false, "off", "observe" or "enforce"`);
  for (const key of PERSONAL_GATES.filter((name) => !OBSERVABLE_GATES.includes(name))) if (key in gates && typeof gates[key] !== "boolean") throw new Error(`${file}: gates.${key} must be a boolean`);
  if ("publishApproval" in gates && !OBSOLETE_PUBLISH_APPROVAL.includes(gates.publishApproval)) throw new Error(`${file}: gates.publishApproval is obsolete and, while it stays, must be "ask" or "answer"`);
  if ("pushExempt" in gates && !(Array.isArray(gates.pushExempt) && gates.pushExempt.every((path) => typeof path === "string" && path))) throw new Error(`${file}: gates.pushExempt must be an array of strings`);
  if ("chat" in language && !(typeof language.chat === "string" && language.chat.trim())) throw new Error(`${file}: language.chat must be a non-empty string`);
  return {
    gates: {
      ...Object.fromEntries(PERSONAL_GATES.map((key) => [key, typeof gates[key] === "string" ? GATE_MODES[gates[key]] : gates[key] ?? DEFAULT_CONFIG.gates[key]])),
      pushExempt: (gates.pushExempt ?? []).map(expandHome),
      approvals: gates.approvals ?? DEFAULT_CONFIG.gates.approvals,
    },
    language: { chat: language.chat ?? DEFAULT_CONFIG.language.chat },
  };
}

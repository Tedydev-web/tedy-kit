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
const REVIEW_RUN_RULES = Object.freeze(["ask", "same-repo"]);

export const DEFAULT_CONFIG = Object.freeze({
  gates: Object.freeze({ noComments: false, draftPrOnly: false, ghWrites: false, publishQuote: false, pushExempt: Object.freeze([]), approvals: "standard", reviewRuns: "ask" }),
  language: Object.freeze({ chat: "en" }),
  voice: Object.freeze({ userAddress: "", agentSelf: "" }),
});

export const WIRED_OVERRIDE_PREFIXES = Object.freeze(["style/", "projects/"]);

export function validatePoolsConfig(raw, { minTtl = 5, maxTtl = 480 } = {}) {
  const findings = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return [{ status: "fail", path: "runtime-pools.json", detail: "must be a JSON object" }];
  }
  if ("dynamicRange" in raw) {
    const r = raw.dynamicRange;
    if (!Array.isArray(r) || r.length !== 2 || !Number.isInteger(r[0]) || !Number.isInteger(r[1]) || r[0] < 1024 || r[1] > 65535 || r[0] > r[1]) {
      findings.push({ status: "fail", path: "dynamicRange", detail: "must be [low, high] integer ports within 1024..65535 with low <= high" });
    }
  }
  if ("defaultTtlMinutes" in raw) {
    const ttl = raw.defaultTtlMinutes;
    if (!Number.isInteger(ttl) || ttl < minTtl || ttl > maxTtl) {
      findings.push({ status: "fail", path: "defaultTtlMinutes", detail: `must be an integer within ${minTtl}..${maxTtl}` });
    }
  }
  if ("pools" in raw) {
    if (!raw.pools || typeof raw.pools !== "object" || Array.isArray(raw.pools)) {
      findings.push({ status: "fail", path: "pools", detail: "must be an object mapping pool names to definitions" });
    } else {
      const seenPorts = new Map();
      for (const [name, def] of Object.entries(raw.pools)) {
        if (!def || typeof def !== "object" || !Array.isArray(def.slots)) {
          findings.push({ status: "fail", path: `pools.${name}.slots`, detail: "must be an array of slot objects" });
          continue;
        }
        if ("ttlMinutes" in def && (!Number.isInteger(def.ttlMinutes) || def.ttlMinutes < minTtl || def.ttlMinutes > maxTtl)) {
          findings.push({ status: "fail", path: `pools.${name}.ttlMinutes`, detail: `must be an integer within ${minTtl}..${maxTtl}` });
        }
        const seenIds = new Set();
        def.slots.forEach((slot, idx) => {
          const prefix = `pools.${name}.slots[${idx}]`;
          if (!slot || typeof slot !== "object" || Array.isArray(slot)) {
            findings.push({ status: "fail", path: prefix, detail: "must be an object" });
            return;
          }
          if (!Number.isInteger(slot.port) || slot.port < 1024 || slot.port > 65535) {
            findings.push({ status: "fail", path: `${prefix}.port`, detail: "must be an integer port within 1024..65535" });
          } else if (seenPorts.has(slot.port)) {
            findings.push({ status: "warn", path: `${prefix}.port`, detail: `port ${slot.port} also declared in ${seenPorts.get(slot.port)}` });
          } else {
            seenPorts.set(slot.port, `${name}:${slot.id ?? slot.port}`);
          }
          if ("id" in slot && (typeof slot.id !== "string" || !slot.id.trim())) {
            findings.push({ status: "fail", path: `${prefix}.id`, detail: "must be a non-empty string when provided" });
            return;
          }
          const id = typeof slot.id === "string" ? slot.id.trim() : String(slot.port ?? idx);
          if (seenIds.has(id)) {
            findings.push({ status: "fail", path: `${prefix}.id`, detail: `duplicate slot id "${id}" in pool "${name}"` });
          } else {
            seenIds.add(id);
          }
        });
      }
    }
  }
  return findings;
}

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
  checkKeys(file, raw, ["gates", "language", "voice"], "");
  const gates = raw.gates ?? {};
  const language = raw.language ?? {};
  const voice = raw.voice ?? {};
  if (!isObject(gates)) throw new Error(`${file}: gates must be an object`);
  if (!isObject(language)) throw new Error(`${file}: language must be an object`);
  if (!isObject(voice)) throw new Error(`${file}: voice must be an object`);
  for (const [key, value] of Object.entries(gates)) {
    if (value !== "observe" || OBSERVABLE_GATES.includes(key)) continue;
    if (OWNERSHIP_SWITCHES.includes(key)) throw new Error(`${file}: gates.${key} is an ownership gate: true or false, never "observe", because in observe the agent could do what belongs to the user (ADR 0027)`);
    throw new Error(`${file}: gates.${key} cannot observe: only gates.${OBSERVABLE_GATES.join(", gates.")} may. ${ALWAYS_ENFORCED} (ADR 0027)`);
  }
  checkKeys(file, gates, [...PERSONAL_GATES, "publishApproval", "roleGate", "pushExempt", "approvals", "reviewRuns"], "gates.");
  if ("approvals" in gates && !APPROVAL_MODES.includes(gates.approvals)) throw new Error(`${file}: gates.approvals must be "strict", "standard" or "light"`);
  if ("reviewRuns" in gates && !REVIEW_RUN_RULES.includes(gates.reviewRuns)) throw new Error(`${file}: gates.reviewRuns must be "ask" or "same-repo"`);
  checkKeys(file, language, ["chat"], "language.");
  checkKeys(file, voice, ["userAddress", "agentSelf"], "voice.");
  for (const key of OBSERVABLE_GATES) if (key in gates && typeof gates[key] !== "boolean" && !(gates[key] in GATE_MODES)) throw new Error(`${file}: gates.${key} must be true, false, "off", "observe" or "enforce"`);
  for (const key of PERSONAL_GATES.filter((name) => !OBSERVABLE_GATES.includes(name))) if (key in gates && typeof gates[key] !== "boolean") throw new Error(`${file}: gates.${key} must be a boolean`);
  if ("publishApproval" in gates && !OBSOLETE_PUBLISH_APPROVAL.includes(gates.publishApproval)) throw new Error(`${file}: gates.publishApproval is obsolete and, while it stays, must be "ask" or "answer"`);
  if ("pushExempt" in gates && !(Array.isArray(gates.pushExempt) && gates.pushExempt.every((path) => typeof path === "string" && path))) throw new Error(`${file}: gates.pushExempt must be an array of strings`);
  if ("chat" in language && !(typeof language.chat === "string" && language.chat.trim())) throw new Error(`${file}: language.chat must be a non-empty string`);
  for (const key of ["userAddress", "agentSelf"]) {
    if (key in voice) {
      const val = voice[key];
      if (typeof val !== "string" || val.trim().length > 24 || /[\r\n\t"'`|{}[\]<>\\]/.test(val)) {
        throw new Error(`${file}: voice.${key} must be a single-line plain string up to 24 characters without quotes or control characters`);
      }
    }
  }
  return {
    gates: {
      ...Object.fromEntries(PERSONAL_GATES.map((key) => [key, typeof gates[key] === "string" ? GATE_MODES[gates[key]] : gates[key] ?? DEFAULT_CONFIG.gates[key]])),
      pushExempt: (gates.pushExempt ?? []).map(expandHome),
      approvals: gates.approvals ?? DEFAULT_CONFIG.gates.approvals,
      reviewRuns: gates.reviewRuns ?? DEFAULT_CONFIG.gates.reviewRuns,
    },
    language: { chat: language.chat ?? DEFAULT_CONFIG.language.chat },
    voice: {
      userAddress: typeof voice.userAddress === "string" ? voice.userAddress.trim() : DEFAULT_CONFIG.voice.userAddress,
      agentSelf: typeof voice.agentSelf === "string" ? voice.agentSelf.trim() : DEFAULT_CONFIG.voice.agentSelf,
    },
  };
}

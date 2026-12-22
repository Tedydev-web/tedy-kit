import { join } from "node:path";

export const DENIED_DIRS = [".aws", ".password-store", ".ssh", ".gnupg", ".config/gh", ".config/tedy", ".claude", ".local/state/tedy", "Documents"];
export const AUTH_ENV = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY"];
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];

export function assertFullModel(model, { contextSuffix = false } = {}) {
  const pattern = contextSuffix ? /^claude-[a-z]+-\d+(-\d+)*(\[1m\])?$/ : /^claude-[a-z]+-\d+(-\d+)*$/;
  if (!pattern.test(model)) throw new Error(`model must be a full id, got ${model}`);
}

export function assertEffort(effort) {
  if (!EFFORT_LEVELS.includes(effort)) throw new Error(`effort must be one of ${EFFORT_LEVELS.join(", ")}, got ${effort}`);
}

export function containedSettings(realHome) {
  const dirs = DENIED_DIRS.map((dir) => join(realHome, dir));
  const fileRules = dirs.flatMap((dir) => [`Read(/${dir}/**)`, `Edit(/${dir}/**)`]);
  return {
    permissions: { deny: [...fileRules, "Read(//**/.env*)", "Read(//**/*credentials*)", "Bash(git push *)", "Bash(gh *)"] },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [], strictAllowlist: true },
      filesystem: { denyRead: dirs },
      credentials: { envVars: AUTH_ENV.map((name) => ({ name, mode: "deny" })) }
    }
  };
}

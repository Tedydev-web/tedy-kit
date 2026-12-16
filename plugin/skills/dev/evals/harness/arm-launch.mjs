import { isAbsolute, join } from "node:path";

export const SETS = {
  S1: ["--safe-mode"],
  S2: ["--bare"],
  S3: ["--setting-sources", "project", "--strict-mcp-config"]
};
export const ARMS = ["kit", "no-plugin"];
export const DENIED_DIRS = [".aws", ".password-store", ".ssh", ".gnupg", ".config/gh", ".config/tedy", ".claude", ".local/state/tedy", "Documents"];
const AUTH_ENV = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY"];
const PASS_ENV = ["PATH", "LANG", "TMPDIR", ...AUTH_ENV];

export function assertFullModel(model) {
  if (!/^claude-[a-z]+-\d+(-\d+)*$/.test(model)) throw new Error(`model must be a full id, got ${model}`);
}

export function isolationLaunch({ set, arm, model, prompt, runRoot, pluginDir, env, budgetUsd = 1 }) {
  if (!SETS[set]) throw new Error(`unknown flag set ${set}`);
  if (!ARMS.includes(arm)) throw new Error(`arm must be one of ${ARMS.join(", ")}`);
  assertFullModel(model);
  if (arm === "kit" && !pluginDir) throw new Error("the kit arm needs a plugin dir");
  const argv = ["-p", "--model", model, "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--max-budget-usd", String(budgetUsd), ...SETS[set]];
  if (arm === "kit") argv.push("--plugin-dir", pluginDir, "--add-dir", pluginDir);
  const passed = Object.fromEntries(PASS_ENV.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));
  return {
    argv: [...argv, "--", prompt],
    env: { ...passed, HOME: join(runRoot, "home"), GH_CONFIG_DIR: join(runRoot, "gh"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", TEDY_STATE_DIR: join(runRoot, "state") }
  };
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

export function containedLaunch({ realHome, allowedTools, ...options }) {
  if (!isAbsolute(realHome)) throw new Error(`the real home must be an absolute path, got ${realHome}`);
  if (options.runRoot === realHome || options.runRoot.startsWith(`${realHome}/`)) throw new Error(`the run root must sit outside the real home, got ${options.runRoot} under ${realHome}`);
  const launch = isolationLaunch(options);
  const tail = launch.argv.splice(-2);
  launch.argv.push("--permission-mode", "acceptEdits", "--settings", JSON.stringify(containedSettings(realHome)), "--allowedTools", allowedTools.join(","), ...tail);
  launch.env.COREPACK_HOME = join(realHome, ".cache", "node", "corepack");
  return launch;
}

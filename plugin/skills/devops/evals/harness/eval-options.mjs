import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const MODEL = "claude-opus-5-5";
export const ARMS = ["baseline", "with-references", "with-references-and-note"];

export function evalOptions(extra = {}) {
  const { values } = parseArgs({
    options: {
      arm: { type: "string" },
      run: { type: "string", default: "1" },
      only: { type: "string", default: "" },
      scenarios: { type: "string", default: join(SKILL_DIR, "evals/scenarios.json") },
      out: { type: "string", default: process.env.DEVOPS_EVAL_DIR ?? join(tmpdir(), "devops-eval") },
      ...extra
    }
  });
  if (!ARMS.includes(values.arm)) throw new Error(`--arm must be one of ${ARMS.join(", ")}`);
  const raw = readFileSync(resolve(values.scenarios), "utf8");
  const only = values.only.split(",").filter(Boolean);
  const doc = JSON.parse(raw);
  const scenarios = doc.scenarios.filter((s) => !only.length || only.includes(s.id));
  const unknown = only.filter((id) => !doc.scenarios.some((s) => s.id === id));
  if (unknown.length) throw new Error(`unknown scenario ids: ${unknown.join(", ")}`);
  const runDir = (id) => join(resolve(values.out), "runs", `${values.arm}-run${values.run}`, id);
  return { ...values, out: resolve(values.out), scenariosFile: resolve(values.scenarios), raw, doc, scenarios, runDir };
}

const PASS_ENV = ["PATH", "LANG", "TMPDIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"];

export function isolatedEvalLaunch({ homeDir, disallowed, prompt, maxBudgetUsd, env = process.env }) {
  const childEnv = {
    ...Object.fromEntries(PASS_ENV.filter((name) => env[name] !== undefined).map((name) => [name, env[name]])),
    HOME: homeDir,
    XDG_CONFIG_HOME: join(homeDir, ".config"),
    XDG_STATE_HOME: join(homeDir, ".local", "state"),
    GH_CONFIG_DIR: join(homeDir, "gh"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  const argv = [
    "-p",
    "--permission-mode",
    "plan",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--model",
    MODEL,
    "--disallowedTools",
    disallowed,
    "--no-session-persistence",
    "--output-format",
    "json",
    ...(maxBudgetUsd !== undefined ? ["--max-budget-usd", String(maxBudgetUsd)] : []),
    "--",
    prompt,
  ];
  return { argv, env: childEnv };
}

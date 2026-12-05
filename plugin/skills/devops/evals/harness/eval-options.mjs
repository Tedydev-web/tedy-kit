import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const MODEL = "claude-opus-5-5";
export const DEFAULT_JUDGE_MODEL = "claude-sonnet-5-5";
export const ARMS = ["baseline", "with-references", "with-references-and-note"];

export function assertDistinctJudgeModel(answerModel, judgeModel, { allowSameModel = false } = {}) {
  const ans = String(answerModel ?? "").trim();
  const jdg = String(judgeModel ?? "").trim();
  if (!ans || !jdg) throw new Error("answer model and judge model must both be non-empty");
  if (!allowSameModel && ans === jdg) {
    throw new Error(`judge model (${jdg}) must be a distinct model from answer model (${ans}); pass --allow-same-model-judge only for bias probes`);
  }
}

export function evalOptions(extra = {}) {
  const { values } = parseArgs({
    options: {
      arm: { type: "string" },
      run: { type: "string", default: "1" },
      only: { type: "string", default: "" },
      scenarios: { type: "string", default: join(SKILL_DIR, "evals/scenarios.json") },
      out: { type: "string", default: process.env.DEVOPS_EVAL_DIR ?? join(tmpdir(), "devops-eval") },
      "answer-model": { type: "string", default: MODEL },
      "judge-model": { type: "string", default: DEFAULT_JUDGE_MODEL },
      "allow-same-model-judge": { type: "boolean", default: false },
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
  const outResolved = resolve(values.out);
  const home = resolve(homedir());
  if (outResolved === home || outResolved.startsWith(home + sep)) {
    throw new Error(`--out (${outResolved}) must be outside HOME (${home}) so parent CLAUDE.md files cannot leak into eval runs`);
  }
  const runDir = (id) => join(outResolved, "runs", `${values.arm}-run${values.run}`, id);
  return { ...values, out: outResolved, scenariosFile: resolve(values.scenarios), raw, doc, scenarios, runDir };
}

const PASS_ENV = ["PATH", "LANG", "TMPDIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"];

export function isolatedEvalLaunch({ homeDir, disallowed, prompt, maxBudgetUsd, model = MODEL, bare, env = process.env }) {
  const useBare = bare ?? Boolean(env.ANTHROPIC_API_KEY);
  const childEnv = {
    ...Object.fromEntries(PASS_ENV.filter((name) => env[name] !== undefined).map((name) => [name, env[name]])),
    HOME: homeDir,
    CLAUDE_CONFIG_DIR: join(homeDir, ".claude"),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    XDG_CONFIG_HOME: join(homeDir, ".config"),
    XDG_STATE_HOME: join(homeDir, ".local", "state"),
    GH_CONFIG_DIR: join(homeDir, "gh"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  const argv = [
    "-p",
    ...(useBare ? ["--bare"] : []),
    "--permission-mode",
    "plan",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--model",
    model,
    "--disallowedTools",
    disallowed,
    "--no-session-persistence",
    "--output-format",
    "json",
    ...(maxBudgetUsd !== undefined ? ["--max-budget-usd", String(maxBudgetUsd)] : []),
    "--",
    prompt,
  ];
  return { argv, env: childEnv, bare: useBare };
}

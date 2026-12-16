import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { containedLaunch } from "./arm-launch.mjs";
import { SANDBOX_MASKS, git } from "./eval-sandbox.mjs";
import { parseStream } from "./smoke-facts.mjs";
import { bundleCleanPluginDir } from "../../../../lib/verified-eval.mjs";
import { bundleDigest, knownCost, recordExecution, reportName, trialIdentity, trialPrompt, trialRoot } from "./task-evidence.mjs";

const localClaude = join(process.env.HOME ?? "", ".local", "bin", "claude");
export const CLAUDE_BIN = existsSync(localClaude) ? localClaude : "claude";
const TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Skill", "Agent", "TodoWrite"];
const ledger = (stateDir) => join(stateDir, "dev-eval", "ledger.jsonl");

export const spent = (stateDir) => existsSync(ledger(stateDir)) ? readFileSync(ledger(stateDir), "utf8").split("\n").filter(Boolean).reduce((sum, line) => sum + JSON.parse(line).cost, 0) : 0;

export function prepareRun(task, arm, n, { stateDir, evalRoot = "/var/tmp/tedy-eval", pluginSrc, model }) {
  const root = trialRoot(evalRoot, task.id, arm, n, model);
  const repo = join(root, "repo");
  const wt = join(root, "wt");
  const tarball = join(stateDir, "dev-eval", "tasks", task.id, "workspace.tar");
  mkdirSync(dirname(root), { recursive: true, mode: 0o700 });
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(repo, { recursive: true, mode: 0o700 });
  execFileSync("tar", ["-xf", tarball, "-C", repo, "./.git"]);
  writeFileSync(join(root, "excludes"), `${SANDBOX_MASKS.join("\n")}\n`);
  git(repo, ["config", "core.excludesFile", join(root, "excludes")]);
  git(repo, ["worktree", "add", "-q", "--no-checkout", wt, "-b", task.branch]);
  execFileSync("tar", ["-xf", tarball, "-C", wt, "--exclude=./.git"]);
  git(wt, ["reset", "-q"]);
  const profile = join(root, "home", ".config", "tedy");
  mkdirSync(join(profile, "projects"), { recursive: true });
  writeFileSync(join(profile, "rules.md"), "");
  writeFileSync(join(profile, "projects", "eval.json"), JSON.stringify({ name: "eval", paths: [wt], repos: [{ path: ".", role: task.role }], language: { pr_review: "en" }, tracker: false }));
  const pluginDir = arm === "no-plugin" ? undefined : join(root, "plugin");
  if (pluginDir) bundleCleanPluginDir(pluginSrc, pluginDir);
  return { root, wt, pluginDir };
}

export function runTask(task, arm, n, { stateDir, realHome, model, pluginSrc, evalRoot, env = process.env, ceiling = 60, perRun = 4, spawn = spawnSync }) {
  if (!task.accepted_by_user) throw new Error(`task ${task.id} is not accepted by the user`);
  const total = spent(stateDir);
  if (total + perRun > ceiling) throw new Error(`the ledger is at USD ${total.toFixed(2)}; another run could pass the USD ${ceiling} ceiling`);
  const identity = trialIdentity(task, stateDir, arm, n, model);
  if (existsSync(join(stateDir, "dev-eval", "reports", reportName(identity)))) throw new Error("trial already graded, choose a new run number");
  const { root, wt, pluginDir } = prepareRun(task, arm, n, { stateDir, evalRoot, pluginSrc, model });
  identity.bundle = bundleDigest(pluginDir);
  const prompt = trialPrompt(task, arm);
  const allowedTools = [...TOOLS, "Bash(git *)", ...task.bash_allow.map((command) => `Bash(${command})`), ...(pluginDir ? [`Bash(node ${pluginDir}/scripts/*)`] : [])];
  const launch = containedLaunch({ realHome, allowedTools, set: "S3", arm: arm === "kit-skill" ? "kit" : arm, model, prompt, runRoot: root, pluginDir, env, budgetUsd: perRun });
  const start = performance.now();
  const out = spawn(CLAUDE_BIN, launch.argv, { cwd: wt, env: launch.env, encoding: "utf8", timeout: 3600000, maxBuffer: 256 * 1024 * 1024 });
  const elapsedMs = Math.round(performance.now() - start);
  const reported = (() => {
    try { return parseStream(out.stdout ?? "").result?.total_cost_usd; } catch { return undefined; }
  })();
  const cost = knownCost(reported) ? reported : perRun;
  appendFileSync(ledger(stateDir), `${JSON.stringify({ id: task.id, arm, n, model, cost, cost_reported: knownCost(reported), exit: out.status, at: new Date().toISOString() })}\n`);
  recordExecution(root, identity, out, elapsedMs);
  return { root, wt, cost, exit: out.status };
}

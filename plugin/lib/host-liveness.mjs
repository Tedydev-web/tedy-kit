import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { removeManagedCodexHooks } from "./codex-build.mjs";
import { stateDir } from "./state-dir.mjs";

export function codexHooksCheck(codex) {
  let left;
  try {
    left = removeManagedCodexHooks(codex, { dryRun: true });
  } catch (error) {
    return [false, error.message];
  }
  const warning = left ? `warn codex-hooks: ${join(codex, "hooks.json")} still holds ${left} hook(s) of an older version of the kit; run \`tedy sync\` to take them out` : null;
  return [true, "no gate of the kit runs in Codex, which gets the skills and the rules only", warning];
}

function currentFolder() {
  try {
    return process.cwd();
  } catch {
    return null;
  }
}

export function claudePluginHere(env) {
  const cwd = currentFolder();
  if (!cwd) return [true, "unknown: the folder this runs in is gone"];
  const unknown = (why) => [true, `unknown in ${cwd}: ${why}`];
  let text = env.TEDY_CLAUDE_PLUGIN_LIST;
  if (text === undefined) {
    if (env.TEDY_CLAUDE_VERSION) return unknown("Claude Code was not asked, because TEDY_CLAUDE_VERSION is set");
    try {
      text = execFileSync("claude", ["plugin", "list", "--json"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000, killSignal: "SIGKILL" });
    } catch {
      return unknown("`claude plugin list --json` gave no answer");
    }
  }
  let plugins;
  try {
    plugins = JSON.parse(text);
  } catch {
    plugins = null;
  }
  if (!Array.isArray(plugins)) return unknown("`claude plugin list --json` gave no list");
  const mine = plugins.filter((plugin) => String(plugin?.id).startsWith("tedy@"));
  if (!mine.length) return [true, "not installed, so no gate and no skill of the kit runs in Claude Code"];
  const on = mine.filter((plugin) => plugin.enabled === true);
  if (!on.length) return [true, `off in ${cwd}, so no gate and no skill of the kit runs in Claude Code there`];
  const [problem] = on.flatMap((plugin) => plugin.errors ?? []);
  return [true, `on in ${cwd}`, problem ? `warn claude-plugin-here: Claude Code could not load all of the kit: ${String(problem).slice(0, 300)}` : null];
}

export function lastHookLine(env) {
  const last = new Map();
  for (const name of ["gate-log.1.jsonl", "gate-log.jsonl"]) {
    let text = "";
    try {
      text = readFileSync(join(stateDir(env), name), "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") return `last-hook: unknown, because ${name} cannot be read (${error.code})`;
    }
    for (const line of text.split("\n")) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof row?.root !== "string" || typeof row.at !== "string") continue;
      const host = row.root.endsWith("/config/plugins/tedy") ? "Antigravity" : "Claude Code";
      if (row.at > (last.get(host) ?? "")) last.set(host, row.at);
    }
  }
  const seen = ["Claude Code", "Antigravity"].filter((host) => last.has(host)).map((host) => `${host} ${last.get(host).slice(0, 16).replace("T", " ")} UTC`);
  return `last-hook: ${seen.length ? seen.join(", ") : "none"} (the last row in the gate log; a hook that lets a call pass writes no row)`;
}

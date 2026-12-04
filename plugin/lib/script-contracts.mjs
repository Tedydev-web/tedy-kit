import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome, tokenize, walkCommands } from "./shell-segments.mjs";

const KIT_SCRIPTS = real(fileURLToPath(new URL("../scripts", import.meta.url)));
const OUTPUT_REDIRECT = /^\d*(?:&>>?|>>?\|?)/;
const CONTROL = /[\x00-\x1f\x7f]/;

const SUBCOMMAND_ALLOW = {
  "project-map.mjs": new Set(["get", "resolve", "missing", "doctor", "explain", "schema", "discover"]),
  "pending.mjs": new Set(["list"]),
  "draft-lint.mjs": new Set(["check"]),
  "infra-run.mjs": new Set(["read", "preview"]),
  "outbox.mjs": new Set(["summary", "list", "stage", "clear"]),
  "undo.mjs": new Set(["list"]),
  "dual-host-smoke.mjs": new Set(["check"]),
};

const ALWAYS_ALLOW_SCRIPTS = new Set(["approval-load.mjs", "pr-execution-surface.mjs", "labels.mjs"]);

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const inside = (dir, target) => target === dir || target.startsWith(dir + sep);

function trustedScriptRoots(env = process.env) {
  const release = real(join(env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release"), "plugin", "scripts"));
  const roots = [KIT_SCRIPTS, release];
  if (env.CLAUDE_PLUGIN_ROOT) roots.push(real(join(env.CLAUDE_PLUGIN_ROOT, "scripts")));
  if (env.PLUGIN_ROOT) roots.push(real(join(env.PLUGIN_ROOT, "scripts")));
  return [...new Set(roots)];
}

export function matchesScriptContract(command, cwd = process.cwd(), { env = process.env } = {}) {
  if (typeof command !== "string" || !command.trim() || CONTROL.test(command)) return false;
  const { parts, tooDeep, unclosed } = walkCommands(command, cwd);
  if (tooDeep || unclosed || !parts.length) return false;
  const roots = trustedScriptRoots(env);
  for (const part of parts) {
    if (part.changesDir) continue;
    if (part.piped) return false;
    const tokens = tokenize(part.text);
    if (!tokens.length) continue;
    if (tokens.some((token) => OUTPUT_REDIRECT.test(token) || token.includes("$(") || token.includes("`"))) return false;
    const prog = basename(tokens[0]);
    if (prog !== "node" && prog !== basename(process.execPath)) return false;
    const scriptToken = tokens[1];
    if (!scriptToken || scriptToken.startsWith("-")) return false;
    const resolvedScript = real(resolve(part.dir, expandHome(scriptToken)));
    if (!roots.some((root) => dirname(resolvedScript) === root || inside(root, resolvedScript))) return false;
    const name = basename(resolvedScript);
    const args = tokens.slice(2);
    if (ALWAYS_ALLOW_SCRIPTS.has(name)) continue;
    if (name === "github-write.mjs") {
      if (!args.includes("--dry-run")) return false;
      continue;
    }
    if (name === "publish-batch.mjs") {
      if (!args.includes("--summary") && !args.some((arg) => arg === "--moves" || arg.startsWith("--moves="))) return false;
      continue;
    }
    const allowedVerbs = SUBCOMMAND_ALLOW[name];
    if (!allowedVerbs || !allowedVerbs.has(args[0] ?? "")) return false;
  }
  return true;
}

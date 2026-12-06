import { execFileSync } from "node:child_process";
import { secretShaped } from "./public-scan.mjs";

const LOCAL_SETTINGS = [":(glob,icase)**/.claude/settings.local.json", ":(glob,icase)**/.gemini/settings.local.json"];
const SETTINGS = [
  ":(glob,icase)**/.claude/settings*.json",
  ":(glob,icase)**/.gemini/settings*.json",
  ":(glob,icase)**/.mcp.json",
  ":(glob,icase)**/mcp_config.json",
  ":(glob,icase)**/.agents/hooks.json",
  ":(glob,icase)**/.agent/hooks.json",
  ":(glob,icase)**/_agents/hooks.json",
  ":(glob,icase)**/_agent/hooks.json",
  ":(glob,icase)**/.antigravity-plugin/*.json",
];
const PUSH_VALUE_FLAGS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const MAX_PATCH = 64 * 1024 * 1024;
const PATCH = ["log", "-p", "-U0", "--format=commit %h", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"];
const SHOWN = 5;

const SAFE_GIT_FLAGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "diff.ignoreSubmodules=all", "-c", "log.showSignature=false"];

function git(dir, args, maxBuffer = MAX_PATCH) {
  return execFileSync("git", ["-C", dir, ...SAFE_GIT_FLAGS, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
}

function tryGit(dir, args) {
  try {
    return git(dir, args);
  } catch {
    return null;
  }
}

function pushedRange(args, dir) {
  const words = args.filter((arg, at) => !arg.startsWith("-") && !PUSH_VALUE_FLAGS.has(args[at - 1]));
  const upstream = tryGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?.trim();
  const remote = words[0] ?? upstream?.split("/")[0] ?? "origin";
  const sources = args.some((arg) => arg === "--all" || arg === "--mirror") ? ["--branches"] : words.slice(1).map((refspec) => refspec.replace(/^\+/, "").split(":")[0]).filter(Boolean);
  return [...(sources.length ? sources : ["HEAD"]), "--not", `--remotes=${remote}`];
}

export function secretLines(patch) {
  const found = [];
  let commit = "";
  let file = null;
  let inHunk = false;
  let number = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("commit ")) {
      commit = line.slice("commit ".length);
      file = null;
      inHunk = false;
    } else if (line.startsWith("diff --git ")) {
      file = null;
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ b/")) file = line.slice("+++ b/".length);
    else if (line.startsWith("@@")) {
      inHunk = true;
      number = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    } else if (inHunk && file && line.startsWith("+")) {
      if (secretShaped(line.slice(1))) found.push({ file, line: number, commit });
      number += 1;
    }
  }
  return found;
}

export function pushedSettingsLeak(args, dir) {
  const range = pushedRange(args, dir);
  const local = tryGit(dir, ["log", "--format=", "--name-only", "--no-renames", "--diff-filter=d", ...range, "--", ...LOCAL_SETTINGS])?.split("\n").find(Boolean);
  if (local) return `tedy gate: this push is refused because its commits add or change \`${local}\`. Rule: a settings.local.json holds one person's permissions, which can carry tokens, and never goes to a remote. Remove it from the unpushed commits (\`git rm --cached\`, add it to .gitignore, then amend or rebase), and push again.`;
  const patch = tryGit(dir, [...PATCH, ...range, "--", ...SETTINGS]);
  const file = patch ? secretLines(patch)[0]?.file : null;
  if (file) return `tedy gate: this push is refused because its commits add a secret-looking value to \`${file}\`. Rule: no token, key or password goes into a host settings or MCP config file. Move the value to an environment variable or the user's own settings, remove it from the unpushed commits (amend or rebase), and push again; rotate it if it ever left this machine.`;
  return null;
}

export function pushedSecrets(args, dir, maxBuffer = MAX_PATCH) {
  let patch;
  try {
    patch = git(dir, [...PATCH, ...pushedRange(args, dir)], maxBuffer);
  } catch (error) {
    if (error.code !== "ENOBUFS") return null;
    return "tedy gate: the commits this push sends are too large to scan for secret-looking values. Allow it only if the user knows what this push carries.";
  }
  const places = [...new Set(secretLines(patch).map((hit) => `\`${hit.file}:${hit.line}\` (commit ${hit.commit})`))];
  if (!places.length) return null;
  const more = places.length > SHOWN ? ` and ${places.length - SHOWN} more` : "";
  return `tedy gate: this push carries secret-looking values, added at ${places.slice(0, SHOWN).join(", ")}${more}. Rule: no token, key or password goes to a remote. Allow it only if the user confirms every one is a test fixture or a public value; otherwise take it out of the unpushed commits (amend or rebase), and rotate it if it is real.`;
}

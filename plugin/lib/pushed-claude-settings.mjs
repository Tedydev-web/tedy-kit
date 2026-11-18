import { execFileSync } from "node:child_process";
import { secretShaped } from "./public-scan.mjs";

const LOCAL_SETTINGS = ":(glob,icase)**/.claude/settings.local.json";
const SETTINGS = ":(glob,icase)**/.claude/settings*.json";
const MORE_SECRET_SHAPES = /\bgithub_pat_\w{20,}|\bxox[abposr]-[\w-]{10,}/;
const PUSH_VALUE_FLAGS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);

function tryGit(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, "-c", "core.quotePath=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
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

function fileWithSecret(patch) {
  let file = null;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = null;
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ b/")) file = line.slice("+++ b/".length);
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && file && line.startsWith("+") && (secretShaped(line.slice(1)) || MORE_SECRET_SHAPES.test(line))) return file;
  }
  return null;
}

export function pushedSettingsLeak(args, dir) {
  const range = pushedRange(args, dir);
  const local = tryGit(dir, ["log", "--format=", "--name-only", "--no-renames", "--diff-filter=d", ...range, "--", LOCAL_SETTINGS])?.split("\n").find(Boolean);
  if (local) return `tedy gate: this push is refused because its commits add or change \`${local}\`. Rule: a .claude/settings.local.json holds one person's permissions, which can carry tokens, and never goes to a remote. Remove it from the unpushed commits (\`git rm --cached\`, add it to .gitignore, then amend or rebase), and push again.`;
  const patch = tryGit(dir, ["log", "-p", "--format=", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", ...range, "--", SETTINGS]);
  const file = patch ? fileWithSecret(patch) : null;
  if (file) return `tedy gate: this push is refused because its commits add a secret-looking value to \`${file}\`. Rule: no token, key or password goes into a .claude/settings*.json. Move the value to an environment variable or the user's own settings, remove it from the unpushed commits (amend or rebase), and push again; rotate it if it ever left this machine.`;
  return null;
}

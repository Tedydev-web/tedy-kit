import { execFileSync } from "node:child_process";
import { secretShaped } from "./public-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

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
const PATCH = ["-c", "core.bigFileThreshold=512m", "log", "-p", "-U0", "--root", "--no-relative", "--format=commit %h", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"];
const SHOWN = 5;

function git(dir, args, maxBuffer = MAX_PATCH, extraEnv = {}) {
  return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer,
    env: scrubGitEnv(process.env, extraEnv),
  });
}

function tryGit(dir, args, extraEnv) {
  try {
    return git(dir, args, MAX_PATCH, extraEnv);
  } catch {
    return null;
  }
}

function patchOf(args, run) {
  const patch = run([...PATCH, ...args]);
  if (!patch || !/^Binary files .* differ$/m.test(patch)) return patch;
  const GIT_ATTR_SOURCE = run(["hash-object", "-t", "tree", "/dev/null"])?.trim();
  return patch + (run(["-c", "core.attributesFile=/dev/null", ...PATCH, ...args], { GIT_ATTR_SOURCE }) ?? "");
}

function pushedRange(args, dir) {
  const words = args.filter((arg, at) => !arg.startsWith("-") && !PUSH_VALUE_FLAGS.has(args[at - 1]));
  const upstream = tryGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?.trim();
  const remote = words[0] ?? upstream?.split("/")[0] ?? "origin";
  const refspecs = words.slice(1).filter((word) => word !== "tag").map((refspec) => refspec.replace(/^\+/, ""));
  const sent = refspecs.filter((refspec) => !/^:./.test(refspec));
  const deletes = args.some((arg, at) => (arg === "-d" || arg === "--delete") && !PUSH_VALUE_FLAGS.has(args[at - 1]));
  if (deletes || (refspecs.length && !sent.length)) return null;
  const commitOrHead = (name) => (tryGit(dir, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]) ? name : "HEAD");
  const sources = args.some((arg) => /^--(?:all|branches|mirror)$/.test(arg)) ? ["--branches"] : sent.map((refspec) => refspec.split(":")[0]).filter(Boolean).map(commitOrHead);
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
  if (!range) return null;
  const local = tryGit(dir, ["log", "--format=", "--name-only", "--no-renames", "--diff-filter=d", ...range, "--", ...LOCAL_SETTINGS])?.split("\n").find(Boolean);
  if (local) return `tedy gate: this push is refused because its commits add or change \`${local}\`. Rule: a settings.local.json holds one person's permissions, which can carry tokens, and never goes to a remote. Remove it from the unpushed commits (\`git rm --cached\`, add it to .gitignore, then amend or rebase), and push again.`;
  const patch = patchOf([...range, "--", ...SETTINGS], (command, env) => tryGit(dir, command, env));
  const file = patch ? secretLines(patch)[0]?.file : null;
  if (file) return `tedy gate: this push is refused because its commits add a secret-looking value to \`${file}\`. Rule: no token, key or password goes into a host settings or MCP config file. Move the value to an environment variable or the user's own settings, remove it from the unpushed commits (amend or rebase), and push again; rotate it if it ever left this machine.`;
  return null;
}

export function pushedSecrets(args, dir, maxBuffer = MAX_PATCH) {
  const range = pushedRange(args, dir);
  if (!range) return null;
  let tooLarge = false;
  const patch = patchOf([...range, "--"], (command, env) => {
    try {
      return git(dir, command, maxBuffer, env);
    } catch (error) {
      tooLarge ||= error.code === "ENOBUFS";
      return null;
    }
  });
  const places = [...new Set(secretLines(patch ?? "").map((hit) => `\`${hit.file}:${hit.line}\` (commit ${hit.commit})`))];
  if (!places.length) return tooLarge ? "tedy gate: the commits this push sends are too large to scan for secret-looking values. Allow it only if the user knows what this push carries." : null;
  const more = `${places.length > SHOWN ? ` and ${places.length - SHOWN} more` : ""}${tooLarge ? "; the rest is too large to scan" : ""}`;
  return `tedy gate: this push carries secret-looking values, added at ${places.slice(0, SHOWN).join(", ")}${more}. Rule: no token, key or password goes to a remote. Allow it only if the user confirms every one is a test fixture or a public value; otherwise take it out of the unpushed commits (amend or rebase), and rotate it if it is real.`;
}

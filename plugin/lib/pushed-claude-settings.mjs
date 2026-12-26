import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { secretShaped } from "./public-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const LOCAL_SETTINGS = [":(top,glob,icase)**/.claude/settings.local.json", ":(top,glob,icase)**/.gemini/settings.local.json"];
const SETTINGS = [
  ":(top,glob,icase)**/.claude/settings*.json",
  ":(top,glob,icase)**/.gemini/settings*.json",
  ":(top,glob,icase)**/.mcp.json",
  ":(top,glob,icase)**/mcp_config.json",
  ":(top,glob,icase)**/.agents/hooks.json",
  ":(top,glob,icase)**/.agent/hooks.json",
  ":(top,glob,icase)**/_agents/hooks.json",
  ":(top,glob,icase)**/_agent/hooks.json",
  ":(top,glob,icase)**/.antigravity-plugin/*.json",
];
const MOVES_BRANCHES = new Set(["branch", "checkout", "cherry-pick", "merge", "rebase", "reset", "switch", "symbolic-ref", "tag", "update-ref", "worktree"]);
const LISTS_OR_DELETES = /^(?:-[dDl]|--(?:contains|delete|list|merged|no-merged|points-at))$/;
const PUSH_VALUE_FLAGS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const MAX_PATCH = 64 * 1024 * 1024;
const PATCH = ["-c", "core.bigFileThreshold=512m", "log", "-p", "-U0", "--inter-hunk-context=0", "--root", "--no-relative", "--format=commit %h", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"];
const SHOWN = 5;
const APART = "The same command may move branches before this push, or the branch name is not written out, so the gate cannot tell what the push sends. Run what comes before it first, then the push as a command of its own with the name written out.";

function git(dir, args, maxBuffer = MAX_PATCH, extraEnv = {}, input = "") {
  return execFileSync("git", [...SAFE_GIT_FLAGS, "--no-replace-objects", "-C", dir, ...args], {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "ignore"],
    maxBuffer,
    env: scrubGitEnv(process.env, extraEnv),
  });
}

function tryGit(dir, args, extraEnv, input) {
  try {
    return git(dir, args, MAX_PATCH, extraEnv, input);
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

function movesBranches([verb, ...rest]) {
  if (!MOVES_BRANCHES.has(verb) || !rest.some((word) => word === "-" || !word.startsWith("-"))) return false;
  if (verb === "worktree") return rest[0] === "add";
  if (verb === "branch" || verb === "tag") return !rest.some((word) => LISTS_OR_DELETES.test(word));
  return !((verb === "checkout" || verb === "reset") && rest.includes("--") && rest.at(-1) !== "--");
}

function commitsAmong(words, dir) {
  const kinds = tryGit(dir, ["cat-file", "--batch-check=%(objecttype)"], {}, words.map((word) => `${word}^{commit}\n`).join(""))?.split("\n");
  return kinds && words.filter((_, at) => kinds[at] === "commit");
}

function pushOf(args, dir, earlier) {
  const words = args.filter((arg, at) => !arg.startsWith("-") && !PUSH_VALUE_FLAGS.has(args[at - 1]));
  const refspecs = words.slice(1).filter((word) => word !== "tag").map((refspec) => refspec.replace(/^\+/, ""));
  const sent = refspecs.filter((refspec) => !/^:[^:]+$/.test(refspec));
  const deletes = args.findLast((arg, at) => /^(?:-d|--(?:no-)?delete)$/.test(arg) && !PUSH_VALUE_FLAGS.has(args[at - 1]));
  if ((deletes && deletes !== "--no-delete") || (refspecs.length && !sent.length)) return null;
  const moves = earlier.filter((call) => movesBranches(call.words));
  const repository = existsSync(dir) ? dir : moves.findLast((move) => move.words[0] === "worktree")?.dir;
  if (!repository) return null;
  const names = sent.map((refspec) => refspec.split(":")[0]).filter(Boolean);
  const unsure = moves.length > 0 || names.some((name) => /[$`]/.test(name));
  const heads = [...new Set(moves.map((move) => move.dir))].filter((folder) => folder !== repository).map((folder) => tryGit(folder, ["rev-parse", "HEAD"])?.trim());
  const asked = ["HEAD", ...names, ...heads, ...moves.flatMap((move) => move.words.slice(1))].map((word) => (word === "-" ? "@{-1}" : word)).filter((word) => word && !word.includes("\n"));
  const commits = new Set(commitsAmong(asked, repository) ?? commitsAmong(asked.filter((word) => word === "@{-1}" || !/[{:]/.test(word)), repository));
  const branches = args.some((arg) => /^--(?:all|branches|mirror)$/.test(arg)) || names.some((name) => name.includes("*")) ? ["--branches"] : [];
  const known = unsure || !(names.length || branches.length) ? [...commits] : names.filter((name) => commits.has(name));
  const sources = [...known, ...branches];
  if (!sources.length) return null;
  const upstream = tryGit(repository, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?.trim();
  return { repository, unsure, range: [...sources, "--not", `--remotes=${words[0] ?? upstream?.split("/")[0] ?? "origin"}`] };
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
    } else if (!inHunk && line.startsWith("+++ b/")) file = line.slice("+++ b/".length).replace(/\t$/, "");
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

function secretPlaces({ repository, range }, maxBuffer = MAX_PATCH) {
  let tooLarge = false;
  const patch = patchOf([...range, "--"], (command, env) => {
    try {
      return git(repository, command, maxBuffer, env);
    } catch (error) {
      tooLarge ||= error.code === "ENOBUFS";
      return null;
    }
  });
  const places = [...new Set(secretLines(patch ?? "").map((hit) => `\`${hit.file}:${hit.line}\` (commit ${hit.commit})`))];
  const more = `${places.length > SHOWN ? ` and ${places.length - SHOWN} more` : ""}${tooLarge ? "; the rest is too large to scan" : ""}`;
  return { tooLarge, places: places.length ? `${places.slice(0, SHOWN).join(", ")}${more}` : null };
}

export function pushRefusal(args, dir, earlier = []) {
  const push = pushOf(args, dir, earlier);
  if (!push) return null;
  const { repository, range, unsure } = push;
  const local = tryGit(repository, ["log", "--root", "--no-relative", "--format=", "--name-only", "--no-renames", "--diff-filter=d", ...range, "--", ...LOCAL_SETTINGS])?.split("\n").find(Boolean);
  if (local && unsure) return `tedy gate: a commit this push may send adds or changes \`${local}\`. ${APART}`;
  if (local) return `tedy gate: this push is refused because its commits add or change \`${local}\`. Rule: a settings.local.json holds one person's permissions, which can carry tokens, and never goes to a remote. Remove it from the unpushed commits (\`git rm --cached\`, add it to .gitignore, then amend or rebase), and push again.`;
  if (unsure) {
    const { places, tooLarge } = secretPlaces(push);
    if (places) return `tedy gate: the commits this push may send carry secret-looking values, added at ${places}. ${APART}`;
    return tooLarge ? `tedy gate: the commits this push may send are too large to scan for secret-looking values. ${APART}` : null;
  }
  const patch = patchOf([...range, "--", ...SETTINGS], (command, env) => tryGit(repository, command, env));
  const file = patch ? secretLines(patch)[0]?.file : null;
  if (file) return `tedy gate: this push is refused because its commits add a secret-looking value to \`${file}\`. Rule: no token, key or password goes into a host settings or MCP config file. Move the value to an environment variable or the user's own settings, remove it from the unpushed commits (amend or rebase), and push again; rotate it if it ever left this machine.`;
  return null;
}

export function pushedSecrets(args, dir, earlier = [], maxBuffer = MAX_PATCH) {
  const push = pushOf(args, dir, earlier);
  if (!push || push.unsure) return null;
  const { places, tooLarge } = secretPlaces(push, maxBuffer);
  if (places) return `tedy gate: this push carries secret-looking values, added at ${places}. Rule: no token, key or password goes to a remote. Allow it only if the user confirms every one is a test fixture or a public value; otherwise take it out of the unpushed commits (amend or rebase), and rotate it if it is real.`;
  return tooLarge ? "tedy gate: the commits this push sends are too large to scan for secret-looking values. Allow it only if the user knows what this push carries." : null;
}

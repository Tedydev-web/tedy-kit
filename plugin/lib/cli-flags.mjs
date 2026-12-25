export function parseFlags(args, { boolean = ["dry-run"], value = null } = {}) {
  const boolSet = new Set(boolean);
  const valSet = Array.isArray(value) ? new Set(value) : null;
  const positional = [];
  const flags = {};
  const unknownFlags = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") {
      positional.push(...args.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--") || arg.length === 2) {
      positional.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf("=");
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      const val = arg.slice(eqIdx + 1);
      if (boolSet.has(key)) {
        if (val === "true" || val === "false") flags[key] = val === "true";
        else unknownFlags.push(arg);
      } else if (valSet && !valSet.has(key)) {
        unknownFlags.push(arg);
      } else {
        flags[key] = val;
      }
      continue;
    }
    const key = arg.slice(2);
    if (boolSet.has(key)) {
      flags[key] = true;
    } else if (valSet && !valSet.has(key)) {
      unknownFlags.push(arg);
    } else if (valSet && valSet.has(key)) {
      if (index + 1 >= args.length) unknownFlags.push(arg);
      else flags[key] = args[(index += 1)];
    } else if (index + 1 >= args.length || args[index + 1].startsWith("--")) {
      unknownFlags.push(arg);
    } else {
      flags[key] = args[(index += 1)];
    }
  }
  return { positional, flags, unknownFlags };
}

export const GITHUB_WRITE_DRY_RUN_VERBS = Object.freeze(["post", "pr-body"]);

export const githubWriteDryRun = (verb, flags) => GITHUB_WRITE_DRY_RUN_VERBS.includes(verb) && flags["dry-run"] === true;

const STASH_MESSAGE = /^(-[a-zA-Z]*m|--message(=|$))/;
const PR_CREATE_VALUE_FLAGS = new Set(["-t", "--title", "-b", "--body", "-F", "--body-file", "-B", "--base", "-H", "--head", "-a", "--assignee", "-l", "--label", "-m", "--milestone", "-p", "--project", "-r", "--reviewer", "-T", "--template"]);

export function isDraft(args) {
  for (let index = 0; index < args.length; index += 1) {
    if (PR_CREATE_VALUE_FLAGS.has(args[index])) index += 1;
    else if (args[index] === "--draft" || args[index] === "--draft=true" || /^-d[A-Za-z]*$/.test(args[index])) return true;
  }
  return false;
}

export function prHead(args) {
  let head = null;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    const inline = word.match(/^(?:--head=|-[dfwe]*H=?)(.*)$/)?.[1];
    if (word === "--head" || inline === "" || PR_CREATE_VALUE_FLAGS.has(word)) index += 1;
    const value = word === "--head" || inline === "" ? args[index] : inline;
    if (value !== undefined) head = value.slice(value.indexOf(":") + 1);
  }
  return head;
}

export function stashVerdict(after) {
  const end = after.indexOf("--");
  const preSep = end < 0 ? after : after.slice(0, end);
  if (preSep.some((word) => word === "-h" || word === "--help")) return null;
  const verb = after[0];
  if (verb === "drop" || verb === "clear") return { ask: `tedy gate: \`git stash ${verb}\` deletes from the one stash list that every worktree and session of this repository shares. Allow it only if the user asked for it.` };
  if (verb !== undefined && verb !== "push" && verb !== "save" && !verb.startsWith("-")) return null;
  const named = preSep.some((word) => STASH_MESSAGE.test(word)) || (verb === "save" && preSep.slice(1).some((word) => !word.startsWith("-")));
  return named ? null : { rewrite: "tedy gate: a stash without a message lands unnamed on the one stash list that every worktree and session of this repository shares, where another session can pop or drop it. Name it with `git stash push -m <tag>` and restore that entry with `git stash apply`, or keep the work in a WIP commit on your branch." };
}

export function withoutRepoFlags(args) {
  const kept = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "-R" || args[index] === "--repo") index += 1;
    else if (!/^(-R.|--repo=)/.test(args[index])) kept.push(args[index]);
  }
  return kept;
}

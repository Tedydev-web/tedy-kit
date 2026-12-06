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

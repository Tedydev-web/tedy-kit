const CREATES = {
  checkout: /^(?:-[a-zA-Z0-9]*?[bB]|--orphan(?:=|$))(.*)$/,
  switch: /^(?:-[a-zA-Z]*?[cC]|--(?:force-)?create(?:=|$)|--orphan(?:=|$))(.*)$/,
};
const SWITCH_VALUE_FLAGS = new Set(["--conflict", "--inter-hunk-context", "--pathspec-from-file", "--unified", "-U"]);
const REBASE_VALUE_FLAGS = new Set(["--empty", "--exec", "--onto", "--strategy", "--strategy-option", "--whitespace", "-C", "-X", "-s", "-x"]);
const TRACKS = /^(?:--track(?:=|$)|-[a-z]*t[a-z]*$)/;
const DETACHES = /^(?:--detach$|-[a-z]*d[a-z]*$)/;
const RENAMES = /^(?:--move$|-[a-zA-Z]*[mM][a-zA-Z]*$)/;
const NOT_LITERAL = /[$`]/;

const namesIn = (args, valueFlags) => args.filter((word, at) => (word === "-" || !word.startsWith("-")) && !valueFlags.has(args[at - 1]));

function switchedTo(verb, args, previous, isPath) {
  const at = args.findIndex((word) => word !== "--" && CREATES[verb].test(word));
  if (at !== -1) return CREATES[verb].exec(args[at])[1] || args[at + 1];
  const cut = args.indexOf("--");
  if (verb === "checkout" && cut !== -1 && cut < args.length - 1) return undefined;
  const names = namesIn(args, SWITCH_VALUE_FLAGS);
  if (names.length !== 1) return undefined;
  const [name] = names;
  if (name === "-" || name === "@{-1}") return previous;
  if (name.startsWith("@{-")) return null;
  if (verb === "checkout" && isPath(name)) return undefined;
  if (args.some((word) => DETACHES.test(word))) return "HEAD";
  return args.some((word) => TRACKS.test(word)) ? name.replace(/^(?:refs\/)?(?:remotes\/)?[^/]+\//, "") : name;
}

const MOVES = {
  checkout: (args, _, previous, isPath) => switchedTo("checkout", args, previous, isPath),
  switch: (args, _, previous) => switchedTo("switch", args, previous),
  branch: (args, head) => {
    const names = namesIn(args, new Set());
    if (!args.some((word) => RENAMES.test(word)) || !names.length) return undefined;
    return names.length === 1 || names[0] === head || NOT_LITERAL.test(names[0]) ? names.at(-1) : undefined;
  },
  "symbolic-ref": (args) => (args.includes("HEAD") ? args[args.indexOf("HEAD") + 1]?.replace(/^refs\/heads\//, "") : undefined),
  rebase: (args) => {
    const names = namesIn(args, REBASE_VALUE_FLAGS);
    return names.length === 2 ? names[1] : undefined;
  },
};

export const movesHead = ([verb]) => Object.hasOwn(MOVES, verb ?? "");

export function branchAfter(calls, current, previous, isPath) {
  let head = current;
  let before = previous;
  let moved;
  for (const { dir, words: [verb, ...args] } of calls) {
    const next = MOVES[verb](args, head, before, (name) => isPath(dir, name));
    if (next === undefined) continue;
    moved = next === null || NOT_LITERAL.test(next) ? null : next;
    before = head;
    head = moved;
  }
  return moved;
}

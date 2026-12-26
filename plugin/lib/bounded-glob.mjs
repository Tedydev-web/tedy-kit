import { matchesGlob } from "node:path";

const MAX_BRACES = 16;
const MAX_EXPANSIONS = 1000;
const MAX_BRACKET_WORK = 4_000_000;

export function boundedGlobMatch(path, pattern) {
  const braces = pattern.split("{").length - 1;
  const expansions = pattern.split(",").length ** braces;
  if (braces > MAX_BRACES || expansions > MAX_EXPANSIONS) return false;
  return expansions * (pattern.split("[").length - 1) ** 2 > MAX_BRACKET_WORK || matchesGlob(path, pattern);
}

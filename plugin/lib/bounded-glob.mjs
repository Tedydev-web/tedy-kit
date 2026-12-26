import { matchesGlob } from "node:path";

const MAX_BRACES = 16;
const MAX_EXPANSIONS = 1000;

export function boundedGlobMatch(path, pattern) {
  const braces = pattern.split("{").length - 1;
  if (braces > MAX_BRACES || pattern.split(",").length ** braces > MAX_EXPANSIONS) return false;
  const open = pattern.lastIndexOf("]") + 1;
  return matchesGlob(path, pattern.slice(0, open) + pattern.slice(open).replaceAll("[", "[[]"));
}

import { matchesGlob } from "node:path";

const MAX_BRACES = 16;
const MAX_EXPANSIONS = 1000;
const MAX_OPEN_WORK = 1_000_000;
const CLOSED_CLASS = /\[[^[\]\\:]*\]/g;
const GLOB_START = /[*?[{\\]|[@+!]\(/;
const NOTHING = { forms: 1, open: 0, length: 0 };

const both = (a, b) => ({ forms: a.forms * b.forms, open: a.open + b.open, length: a.length + b.length });
const either = (a, b) => ({ forms: a.forms + b.forms, open: Math.max(a.open, b.open), length: Math.max(a.length, b.length) });

function openBrackets(piece) {
  let left = piece;
  for (let shorter = left.replace(CLOSED_CLASS, ""); shorter !== left; shorter = left.replace(CLOSED_CLASS, "")) left = shorter;
  return left.split("[").length - 1;
}

const sizeOfText = (text) => ({ forms: 1, open: text.split("/").reduce((sum, piece) => sum + openBrackets(piece), 0), length: text.length });

function sizeOf(tokens, inside = false) {
  let flat = NOTHING;
  let choice = NOTHING;
  let choices = null;
  const close = () => {
    choices = choices ? either(choices, choice) : choice;
  };
  while (tokens.length) {
    const token = tokens.pop();
    if (inside && token === "}") {
      close();
      return choices;
    }
    const whole = token === "{" ? sizeOf(tokens, true) : sizeOfText(token);
    flat = both(flat, whole);
    const [first, ...rest] = inside && token !== "{" ? token.split(",").map(sizeOfText) : [whole];
    choice = both(choice, first);
    for (const next of rest) {
      close();
      choice = next;
    }
  }
  return flat;
}

function bracketWork(pattern) {
  const { forms, open, length } = sizeOf(pattern.split(/([{}])/).reverse());
  return forms * open * length;
}

function literalFolder(pattern) {
  const start = pattern.search(GLOB_START);
  const literal = start < 0 ? pattern : pattern.slice(0, start);
  return literal.slice(0, literal.lastIndexOf("/") + 1);
}

export function boundedGlobMatch(path, pattern) {
  const braces = pattern.split("{").length - 1;
  if (braces > MAX_BRACES || pattern.split(",").length ** braces > MAX_EXPANSIONS) return false;
  if (!path.toLowerCase().startsWith(literalFolder(pattern).toLowerCase())) return false;
  return bracketWork(pattern) > MAX_OPEN_WORK || matchesGlob(path, pattern);
}

const BOOLEAN_FLAGS = new Set(["apply", "delete", "dry-run", "point", "screenshot", "summary", "whole-frame"]);

export function parseArgs(args) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (!word.startsWith("--")) positional.push(word);
    else if (word.includes("=")) flags[word.slice(2, word.indexOf("="))] = word.slice(word.indexOf("=") + 1);
    else if (BOOLEAN_FLAGS.has(word.slice(2)) || args[index + 1] === undefined || args[index + 1].startsWith("--")) flags[word.slice(2)] = true;
    else flags[word.slice(2)] = args[(index += 1)];
  }
  return { positional, flags };
}

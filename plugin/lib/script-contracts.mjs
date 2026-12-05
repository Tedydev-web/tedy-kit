import { real, resolveTrustedCli } from "./cli-registry.mjs";
import { expandHome, tokenize, walkCommands } from "./shell-segments.mjs";

const REDIRECT_TOKEN = /^\d*(?:&>>?|[<>])/;
const CONTROL = /[\x00-\x1f\x7f]/;
const ALLOWED_NODE_BINS = new Set([
  "node",
  process.execPath,
  real(process.execPath),
  "/usr/bin/node",
  "/usr/local/bin/node",
  "/opt/homebrew/bin/node",
]);

export function matchesScriptContract(command, cwd = process.cwd(), { env = process.env } = {}) {
  if (typeof command !== "string" || !command.trim() || CONTROL.test(command)) return false;
  const { parts, tooDeep, unclosed } = walkCommands(command, cwd);
  if (tooDeep || unclosed || !parts.length) return false;
  let sawScript = false;
  for (const part of parts) {
    if (part.piped) return false;
    const tokens = tokenize(part.text);
    if (!tokens.length) continue;
    if (tokens.some((token) => REDIRECT_TOKEN.test(token) || token.includes("$(") || token.includes("`"))) return false;
    if (part.changesDir) continue;
    const prog = expandHome(tokens[0]);
    if (!ALLOWED_NODE_BINS.has(prog)) return false;
    const scriptToken = tokens[1];
    if (!scriptToken || scriptToken.startsWith("-")) return false;
    const parsed = resolveTrustedCli(tokens, part.dir, { env });
    if (!parsed?.isPureRead) return false;
    sawScript = true;
  }
  return sawScript;
}

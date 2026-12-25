import { appendFileSync, closeSync, existsSync, mkdirSync, readFileSync, readSync } from "node:fs";
import { join, resolve } from "node:path";
import { logGate, openRegularFileReadOnly } from "./hook-io.mjs";
import { expandHome } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";

const PLAN_PATH = /(?<![\w$}./~@+:-])(?:[\w.~@+-]*\/)*plans\/(?:[\w.@+-]+\/)*[\w@+-][\w.@+-]*/g;
const LITERAL_CD = /(?:^|[;&|\n])\s*cd\s+(["']?)([^\s"';&|$`]+)\1/g;
const TITLE_ROW = /"type":"(?:custom-title|ai-title|agent-name)"/;
const TITLE_TAIL_BYTES = 256 * 1024;

const ownersFile = (state) => join(state, "plan-owners.jsonl");

function namedPaths(input) {
  const cwd = input.cwd ?? process.cwd();
  if (input.tool_name === "Write") return [resolve(cwd, String(input.tool_input?.file_path ?? ""))];
  const command = String(input.tool_input?.command ?? "");
  const moves = [...command.matchAll(LITERAL_CD)];
  return [...command.matchAll(PLAN_PATH)].map((match) => {
    const base = moves.filter((move) => move.index < match.index).reduce((dir, move) => resolve(dir, expandHome(move[2])), cwd);
    return resolve(base, expandHome(match[0]));
  });
}

export function recordOwners(input, { state = stateDir() } = {}) {
  try {
    const fresh = [...new Set(namedPaths(input))].filter((path) => path.includes("/plans/") && !existsSync(path));
    if (!fresh.length || !input.session_id) return;
    mkdirSync(state, { recursive: true });
    const at = new Date().toISOString();
    appendFileSync(ownersFile(state), fresh.map((path) => `${JSON.stringify({ at, path, session: input.session_id, transcript: input.transcript_path ?? null })}\n`).join(""), { mode: 0o600 });
  } catch (error) {
    logGate({ hook: "plan-owners", decision: "skip-on-error", error: error.message });
  }
}

export function readOwners(state = stateDir()) {
  const owners = new Map();
  let text;
  try {
    text = readFileSync(ownersFile(state), "utf8");
  } catch {
    return owners;
  }
  for (const line of text.split("\n")) {
    try {
      const { path, session, transcript } = JSON.parse(line);
      if (path && session) owners.set(path, { session, transcript });
    } catch {
      continue;
    }
  }
  return owners;
}

function readTail(file) {
  const { fd, stat } = openRegularFileReadOnly(file);
  try {
    const length = Math.min(stat.size, TITLE_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, stat.size - length);
    return buffer.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function sessionTitle(transcript) {
  if (!transcript) return "";
  try {
    for (const line of readTail(transcript).split("\n").reverse()) {
      if (!TITLE_ROW.test(line)) continue;
      try {
        const row = JSON.parse(line);
        const title = row.customTitle ?? row.aiTitle ?? row.agentName;
        if (title) return String(title);
      } catch {
        continue;
      }
    }
  } catch {
    return "";
  }
  return "";
}

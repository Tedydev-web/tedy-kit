import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STAGED_TTL_MS, canonicalCwd, outboxDir, pruneActiveSession, stageAction, stageBundle } from "./action-grant.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { stateDir } from "./state-dir.mjs";

const sanitizeSession = (value) => String(value ?? "").replace(/[^A-Za-z0-9_.-]/g, "_") || "default";
const SAFE_BARE_SHELL_ARG = /^[A-Za-z0-9_./:@=+,%-]+$/;
const DOUBLE_QUOTE_UNSAFE = /["$`\\\n\r]/;
const ENV_ASSIGN_ARG = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;

export function formatShellArg(arg) {
  const text = String(arg ?? "");
  if (text.length > 0 && SAFE_BARE_SHELL_ARG.test(text)) return text;
  if (!DOUBLE_QUOTE_UNSAFE.test(text)) return `"${text}"`;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

export function joinShellArgs(args) {
  if (!Array.isArray(args) || args.length === 0) return "";
  if (args.length === 1) return String(args[0] ?? "").trim();
  let leadingEnv = true;
  return args
    .map((arg) => {
      const text = String(arg ?? "");
      if (leadingEnv) {
        const match = ENV_ASSIGN_ARG.exec(text);
        if (match) return `${match[1]}=${formatShellArg(match[2])}`;
        leadingEnv = false;
      }
      return formatShellArg(text);
    })
    .join(" ")
    .trim();
}

function cwdMatchesScope(cwd, recordedCwd) {
  if (!cwd || !recordedCwd) return false;
  const a = canonicalCwd(cwd);
  const b = canonicalCwd(recordedCwd);
  return a === b || (b !== "/" && a.startsWith(`${b}/`));
}

function resolveOutboxSession(explicit, { state = stateDir(), verb = "summary", cwd = process.cwd(), now = Date.now() } = {}) {
  if (explicit) return sanitizeSession(explicit);
  if (verb === "stage") return "default";
  const dir = outboxDir(state);
  if (!existsSync(dir)) return "default";
  const normCwd = canonicalCwd(cwd);
  try {
    const activeFile = join(dir, "_active.json");
    if (existsSync(activeFile)) {
      const active = JSON.parse(readFileSync(activeFile, "utf8"));
      const byCwd = active?.byCwd && typeof active.byCwd === "object" ? active.byCwd : null;
      if (byCwd) {
        const freshEntries = Object.entries(byCwd).filter(
          ([, entry]) => entry?.session && typeof entry?.updatedAt === "number" && now - entry.updatedAt < STAGED_TTL_MS,
        );
        const exact = byCwd[normCwd];
        const exactCandidate = sanitizeSession(exact?.session);
        if (exact && typeof exact.updatedAt === "number" && now - exact.updatedAt < STAGED_TTL_MS && exactCandidate !== "default" && existsSync(join(dir, `${exactCandidate}.json`))) {
          return exactCandidate;
        }
        const scopedMatches = freshEntries
          .filter(([recordedDir]) => cwdMatchesScope(normCwd, recordedDir))
          .sort((a, b) => canonicalCwd(b[0]).length - canonicalCwd(a[0]).length || (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
        for (const [, entry] of scopedMatches) {
          const scopedCandidate = sanitizeSession(entry.session);
          if (scopedCandidate !== "default" && existsSync(join(dir, `${scopedCandidate}.json`))) {
            return scopedCandidate;
          }
        }
        return "default";
      }
      const candidate = sanitizeSession(active?.session);
      const activeFresh = typeof active?.updatedAt !== "number" || now - active.updatedAt < STAGED_TTL_MS;
      if (activeFresh && candidate !== "default" && existsSync(join(dir, `${candidate}.json`))) {
        if (!active?.cwd || cwdMatchesScope(normCwd, active.cwd)) return candidate;
        return "default";
      }
      return "default";
    }
  } catch {}
  let bestSession = "default";
  let bestTime = -1;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") || name.startsWith("_")) continue;
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (parsed?.cwd && !cwdMatchesScope(normCwd, parsed.cwd)) continue;
      const activeItems = (Array.isArray(parsed?.items) ? parsed.items : []).filter((item) => typeof item?.expiresAt === "number" && item.expiresAt > now);
      if (!activeItems.length) continue;
      const updated = Number(parsed?.updatedAt ?? 0);
      if (updated > bestTime) {
        bestTime = updated;
        bestSession = name.slice(0, -5);
      }
    }
  } catch {}
  return bestSession;
}

function parseCli(argv, state = stateDir()) {
  const [verb = "summary", ...rest] = argv;
  const cmds = [];
  let explicitSession = process.env.TEDY_SESSION_ID || "";
  let cwd = process.cwd();
  let error = "";
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token === "--") {
      const tail = rest.slice(index + 1);
      if (tail.length > 1) {
        let cmdIdx = 0;
        while (cmdIdx < tail.length && ENV_ASSIGN_ARG.test(String(tail[cmdIdx] ?? "")) && !/\s/.test(String(tail[cmdIdx] ?? ""))) {
          cmdIdx += 1;
        }
        const candidate = String(tail[cmdIdx] ?? "");
        const hasMoreAfterCmd = cmdIdx < tail.length - 1;
        if (hasMoreAfterCmd && /\s/.test(candidate) && !existsSync(candidate)) {
          error = 'outbox: pass multiple commands with repeated --cmd "<cmd1>" --cmd "<cmd2>" (after --, pass one command\'s argv tokens or one quoted string)';
          break;
        }
      }
      const remainder = joinShellArgs(tail);
      if (remainder) cmds.push(remainder);
      break;
    }
    if (token === "--cmd" && rest[index + 1]) cmds.push(rest[(index += 1)]);
    else if (token === "--session" && rest[index + 1]) explicitSession = rest[(index += 1)];
    else if (token === "--cwd" && rest[index + 1]) cwd = resolve(rest[(index += 1)]);
  }
  return { verb, cmds, explicitSession, session: resolveOutboxSession(explicitSession, { state, verb, cwd }), cwd, error };
}

export function loadOutbox(session = "default", { state = stateDir(), now = Date.now() } = {}) {
  const file = join(outboxDir(state), `${session}.json`);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return (Array.isArray(parsed?.items) ? parsed.items : []).filter((item) => typeof item?.expiresAt === "number" && item.expiresAt > now);
  } catch {
    return [];
  }
}

export function run(argv = process.argv.slice(2)) {
  const state = stateDir();
  const { verb, cmds, explicitSession, session, cwd, error } = parseCli(argv, state);
  if (error) {
    process.stderr.write(`${error}\n`);
    return exitAfterOutput(2);
  }
  if (verb === "stage") {
    if (!cmds.length) {
      process.stderr.write("usage: outbox.mjs stage --cmd \"<command>\" [--cmd \"<command2>\"] [--cwd <dir>] [--session <id>]\n");
      return exitAfterOutput(2);
    }
    const addToOutbox = Boolean(explicitSession);
    const staged = cmds.map((command) => stageAction({ session_id: session, cwd, tool_name: "Bash", tool_input: { command } }, "", { state, addToOutbox }));
    const bundle = staged.length > 1 ? stageBundle(staged, { session, state }) : staged[0];
    process.stdout.write(`Approval token: [AP-${bundle.token}]\n`);
    if (bundle.leaseEligible && bundle.leaseScope) {
      process.stdout.write(`Lease eligible (${bundle.leaseScope}): put "(Recommended) Allow on ${bundle.leaseScope} for 30 min" as option 1 when more runs follow.\n`);
    }
    staged.forEach((item, idx) => {
      process.stdout.write(`${idx + 1}. [AP-${item.token}] ${item.summary}\n   ${item.blastRadius}\n`);
    });
    return exitAfterOutput(0);
  }
  if (verb === "list") {
    const items = loadOutbox(session, { state });
    if (!items.length) {
      process.stdout.write("outbox: empty\n");
      return exitAfterOutput(0);
    }
    items.forEach((item, idx) => {
      process.stdout.write(`${idx + 1}. [AP-${item.token}] ${item.summary} (${item.blastRadius})\n`);
    });
    return exitAfterOutput(0);
  }
  if (verb === "summary") {
    const items = loadOutbox(session, { state });
    if (!items.length) {
      process.stdout.write("outbox: empty\n");
      return exitAfterOutput(0);
    }
    const bundle = items.length > 1 ? stageBundle(items, { session, state }) : items[0];
    process.stdout.write(`Outbox approval token: [AP-${bundle.token}]\n`);
    if (bundle.leaseEligible && bundle.leaseScope) {
      process.stdout.write(`Lease eligible (${bundle.leaseScope}): put "(Recommended) Allow on ${bundle.leaseScope} for 30 min" as option 1 when more runs follow.\n`);
    }
    items.forEach((item, idx) => {
      process.stdout.write(`${idx + 1}. [AP-${item.token}] ${item.summary}\n   ${item.blastRadius}\n`);
    });
    return exitAfterOutput(0);
  }
  if (verb === "clear") {
    rmSync(join(outboxDir(state), `${session}.json`), { force: true });
    pruneActiveSession(session, { state });
    process.stdout.write("outbox: cleared\n");
    return exitAfterOutput(0);
  }
  process.stderr.write("usage: outbox.mjs [summary | list | clear | stage --cmd \"<command>\"] [--session <id>]\n");
  return exitAfterOutput(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

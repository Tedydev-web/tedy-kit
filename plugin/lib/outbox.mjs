import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STAGED_TTL_MS, outboxDir, stageAction, stageBundle } from "./action-grant.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { stateDir } from "./state-dir.mjs";

const sanitizeSession = (value) => String(value ?? "").replace(/[^A-Za-z0-9_.-]/g, "_") || "default";

function resolveOutboxSession(explicit, { state = stateDir(), verb = "summary", now = Date.now() } = {}) {
  if (explicit) return sanitizeSession(explicit);
  const dir = outboxDir(state);
  if (!existsSync(dir)) return "default";
  try {
    const activeFile = join(dir, "_active.json");
    if (existsSync(activeFile)) {
      const active = JSON.parse(readFileSync(activeFile, "utf8"));
      const candidate = sanitizeSession(active?.session);
      if (candidate !== "default") {
        if (verb === "stage" && typeof active?.updatedAt === "number" && now - active.updatedAt < STAGED_TTL_MS) return candidate;
        if (verb !== "stage" && existsSync(join(dir, `${candidate}.json`))) return candidate;
      }
    }
  } catch {}
  if (verb === "stage") return "default";
  let bestSession = "default";
  let bestTime = -1;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") || name.startsWith("_")) continue;
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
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
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token === "--") {
      const remainder = rest.slice(index + 1).join(" ").trim();
      if (remainder) cmds.push(remainder);
      break;
    }
    if (token === "--cmd" && rest[index + 1]) cmds.push(rest[(index += 1)]);
    else if (token === "--session" && rest[index + 1]) explicitSession = rest[(index += 1)];
    else if (token === "--cwd" && rest[index + 1]) cwd = resolve(rest[(index += 1)]);
  }
  return { verb, cmds, session: resolveOutboxSession(explicitSession, { state, verb }), cwd };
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
  const { verb, cmds, session, cwd } = parseCli(argv);
  if (verb === "stage") {
    if (!cmds.length) {
      process.stderr.write("usage: outbox.mjs stage --cmd \"<command>\" [--cmd \"<command2>\"] [--cwd <dir>] [--session <id>]\n");
      return exitAfterOutput(2);
    }
    const staged = cmds.map((command) => stageAction({ session_id: session, cwd, tool_name: "Bash", tool_input: { command } }, ""));
    const bundle = staged.length > 1 ? stageBundle(staged, { session }) : staged[0];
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
    const items = loadOutbox(session);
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
    const items = loadOutbox(session);
    if (!items.length) {
      process.stdout.write("outbox: empty\n");
      return exitAfterOutput(0);
    }
    const bundle = items.length > 1 ? stageBundle(items, { session }) : items[0];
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
    rmSync(join(outboxDir(), `${session}.json`), { force: true });
    process.stdout.write("outbox: cleared\n");
    return exitAfterOutput(0);
  }
  process.stderr.write("usage: outbox.mjs [summary | list | clear | stage --cmd \"<command>\"] [--session <id>]\n");
  return exitAfterOutput(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { stateDir } from "./state-dir.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const MAX_RECORDS = 100;

export const undoDir = (state = stateDir()) => join(state, "undo");

function pruneUndo(dir) {
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).sort() : [];
  for (const old of names.slice(0, Math.max(0, names.length - MAX_RECORDS))) {
    rmSync(join(dir, old), { force: true });
  }
}

export function recordUndo(entry, { state = stateDir(), now = Date.now() } = {}) {
  const dir = undoDir(state);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const id = `${now}-${randomBytes(3).toString("hex")}`;
  const record = { id, at: new Date(now).toISOString(), undoneAt: null, ...entry };
  const file = join(dir, `${id}.json`);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  pruneUndo(dir);
  return record;
}

export function listUndo({ state = stateDir(), includeUndone = false } = {}) {
  const dir = undoDir(state);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .reverse()
    .flatMap((name) => {
      try {
        const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
        return includeUndone || !parsed.undoneAt ? [parsed] : [];
      } catch {
        return [];
      }
    });
}

function applyUndoRecord(record, { scriptsDir = SCRIPTS, exec = execFileSync } = {}) {
  if (record.kind === "pr-body") {
    const pr = record.pr ?? record.payload?.pr;
    const repo = record.repo ?? record.payload?.repo;
    const previousBody = record.previousBody ?? record.payload?.previousBody ?? "";
    const tmp = join(tmpdir(), `tedy-undo-pr-body-${process.pid}-${Date.now()}.md`);
    try {
      writeFileSync(tmp, String(previousBody), { mode: 0o600 });
      const args = ["pr", "edit", String(pr), "--body-file", tmp, ...(repo ? ["--repo", String(repo)] : [])];
      exec("gh", args, { cwd: record.cwd || process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      return `restored PR ${repo ?? ""}#${pr} body`;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  if (record.kind === "pr-base") {
    const args = ["pr", "edit", String(record.pr), "--base", String(record.previousBase), ...(record.repo ? ["--repo", String(record.repo)] : [])];
    exec("gh", args, { cwd: record.cwd || process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return `restored PR ${record.repo ?? ""}#${record.pr} base to ${record.previousBase}`;
  }
  if (record.kind === "git-stash") {
    exec("git", ["-C", record.cwd || process.cwd(), "stash", "apply", String(record.sha)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return `re-applied dropped stash ${String(record.sha).slice(0, 12)}`;
  }
  if (record.kind === "tracker-set") {
    exec(process.execPath, [join(scriptsDir, String(record.script)), ...(Array.isArray(record.args) ? record.args.map(String) : [])], {
      cwd: record.cwd || process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return `reverted ${record.summary ?? record.script}`;
  }
  if (record.kind === "tracker-rollback") {
    exec(process.execPath, [join(scriptsDir, String(record.script)), "rollback", String(record.rollbackFile), "--apply"], {
      cwd: record.cwd || process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return `rolled back ${record.summary ?? record.rollbackFile}`;
  }
  throw new Error(`unknown undo kind "${record.kind}"`);
}

export function popUndo(targetId = null, { state = stateDir(), scriptsDir = SCRIPTS, exec = execFileSync, now = Date.now() } = {}) {
  const dir = undoDir(state);
  const available = listUndo({ state });
  const chosen = targetId ? available.find((item) => item.id === targetId || item.id.endsWith(targetId)) : available[0];
  if (!chosen) throw new Error(targetId ? `no active undo record matches "${targetId}"` : "no active undo records");
  const message = applyUndoRecord(chosen, { scriptsDir, exec });
  const file = join(dir, `${chosen.id}.json`);
  const updated = { ...chosen, undoneAt: new Date(now).toISOString() };
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(updated, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  return { record: updated, message };
}

export function run(argv = process.argv.slice(2)) {
  const [verb = "list", arg] = argv;
  if (verb === "list") {
    const items = listUndo();
    if (!items.length) {
      process.stdout.write("undo: no active undo records\n");
      return exitAfterOutput(0);
    }
    for (const item of items) {
      process.stdout.write(`${item.id} · ${item.at} · ${item.summary ?? item.kind}\n`);
    }
    return exitAfterOutput(0);
  }
  if (verb === "pop") {
    try {
      const { message, record } = popUndo(arg ?? null);
      process.stdout.write(`undo: ${message} (${record.id})\n`);
      return exitAfterOutput(0);
    } catch (error) {
      process.stderr.write(`undo: ${error.message}\n`);
      return exitAfterOutput(1);
    }
  }
  process.stderr.write("usage: undo.mjs [list | pop [<id>]]\n");
  return exitAfterOutput(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

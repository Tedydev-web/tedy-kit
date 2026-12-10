import { createHash } from "node:crypto";
import { appendFileSync, closeSync, constants, fstatSync, linkSync, mkdirSync, openSync, readFileSync, readlinkSync, readSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { logGate, logRefusal } from "./hook-io.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const FOREIGN_LOCK_MS = 30 * 60 * 1000;
const OPEN_NOFOLLOW = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

const digest = (key) => createHash("sha256").update(key).digest("hex").slice(0, 16);

export const lockPath = (key, state = STATE_DIR) => join(state, "locks", `${digest(key)}.lock`);

export const ledgerPath = (key, state = STATE_DIR) => join(state, "records", `${digest(key)}.jsonl`);

function fromProc(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EACCES") return null;
    throw error;
  }
}

const startOf = (pid) =>
  fromProc(() => {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  });

const OWN_NS = fromProc(() => readlinkSync("/proc/self/ns/pid"));
const OWN_HOST = hostname();
const OWN_START = startOf(process.pid);
const COMMAND = [basename(process.argv[1] ?? "") || "node", process.argv[2]].filter(Boolean).join(" ");

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}

function readFdText(fd, size) {
  const cap = Math.min(Math.max(Number(size) || 4096, 256), 65_536);
  const buf = Buffer.alloc(cap);
  const bytes = readSync(fd, buf, 0, cap, 0);
  return buf.subarray(0, bytes).toString("utf8");
}

function readLock(path) {
  let fd;
  let text;
  let mtimeMs;
  try {
    fd = openSync(path, OPEN_NOFOLLOW);
    const st = fstatSync(fd);
    mtimeMs = st.mtimeMs;
    text = readFdText(fd, st.size);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ELOOP") return null;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  let lock = null;
  try {
    const parsed = JSON.parse(text);
    if (Number.isInteger(parsed?.pid) && parsed.pid > 0) lock = parsed;
  } catch {
    lock = null;
  }
  return { text, mtimeMs, lock };
}

export function isStaleLock({ lock, mtimeMs }, now, { ownNs = OWN_NS, ownHost = OWN_HOST, isAlive = alive, pidStart = startOf } = {}) {
  if (!lock) return now - mtimeMs > FOREIGN_LOCK_MS;
  const sameMachine = ownNs !== null ? lock.ns === ownNs : Boolean(lock.host && lock.host === ownHost);
  if (!sameMachine) return now - mtimeMs > FOREIGN_LOCK_MS;
  if (!isAlive(lock.pid)) return true;
  const live = ownNs !== null && typeof lock.start === "string" ? pidStart(lock.pid) : null;
  return live !== null && live !== lock.start;
}

function create(path, content) {
  let fd;
  try {
    fd = openSync(path, "wx");
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
  try {
    writeSync(fd, content);
  } finally {
    closeSync(fd);
  }
  return true;
}

export function unlinkIfSame(path, text) {
  let fd;
  let origSt;
  let currentText;
  try {
    fd = openSync(path, OPEN_NOFOLLOW);
    origSt = fstatSync(fd, { bigint: true });
    currentText = readFdText(fd, Number(origSt.size));
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ELOOP") return false;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  if (currentText !== text) return false;
  const aside = `${path}.reclaim.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  try {
    const movedSt = statSync(aside, { bigint: true });
    const movedText = readFileSync(aside, "utf8");
    const sameInode = origSt.dev === 0n ? movedText === text : movedSt.dev === origSt.dev && movedSt.ino === origSt.ino && movedText === text;
    if (!sameInode) {
      try {
        linkSync(aside, path);
      } catch {}
      try {
        unlinkSync(aside);
      } catch {}
      return false;
    }
    unlinkSync(aside);
    return true;
  } catch (error) {
    try {
      unlinkSync(aside);
    } catch {}
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

const heldRefusal = (key, held) =>
  `refused: ${key} is being written by pid ${held?.lock?.pid ?? "unknown"} (${held?.lock?.command ?? "unknown command"}) since ${held?.lock?.at ?? (held ? new Date(held.mtimeMs).toISOString() : "a moment ago")}; nothing was written. Run this command again when it finishes.`;

function tryAcquire(key, state) {
  const path = lockPath(key, state);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const content = JSON.stringify({ key, pid: process.pid, ns: OWN_NS, host: OWN_HOST, start: OWN_START, at: new Date().toISOString(), command: COMMAND });
  if (create(path, content)) return { path, content };
  const held = readLock(path);
  if ((held === null || (isStaleLock(held, Date.now()) && unlinkIfSame(path, held.text))) && create(path, content)) return { path, content };
  return { held: readLock(path) ?? held };
}

function acquire(key, state) {
  const got = tryAcquire(key, state);
  if (got.path) return got;
  const reason = heldRefusal(key, got.held);
  logRefusal("lock", reason);
  throw new Error(reason);
}

function makeRecorder(sorted, state) {
  const done = new Set();
  return (subset = sorted) => {
    const targets = (Array.isArray(subset) ? subset : [subset]).filter((key) => sorted.includes(key) && !done.has(key));
    if (!targets.length) return;
    const at = new Date().toISOString();
    for (const key of targets) {
      done.add(key);
      try {
        mkdirSync(dirname(ledgerPath(key, state)), { recursive: true });
        appendFileSync(ledgerPath(key, state), `${JSON.stringify({ at, key, command: COMMAND, pid: process.pid })}\n`);
      } catch (error) {
        process.stderr.write(`warning: written, but the ledger line for ${key} could not be appended (${error.message})\n`);
        logGate({ hook: "record-lock", decision: "ledger-append-failed", key, command: COMMAND, error: error.message });
      }
    }
  };
}

function releaseHeldLocks(held) {
  const stuck = held.flatMap(({ key, path, content }) => {
    try {
      unlinkIfSame(path, content);
      return [];
    } catch (error) {
      return [{ key, path, error }];
    }
  });
  for (const { key, path, error } of stuck) {
    process.stderr.write(`warning: the lock for ${key} could not be released (${error.message}); stale locks clear automatically once the holding PID exits\n`);
    logGate({ hook: "record-lock", decision: "lock-release-failed", key, path, command: COMMAND, error: error.message });
  }
}

export function withRecordsSync(keys, fn, { state = STATE_DIR } = {}) {
  const sorted = [...new Set(Array.isArray(keys) ? keys : [keys])].sort();
  const held = [];
  try {
    for (const key of sorted) held.push({ key, ...acquire(key, state) });
    return fn(makeRecorder(sorted, state));
  } finally {
    releaseHeldLocks(held);
  }
}

export async function withRecords(keys, fn, { state = STATE_DIR } = {}) {
  const sorted = [...new Set(Array.isArray(keys) ? keys : [keys])].sort();
  const held = [];
  try {
    for (const key of sorted) held.push({ key, ...acquire(key, state) });
    return await fn(makeRecorder(sorted, state));
  } finally {
    releaseHeldLocks(held);
  }
}

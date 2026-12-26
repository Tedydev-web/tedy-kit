import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteSync, logGate, openRegularFileReadOnly, readTranscriptTail } from "./hook-io.mjs";
import { stateDir } from "./state-dir.mjs";

export const pressureNote = "Context crossed 200K input tokens. Prefer bounded reads. For long work, keep decisions, failed attempts and open work in existing private notes. Never store secrets or treat notes as approval.";
export const READ_BURST_MIN_BYTES = 25 * 1024;
export const READ_BURST_WINDOW_MS = 120_000;
export const READ_BURST_THRESHOLD = 4;
export const READ_BURST_COOLDOWN_MS = 120_000;
const READ_BURST_STATE_TTL_MS = 24 * 60 * 60 * 1000;
const READ_BURST_LOCK_STALE_MS = 5_000;
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const SLEEP_CELL = new Int32Array(new SharedArrayBuffer(4));

export function readBurstNote(count, minBytes = READ_BURST_MIN_BYTES) {
  const kb = Math.round(minBytes / 1024);
  return `tedy read-burst: ${count} unbounded Read calls on >=${kb} KB files within 2 min. Narrow targets with \`grep -n\` first and pass Read offset/limit to prevent context pressure spikes.`;
}

function readBurstFile(sessionId, state) {
  if (typeof sessionId !== "string" || !SAFE_SESSION_ID_RE.test(sessionId)) return "";
  return join(state, "read-burst", `${sessionId}.json`);
}

function acquireBurstLock(lockPath, now) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let fd;
    try {
      fd = openSync(lockPath, "wx", 0o600);
      writeSync(fd, `${process.pid}\n`);
      return true;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        logGate({ hook: "context-pressure", decision: "burst-lock-error", error: error?.message ?? String(error) });
        return false;
      }
      try {
        const st = statSync(lockPath);
        if (now - st.mtimeMs > READ_BURST_LOCK_STALE_MS || Date.now() - st.mtimeMs > READ_BURST_LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch (statError) {
        if (statError?.code === "ENOENT") continue;
      }
      Atomics.wait(SLEEP_CELL, 0, 0, 15);
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch (closeError) {
          logGate({ hook: "context-pressure", decision: "burst-lock-close-error", error: closeError?.message ?? String(closeError) });
        }
      }
    }
  }
  logGate({ hook: "context-pressure", decision: "burst-lock-timeout", path: lockPath });
  return false;
}

function releaseBurstLock(lockPath) {
  try {
    unlinkSync(lockPath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      logGate({ hook: "context-pressure", decision: "burst-lock-unlink-error", error: error?.message ?? String(error) });
    }
  }
}

export function pruneStaleReadBurstFiles(dir, { now = Date.now(), maxAgeMs = READ_BURST_STATE_TTL_MS } = {}) {
  let removed = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") && !name.endsWith(".lock")) continue;
      const full = join(dir, name);
      try {
        const st = lstatSync(full);
        if (!st.isFile()) continue;
        if (now - st.mtimeMs > maxAgeMs) {
          unlinkSync(full);
          removed += 1;
        }
      } catch (entryError) {
        if (entryError?.code !== "ENOENT") {
          logGate({ hook: "context-pressure", decision: "burst-prune-entry-error", error: entryError?.message ?? String(entryError) });
        }
      }
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      logGate({ hook: "context-pressure", decision: "burst-prune-error", error: error?.message ?? String(error) });
    }
  }
  return removed;
}

function loadBurstState(filePath) {
  if (!filePath || !existsSync(filePath)) return { hits: [], lastNotifiedAt: 0 };
  let fd;
  try {
    const opened = openRegularFileReadOnly(filePath);
    fd = opened.fd;
    if (opened.stat.size <= 0 || opened.stat.size > 8192) return { hits: [], lastNotifiedAt: 0 };
    const buf = Buffer.allocUnsafe(opened.stat.size);
    const n = readSync(fd, buf, 0, opened.stat.size, 0);
    const parsed = JSON.parse(buf.subarray(0, n).toString("utf8"));
    const hits = Array.isArray(parsed?.hits) ? parsed.hits.filter((t) => Number.isFinite(t)) : [];
    const lastNotifiedAt = Number.isFinite(parsed?.lastNotifiedAt) ? parsed.lastNotifiedAt : 0;
    return { hits, lastNotifiedAt };
  } catch (error) {
    if (error?.code !== "ENOENT") {
      logGate({ hook: "context-pressure", decision: "burst-read-error", error: error?.message ?? String(error) });
    }
    return { hits: [], lastNotifiedAt: 0 };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch (closeError) {
        logGate({ hook: "context-pressure", decision: "burst-close-error", error: closeError?.message ?? String(closeError) });
      }
    }
  }
}

export function adviseReadBurst(
  input,
  fileSizeBytes,
  {
    state = stateDir(),
    now = Date.now(),
    minBytes = READ_BURST_MIN_BYTES,
    windowMs = READ_BURST_WINDOW_MS,
    threshold = READ_BURST_THRESHOLD,
    cooldownMs = READ_BURST_COOLDOWN_MS,
  } = {},
) {
  if (input?.agy || input?.agent_id || input?.agent_type) return null;
  if (input?.tool_input?.offset != null || input?.tool_input?.limit != null) return null;
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < minBytes) return null;
  const filePath = readBurstFile(input?.session_id, state);
  if (!filePath) return null;
  const lockPath = `${filePath}.lock`;
  let locked = false;
  try {
    const dir = join(state, "read-burst");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) return null;
    locked = acquireBurstLock(lockPath, now);
    if (!locked) return null;
    const prev = loadBurstState(filePath);
    const cutoff = now - windowMs;
    const hits = prev.hits.filter((ts) => ts >= cutoff && ts <= now + 5_000);
    hits.push(now);
    const trimmed = hits.slice(-Math.max(threshold * 2, 16));
    const prevLast = prev.lastNotifiedAt > now + 5_000 ? 0 : prev.lastNotifiedAt;
    const shouldNotify = trimmed.length >= threshold && (prevLast <= 0 || now - prevLast >= cooldownMs);
    const nextState = {
      hits: trimmed,
      lastNotifiedAt: shouldNotify ? now : prevLast,
    };
    atomicWriteSync(filePath, `${JSON.stringify(nextState)}\n`, { mode: 0o600 });
    if (shouldNotify || trimmed.length === 1) pruneStaleReadBurstFiles(dir, { now });
    return shouldNotify ? readBurstNote(trimmed.length, minBytes) : null;
  } catch (error) {
    logGate({ hook: "context-pressure", decision: "burst-io-error", error: error?.message ?? String(error) });
    return null;
  } finally {
    if (locked) releaseBurstLock(lockPath);
  }
}

export function crossing(entries) {
  let latest;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type === "CHECKPOINT" || e?.subtype === "compact_boundary" || e?.isCompactSummary) break;
    const agy = e?.type === "PLANNER_RESPONSE";
    if (agy ? e.status !== "DONE" : e?.type !== "assistant" || e.isSidechain || e.message?.model === "<synthetic>") continue;
    const usage = agy ? e : e.message?.usage;
    const id = agy ? e.step_index : e.message?.id;
    if (id == null || !usage || id === latest?.id) continue;
    const counts = [usage.input_tokens, (agy ? usage.cache_read_tokens : usage.cache_read_input_tokens) ?? 0, usage.cache_creation_input_tokens ?? 0];
    if (!counts.every(v => Number.isSafeInteger(v) && v >= 0)) return null;
    const tokens = counts.reduce((a, b) => a + b);
    if (tokens === 0) return null;
    if (latest) return tokens <= 200000 ? latest : null;
    if (tokens <= 200000) return null;
    const content = e.message?.content;
    latest = { id, read: Array.isArray(content) ? content.find(b => b?.type === "tool_use" && b.name === "Read")?.id : null };
  }
  return null;
}

export function adviseRead(input) {
  if (input.agent_id || input.agent_type || !input.transcript_path || input.tool_input?.offset != null || input.tool_input?.limit != null) return null;
  try {
    const event = crossing(readTranscriptTail(input.transcript_path, 131072));
    if (event && (!event.read || !input.tool_use_id || event.read === input.tool_use_id)) return pressureNote;
  } catch {}
  return null;
}

export function plannerCrossing(chunk) {
  if (!chunk?.text.includes('"PLANNER_RESPONSE"')) return null;
  const rows = [];
  for (const line of chunk.text.split("\n").slice(chunk.truncated ? 1 : 0)) {
    if (!line.includes('"PLANNER_RESPONSE"') && !line.includes('"CHECKPOINT"')) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return crossing(rows);
}

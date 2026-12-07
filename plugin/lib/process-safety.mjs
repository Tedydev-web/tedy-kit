import { readFileSync } from "node:fs";

export const MAX_SAFE_PID = 0x7fffffff;

function isValidPid(pid) {
  return Number.isInteger(pid) && pid > 0 && pid <= MAX_SAFE_PID;
}

function isValidStopSignal(signal) {
  if (typeof signal === "string") return /^SIG[A-Z0-9]+$/.test(signal);
  return Number.isInteger(signal) && signal > 0 && signal <= 64;
}

export function parseProcStatStartTicks(statText) {
  const raw = String(statText ?? "").trim();
  const closeParen = raw.lastIndexOf(")");
  if (closeParen === -1) return null;
  const fieldsAfterComm = raw.slice(closeParen + 1).trim().split(/\s+/);
  if (fieldsAfterComm.length < 20) return null;
  const ticks = fieldsAfterComm[19];
  return /^\d+$/.test(ticks) ? ticks : null;
}

export function readProcessStartTicks(pid, { platform = process.platform, readFile = readFileSync } = {}) {
  if (!isValidPid(pid)) return null;
  if (platform !== "linux") return null;
  try {
    return parseProcStatStartTicks(readFile(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return null;
  }
}

export function isSameProcess(pid, expectedStartTicks, opts = {}) {
  if (!isValidPid(pid)) return false;
  if (typeof expectedStartTicks !== "string" || !/^\d+$/.test(expectedStartTicks)) return false;
  const current = readProcessStartTicks(pid, opts);
  return current !== null && current === expectedStartTicks;
}

export function safeStopPid(
  pid,
  expectedStartTicks,
  { signal = "SIGTERM", killFn = process.kill, platform = process.platform, readFile = readFileSync } = {},
) {
  if (!isValidPid(pid)) {
    return { stopped: false, reason: "invalid-pid" };
  }
  if (!isValidStopSignal(signal)) {
    return { stopped: false, reason: "invalid-signal" };
  }
  if (expectedStartTicks !== undefined && expectedStartTicks !== null) {
    if (typeof expectedStartTicks !== "string" || !/^\d+$/.test(expectedStartTicks)) {
      return { stopped: false, reason: "invalid-start-ticks" };
    }
    if (platform !== "linux") {
      return { stopped: false, reason: "unsupported-platform" };
    }
    const current = readProcessStartTicks(pid, { platform, readFile });
    if (current === null) return { stopped: false, reason: "not-running" };
    if (current !== expectedStartTicks) return { stopped: false, reason: "pid-reused" };
  }
  try {
    killFn(pid, signal);
    return { stopped: true, reason: "signaled" };
  } catch (err) {
    if (err?.code === "ESRCH") return { stopped: false, reason: "not-running" };
    return { stopped: false, reason: err?.code || "kill-failed", error: err?.message || String(err) };
  }
}

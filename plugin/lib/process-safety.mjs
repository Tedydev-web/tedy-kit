import { execFileSync, spawnSync } from "node:child_process";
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

function isSafeGroupPid(pid) {
  return isValidPid(pid) && pid > 1 && pid !== process.pid;
}

export function killProcessGroupSync(
  pid,
  { signal = "SIGKILL", platform = process.platform, killFn = process.kill, execFile = execFileSync } = {},
) {
  if (!isSafeGroupPid(pid)) {
    return { killed: false, reason: "unsafe-pid", target: null };
  }
  if (!isValidStopSignal(signal)) {
    return { killed: false, reason: "invalid-signal", target: null };
  }
  if (platform === "win32") {
    try {
      execFile("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
      return { killed: true, reason: "taskkill", target: pid };
    } catch (err) {
      return { killed: false, reason: err?.code || "taskkill-failed", error: err?.message || String(err), target: pid };
    }
  }
  try {
    killFn(-pid, signal);
    return { killed: true, reason: "signaled-group", target: -pid };
  } catch (groupErr) {
    if (groupErr?.code !== "ESRCH" && groupErr?.code !== "EPERM") {
      return { killed: false, reason: groupErr?.code || "kill-failed", error: groupErr?.message || String(groupErr), target: -pid };
    }
    try {
      killFn(pid, signal);
      return { killed: true, reason: "signaled-pid", target: pid };
    } catch (pidErr) {
      if (pidErr?.code === "ESRCH") return { killed: false, reason: "not-running", target: pid };
      return { killed: false, reason: pidErr?.code || "kill-failed", error: pidErr?.message || String(pidErr), target: pid };
    }
  }
}

export async function killProcessGroup(
  pid,
  {
    signal = "SIGTERM",
    forceSignal = "SIGKILL",
    graceMs = 1500,
    pollMs = 40,
    platform = process.platform,
    killFn = process.kill,
    execFile = execFileSync,
  } = {},
) {
  if (!isSafeGroupPid(pid)) {
    return { killed: false, reason: "unsafe-pid", escalated: false, target: null };
  }
  if (!isValidStopSignal(signal) || !isValidStopSignal(forceSignal)) {
    return { killed: false, reason: "invalid-signal", escalated: false, target: null };
  }
  if (platform === "win32") {
    const winRes = killProcessGroupSync(pid, { signal: forceSignal, platform, killFn, execFile });
    return { ...winRes, escalated: false };
  }
  const initial = killProcessGroupSync(pid, { signal, platform, killFn, execFile });
  if (!initial.killed) {
    return { ...initial, escalated: false };
  }
  const target = initial.target;
  if (graceMs <= 0 || signal === forceSignal) {
    return { killed: true, reason: initial.reason, escalated: false, target };
  }
  const deadline = Date.now() + graceMs;
  const step = Math.max(5, Math.min(pollMs, graceMs));
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, step));
    try {
      killFn(target, 0);
    } catch (probeErr) {
      if (probeErr?.code === "ESRCH") {
        return { killed: true, reason: "exited-gracefully", escalated: false, target };
      }
      break;
    }
  }
  try {
    killFn(target, forceSignal);
    return { killed: true, reason: "escalated", escalated: true, target };
  } catch (forceErr) {
    if (forceErr?.code === "ESRCH") {
      return { killed: true, reason: "exited-gracefully", escalated: false, target };
    }
    return { killed: false, reason: forceErr?.code || "force-kill-failed", escalated: true, error: forceErr?.message || String(forceErr), target };
  }
}

export function normalizeSpawnSyncResult(res) {
  const errCode = res?.error?.code ?? null;
  const enobufs = errCode === "ENOBUFS";
  const timedOut = errCode === "ETIMEDOUT";
  const hasError = Boolean(res?.error);
  const status = hasError ? null : (res?.status ?? null);
  const ok = !hasError && !res?.signal && status === 0;
  return {
    ...res,
    stdout: res?.stdout ?? "",
    stderr: res?.stderr ?? "",
    status,
    ok,
    enobufs,
    timedOut,
    errorCode: errCode,
  };
}

export function safeSpawnSync(cmd, args = [], opts = {}) {
  return normalizeSpawnSyncResult(spawnSync(cmd, args, opts));
}

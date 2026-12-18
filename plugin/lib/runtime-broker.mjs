import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, readlinkSync, renameSync, rmSync, writeSync } from "node:fs";
import net from "node:net";
import { homedir, hostname, uptime as osUptime } from "node:os";
import { basename, join, resolve } from "node:path";
import { real } from "./cli-registry.mjs";
import { atomicWriteSync } from "./hook-io.mjs";
import { isSameProcess, killProcessGroupSync, readProcessStartTicks, safeSpawnSync, safeStopPid } from "./process-safety.mjs";
import { profileDir, validatePoolsConfig } from "./profile-config.mjs";
export { validatePoolsConfig };
import { stateDir } from "./state-dir.mjs";

export const USAGE = [
  "usage: tedy runtime ps [--pool <name>] [--all] [--json]",
  "       tedy runtime pools [--json]",
  "       tedy runtime device claim <hostId> <catalogDeviceId>",
  "       tedy runtime device release <hostId> <catalogDeviceId> <ticket>",
  "       tedy runtime claim [--pool <name> [--slot <id>] | --port <n> | --range <lo-hi>] [--project <p>] [--app <a>] [--worktree <dir>] [--branch <b>] [--pid <n>] [--ttl <mins>] [--note <t>] [--reclaim] [--json]",
  "       tedy runtime heartbeat <port|slot> [--pid <n>] [--ttl <mins>] [--url <url>] [--json]",
  "       tedy runtime release <port|slot|--all-mine> [--json]",
  "       tedy runtime stop <port|slot> [--json]",
  "       tedy runtime reap [--dry-run] [--no-overstay] [--json]",
].join("\n");

export const DEFAULT_TTL_MINUTES = 30;
export const DEFAULT_DYNAMIC_RANGE = Object.freeze([41000, 41999]);
const MIN_TTL_MINUTES = 5;
const MAX_TTL_MINUTES = 480;
const LOCK_DEADLINE_MS = 4_000;
const STALE_LOCK_FALLBACK_MS = 30_000;
const STARTUP_GRACE_MS = 2 * 60 * 1000;
const MAX_BANNER_CHARS = 280;
const REFUSED = 2;

const BROWSER_BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

const PROTECTED_PROCESS_NAMES = new Set([
  "systemd", "init", "sshd", "dockerd", "containerd", "containerd-shim",
  "t3", "agy", "claude", "cloudflared", "syncthing", "tailscaled",
  "mongod", "postgres", "mysqld", "redis-server", "Xorg", "Xwayland",
]);

const THREAD_ENV_KEYS = new Set([
  "T3CODE_THREAD_ID",
  "ANTIGRAVITY_CONVERSATION_ID",
  "TEDY_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDECODE",
]);

const SAFE_ID_RE = /^[A-Za-z0-9._:@/-]{1,120}$/;
const MAX_LABEL_CHARS = 80;
const PROC_GONE_CODES = new Set(["ENOENT", "EACCES", "ESRCH", "EPERM"]);

function cleanLabel(value) {
  return String(value ?? "").replace(/[^A-Za-z0-9._:@/+# -]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_CHARS);
}

function gitToplevel(dir) {
  if (!dir) return "";
  const res = safeSpawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 1500,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const top = res.ok ? res.stdout.trim() : "";
  return top && real(top) !== real(homedir()) ? real(top) : "";
}

function isInside(child, parent) {
  if (!child || !parent) return false;
  const c = real(child);
  const p = real(parent);
  return c === p || c.startsWith(`${p}/`);
}

const runtimeDir = (env = process.env) => join(resolve(stateDir(env)), "runtime");
const leasesFilePath = (env = process.env) => join(runtimeDir(env), "leases.json");
const ledgerLockPath = (env = process.env) => join(runtimeDir(env), "ledger.lock");
export const poolsConfigPath = (env = process.env) => env.TEDY_RUNTIME_POOLS || join(profileDir(env), "runtime-pools.json");

export function callerThreadId(env = process.env) {
  for (const key of ["T3CODE_THREAD_ID", "ANTIGRAVITY_CONVERSATION_ID", "TEDY_SESSION_ID", "CLAUDE_CODE_SESSION_ID"]) {
    const val = String(env?.[key] ?? "").trim();
    if (val) return val;
  }
  return "";
}

function shortId(id) {
  const s = String(id ?? "").trim().replace(/^(?:import:(?:claudeagent-)?|thread-)/i, "");
  return s.length > 10 ? s.slice(0, 8) : s;
}

function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin ? `${hr}h${remMin}m` : `${hr}h`;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function hashFnv1a(text) {
  let hash = 0x811c9dc5;
  for (const ch of String(text ?? "")) {
    hash = (hash ^ (ch.codePointAt(0) ?? 0)) >>> 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function readLockMeta(file, fallbackSince) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return undefined;
    return { meta: undefined, ageMs: Date.now() - fallbackSince };
  }
  let meta;
  try {
    meta = JSON.parse(raw);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    return { meta: undefined, ageMs: Date.now() - fallbackSince };
  }
  const ts = Date.parse(meta?.ts ?? "");
  return { meta, ageMs: Number.isFinite(ts) ? Date.now() - ts : Date.now() - fallbackSince };
}

function lockIsStale(meta, ageMs) {
  if (!meta || typeof meta.pid !== "number") {
    return { stale: ageMs > STALE_LOCK_FALLBACK_MS, reason: "unreadable lock metadata" };
  }
  if (!pidAlive(meta.pid)) return { stale: true, reason: `holder pid ${meta.pid} exited` };
  if (meta.startTicks && process.platform === "linux" && !isSameProcess(meta.pid, meta.startTicks)) {
    return { stale: true, reason: `holder pid ${meta.pid} was reused` };
  }
  if (ageMs > STALE_LOCK_FALLBACK_MS) return { stale: true, reason: `held by pid ${meta.pid} for over ${STALE_LOCK_FALLBACK_MS / 1000}s` };
  return { stale: false, reason: `held by pid ${meta.pid} (${meta.cmd || "runtime"})` };
}

function readLockToken(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"))?.token ?? null;
  } catch (err) {
    if (err?.code === "ENOENT" || err instanceof SyntaxError) return null;
    throw err;
  }
}

function breakStaleLock(file, judgedToken) {
  const tomb = `${file}.stale-${process.pid}-${createHash("sha256").update(`${Date.now()}-${Math.random()}`).digest("hex").slice(0, 8)}`;
  try {
    renameSync(file, tomb);
  } catch (err) {
    if (err?.code === "ENOENT") return false;
    throw err;
  }
  if (readLockToken(tomb) !== judgedToken) {
    try {
      linkSync(tomb, file);
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
    }
    rmSync(tomb, { force: true });
    return false;
  }
  rmSync(tomb, { force: true });
  return true;
}

export async function withRuntimeLock(env, cmd, fn, { deadlineMs = LOCK_DEADLINE_MS } = {}) {
  const dir = runtimeDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = ledgerLockPath(env);
  const started = Date.now();
  let delay = 10;
  let lastReason = "busy";
  const token = createHash("sha256").update(`${process.pid}-${Date.now()}-${Math.random()}`).digest("hex").slice(0, 16);
  for (;;) {
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        const meta = {
          token,
          pid: process.pid,
          startTicks: readProcessStartTicks(process.pid),
          host: hostname(),
          cmd,
          ts: new Date().toISOString(),
        };
        writeSync(fd, JSON.stringify(meta));
      } finally {
        closeSync(fd);
      }
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const held = readLockMeta(file, started);
      if (!held) continue;
      const verdict = lockIsStale(held.meta, held.ageMs);
      lastReason = verdict.reason;
      if (verdict.stale) {
        breakStaleLock(file, held.meta?.token ?? null);
        continue;
      }
      if (Date.now() - started >= deadlineMs) {
        throw new Error(`runtime ledger lock busy (${lastReason})`);
      }
      await sleepMs(delay + Math.floor(Math.random() * Math.max(1, delay * 0.5)));
      delay = Math.min(200, delay * 2);
    }
  }
  try {
    return await fn();
  } finally {
    if (readLockToken(file) === token) rmSync(file, { force: true });
  }
}

export function readLedger(env = process.env) {
  const file = leasesFilePath(env);
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return { version: 1, updated: "", leases: [] };
    throw err;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`runtime ledger ${file} is not valid JSON (${err.message}); move it aside before running a write command`);
  }
  return {
    version: 1,
    updated: typeof data?.updated === "string" ? data.updated : "",
    leases: Array.isArray(data?.leases) ? data.leases.filter((l) => l && typeof l.port === "number") : [],
  };
}

function writeLedger(env, ledger) {
  const dir = runtimeDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  atomicWriteSync(
    leasesFilePath(env),
    `${JSON.stringify({ version: 1, updated: new Date().toISOString(), leases: ledger.leases }, null, 2)}\n`,
    { mode: 0o600 },
  );
}

export function loadPoolsConfig(env = process.env) {
  const file = poolsConfigPath(env);
  if (!existsSync(file)) {
    return { path: file, exists: false, defaultTtlMinutes: DEFAULT_TTL_MINUTES, dynamicRange: [...DEFAULT_DYNAMIC_RANGE], pools: {} };
  }
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const range =
    Array.isArray(raw?.dynamicRange) &&
    raw.dynamicRange.length === 2 &&
    Number.isInteger(raw.dynamicRange[0]) &&
    Number.isInteger(raw.dynamicRange[1]) &&
    raw.dynamicRange[0] >= 1024 &&
    raw.dynamicRange[1] <= 65535 &&
    raw.dynamicRange[0] <= raw.dynamicRange[1]
      ? [raw.dynamicRange[0], raw.dynamicRange[1]]
      : [...DEFAULT_DYNAMIC_RANGE];
  const defaultTtlMinutes =
    Number.isInteger(raw?.defaultTtlMinutes) && raw.defaultTtlMinutes >= MIN_TTL_MINUTES && raw.defaultTtlMinutes <= MAX_TTL_MINUTES
      ? raw.defaultTtlMinutes
      : DEFAULT_TTL_MINUTES;
  const pools = {};
  if (raw?.pools && typeof raw.pools === "object") {
    for (const [name, def] of Object.entries(raw.pools)) {
      if (!def || !Array.isArray(def.slots)) continue;
      const slots = def.slots
        .filter((s) => s && Number.isInteger(s.port) && s.port >= 1024 && s.port <= 65535)
        .map((s) => ({
          id: String(s.id ?? s.port),
          port: s.port,
          ...(typeof s.tunnel === "string" && s.tunnel ? { tunnel: s.tunnel } : {}),
          ...(typeof s.botUsername === "string" && s.botUsername ? { botUsername: s.botUsername } : {}),
          ...(typeof s.restoreKey === "string" && s.restoreKey ? { restoreKey: s.restoreKey } : {}),
          ...(s.meta && typeof s.meta === "object" ? { meta: s.meta } : {}),
        }));
      pools[name] = {
        name,
        description: typeof def.description === "string" ? def.description : "",
        ttlMinutes:
          Number.isInteger(def.ttlMinutes) && def.ttlMinutes >= MIN_TTL_MINUTES && def.ttlMinutes <= MAX_TTL_MINUTES
            ? def.ttlMinutes
            : defaultTtlMinutes,
        slots,
      };
    }
  }
  return { path: file, exists: true, defaultTtlMinutes, dynamicRange: range, pools };
}

export async function isPortFree(port) {
  for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"]) {
    const free = await new Promise((resolveProbe) => {
      const server = net.createServer();
      server.once("error", (err) => {
        resolveProbe(err?.code === "EADDRNOTAVAIL" || err?.code === "EAFNOSUPPORT");
      });
      server.listen(port, host, () => server.close(() => resolveProbe(true)));
    });
    if (!free) return false;
  }
  return true;
}

function readProcThreadMarkers(pid) {
  if (process.platform !== "linux" || !Number.isInteger(pid) || pid <= 0) return {};
  try {
    const buf = readFileSync(`/proc/${pid}/environ`, "utf8");
    const markers = {};
    for (const entry of buf.split("\0")) {
      const eq = entry.indexOf("=");
      if (eq <= 0) continue;
      const k = entry.slice(0, eq);
      if (!THREAD_ENV_KEYS.has(k)) continue;
      markers[k] = entry.slice(eq + 1);
    }
    return markers;
  } catch (err) {
    if (PROC_GONE_CODES.has(err?.code)) return {};
    throw err;
  }
}

function readProcCwd(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return "";
  if (process.platform === "darwin") {
    const res = safeSpawnSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (!res.ok) return "";
    const line = res.stdout.split("\n").find((l) => l.startsWith("n/"));
    return line ? line.slice(1) : "";
  }
  if (process.platform !== "linux") return "";
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch (err) {
    if (PROC_GONE_CODES.has(err?.code)) return "";
    throw err;
  }
}

function verifyServerPid(pid, worktree, caller) {
  if (!pidAlive(pid)) return `--pid ${pid} is not a running process; start the server first, then pass its pid`;
  const markers = readProcThreadMarkers(pid);
  const pidThread = markers.T3CODE_THREAD_ID || markers.ANTIGRAVITY_CONVERSATION_ID || markers.TEDY_SESSION_ID || markers.CLAUDE_CODE_SESSION_ID || "";
  if (caller && pidThread && pidThread === caller) return null;
  const cwd = readProcCwd(pid);
  if (cwd && worktree && isInside(cwd, worktree)) return null;
  if (!cwd && !pidThread && process.platform !== "linux" && process.platform !== "darwin") return null;
  return `--pid ${pid} does not belong to this thread or worktree (cwd ${cwd || "?"}); pass the pid of the server you started`;
}

function parsePortFromEndpoint(endpoint) {
  const s = String(endpoint ?? "").trim();
  const idx = s.lastIndexOf(":");
  if (idx === -1) return null;
  const n = Number(s.slice(idx + 1));
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null;
}

function collectSsListeners() {
  const res = safeSpawnSync("ss", ["-ltnp"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  if (!res.ok) return null;
  const out = [];
  for (const line of res.stdout.split("\n").slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 4) continue;
    const port = parsePortFromEndpoint(cols[3]);
    if (port === null) continue;
    const rest = cols.slice(5).join(" ");
    const pidMatch = /pid=(\d+)/.exec(rest);
    const cmdMatch = /\(\("([^"]+)"/.exec(rest);
    const pid = pidMatch ? Number(pidMatch[1]) : null;
    const cmd = cmdMatch ? cmdMatch[1] : "";
    out.push({ port, addr: cols[3], pid, cmd, source: "ss" });
  }
  return out;
}

function collectLsofListeners() {
  const res = safeSpawnSync("lsof", ["-nP", "+c", "0", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"], {
    encoding: "utf8",
    timeout: 3000,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (!res.ok) return [];
  const out = [];
  let pid = null;
  let cmd = "";
  for (const line of res.stdout.split("\n")) {
    if (!line) continue;
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") {
      pid = Number(val);
      cmd = "";
    } else if (tag === "c") {
      cmd = val;
    } else if (tag === "n") {
      const port = parsePortFromEndpoint(val);
      if (port !== null) out.push({ port, addr: val, pid, cmd, source: "lsof" });
    }
  }
  return out;
}

function collectDockerPortMap() {
  const fmt = '{{.Names}}\t{{.Ports}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}';
  const res = safeSpawnSync("docker", ["ps", "--no-trunc", "--format", fmt], {
    encoding: "utf8",
    timeout: 1500,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const byPort = new Map();
  if (!res.ok) return byPort;
  const portRe = /(?:\d{1,3}(?:\.\d{1,3}){3}|\[[^\]]*\]|::):(\d{1,5})->/g;
  for (const line of res.stdout.split("\n")) {
    if (!line.trim()) continue;
    const [name = "", ports = "", project = "", workingDir = ""] = line.split("\t");
    for (const m of ports.matchAll(portRe)) {
      const port = Number(m[1]);
      if (Number.isInteger(port) && !byPort.has(port)) {
        byPort.set(port, { container: name, project, cwd: workingDir });
      }
    }
  }
  return byPort;
}

export function collectLiveListeners() {
  const raw = collectSsListeners() ?? collectLsofListeners();
  const dockerByPort = collectDockerPortMap();
  const byPort = new Map();
  const procCache = new Map();
  const inspectPid = (pid) => {
    if (!pid) return { cwd: "", startTicks: null, threadId: "" };
    if (procCache.has(pid)) return procCache.get(pid);
    const markers = readProcThreadMarkers(pid);
    const threadId = markers.T3CODE_THREAD_ID || markers.ANTIGRAVITY_CONVERSATION_ID || markers.TEDY_SESSION_ID || markers.CLAUDE_CODE_SESSION_ID || "";
    const startTicks = readProcessStartTicks(pid);
    const uptimeMs = process.platform === "linux" && startTicks ? Math.max(0, Math.round((osUptime() - Number(startTicks) / 100) * 1000)) : 0;
    const info = {
      cwd: readProcCwd(pid),
      startTicks,
      uptimeMs,
      threadId,
      isAgentProcess: Boolean(threadId || markers.CLAUDECODE === "1"),
    };
    procCache.set(pid, info);
    return info;
  };
  for (const item of raw) {
    const existing = byPort.get(item.port);
    if (existing && existing.pid && !item.pid) continue;
    const proc = inspectPid(item.pid);
    const docker = dockerByPort.get(item.port);
    byPort.set(item.port, {
      port: item.port,
      addr: item.addr,
      pid: item.pid,
      cmd: item.cmd || docker?.container || "",
      cwd: proc.cwd || docker?.cwd || "",
      startTicks: proc.startTicks,
      uptimeMs: proc.uptimeMs ?? 0,
      threadId: proc.threadId,
      isAgentProcess: proc.isAgentProcess,
      container: docker?.container || "",
      source: item.source,
    });
  }
  return byPort;
}

function leaseServerAlive(lease) {
  const pid = lease.serverPid || lease.ownerPid;
  if (!pid || !pidAlive(pid)) return false;
  const expectedTicks = lease.serverPid ? lease.serverStartTicks : lease.ownerStartTicks;
  if (expectedTicks && process.platform === "linux") {
    return isSameProcess(pid, expectedTicks);
  }
  return true;
}

function listenerMatchesLease(live, lease) {
  if (!live) return false;
  if (lease.serverPid && live.pid && live.pid === lease.serverPid) return true;
  if (lease.threadId && live.threadId) return lease.threadId === live.threadId;
  if (lease.worktree && live.cwd) {
    const wt = real(lease.worktree);
    const lc = real(live.cwd);
    return lc === wt || lc.startsWith(`${wt}/`);
  }
  return !live.pid;
}

export function classifyLease(lease, liveByPort, now = Date.now()) {
  const live = liveByPort.get(lease.port) ?? null;
  const expiresMs = Date.parse(lease.expiresAt ?? "");
  const createdMs = Date.parse(lease.createdAt ?? "");
  const expired = Number.isFinite(expiresMs) && now > expiresMs;
  const withinGrace = Number.isFinite(createdMs) && now - createdMs <= STARTUP_GRACE_MS;
  const wtExists = !lease.worktree || existsSync(lease.worktree);
  const alive = leaseServerAlive(lease);

  if (live && !listenerMatchesLease(live, lease)) {
    return { state: "conflict", live, expired };
  }
  if (!wtExists) {
    return { state: "orphan", live, expired };
  }
  if (live) {
    return { state: expired ? "overstay" : "active", live, expired };
  }
  if (expired) {
    return { state: alive ? "overstay" : "stale", live: null, expired };
  }
  return { state: withinGrace ? "active" : "idle", live: null, expired };
}

function gitBranchBestEffort(dir) {
  const res = safeSpawnSync("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
    timeout: 1500,
    stdio: ["ignore", "pipe", "ignore"],
  });
  return res.ok ? res.stdout.trim() : "";
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  const boolFlags = new Set(["--json", "--all", "--all-mine", "--reclaim", "--dry-run", "--no-overstay", "--help", "-h"]);
  const valueFlags = new Set(["--pool", "--slot", "--port", "--range", "--project", "--app", "--worktree", "--branch", "--pid", "--ttl", "--note", "--url"]);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (boolFlags.has(a)) {
      flags[a.replace(/^-+/, "")] = true;
      continue;
    }
    if (valueFlags.has(a)) {
      const val = args[i + 1];
      if (val === undefined) return { error: `missing value for ${a}` };
      flags[a.slice(2)] = val;
      i += 1;
      continue;
    }
    if (a.startsWith("--") && a.includes("=")) {
      const eq = a.indexOf("=");
      const k = a.slice(2, eq);
      const v = a.slice(eq + 1);
      if (!valueFlags.has(`--${k}`)) return { error: `unknown option --${k}` };
      flags[k] = v;
      continue;
    }
    if (a.startsWith("-")) return { error: `unknown option ${a}` };
    positional.push(a);
  }
  return { flags, positional };
}

function findLeaseByTarget(leases, target) {
  const num = /^\d+$/.test(target) ? Number(target) : null;
  return leases.find((l) => (num !== null && l.port === num) || l.slot === target || l.id === target) ?? null;
}

function ownsLease(lease, threadId, worktree) {
  if (threadId || lease.threadId) return threadId === lease.threadId;
  return Boolean(worktree && lease.worktree && real(lease.worktree) === worktree);
}

function canStopEntry({ lease, live, state, callerThread, callerWorktree, callerTop = "" }) {
  const pid = live?.pid || lease?.serverPid || null;
  const cmd = live?.cmd || "";
  if (pid && (pid <= 1 || pid === process.pid || pid === process.ppid)) {
    return { allowed: false, reason: `refused: pid ${pid} is a protected process` };
  }
  if (cmd && PROTECTED_PROCESS_NAMES.has(basename(cmd))) {
    return { allowed: false, reason: `refused: \`${cmd}\` is a protected host/infrastructure process` };
  }
  if (lease) {
    if (ownsLease(lease, callerThread, callerWorktree)) return { allowed: true, reason: "own-thread" };
    if (state === "stale" || state === "orphan") return { allowed: true, reason: state };
    if (state === "overstay") return { allowed: true, reason: "overstay" };
    return {
      allowed: false,
      reason: `refused: port ${lease.port}${lease.slot ? ` (slot ${lease.slot})` : ""} is ${state} for ${lease.project || "another project"} (worktree ${lease.worktree || "?"}, thread ${shortId(lease.threadId) || "?"}, pid ${pid || "?"}); claim a different slot with \`tedy runtime claim\` instead of killing another active thread's server`,
    };
  }
  if (live) {
    const sameThread = Boolean(callerThread && live.threadId && live.threadId === callerThread);
    const insideCallerWt = Boolean(callerTop && live.cwd && isInside(live.cwd, callerTop) && gitToplevel(live.cwd) === callerTop);
    if (sameThread || insideCallerWt) return { allowed: true, reason: "own-unmanaged" };
    return {
      allowed: false,
      reason: `refused: port ${live.port} is held by an unmanaged listener (${cmd || "unknown"} pid ${pid || "?"}, cwd ${live.cwd || "?"}); do not kill foreign listeners`,
    };
  }
  return { allowed: false, reason: "no matching runtime or listener found" };
}

async function stopPidSafely(pid, expectedStartTicks, stopFn) {
  if (!pid) return { stopped: true, reason: "no-pid" };
  if (stopFn) return stopFn(pid, expectedStartTicks);
  if (!pidAlive(pid)) return { stopped: true, reason: "already-exited" };
  const first = safeStopPid(pid, expectedStartTicks, { signal: "SIGTERM" });
  if (!first.stopped) return first.reason === "not-running" ? { stopped: true, reason: "not-running" } : first;
  killProcessGroupSync(pid, { signal: "SIGTERM" });
  const deadline = Date.now() + 800;
  while (Date.now() < deadline && pidAlive(pid)) {
    if (expectedStartTicks && process.platform === "linux" && !isSameProcess(pid, expectedStartTicks)) {
      return { stopped: true, reason: "exited-before-reuse" };
    }
    await sleepMs(40);
  }
  if (!pidAlive(pid)) return { stopped: true, reason: "sigterm" };
  if (expectedStartTicks && process.platform === "linux" && !isSameProcess(pid, expectedStartTicks)) {
    return { stopped: true, reason: "pid-reused" };
  }
  killProcessGroupSync(pid, { signal: "SIGKILL" });
  return { stopped: true, reason: "sigkill" };
}

export function formatActiveRuntimesLine(env = process.env, { now = Date.now() } = {}) {
  const ledger = readLedger(env);
  if (!ledger.leases.length) return "";
  const active = [];
  for (const lease of ledger.leases) {
    const createdMs = Date.parse(lease.createdAt ?? "");
    const expiresMs = Date.parse(lease.expiresAt ?? "");
    const expired = Number.isFinite(expiresMs) && now > expiresMs;
    const withinGrace = Number.isFinite(createdMs) && now - createdMs <= STARTUP_GRACE_MS;
    const alive = leaseServerAlive(lease);
    const wtExists = !lease.worktree || existsSync(lease.worktree);
    if (!alive && !withinGrace) continue;
    const state = !wtExists ? "orphan" : expired ? "OVERSTAY" : "active";
    const age = formatAge(now - (Number.isFinite(createdMs) ? createdMs : now));
    const label = [lease.project, lease.app].filter(Boolean).join("/") || basename(lease.worktree || "app");
    const wt = lease.branch || basename(lease.worktree || "");
    const tid = shortId(lease.threadId);
    active.push(`:${lease.port} ${label} [${[wt, tid ? `t=${tid}` : "", `up ${age}`, state].filter(Boolean).join(", ")}]`);
  }
  if (!active.length) return "";
  const prefix = `Active local runtimes (${active.length}): `;
  const suffix = " — run `tedy runtime ps` or `tedy runtime claim` before starting servers.";
  let body = "";
  for (const item of active) {
    const next = body ? `${body} · ${item}` : item;
    if (prefix.length + next.length + suffix.length > MAX_BANNER_CHARS) {
      body = body ? `${body} · …` : item.slice(0, Math.max(20, MAX_BANNER_CHARS - prefix.length - suffix.length - 2));
      break;
    }
    body = next;
  }
  return `${prefix}${body}${suffix}`;
}

function buildRows(ledger, poolsCfg, liveByPort, { poolFilter = null, includeAllListeners = false, now = Date.now() } = {}) {
  const rows = [];
  const coveredPorts = new Set();
  const poolPorts = new Map();
  for (const pool of Object.values(poolsCfg.pools)) {
    for (const slot of pool.slots) poolPorts.set(slot.port, { pool: pool.name, slot });
  }
  for (const lease of ledger.leases) {
    if (poolFilter && lease.pool !== poolFilter) continue;
    coveredPorts.add(lease.port);
    const { state, live, expired } = classifyLease(lease, liveByPort, now);
    const createdMs = Date.parse(lease.createdAt ?? "");
    const expiresMs = Date.parse(lease.expiresAt ?? "");
    rows.push({
      port: lease.port,
      pool: lease.pool || null,
      slot: lease.slot || null,
      state,
      project: lease.project || "",
      app: lease.app || "",
      worktree: lease.worktree || "",
      branch: lease.branch || "",
      threadId: lease.threadId || live?.threadId || "",
      pid: live?.pid || lease.serverPid || null,
      uptimeMs: Number.isFinite(createdMs) ? Math.max(0, now - createdMs) : 0,
      ttlRemainingMs: Number.isFinite(expiresMs) ? expiresMs - now : 0,
      expired,
      url: lease.url || `http://localhost:${lease.port}`,
      tunnel: lease.tunnel || null,
      botUsername: lease.botUsername || null,
      restoreKey: lease.restoreKey || null,
      note: lease.note || "",
      liveCmd: live?.cmd || "",
    });
  }
  for (const [port, live] of liveByPort.entries()) {
    if (coveredPorts.has(port)) continue;
    const poolInfo = poolPorts.get(port);
    if (poolFilter && poolInfo?.pool !== poolFilter) continue;
    const isHostDaemon = Boolean(live.cmd && PROTECTED_PROCESS_NAMES.has(basename(live.cmd)));
    const interesting = Boolean(poolInfo || (live.isAgentProcess && !isHostDaemon) || includeAllListeners);
    if (!interesting) continue;
    rows.push({
      port,
      pool: poolInfo?.pool || null,
      slot: poolInfo?.slot?.id || null,
      state: "unmanaged",
      project: "",
      app: "",
      worktree: live.cwd || "",
      branch: "",
      threadId: live.threadId || "",
      pid: live.pid,
      uptimeMs: live.uptimeMs || 0,
      ttlRemainingMs: 0,
      expired: false,
      url: `http://localhost:${port}`,
      tunnel: poolInfo?.slot?.tunnel || null,
      botUsername: poolInfo?.slot?.botUsername || null,
      restoreKey: poolInfo?.slot?.restoreKey || null,
      note: "",
      liveCmd: live.cmd || "",
    });
  }
  rows.sort((a, b) => a.port - b.port);
  return rows;
}

function handlePs(args, { env, write, warn, collectTruth, now }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime ps: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const poolsCfg = loadPoolsConfig(env);
  const ledger = readLedger(env);
  const liveByPort = (collectTruth || collectLiveListeners)();
  const rows = buildRows(ledger, poolsCfg, liveByPort, {
    poolFilter: parsed.flags.pool || null,
    includeAllListeners: Boolean(parsed.flags.all),
    now,
  });
  const poolSummary = {};
  for (const [name, pool] of Object.entries(poolsCfg.pools)) {
    if (parsed.flags.pool && name !== parsed.flags.pool) continue;
    const busyPorts = new Set(rows.filter((r) => r.state !== "stale").map((r) => r.port));
    const freeSlots = pool.slots.filter((s) => !busyPorts.has(s.port)).map((s) => s.id);
    poolSummary[name] = { total: pool.slots.length, free: freeSlots };
  }
  if (parsed.flags.json) {
    write(`${JSON.stringify({ now: new Date(now).toISOString(), count: rows.length, pools: poolSummary, runtimes: rows }, null, 2)}\n`);
    return 0;
  }
  if (!rows.length) {
    const freeNotes = Object.entries(poolSummary).map(([k, v]) => `${k}: ${v.free.length}/${v.total} free (${v.free.join(",") || "none"})`);
    write(`runtime ps: no active runtimes${freeNotes.length ? ` · pools: ${freeNotes.join("; ")}` : ""}\n`);
    return 0;
  }
  const lines = [`runtime ps (${rows.length}):`];
  for (const r of rows) {
    const owner = [r.project || basename(r.worktree || "") || "-", r.app, r.branch].filter(Boolean).join("/");
    const slotTag = r.pool ? ` pool=${r.pool}:${r.slot}` : "";
    const botTag = r.botUsername ? ` bot=@${r.botUsername}` : "";
    const ttlTag = r.state === "overstay" ? ` overstay=${formatAge(-r.ttlRemainingMs)}` : r.ttlRemainingMs > 0 ? ` ttl=${formatAge(r.ttlRemainingMs)}` : "";
    lines.push(`  :${r.port} [${r.state}] ${owner}${slotTag}${botTag} pid=${r.pid ?? "-"} thread=${shortId(r.threadId) || "-"} up=${formatAge(r.uptimeMs)}${ttlTag}`);
  }
  for (const [k, v] of Object.entries(poolSummary)) {
    lines.push(`  pool ${k}: ${v.free.length}/${v.total} free (${v.free.join(", ") || "none"})`);
  }
  write(`${lines.join("\n")}\n`);
  return 0;
}

function handlePools(args, { env, write, warn }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime pools: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const cfg = loadPoolsConfig(env);
  if (parsed.flags.json) {
    write(`${JSON.stringify(cfg, null, 2)}\n`);
    return 0;
  }
  const names = Object.keys(cfg.pools);
  if (!names.length) {
    write(`runtime pools: none configured (${cfg.path}); dynamic range ${cfg.dynamicRange[0]}-${cfg.dynamicRange[1]}\n`);
    return 0;
  }
  const lines = [`runtime pools (${cfg.path}, default TTL ${cfg.defaultTtlMinutes}m, dynamic ${cfg.dynamicRange[0]}-${cfg.dynamicRange[1]}):`];
  for (const pool of Object.values(cfg.pools)) {
    lines.push(`  ${pool.name} (${pool.slots.length} slots, TTL ${pool.ttlMinutes}m)${pool.description ? ` — ${pool.description}` : ""}`);
    for (const s of pool.slots) {
      const extras = [s.tunnel, s.botUsername ? `@${s.botUsername}` : "", s.restoreKey ? `restore=${s.restoreKey}` : ""].filter(Boolean).join(" · ");
      lines.push(`    slot ${s.id} -> :${s.port}${extras ? ` (${extras})` : ""}`);
    }
  }
  write(`${lines.join("\n")}\n`);
  return 0;
}

async function handleClaim(args, { cwd, env, write, warn, collectTruth, probePort, stopFn, now }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime claim: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const { flags } = parsed;
  const poolsCfg = loadPoolsConfig(env);
  const poolDef = flags.pool ? poolsCfg.pools[flags.pool] : null;
  if (flags.pool && !poolDef) {
    warn(`runtime claim: unknown pool "${flags.pool}" in ${poolsCfg.path}\n`);
    return REFUSED;
  }
  const ttlMinutes = flags.ttl !== undefined ? Number(flags.ttl) : (poolDef?.ttlMinutes ?? poolsCfg.defaultTtlMinutes);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < MIN_TTL_MINUTES || ttlMinutes > MAX_TTL_MINUTES) {
    warn(`runtime claim: --ttl must be an integer between ${MIN_TTL_MINUTES} and ${MAX_TTL_MINUTES} minutes\n`);
    return REFUSED;
  }
  let explicitPort = null;
  if (flags.port !== undefined) {
    explicitPort = Number(flags.port);
    if (!Number.isInteger(explicitPort) || explicitPort < 1024 || explicitPort > 65535 || BROWSER_BLOCKED_PORTS.has(explicitPort)) {
      warn(`runtime claim: invalid or browser-blocked --port ${flags.port}\n`);
      return REFUSED;
    }
  }
  let dynamicRange = poolsCfg.dynamicRange;
  if (flags.range) {
    const m = /^(\d+)-(\d+)$/.exec(flags.range);
    const lo = m ? Number(m[1]) : 0;
    const hi = m ? Number(m[2]) : 0;
    if (!m || lo < 1024 || hi > 65535 || lo > hi) {
      warn(`runtime claim: invalid --range ${flags.range} (expected lo-hi inside 1024-65535)\n`);
      return REFUSED;
    }
    dynamicRange = [lo, hi];
  }
  let explicitPid = null;
  if (flags.pid !== undefined) {
    explicitPid = Number(flags.pid);
    if (!Number.isInteger(explicitPid) || explicitPid <= 0) {
      warn(`runtime claim: invalid --pid ${flags.pid}\n`);
      return REFUSED;
    }
  }
  const worktree = real(resolve(cwd, flags.worktree || "."));
  const project = cleanLabel(flags.project) || cleanLabel(basename(worktree));
  const app = cleanLabel(flags.app);
  const branch = cleanLabel(flags.branch || gitBranchBestEffort(worktree));
  const threadId = callerThreadId(env);
  if (flags.slot && !SAFE_ID_RE.test(flags.slot)) {
    warn(`runtime claim: invalid --slot ${flags.slot}\n`);
    return REFUSED;
  }
  if (explicitPid) {
    const pidError = verifyServerPid(explicitPid, worktree, threadId);
    if (pidError) {
      warn(`runtime claim: ${pidError}\n`);
      return REFUSED;
    }
  }

  const checkFree = probePort || isPortFree;
  const result = await withRuntimeLock(env, "claim", async () => {
    const ledger = readLedger(env);
    const liveByPort = (collectTruth || collectLiveListeners)();

    const kept = [];
    for (const lease of ledger.leases) {
      const { state } = classifyLease(lease, liveByPort, now);
      if (state === "stale" || (state === "orphan" && !liveByPort.has(lease.port))) continue;
      kept.push(lease);
    }
    ledger.leases = kept;

    const existingOwn = ledger.leases.find((l) => {
      if (flags.pool && l.pool !== flags.pool) return false;
      if (flags.slot && l.slot !== flags.slot) return false;
      if (explicitPort !== null && l.port !== explicitPort) return false;
      if (app && l.app !== app) return false;
      return ownsLease(l, threadId, worktree) && (!threadId || real(l.worktree) === worktree);
    });
    if (existingOwn) {
      const { state } = classifyLease(existingOwn, liveByPort, now);
      if (state !== "conflict") {
        existingOwn.updatedAt = new Date(now).toISOString();
        existingOwn.expiresAt = new Date(now + ttlMinutes * 60_000).toISOString();
        existingOwn.ttlMinutes = ttlMinutes;
        if (explicitPid) {
          existingOwn.serverPid = explicitPid;
          existingOwn.serverStartTicks = readProcessStartTicks(explicitPid);
        }
        if (flags.note !== undefined) existingOwn.note = cleanLabel(flags.note);
        writeLedger(env, ledger);
        return { ok: true, reused: true, lease: existingOwn };
      }
    }

    const leasedByPort = new Map(ledger.leases.map((l) => [l.port, { lease: l, ...classifyLease(l, liveByPort, now) }]));

    const tryPickPort = async (port, slotObj) => {
      if (BROWSER_BLOCKED_PORTS.has(port)) return null;
      const existing = leasedByPort.get(port);
      if (existing) {
        if (existing.state === "active" || existing.state === "idle" || existing.state === "conflict") return null;
        if (existing.state === "overstay" || existing.state === "orphan") {
          if (!flags.reclaim) return null;
          const live = liveByPort.get(port);
          const pidToStop = live?.pid || existing.lease.serverPid;
          if (pidToStop) {
            const check = canStopEntry({ lease: existing.lease, live, state: existing.state, callerThread: threadId, callerWorktree: worktree });
            if (!check.allowed) return null;
            const stopRes = await stopPidSafely(pidToStop, live?.startTicks || existing.lease.serverStartTicks, stopFn);
            if (!stopRes.stopped) return null;
          }
          ledger.leases = ledger.leases.filter((l) => l.port !== port);
          liveByPort.delete(port);
        }
      }
      if (liveByPort.has(port)) return null;
      if (!(await checkFree(port))) return null;
      return { port, slotObj };
    };

    let chosen = null;
    if (poolDef) {
      const candidates = flags.slot ? poolDef.slots.filter((s) => s.id === flags.slot) : poolDef.slots;
      if (flags.slot && !candidates.length) {
        return { ok: false, code: REFUSED, error: `slot "${flags.slot}" not found in pool "${poolDef.name}"` };
      }
      for (const s of candidates) {
        chosen = await tryPickPort(s.port, s);
        if (chosen) break;
      }
      if (!chosen) {
        const occupied = candidates.map((s) => {
          const info = leasedByPort.get(s.port);
          const live = liveByPort.get(s.port);
          const st = info ? info.state : live ? "unmanaged" : "busy";
          const owner = info?.lease ? `${info.lease.project}/${info.lease.branch || basename(info.lease.worktree || "")} t=${shortId(info.lease.threadId) || "-"}` : live?.cmd || "bound";
          return `:${s.port}(${st}: ${owner})`;
        });
        const hasReclaimable = candidates.some((s) => ["overstay", "orphan"].includes(leasedByPort.get(s.port)?.state));
        return {
          ok: false,
          code: REFUSED,
          error: `no free slot in pool "${poolDef.name}": ${occupied.join(", ")}${hasReclaimable && !flags.reclaim ? " — rerun with --reclaim or run `tedy runtime reap` to free expired slots" : ""}`,
        };
      }
    } else if (explicitPort !== null) {
      chosen = await tryPickPort(explicitPort, null);
      if (!chosen) {
        const info = leasedByPort.get(explicitPort);
        const live = liveByPort.get(explicitPort);
        return {
          ok: false,
          code: REFUSED,
          error: `port ${explicitPort} is unavailable (${info ? `${info.state} by ${info.lease.project} t=${shortId(info.lease.threadId)}` : live ? `live ${live.cmd || "listener"} pid=${live.pid ?? "?"}` : "bound"})`,
        };
      }
    } else {
      const [lo, hi] = dynamicRange;
      const size = hi - lo + 1;
      const start = hashFnv1a(`${project}:${worktree}:${app}`) % size;
      for (let i = 0; i < size; i += 1) {
        const candidate = lo + ((start + i) % size);
        chosen = await tryPickPort(candidate, null);
        if (chosen) break;
      }
      if (!chosen) {
        return { ok: false, code: REFUSED, error: `no free port in dynamic range ${lo}-${hi}` };
      }
    }

    const slot = chosen.slotObj;
    const nowIso = new Date(now).toISOString();
    const lease = {
      id: createHash("sha256").update(`${chosen.port}:${worktree}:${now}:${Math.random()}`).digest("hex").slice(0, 12),
      port: chosen.port,
      pool: poolDef?.name || null,
      slot: slot?.id || null,
      url: `http://localhost:${chosen.port}`,
      tunnel: slot?.tunnel || null,
      botUsername: slot?.botUsername || null,
      restoreKey: slot?.restoreKey || null,
      meta: slot?.meta || null,
      project,
      app,
      worktree,
      branch,
      threadId,
      ownerPid: process.pid,
      ownerStartTicks: readProcessStartTicks(process.pid),
      serverPid: explicitPid,
      serverStartTicks: explicitPid ? readProcessStartTicks(explicitPid) : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(now + ttlMinutes * 60_000).toISOString(),
      ttlMinutes,
      note: cleanLabel(flags.note),
    };
    ledger.leases.push(lease);
    writeLedger(env, ledger);
    return { ok: true, reused: false, lease };
  });

  if (!result.ok) {
    warn(`runtime claim: ${result.error}\n`);
    return result.code;
  }
  const l = result.lease;
  if (flags.json) {
    write(`${JSON.stringify({ reused: result.reused, lease: l }, null, 2)}\n`);
    return 0;
  }
  const extras = [l.pool ? `pool=${l.pool}:${l.slot}` : "", l.botUsername ? `bot=@${l.botUsername}` : "", l.tunnel ? `tunnel=${l.tunnel}` : "", l.restoreKey ? `restore=${l.restoreKey}` : ""].filter(Boolean).join(" · ");
  write(`runtime claim (${result.reused ? "reused" : "allocated"}): :${l.port} (${l.url})${extras ? ` · ${extras}` : ""} · expires ${l.expiresAt}\n`);
  return 0;
}

async function handleHeartbeat(args, { cwd, env, write, warn, now }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime heartbeat: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const target = parsed.positional[0];
  if (!target) {
    warn("runtime heartbeat: specify <port|slot>\n");
    return REFUSED;
  }
  const ttlMinutes = parsed.flags.ttl !== undefined ? Number(parsed.flags.ttl) : null;
  if (ttlMinutes !== null && (!Number.isInteger(ttlMinutes) || ttlMinutes < MIN_TTL_MINUTES || ttlMinutes > MAX_TTL_MINUTES)) {
    warn(`runtime heartbeat: --ttl must be between ${MIN_TTL_MINUTES} and ${MAX_TTL_MINUTES} minutes\n`);
    return REFUSED;
  }
  const serverPid = parsed.flags.pid !== undefined ? Number(parsed.flags.pid) : null;
  if (serverPid !== null && (!Number.isInteger(serverPid) || serverPid <= 0)) {
    warn(`runtime heartbeat: invalid --pid ${parsed.flags.pid}\n`);
    return REFUSED;
  }
  const caller = callerThreadId(env);
  const res = await withRuntimeLock(env, "heartbeat", () => {
    const ledger = readLedger(env);
    const lease = findLeaseByTarget(ledger.leases, target);
    if (!lease) return { ok: false, error: `no lease found for "${target}"` };
    if (!ownsLease(lease, caller, real(cwd))) {
      return { ok: false, error: `lease on :${lease.port} belongs to thread ${shortId(lease.threadId) || "?"} (${lease.worktree})` };
    }
    if (serverPid !== null) {
      const pidError = verifyServerPid(serverPid, lease.worktree, caller);
      if (pidError) return { ok: false, error: pidError };
      lease.serverPid = serverPid;
      lease.serverStartTicks = readProcessStartTicks(serverPid);
    }
    if (parsed.flags.url) {
      if (!/^https?:\/\/[^\s]{1,200}$/.test(parsed.flags.url)) return { ok: false, error: `--url must be an http(s) URL` };
      lease.url = parsed.flags.url;
    }
    lease.updatedAt = new Date(now).toISOString();
    const poolTtl = lease.pool ? loadPoolsConfig(env).pools[lease.pool]?.ttlMinutes : null;
    const extendMs = (ttlMinutes ?? lease.ttlMinutes ?? poolTtl ?? DEFAULT_TTL_MINUTES) * 60_000;
    lease.expiresAt = new Date(now + extendMs).toISOString();
    writeLedger(env, ledger);
    return { ok: true, lease };
  });
  if (!res.ok) {
    warn(`runtime heartbeat: ${res.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.json) write(`${JSON.stringify({ lease: res.lease }, null, 2)}\n`);
  else write(`runtime heartbeat: :${res.lease.port} pid=${res.lease.serverPid ?? "-"} expires ${res.lease.expiresAt}\n`);
  return 0;
}

async function handleRelease(args, { cwd, env, write, warn }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime release: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const target = parsed.positional[0];
  if (!target && !parsed.flags["all-mine"]) {
    warn("runtime release: specify <port|slot> or --all-mine\n");
    return REFUSED;
  }
  const caller = callerThreadId(env);
  const callerWt = real(cwd);
  const res = await withRuntimeLock(env, "release", () => {
    const ledger = readLedger(env);
    if (parsed.flags["all-mine"]) {
      const removed = [];
      ledger.leases = ledger.leases.filter((l) => {
        if (ownsLease(l, caller, callerWt)) {
          removed.push(l.port);
          return false;
        }
        return true;
      });
      writeLedger(env, ledger);
      return { ok: true, released: removed };
    }
    const lease = findLeaseByTarget(ledger.leases, target);
    if (!lease) return { ok: true, released: [] };
    if (!ownsLease(lease, caller, callerWt)) {
      return { ok: false, error: `refused: lease on :${lease.port} belongs to thread ${shortId(lease.threadId) || "?"} (${lease.worktree}); it frees itself when its TTL ends, or run \`tedy runtime reap\` once it is stale or overstay` };
    }
    ledger.leases = ledger.leases.filter((l) => l.port !== lease.port);
    writeLedger(env, ledger);
    return { ok: true, released: [lease.port] };
  });
  if (!res.ok) {
    warn(`runtime release: ${res.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.json) write(`${JSON.stringify({ released: res.released }, null, 2)}\n`);
  else write(`runtime release: freed ${res.released.length ? res.released.map((p) => `:${p}`).join(", ") : "none"}\n`);
  return 0;
}

async function handleStop(args, { cwd, env, write, warn, collectTruth, stopFn, now }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime stop: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const target = parsed.positional[0];
  if (!target) {
    warn("runtime stop: specify <port|slot>\n");
    return REFUSED;
  }
  const caller = callerThreadId(env);
  const callerWt = real(cwd);
  const res = await withRuntimeLock(env, "stop", async () => {
    const ledger = readLedger(env);
    const liveByPort = (collectTruth || collectLiveListeners)();
    const lease = findLeaseByTarget(ledger.leases, target);
    const port = lease?.port ?? (/^\d+$/.test(target) ? Number(target) : null);
    const live = port !== null ? (liveByPort.get(port) ?? null) : null;
    if (!lease && !live) return { ok: false, error: `no leased or listening runtime found for "${target}"` };
    const state = lease ? classifyLease(lease, liveByPort, now).state : "unmanaged";
    const guard = canStopEntry({ lease, live, state, callerThread: caller, callerWorktree: callerWt, callerTop: gitToplevel(cwd) });
    if (!guard.allowed) return { ok: false, error: guard.reason };
    const pid = live?.pid || lease?.serverPid || null;
    const ticks = live?.startTicks || lease?.serverStartTicks || null;
    const stopRes = pid ? await stopPidSafely(pid, ticks, stopFn) : { stopped: true, reason: "no-pid" };
    if (!stopRes.stopped) return { ok: false, error: `could not stop pid ${pid} on :${port} (${stopRes.reason}); the lease is kept` };
    if (lease) {
      ledger.leases = ledger.leases.filter((l) => l.port !== lease.port);
      writeLedger(env, ledger);
    }
    return { ok: true, port, pid, state, authorization: guard.reason, stopRes };
  });
  if (!res.ok) {
    warn(`runtime stop: ${res.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.json) write(`${JSON.stringify(res, null, 2)}\n`);
  else write(`runtime stop: :${res.port} (${res.state}, ${res.authorization}) pid=${res.pid ?? "-"} -> ${res.stopRes.reason}\n`);
  return 0;
}

async function handleReap(args, { cwd, env, write, warn, collectTruth, stopFn, now }) {
  const parsed = parseFlags(args);
  if (parsed.error) {
    warn(`runtime reap: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const dryRun = Boolean(parsed.flags["dry-run"]);
  const includeOverstay = !parsed.flags["no-overstay"];
  const caller = callerThreadId(env);
  const callerWt = real(cwd);
  const summary = await withRuntimeLock(env, "reap", async () => {
    const ledger = readLedger(env);
    const liveByPort = (collectTruth || collectLiveListeners)();
    const reaped = [];
    const failed = [];
    const kept = [];
    for (const lease of ledger.leases) {
      const { state, live } = classifyLease(lease, liveByPort, now);
      const eligible = state === "stale" || state === "orphan" || (includeOverstay && state === "overstay");
      if (!eligible) {
        kept.push(lease);
        continue;
      }
      const guard = canStopEntry({ lease, live, state, callerThread: caller, callerWorktree: callerWt });
      if (!guard.allowed && live) {
        kept.push(lease);
        continue;
      }
      const pid = live?.pid || lease.serverPid || null;
      let action = dryRun ? `would-reap(${state})` : `reaped(${state})`;
      if (!dryRun && pid && live) {
        const stopRes = await stopPidSafely(pid, live.startTicks || lease.serverStartTicks, stopFn);
        if (!stopRes.stopped) {
          kept.push(lease);
          failed.push({ port: lease.port, slot: lease.slot, project: lease.project, state, pid, action: `kept(${state}:${stopRes.reason})` });
          continue;
        }
        action = `stopped(${state}:${stopRes.reason})`;
      }
      reaped.push({ port: lease.port, slot: lease.slot, project: lease.project, state, pid, action });
    }
    if (!dryRun && reaped.length) {
      ledger.leases = kept;
      writeLedger(env, ledger);
    }
    return { dryRun, reaped, failed, remaining: kept.length };
  });
  if (parsed.flags.json) write(`${JSON.stringify(summary, null, 2)}\n`);
  else write(`runtime reap${dryRun ? " (dry-run)" : ""}: ${summary.reaped.length} reaped, ${summary.remaining} active${summary.reaped.length ? ` (${summary.reaped.map((r) => `:${r.port}[${r.state}]`).join(", ")})` : ""}${summary.failed.length ? `; could not stop ${summary.failed.map((r) => `:${r.port}(${r.action})`).join(", ")}` : ""}\n`);
  return 0;
}

function plainDeviceId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(value);
}

function deviceClaimId(id) {
  if (plainDeviceId(id)) return id;
  if (typeof id !== "string" || id.length > 128 || id.endsWith(" ")) return null;
  if (!/^simlock:(ios|android):[A-Za-z0-9][A-Za-z0-9 ._:"()-]*$/.test(id)) return null;
  return createHash("sha256").update(id).digest("hex");
}

async function handleDevice(args, { env, write, warn, now }) {
  const [verb, host, catalogId, ticket] = args;
  const device = deviceClaimId(catalogId);
  if (!plainDeviceId(host) || !device || !((verb === "claim" && args.length === 3) || (verb === "release" && args.length === 4 && ticket))) {
    warn(`${USAGE}\n`);
    return REFUSED;
  }
  const key = createHash("sha256").update(`${host}\n${device.toLowerCase()}`).digest("hex");
  const file = join(runtimeDir(env), `device-${key}.json`);
  const thread = callerThreadId(env);
  const result = await withRuntimeLock(env, "device", () => {
    let held;
    try {
      held = JSON.parse(readFileSync(file, "utf8"));
      if (!held?.ticket) return { error: "invalid device claim" };
    } catch (error) {
      if (error.code !== "ENOENT") return { error: "unreadable device claim" };
    }
    if (verb === "claim") {
      if (held) return { error: "device busy; choose a different simulator or wait for its owner" };
      const claim = { host, device, thread, ticket: randomUUID(), created: new Date(now).toISOString() };
      atomicWriteSync(file, JSON.stringify(claim), { mode: 0o600 });
      return { ticket: claim.ticket };
    }
    if (!held || held.thread !== thread || held.ticket !== ticket) return { error: "device claim does not belong to this run" };
    rmSync(file);
    return { released: true };
  });
  if (result.error) {
    warn(`runtime device: ${result.error}\n`);
    return REFUSED;
  }
  write(`${JSON.stringify(result)}\n`);
  return 0;
}

export async function runRuntimeBrokerCli(
  argv = process.argv.slice(2),
  { cwd = process.cwd(), env = process.env, write = (t) => process.stdout.write(t), warn = (t) => process.stderr.write(t), collectTruth, probePort, stopFn, now = Date.now() } = {},
) {
  if (!argv.length || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    write(`${USAGE}\n`);
    return 0;
  }
  const [sub, ...rest] = argv;
  if (sub === "device") return handleDevice(rest, { env, write, warn, now });
  if (sub === "ps") return handlePs(rest, { env, write, warn, collectTruth, now });
  if (sub === "pools") return handlePools(rest, { env, write, warn });
  if (sub === "claim") return handleClaim(rest, { cwd, env, write, warn, collectTruth, probePort, stopFn, now });
  if (sub === "heartbeat") return handleHeartbeat(rest, { cwd, env, write, warn, now });
  if (sub === "release") return handleRelease(rest, { cwd, env, write, warn });
  if (sub === "stop") return handleStop(rest, { cwd, env, write, warn, collectTruth, stopFn, now });
  if (sub === "reap") return handleReap(rest, { cwd, env, write, warn, collectTruth, stopFn, now });
  warn(`runtime: unknown subcommand "${sub}"\n${USAGE}\n`);
  return REFUSED;
}

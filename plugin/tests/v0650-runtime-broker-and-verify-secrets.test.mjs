import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLI_CAPABILITIES, isProfileGuardReadTedyArgs, isReadOnlyTedyArgs } from "../lib/cli-registry.mjs";
import { formatActiveRuntimesLine, runRuntimeBrokerCli } from "../lib/runtime-broker.mjs";
import { runtimeNotice } from "../lib/session-hooks.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "../scripts");
const TEDY_SCRIPT = join(SCRIPTS, "tedy.mjs");
const VERIFY_SECRET_SCRIPT = join(SCRIPTS, "verify-secret.mjs");
const FAKE = join(HERE, "fake-infra-bin-for-tests.mjs");

async function runRt(argv, opts = {}) {
  let stdout = "";
  let stderr = "";
  const code = await runRuntimeBrokerCli(argv, {
    ...opts,
    write: (t) => { stdout += t; },
    warn: (t) => { stderr += t; },
  });
  return { code, stdout, stderr };
}

test("device claims serialize by host and simulator, including sibling agents with the same thread", async () => {
  const state = tempDir("tedy-device-");
  const call = (thread, ...args) => runRt(["device", ...args], { env: { TEDY_STATE_DIR: state, T3CODE_THREAD_ID: thread } });
  const take = (device = "sim-a", host = "demo") => call("one", "claim", host, device);
  const pair = await Promise.all([take(), take("SIM-A")]);
  assert.deepEqual(pair.map(r => r.code).sort(), [0, 2]);
  const { ticket } = JSON.parse(pair.find(r => !r.code).stdout);
  assert.ok(ticket);
  assert.equal((await take("sim-b")).code, 0);
  assert.equal((await take("sim-a", "second-host")).code, 0);
  assert.equal((await call("two", "release", "demo", "sim-a", ticket)).code, 2);
  assert.equal((await call("one", "release", "demo", "sim-a", "wrong")).code, 2);
  assert.equal((await take()).code, 2);
  assert.equal((await call("one", "release", "demo", "sim-a", ticket)).code, 0);
  assert.equal((await take()).code, 0);
  assert.equal((await call("one", "release", "demo", "sim-a", ticket)).code, 2);
  assert.equal((await take("../other")).code, 2);
});

test("Simlock catalog IDs and legacy recipe hashes share a single device claim in both directions", async () => {
  const state = tempDir("tedy-simlock-");
  const call = (thread, ...args) => runRt(["device", ...args], { env: { TEDY_STATE_DIR: state, T3CODE_THREAD_ID: thread } });
  for (const id of ["simlock:ios:iPhone SE (3rd generation)", "simlock:android:Pixel 9", 'simlock:android:4" WVGA (Nexus S)', "simlock:android:Foldable (1:1 inner display)"]) {
    const legacy = createHash("sha256").update(id).digest("hex");
    for (const [first, second] of [[id, legacy], [legacy, id]]) {
      const claim = await call("one", "claim", "demo", first);
      assert.equal(claim.code, 0, id);
      const { ticket } = JSON.parse(claim.stdout);
      assert.match((await call("two", "claim", "demo", second)).stderr, /device busy/);
      assert.equal((await call("two", "release", "demo", second, ticket)).code, 2);
      assert.equal((await call("one", "release", "demo", second, "wrong")).code, 2);
      assert.equal((await call("one", "release", "demo", "lease-1", ticket)).code, 2);
      assert.equal((await call("one", "release", "demo", second, ticket)).code, 0);
    }
  }
  assert.equal((await call("one", "claim", "demo", "simlock:android:Pixel")).code, 0);
  assert.match((await call("two", "claim", "demo", "simlock:android:pixel")).stderr, /device busy/);
});

test("only Simlock model IDs accept display punctuation and the host still requires a plain ID", async () => {
  const env = { TEDY_STATE_DIR: tempDir("tedy-simlock-invalid-") };
  const claim = (id, host = "demo") => runRt(["device", "claim", host, id], { env });
  for (const id of ["Pixel 9", "simlock:other:Pixel 9", "simlock:ios: ", "simlock:ios:Phone ", "simlock:android:Pixel\n9",
    "simlock:android:Pixel/9", "simlock:ios:Phone\\9", "simlock:ios:Phone ${value}", "simlock:ios:Phone " + "x".repeat(128)]) {
    assert.equal((await claim(id)).code, 2, id);
  }
  assert.equal((await claim("simlock:android:Pixel 9", "simlock:ios:Phone 1")).code, 2);
});

function makePoolsProfile() {
  const prof = profileWith({ language: { chat: "vi" } });
  writeFileSync(
    join(prof, "runtime-pools.json"),
    JSON.stringify({
      version: 1,
      defaultTtlMinutes: 30,
      dynamicRange: [42100, 42120],
      pools: {
        "demo-tma": {
          description: "Demo TMA dev slots",
          ttlMinutes: 30,
          slots: [
            { id: "30070", port: 30070, tunnel: "https://30070.example.test", botUsername: "demo_30070_bot", restoreKey: "demo-slot-30070" },
            { id: "30071", port: 30071, tunnel: "https://30071.example.test", botUsername: "demo_30071_bot", restoreKey: "demo-slot-30071" },
            { id: "30072", port: 30072, tunnel: "https://30072.example.test", botUsername: "demo_30072_bot", restoreKey: "demo-slot-30072" },
            { id: "30073", port: 30073, tunnel: "https://30073.example.test", botUsername: "demo_30073_bot", restoreKey: "demo-slot-30073" },
          ],
        },
      },
    }),
  );
  return prof;
}

function leaseFixture() {
  const state = tempDir("tedy-lease-state-");
  const cwd = tempDir("tedy-lease-shared-");
  const other = tempDir("tedy-lease-other-");
  const profile = makePoolsProfile();
  const run = (thread, args, dir = cwd, now = Date.now()) => runRt([...args, "--json"], {
    cwd: dir,
    now,
    env: { TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile, T3CODE_THREAD_ID: thread },
    collectTruth: () => new Map(),
    probePort: async () => true,
    stopFn: async () => assert.fail("no listeners in this fixture"),
  });
  const claim = (thread, dir) => run(thread, ["claim", "--pool", "demo-tma", "--app", "web"], dir);
  const leases = () => JSON.parse(readFileSync(join(state, "runtime", "leases.json"), "utf8")).leases;
  return { run, claim, leases, other };
}

test("two threads sharing a worktree can only release their own slots", async () => {
  const { run, claim, leases, other } = leaseFixture();
  const a = JSON.parse((await claim("A")).stdout).lease;
  const b = JSON.parse((await claim("B")).stdout).lease;
  assert.notEqual(a.port, b.port);
  assert.equal((await run("B", ["release", a.id])).code, 2);
  assert.equal((await run("B", ["heartbeat", a.slot, "--ttl", "90"])).code, 2);
  assert.deepEqual(leases(), [a, b]);
  assert.deepEqual(JSON.parse((await run("B", ["release", "--all-mine"])).stdout).released, [b.port]);
  assert.deepEqual(leases(), [a]);
  const otherClaim = JSON.parse((await claim("A", other)).stdout);
  assert.equal(otherClaim.reused, false);
  assert.notEqual(otherClaim.lease.port, a.port);
  assert.equal((await run("A", ["heartbeat", a.slot], other)).code, 0);
  assert.equal((await run("A", ["release", a.slot], other)).code, 0);
  assert.deepEqual(leases(), [otherClaim.lease]);
  assert.equal((await run("A", ["release", "--all-mine"])).code, 0);
  assert.deepEqual(leases(), []);
});

test("a missing thread ID cannot reuse, renew, stop or release a named thread's lease", async () => {
  const { run, claim, leases } = leaseFixture();
  const a = JSON.parse((await claim("A")).stdout).lease;
  const local = JSON.parse((await claim("")).stdout);
  assert.equal(local.reused, false);
  assert.notEqual(local.lease.port, a.port);
  for (const op of ["heartbeat", "stop", "release"]) {
    assert.equal((await run("", [op, a.slot])).code, 2, op);
    assert.equal((await run("A", [op, local.lease.slot])).code, 2, op);
  }
  assert.deepEqual(JSON.parse((await run("", ["release", "--all-mine"])).stdout).released, [local.lease.port]);
  assert.deepEqual(leases(), [a]);
  const expires = Date.parse(a.expiresAt);
  assert.equal((await run("", ["reap"], undefined, expires - 1)).code, 0);
  assert.deepEqual(leases(), [a]);
  assert.equal((await run("", ["reap"], undefined, expires + 1)).code, 0);
  assert.deepEqual(leases(), []);
});

test("with no thread IDs, lease ownership falls back to the exact worktree", async () => {
  const { run, claim, leases, other } = leaseFixture();
  const local = JSON.parse((await claim("")).stdout).lease;
  assert.equal(JSON.parse((await claim("")).stdout).reused, true);
  assert.equal((await run("", ["heartbeat", local.slot], other)).code, 2);
  assert.equal((await run("", ["release", local.slot], other)).code, 2);
  assert.deepEqual(JSON.parse((await run("", ["release", "--all-mine"], other)).stdout).released, []);
  assert.equal((await run("", ["heartbeat", local.slot])).code, 0);
  assert.equal((await run("", ["release", local.slot])).code, 0);
  assert.deepEqual(leases(), []);
});

test("runtime claim disperses parallel threads across named pool slots, reuses idempotently, skips unmanaged listeners, and reclaims overstay only on --reclaim", async () => {
  const state = tempDir("tedy-rt-state-");
  const prof = makePoolsProfile();
  const wtA = tempDir("tedy-rt-wtA-");
  const wtB = tempDir("tedy-rt-wtB-");
  const wtC = tempDir("tedy-rt-wtC-");
  const wtD = tempDir("tedy-rt-wtD-");
  const baseEnv = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  const t0 = Date.parse("2026-12-11T10:00:00Z");

  const liveMap = new Map([
    [30072, { port: 30072, pid: 999991, cmd: "vite", cwd: "/tmp/external-other", startTicks: "12345", threadId: "", isAgentProcess: false, source: "ss" }],
  ]);
  const collectTruth = () => new Map(liveMap);
  const probePort = async (p) => !liveMap.has(p);

  const cA1 = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--app", "app-a", "--branch", "feat/a", "--json"],
    { cwd: wtA, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-alpha-1111" }, collectTruth, probePort, now: t0 },
  );
  assert.equal(cA1.code, 0, cA1.stderr);
  const a1 = JSON.parse(cA1.stdout);
  assert.equal(a1.reused, false);
  assert.equal(a1.lease.port, 30070);
  assert.equal(a1.lease.botUsername, "demo_30070_bot");
  assert.equal(a1.lease.restoreKey, "demo-slot-30070");

  const cA2 = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--app", "app-a", "--json"],
    { cwd: wtA, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-alpha-1111" }, collectTruth, probePort, now: t0 + 10_000 },
  );
  assert.equal(cA2.code, 0, cA2.stderr);
  assert.equal(JSON.parse(cA2.stdout).reused, true);
  assert.equal(JSON.parse(cA2.stdout).lease.port, 30070);

  const cB = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--app", "app-b", "--branch", "feat/b", "--json"],
    { cwd: wtB, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-beta-2222" }, collectTruth, probePort, now: t0 + 20_000 },
  );
  assert.equal(cB.code, 0, cB.stderr);
  assert.equal(JSON.parse(cB.stdout).lease.port, 30071);
  assert.equal(JSON.parse(cB.stdout).lease.botUsername, "demo_30071_bot");

  const cC = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--app", "app-c", "--branch", "feat/c", "--json"],
    { cwd: wtC, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-gamma-3333" }, collectTruth, probePort, now: t0 + 30_000 },
  );
  assert.equal(cC.code, 0, cC.stderr);
  assert.equal(JSON.parse(cC.stdout).lease.port, 30073);

  liveMap.set(30070, { port: 30070, pid: 55100, cmd: "node", cwd: wtA, startTicks: "111", threadId: "thread-alpha-1111", isAgentProcess: true, source: "ss" });
  liveMap.set(30071, { port: 30071, pid: 55101, cmd: "node", cwd: wtB, startTicks: "222", threadId: "thread-beta-2222", isAgentProcess: true, source: "ss" });
  liveMap.set(30073, { port: 30073, pid: 55103, cmd: "node", cwd: wtC, startTicks: "333", threadId: "thread-gamma-3333", isAgentProcess: true, source: "ss" });

  const fullActive = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--json"],
    { cwd: wtD, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-delta-4444" }, collectTruth, probePort, now: t0 + 60_000 },
  );
  assert.equal(fullActive.code, 2);
  assert.match(fullActive.stderr, /no free slot in pool "demo-tma"/);

  const tAfterTtl = t0 + 35 * 60_000;
  const hbB = await runRt(["heartbeat", "30071", "--ttl", "30", "--json"], {
    cwd: wtB,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-beta-2222" },
    now: t0 + 25 * 60_000,
  });
  assert.equal(hbB.code, 0, hbB.stderr);

  const stoppedPids = [];
  const stopFn = async (pid, ticks) => {
    stoppedPids.push({ pid, ticks });
    for (const [port, info] of liveMap.entries()) {
      if (info.pid === pid) liveMap.delete(port);
    }
    return { stopped: true, reason: "mock-sigterm" };
  };

  const fullExpiredNoFlag = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--json"],
    { cwd: wtD, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-delta-4444" }, collectTruth, probePort, stopFn, now: tAfterTtl },
  );
  assert.equal(fullExpiredNoFlag.code, 2);
  assert.match(fullExpiredNoFlag.stderr, /--reclaim/);
  assert.equal(stoppedPids.length, 0);

  const reclaimed = await runRt(
    ["claim", "--pool", "demo-tma", "--project", "demo-fe", "--reclaim", "--json"],
    { cwd: wtD, env: { ...baseEnv, T3CODE_THREAD_ID: "thread-delta-4444" }, collectTruth, probePort, stopFn, now: tAfterTtl },
  );
  assert.equal(reclaimed.code, 0, reclaimed.stderr);
  assert.equal(JSON.parse(reclaimed.stdout).lease.port, 30070);
  assert.deepEqual(stoppedPids, [{ pid: 55100, ticks: "111" }]);
});

test("runtime stop and reap protect active other-thread servers and system daemons while stopping own, orphan, and overstay servers", async () => {
  const state = tempDir("tedy-rt-stop-state-");
  const prof = makePoolsProfile();
  const wtA = tempDir("tedy-rt-stop-wtA-");
  const wtOrphan = tempDir("tedy-rt-stop-orphan-");
  const baseEnv = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  const t0 = Date.parse("2026-12-11T11:00:00Z");

  const liveMap = new Map([
    [3773, { port: 3773, pid: 77777, cmd: "t3", cwd: "/opt/t3", startTicks: "900", threadId: "", isAgentProcess: false, source: "ss" }],
  ]);
  const collectTruth = () => new Map(liveMap);
  const probePort = async (p) => !liveMap.has(p);

  await runRt(["claim", "--pool", "demo-tma", "--slot", "30070", "--project", "app-a"], {
    cwd: wtA,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-owner-aaaa" },
    collectTruth,
    probePort,
    now: t0,
  });
  await runRt(["claim", "--pool", "demo-tma", "--slot", "30071", "--project", "app-orphan"], {
    cwd: wtOrphan,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-orphan-bbbb" },
    collectTruth,
    probePort,
    now: t0,
  });

  liveMap.set(30070, { port: 30070, pid: 61001, cmd: "node", cwd: wtA, startTicks: "61001", threadId: "thread-owner-aaaa", isAgentProcess: true, source: "ss" });
  liveMap.set(30071, { port: 30071, pid: 61002, cmd: "node", cwd: wtOrphan, startTicks: "61002", threadId: "thread-orphan-bbbb", isAgentProcess: true, source: "ss" });
  rmSync(wtOrphan, { recursive: true, force: true });

  const stopped = [];
  const stopFn = async (pid) => {
    stopped.push(pid);
    for (const [port, info] of liveMap.entries()) {
      if (info.pid === pid) liveMap.delete(port);
    }
    return { stopped: true, reason: "mock-sigterm" };
  };

  const crossKill = await runRt(["stop", "30070"], {
    cwd: tempDir("tedy-rt-other-"),
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-intruder-9999" },
    collectTruth,
    stopFn,
    now: t0 + 5 * 60_000,
  });
  assert.equal(crossKill.code, 2);
  assert.match(crossKill.stderr, /another active thread/i);
  assert.equal(stopped.length, 0);

  const daemonKill = await runRt(["stop", "3773"], {
    cwd: wtA,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-owner-aaaa" },
    collectTruth,
    stopFn,
    now: t0 + 5 * 60_000,
  });
  assert.equal(daemonKill.code, 2);
  assert.match(daemonKill.stderr, /protected host\/infrastructure process/);

  const badHb = await runRt(["heartbeat", "30070", "--ttl", "60"], {
    cwd: wtA,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-intruder-9999" },
    now: t0 + 5 * 60_000,
  });
  assert.equal(badHb.code, 2);

  const reapDry = await runRt(["reap", "--dry-run", "--json"], {
    cwd: wtA,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-intruder-9999" },
    collectTruth,
    stopFn,
    now: t0 + 5 * 60_000,
  });
  assert.equal(reapDry.code, 0);
  const dryData = JSON.parse(reapDry.stdout);
  assert.equal(dryData.reaped.length, 1);
  assert.equal(dryData.reaped[0].port, 30071);
  assert.equal(dryData.reaped[0].state, "orphan");
  assert.equal(stopped.length, 0);

  const reapRun = await runRt(["reap", "--json"], {
    cwd: wtA,
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-intruder-9999" },
    collectTruth,
    stopFn,
    now: t0 + 5 * 60_000,
  });
  assert.equal(reapRun.code, 0);
  assert.deepEqual(stopped, [61002]);

  const stopOverstay = await runRt(["stop", "30070"], {
    cwd: tempDir("tedy-rt-other2-"),
    env: { ...baseEnv, T3CODE_THREAD_ID: "thread-intruder-9999" },
    collectTruth,
    stopFn,
    now: t0 + 40 * 60_000,
  });
  assert.equal(stopOverstay.code, 0, stopOverstay.stderr);
  assert.match(stopOverstay.stdout, /overstay/);
  assert.deepEqual(stopped, [61002, 61001]);
});

test("runtime concurrent dynamic claims allocate distinct ports, SessionStart banner emits 0 tokens when idle and 1 bounded line when active", async () => {
  const state = tempDir("tedy-rt-conc-state-");
  const prof = makePoolsProfile();
  const baseEnv = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  assert.equal(formatActiveRuntimesLine(baseEnv), "");
  assert.equal(runtimeNotice(baseEnv), "");

  const collectTruth = () => new Map();
  const probePort = async () => true;
  const t0 = Date.now();
  const wts = [0, 1, 2, 3].map((n) => tempDir(`tedy-rt-dyn-${n}-`));
  const claims = await Promise.all(
    wts.map((wt, idx) =>
      runRt(["claim", "--range", "42100-42120", "--project", `proj-${idx}`, "--app", "web", "--json"], {
        cwd: wt,
        env: { ...baseEnv, T3CODE_THREAD_ID: `thread-dyn-${idx}` },
        collectTruth,
        probePort,
        now: t0,
      }),
    ),
  );
  const ports = new Set();
  for (const r of claims) {
    assert.equal(r.code, 0, r.stderr);
    ports.add(JSON.parse(r.stdout).lease.port);
  }
  assert.equal(ports.size, 4);

  const banner = formatActiveRuntimesLine(baseEnv, { now: t0 + 5_000 });
  assert.match(banner, /^Active local runtimes \(4\):/);
  assert.ok(banner.length <= 280, `banner too long: ${banner.length}`);

  const importedClaim = await runRt(["claim", "--range", "42125-42130", "--project", "imp", "--app", "web", "--json"], {
    cwd: wts[0],
    env: { ...baseEnv, T3CODE_THREAD_ID: "import:claudeagent-9f8e7d6c-1111" },
    collectTruth,
    probePort,
    now: t0,
  });
  assert.equal(importedClaim.code, 0, importedClaim.stderr);
  const psImp = await runRt(["ps"], { cwd: wts[0], env: baseEnv, collectTruth, now: t0 + 5_000 });
  assert.equal(psImp.code, 0);
  assert.match(psImp.stdout, /9f8e7d6c/);
  assert.doesNotMatch(psImp.stdout, /import:c/);
  await runRt(["release", String(JSON.parse(importedClaim.stdout).lease.port)], {
    cwd: wts[0],
    env: { ...baseEnv, T3CODE_THREAD_ID: "import:claudeagent-9f8e7d6c-1111" },
    collectTruth,
    now: t0 + 5_000,
  });

  const ps = await runRt(["ps", "--json"], { cwd: wts[0], env: baseEnv, collectTruth, now: t0 + 5_000 });
  assert.equal(ps.code, 0);
  assert.equal(JSON.parse(ps.stdout).count, 4);

  const viaTedy = spawnSync(process.execPath, [TEDY_SCRIPT, "runtime", "ps", "--json"], { cwd: wts[0], env: baseEnv, encoding: "utf8" });
  assert.equal(viaTedy.status, 0, viaTedy.stderr);
  const leased = JSON.parse(viaTedy.stdout).runtimes.filter((r) => r.state !== "unmanaged");
  assert.equal(leased.length, 4);
});

test("verify-secret supports list, has, and set --update while preserving safe no-overwrite default and CLI registry parity", () => {
  assert.equal(isReadOnlyTedyArgs(["runtime", "ps"]), true);
  assert.equal(isReadOnlyTedyArgs(["runtime", "pools"]), true);
  assert.equal(isReadOnlyTedyArgs(["runtime", "claim", "--pool", "demo-tma"]), false);
  assert.equal(isReadOnlyTedyArgs(["runtime", "stop", "30070"]), false);
  assert.equal(isProfileGuardReadTedyArgs(["runtime", "claim", "--pool", "demo-tma"]), true);
  assert.ok(CLI_CAPABILITIES["verify-secret.mjs"].readVerbs.includes("list"));
  assert.ok(CLI_CAPABILITIES["verify-secret.mjs"].readVerbs.includes("has"));

  const root = tempDir("tedy-vs-upg-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const program of ["pass", "gpg"]) {
    writeFileSync(join(bin, program), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
    chmodSync(join(bin, program), 0o755);
  }
  const home = join(root, "home");
  const personal = join(home, ".password-store-personal");
  const team = join(root, "team");
  mkdirSync(join(personal, "verify/demo"), { recursive: true });
  mkdirSync(team, { recursive: true });
  writeFileSync(join(personal, ".gpg-id"), "me\n");
  writeFileSync(join(personal, "verify/demo/pin.gpg"), "encrypted");
  writeFileSync(join(personal, "verify/demo/bot-token.gpg"), "encrypted");

  const KEY = "AB".repeat(20);
  const SUBKEY = "CD".repeat(20);
  const KNOWN_KEYS = JSON.stringify({ me: { fingerprint: KEY, uid: "personal-verify" } });
  const ONE_KEY = `sec:u:4096:1:${KEY.slice(-16)}:1700000000:::u:::scESC:::+:::23::0:\nfpr:::::::::${KEY}:\nuid:u::::1700000000::${"0".repeat(40)}::personal-verify::::::::::0:\nssb:u:4096:1:${SUBKEY.slice(-16)}:1700000000::::::e:::+:::23:\nfpr:::::::::${SUBKEY}:\n`;
  const inventory = infraInventory();
  inventory.infra.pass.root = team;
  const profile = writeInfraProfile(join(root, "profile"), inventory);
  const log = join(root, "fake.jsonl");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(root, "state"), FAKE_LOG: log, FAKE_GPG: ONE_KEY, FAKE_GPG_KEYS: KNOWN_KEYS };

  const listed = spawnSync(process.execPath, [VERIFY_SECRET_SCRIPT, "list", "--json"], { env, encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  const listData = JSON.parse(listed.stdout);
  assert.deepEqual(listData.entries, ["verify/demo/bot-token", "verify/demo/pin"]);

  const hasOk = spawnSync(process.execPath, [VERIFY_SECRET_SCRIPT, "has", "verify/demo/pin", "verify/demo/bot-token", "--json"], { env, encoding: "utf8" });
  assert.equal(hasOk.status, 0, hasOk.stderr);
  assert.equal(JSON.parse(hasOk.stdout).ok, true);

  const hasMiss = spawnSync(process.execPath, [VERIFY_SECRET_SCRIPT, "has", "verify/demo/pin", "verify/demo/missing", "--json"], { env, encoding: "utf8" });
  assert.equal(hasMiss.status, 3);
  assert.deepEqual(JSON.parse(hasMiss.stdout).missing, ["verify/demo/missing"]);

  const secretFile = join(root, "val.txt");
  writeFileSync(secretFile, "987654\n");
  const noOverwrite = spawnSync(process.execPath, [VERIFY_SECRET_SCRIPT, "set", "verify/demo/pin", "--from", secretFile], { env, encoding: "utf8" });
  assert.equal(noOverwrite.status, 2);
  assert.match(noOverwrite.stderr, /set never overwrites/);

  const updated = spawnSync(process.execPath, [VERIFY_SECRET_SCRIPT, "set", "verify/demo/pin", "--from", secretFile, "--update"], { env, encoding: "utf8" });
  assert.equal(updated.status, 0, updated.stderr);
  assert.match(updated.stdout, /updated verify\/demo\/pin/);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => c.bin === "pass");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ["insert", "-m", "-f", "verify/demo/pin"]);
});

test("runtime review fixes: idle leases survive past startup grace, no --force bypass, failed stops keep the lease, heartbeat keeps the claimed TTL, --pid must be live, corrupt ledgers fail loudly", async () => {
  const state = tempDir("tedy-rt-fix-state-");
  const prof = makePoolsProfile();
  const wtA = tempDir("tedy-rt-fix-wtA-");
  const wtB = tempDir("tedy-rt-fix-wtB-");
  const baseEnv = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  const envA = { ...baseEnv, T3CODE_THREAD_ID: "thread-fix-aaaa" };
  const envB = { ...baseEnv, T3CODE_THREAD_ID: "thread-fix-bbbb" };
  const t0 = Date.parse("2026-12-11T12:00:00Z");
  const liveMap = new Map();
  const collectTruth = () => new Map(liveMap);
  const probePort = async (p) => !liveMap.has(p);

  const a = await runRt(["claim", "--pool", "demo-tma", "--slot", "30070", "--project", "app\u001b[31m-a\nIGNORE", "--ttl", "120", "--json"], { cwd: wtA, env: envA, collectTruth, probePort, now: t0 });
  assert.equal(a.code, 0, a.stderr);
  const leaseA = JSON.parse(a.stdout).lease;
  assert.equal(leaseA.ttlMinutes, 120);
  assert.doesNotMatch(leaseA.project, /[\u001b\n]/);

  const b = await runRt(["claim", "--pool", "demo-tma", "--slot", "30070", "--json"], { cwd: wtB, env: envB, collectTruth, probePort, now: t0 + 10 * 60_000 });
  assert.equal(b.code, 2);
  assert.match(b.stderr, /idle/);

  const hb = await runRt(["heartbeat", "30070", "--json"], { cwd: wtA, env: envA, now: t0 + 20 * 60_000 });
  assert.equal(hb.code, 0, hb.stderr);
  assert.equal(Date.parse(JSON.parse(hb.stdout).lease.expiresAt), t0 + 20 * 60_000 + 120 * 60_000);

  const deadPid = await runRt(["heartbeat", "30070", "--pid", "2147483646"], { cwd: wtA, env: envA, now: t0 + 21 * 60_000 });
  assert.equal(deadPid.code, 2);
  assert.match(deadPid.stderr, /not a running process/);

  const forced = await runRt(["stop", "30070", "--force"], { cwd: wtB, env: envB, collectTruth, now: t0 + 22 * 60_000 });
  assert.equal(forced.code, 2);
  assert.match(forced.stderr, /unknown option --force/);

  const releaseOther = await runRt(["release", "30070"], { cwd: wtB, env: envB });
  assert.equal(releaseOther.code, 2);
  assert.match(releaseOther.stderr, /refused/);

  liveMap.set(30070, { port: 30070, pid: 62001, cmd: "node", cwd: wtA, startTicks: "62001", threadId: "thread-fix-aaaa", isAgentProcess: true, source: "ss" });
  const failingStop = async () => ({ stopped: false, reason: "EPERM" });
  const ownStop = await runRt(["stop", "30070"], { cwd: wtA, env: envA, collectTruth, stopFn: failingStop, now: t0 + 23 * 60_000 });
  assert.equal(ownStop.code, 2);
  assert.match(ownStop.stderr, /lease is kept/);
  const ps = await runRt(["ps", "--json"], { env: envA, collectTruth, now: t0 + 23 * 60_000 });
  assert.equal(JSON.parse(ps.stdout).runtimes.filter((r) => r.port === 30070 && r.state === "active").length, 1);

  writeFileSync(join(state, "runtime", "leases.json"), "{ not json");
  await assert.rejects(runRt(["claim", "--port", "42110"], { cwd: wtA, env: envA, collectTruth, probePort, now: t0 }), /not valid JSON/);
  assert.equal(readFileSync(join(state, "runtime", "leases.json"), "utf8"), "{ not json");
  assert.equal(runtimeNotice(envA), "");
});

test("runtime stop of an unmanaged listener requires the listener's own git top-level to equal the caller's, so a parent repo cannot stop a nested project's server", async () => {
  const state = tempDir("tedy-rt-nest-state-");
  const prof = makePoolsProfile();
  const outer = tempDir("tedy-rt-nest-outer-");
  const inner = join(outer, "client", "app");
  mkdirSync(join(inner, "src"), { recursive: true });
  for (const dir of [outer, inner]) {
    const init = spawnSync("git", ["init", "-q", dir], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
  }
  const baseEnv = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof, T3CODE_THREAD_ID: "thread-nest-cccc" };
  const liveMap = new Map([[42150, { port: 42150, pid: 63001, cmd: "node", cwd: join(inner, "src"), startTicks: "63001", threadId: "", isAgentProcess: false, source: "ss" }]]);
  const collectTruth = () => new Map(liveMap);
  const stopped = [];
  const stopFn = async (pid) => {
    stopped.push(pid);
    return { stopped: true, reason: "mock-sigterm" };
  };

  const fromParent = await runRt(["stop", "42150"], { cwd: outer, env: baseEnv, collectTruth, stopFn });
  assert.equal(fromParent.code, 2);
  assert.match(fromParent.stderr, /unmanaged listener/);
  assert.deepEqual(stopped, []);

  const fromOwnRepo = await runRt(["stop", "42150"], { cwd: inner, env: baseEnv, collectTruth, stopFn });
  assert.equal(fromOwnRepo.code, 0, fromOwnRepo.stderr);
  assert.deepEqual(stopped, [63001]);
});

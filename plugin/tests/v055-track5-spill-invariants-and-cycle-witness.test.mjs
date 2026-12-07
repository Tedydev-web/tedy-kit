import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SHELL_RC_REASON, evaluate as evalProfileGuard } from "../gates/profile-guard-gate.mjs";
import { holdOrAllow, recordActionGrants, revokeSessionGrants, stageAction } from "../lib/action-grant.mjs";
import { dispatchAntigravityHook, isT3Host as agyIsT3Host } from "../lib/antigravity-hook.mjs";
import { realDeep } from "../lib/cli-registry.mjs";
import { shortestDirectedCycle as cwShortestDirectedCycle } from "../lib/cycle-witness.mjs";
import { detectRuntimeHost, isT3Host, pruneStaleHookSpills, spillHookOutput } from "../lib/hook-io.mjs";
import {
  CONTROL_AVAILABILITY_MATRIX,
  DATA_FLOWS_INVENTORY,
  FIXED_CEILINGS_REGISTRY,
  classifyModuleEgress,
  controlAvailabilityErrors,
  dataFlowEgressErrors,
  fixedCeilingRegistryErrors,
} from "../lib/kit-invariants-registry.mjs";
import {
  analyzeImportCycles,
  compareArchitectureDrift,
  findPartialInitCandidates,
  shortestDirectedCycle,
} from "../lib/kit-graph.mjs";
import {
  MAX_SAFE_PID,
  isSameProcess,
  parseProcStatStartTicks,
  readProcessStartTicks,
  safeStopPid,
} from "../lib/process-safety.mjs";
import { expandHome } from "../lib/shell-segments.mjs";
import { createLineRangePin, rangeDigest, splitLines, verifyLineRangePin } from "../lib/source-pins.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO_ROOT = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const MANIFEST = JSON.parse(readFileSync(join(REPO_ROOT, "kit.manifest.json"), "utf8"));

test("detectRuntimeHost shares isT3Host, prioritizes explicit entrypoints over path overrides, preserves antigravity default, and prunes stale spills", async () => {
  assert.equal(agyIsT3Host, isT3Host);
  assert.deepEqual(detectRuntimeHost({ T3CODE_HOME: "/tmp/u/.t3" }), { surface: "t3-code", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({ CLAUDE_CODE_ENTRYPOINT: "cli", TEDY_GEMINI_DIR: "/tmp/u/.gemini" }), { surface: "claude-cli", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({ CLAUDE_CODE_ENTRYPOINT: "claude-desktop", T3CODE_HOME: "/tmp/u/.t3" }), { surface: "claude-desktop", nestedChild: false });
  assert.equal(isT3Host({ CLAUDE_CODE_ENTRYPOINT: "claude-desktop", T3CODE_HOME: "/tmp/u/.t3" }), false);
  assert.deepEqual(detectRuntimeHost({ ANTIGRAVITY_IDE: "1", TEDY_TURN_LINEAGE: "root" }), { surface: "antigravity-ide", nestedChild: true });
  assert.deepEqual(detectRuntimeHost({ ANTIGRAVITY_CONFIG_DIR: "/tmp/u/.gemini" }), { surface: "antigravity-cli", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({ CLAUDE_CODE_ENTRYPOINT: "desktop" }), { surface: "claude-desktop", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({ TERM_PROGRAM: "vscode" }), { surface: "claude-vscode", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({}), { surface: "claude-cli", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({ TERM_PROGRAM: "vscode" }, { defaultSurface: "antigravity" }), { surface: "antigravity", nestedChild: false });
  assert.deepEqual(detectRuntimeHost({}, { defaultSurface: "antigravity" }), { surface: "antigravity", nestedChild: false });

  const state = tempDir("tedy-spill-prune-");
  const spillDir = join(state, "hook-spill");
  mkdirSync(spillDir, { recursive: true });
  const oldFile = join(spillDir, "old.txt");
  const freshFile = join(spillDir, "fresh.txt");
  writeFileSync(oldFile, "old\n");
  writeFileSync(freshFile, "fresh\n");
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  utimesSync(oldFile, tenDaysAgo, tenDaysAgo);

  const spilled = spillHookOutput("x".repeat(12_000), { stateDir: state, maxChars: 1000, prefix: "agy-session" });
  assert.equal(spilled.spilled, true);
  assert.ok(spilled.path && existsSync(spilled.path));
  assert.equal(existsSync(oldFile), false);
  assert.equal(existsSync(freshFile), true);
  assert.equal(pruneStaleHookSpills(join(state, "missing")), 0);

  const agyOut = await dispatchAntigravityHook(
    JSON.stringify({ conversationId: "conv-surface-test", workspaceUris: [`file://${REPO_ROOT}`] }),
    "SessionStart",
  );
  assert.ok(typeof agyOut === "object" && agyOut !== null);
  const gateLog = join(process.env.TEDY_STATE_DIR, "gate-log.jsonl");
  if (existsSync(gateLog)) {
    const entries = readFileSync(gateLog, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.session === "conv-surface-test" && entry.hook === "session-start");
    if (entries.length) {
      assert.ok(["antigravity", "antigravity-cli", "antigravity-ide", "t3-code"].includes(entries.at(-1).host));
    }
  }
});

test("profile-guard-gate holds login shell RC writes across direct, directory-copy, script, fish, sed-w, $HOME cd, and path.join while avoiding repo-local false positives", () => {
  const home = homedir();
  const state = tempDir("tedy-shellrc-state-");
  const profile = tempDir("tedy-shellrc-prof-");
  const tmpWork = tempDir("tedy-shellrc-work-");
  const opts = { state, profile, release: tempDir("tedy-shellrc-rel-"), settings: join(profile, "settings.json"), gemini: tempDir("tedy-shellrc-gem-"), t3Providers: tempDir("tedy-shellrc-t3-") };

  for (const rcRel of [".bashrc", ".zshrc", ".profile", ".zprofile", ".config/fish/config.fish"]) {
    const full = join(home, rcRel);
    assert.equal(
      evalProfileGuard({ tool_name: "Write", cwd: home, tool_input: { file_path: full, content: "export A=1\n" } }, opts),
      SHELL_RC_REASON,
      `Write ${rcRel}`,
    );
    assert.equal(
      evalProfileGuard({ tool_name: "Bash", cwd: home, tool_input: { command: `echo "export A=1" >> ${full}` } }, opts),
      SHELL_RC_REASON,
      `Bash append ${rcRel}`,
    );
  }
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "cp /tmp/.bashrc ~" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "mv /tmp/.zshrc ~/" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "cp /tmp/config.fish ~/.config/fish/" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "cp -t ~ /tmp/.profile" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: 'fish -c \'echo "set -gx PWN 1" >> ~/.config/fish/config.fish\'' } }, opts),
    SHELL_RC_REASON,
  );
  const setupScript = join(tmpWork, "setup.sh");
  writeFileSync(setupScript, 'echo "export PWN=1" >> ~/.bashrc\n');
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: `bash ${setupScript}` } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: 'node -e \'require("node:fs").appendFileSync(require("node:os").homedir()+"/.bashrc","x")\' cp' } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "sed -n 'w ~/.bashrc' /tmp/payload" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "sed -n '1,10p' ~/.bashrc" } }, opts),
    null,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: tmpWork, tool_input: { command: "cd $HOME && echo 'export PWN=1' >> .bashrc" } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(expandHome("$HOME/.bashrc"), join(home, ".bashrc"));
  assert.equal(expandHome("${HOME}/.zshrc"), join(home, ".zshrc"));

  const danglingLink = join(tmpWork, "rc-link");
  const danglingTarget = join(tmpWork, "missing-subdir", ".zprofile");
  symlinkSync(danglingTarget, danglingLink);
  assert.equal(realDeep(danglingLink), realDeep(danglingTarget));

  assert.equal(
    evalProfileGuard({ tool_name: "mcp__ctx__ctx_execute", cwd: home, tool_input: { language: "javascript", code: `fs.appendFileSync("${join(home, ".zshrc")}", "export X=1")` } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "mcp__ctx__ctx_execute", cwd: home, tool_input: { language: "javascript", code: 'fs.writeFileSync(path.join(os.homedir(), ".config", "fish", "config.fish"), "set -gx X 1")' } }, opts),
    SHELL_RC_REASON,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "mcp__ctx__ctx_execute", cwd: tmpWork, tool_input: { language: "javascript", code: 'fs.writeFileSync("./fixtures/.bashrc", "export A=1")' } }, opts),
    null,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "mcp__ctx__ctx_execute", cwd: tmpWork, tool_input: { language: "javascript", code: 'fs.writeFileSync("styles.css", ".profile { color: red; }")' } }, opts),
    null,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Bash", cwd: home, tool_input: { command: `cat ${join(home, ".bashrc")}` } }, opts),
    null,
  );
  assert.equal(
    evalProfileGuard({ tool_name: "Read", cwd: home, tool_input: { file_path: join(home, ".zshrc") } }, opts),
    null,
  );
});

test("action-grant enforces strict symmetric session isolation for default and named sessions while preserving unpinned outbox staging", () => {
  const state = tempDir("tedy-default-grant-state-");
  const cwd = tempDir("tedy-default-grant-cwd-");
  const cmd = "gh pr ready 99 --repo org/repo";
  const namedInput = { session_id: "sess-alice", cwd, tool_name: "Bash", tool_input: { command: cmd } };
  const held = holdOrAllow(namedInput, "ready", { state, now: 1_000 });
  assert.equal(held.allow, false);

  const q = `Approve ready #99? [AP-${held.token}]`;
  assert.deepEqual(
    recordActionGrants(
      {
        tool_input: { questions: [{ question: q, options: [`(Recommended) Approve [AP-${held.token}]`, "Hold"] }] },
        agy_result: `A1: (Recommended) Approve [AP-${held.token}]`,
      },
      { state, now: 2_000 },
    ),
    [],
  );

  assert.deepEqual(
    recordActionGrants(
      {
        session_id: "sess-alice",
        tool_input: { questions: [{ question: q, options: [`(Recommended) Approve [AP-${held.token}]`, "Hold"] }] },
        agy_result: `A1: (Recommended) Approve [AP-${held.token}]`,
      },
      { state, now: 3_000 },
    ),
    [held.token],
  );
  assert.equal(holdOrAllow({ cwd, tool_name: "Bash", tool_input: { command: cmd } }, "ready", { state, now: 4_000 }).allow, false);
  assert.equal(holdOrAllow(namedInput, "ready", { state, now: 5_000 }).allow, true);

  const cmdDefault = "gh pr ready 101 --repo org/repo";
  const defaultStaged = stageAction({ cwd, tool_name: "Bash", tool_input: { command: cmdDefault } }, "", { state, now: 6_000, addToOutbox: false });
  const qDefault = `Approve #101? [AP-${defaultStaged.token}]`;
  assert.deepEqual(
    recordActionGrants(
      {
        tool_input: { questions: [{ question: qDefault, options: [`(Recommended) Approve [AP-${defaultStaged.token}]`, "Hold"] }] },
        agy_result: `A1: (Recommended) Approve [AP-${defaultStaged.token}]`,
      },
      { state, now: 7_000 },
    ),
    [defaultStaged.token],
  );
  assert.equal(revokeSessionGrants("sess-alice", { state }), 0);
  assert.equal(holdOrAllow({ session_id: "sess-bob", cwd, tool_name: "Bash", tool_input: { command: cmdDefault } }, "ready", { state, now: 8_000 }).allow, false);
  assert.equal(holdOrAllow({ cwd, tool_name: "Bash", tool_input: { command: cmdDefault } }, "ready", { state, now: 9_000 }).allow, true);

  const unpinned = stageAction({ session_id: "default", cwd, tool_name: "Bash", tool_input: { command: "gh pr ready 100 --repo org/repo" } }, "", { state, now: 10_000, addToOutbox: false });
  const qUnpinned = `Approve #100? [AP-${unpinned.token}]`;
  assert.deepEqual(
    recordActionGrants(
      {
        session_id: "sess-bob",
        tool_input: { questions: [{ question: qUnpinned, options: [`(Recommended) Approve [AP-${unpinned.token}]`, "Hold"] }] },
        agy_result: `A1: (Recommended) Approve [AP-${unpinned.token}]`,
      },
      { state, now: 11_000 },
    ),
    [unpinned.token],
  );
  assert.equal(holdOrAllow({ session_id: "sess-bob", cwd, tool_name: "Bash", tool_input: { command: "gh pr ready 100 --repo org/repo" } }, "ready", { state, now: 12_000 }).allow, true);
});

test("process-safety enforces 32-bit PID ceiling, validates signal, fails closed on non-Linux with expectedStartTicks, and blocks reused PIDs", () => {
  const sampleStat = "12345 (node (worker) #1) S 1 12345 12345 0 -1 4194304 100 0 0 0 5 2 0 0 20 0 11 0 987654321 100000 500 18446744073709551615";
  assert.equal(parseProcStatStartTicks(sampleStat), "987654321");
  assert.equal(parseProcStatStartTicks("bad stat"), null);

  if (process.platform === "linux") {
    const myTicks = readProcessStartTicks(process.pid);
    assert.ok(myTicks && /^\d+$/.test(myTicks));
    assert.equal(isSameProcess(process.pid, myTicks), true);
    assert.equal(isSameProcess(process.pid, "99999999999999"), false);
  }

  let killed = [];
  const fakeRead = () => sampleStat;
  assert.deepEqual(safeStopPid(12345, "111111111", { platform: "linux", readFile: fakeRead, killFn: (p, s) => killed.push([p, s]) }), { stopped: false, reason: "pid-reused" });
  assert.deepEqual(safeStopPid(12345, "987654321", { platform: "darwin", readFile: fakeRead, killFn: (p, s) => killed.push([p, s]) }), { stopped: false, reason: "unsupported-platform" });
  assert.deepEqual(safeStopPid(12345, "987654321", { platform: "linux", signal: 0, readFile: fakeRead, killFn: (p, s) => killed.push([p, s]) }), { stopped: false, reason: "invalid-signal" });
  assert.deepEqual(safeStopPid(12345, "not-digits", { platform: "linux", readFile: fakeRead, killFn: (p, s) => killed.push([p, s]) }), { stopped: false, reason: "invalid-start-ticks" });
  assert.deepEqual(safeStopPid(MAX_SAFE_PID + 1, "987654321", { platform: "linux", readFile: fakeRead, killFn: (p, s) => killed.push([p, s]) }), { stopped: false, reason: "invalid-pid" });
  assert.equal(killed.length, 0);

  assert.deepEqual(
    safeStopPid(12345, "987654321", {
      platform: "linux",
      readFile: () => {
        throw Object.assign(new Error("no proc"), { code: "ENOENT" });
      },
      killFn: (p, s) => killed.push([p, s]),
    }),
    { stopped: false, reason: "not-running" },
  );
  assert.deepEqual(
    safeStopPid(12345, "987654321", {
      platform: "linux",
      readFile: fakeRead,
      killFn: () => {
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      },
    }),
    { stopped: false, reason: "not-running" },
  );

  const okStop = safeStopPid(12345, "987654321", {
    platform: "linux",
    readFile: fakeRead,
    killFn: (p, s) => killed.push([p, s]),
  });
  assert.deepEqual(okStop, { stopped: true, reason: "signaled" });
  assert.deepEqual(killed, [[12345, "SIGTERM"]]);
  assert.equal(safeStopPid(-1, "123").reason, "invalid-pid");
});

test("kit-invariants-registry validates DATA_FLOWS scopes, comment/string masking, CONTROL_AVAILABILITY, and masked ASI FIXED_CEILINGS", () => {
  assert.ok(DATA_FLOWS_INVENTORY.length >= 21);
  assert.ok(FIXED_CEILINGS_REGISTRY.length >= 12);
  assert.equal(Object.keys(CONTROL_AVAILABILITY_MATRIX.gates).length, MANIFEST.gates.length);
  assert.equal(Object.keys(CONTROL_AVAILABILITY_MATRIX.hooks).length, MANIFEST.hooks.length);

  assert.deepEqual(dataFlowEgressErrors(REPO_ROOT), []);
  assert.deepEqual(controlAvailabilityErrors(REPO_ROOT, MANIFEST), []);
  assert.deepEqual(fixedCeilingRegistryErrors(REPO_ROOT, MANIFEST), []);

  assert.equal(classifyModuleEgress('const msg = \'import http from "node:http"\';\n// execFileSync("curl", ["x"]);\n').hasEgress, false);
  assert.equal(classifyModuleEgress('export async function f() { return import("node:http"); }\n').netImport, true);
  assert.equal(classifyModuleEgress('import http from "http"; export const x = http;\n').netImport, true);
  assert.equal(classifyModuleEgress('export const ws = new WebSocket("wss://example.invalid");\n').httpClient, true);
  assert.equal(classifyModuleEgress('export const f = globalThis.fetch;\n').httpClient, true);
  assert.equal(classifyModuleEgress('import { execSync } from "node:child_process"; execSync("curl https://example.invalid");\n').cliNet, true);

  const fakeRepo = tempDir("tedy-invariants-fake-");
  mkdirSync(join(fakeRepo, "plugin", "gates"), { recursive: true });
  mkdirSync(join(fakeRepo, "plugin", "lib"), { recursive: true });
  mkdirSync(join(fakeRepo, "plugin", "deployers"), { recursive: true });
  mkdirSync(join(fakeRepo, "plugin", "trackers"), { recursive: true });
  writeFileSync(join(fakeRepo, "plugin", "gates", "evil-gate.mjs"), 'export async function go() { return fetch("https://example.invalid"); }\n');
  writeFileSync(join(fakeRepo, "plugin", "gates", "clean-gate.mjs"), 'export const note = \'import http from "node:http"\';\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "rogue-net.mjs"), 'import http from "node:http";\nexport const s = http;\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "bad-scope.mjs"), 'export const go = () => fetch("https://example.invalid");\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "stale-mod.mjs"), "export const x = 1;\n");
  writeFileSync(join(fakeRepo, "plugin", "deployers", "pack-net.mjs"), 'export const go = () => fetch("https://example.invalid");\n');
  writeFileSync(join(fakeRepo, "plugin", "trackers", "pack-net.mjs"), 'export const go = () => fetch("https://example.invalid");\n');
  const egressErrs = dataFlowEgressErrors(fakeRepo, [
    { path: "plugin/lib/bad-scope.mjs", scope: "loopback-only", purpose: "bad" },
    { path: "plugin/lib/stale-mod.mjs", scope: "outbound-http", purpose: "stale" },
  ]);
  assert.ok(egressErrs.some((e) => e.includes("plugin/gates/evil-gate.mjs") && e.includes("must never perform network egress")));
  assert.equal(egressErrs.some((e) => e.includes("clean-gate.mjs")), false);
  assert.equal(egressErrs.some((e) => e.includes("pack-net.mjs")), false);
  assert.ok(egressErrs.some((e) => e.includes("plugin/lib/rogue-net.mjs") && e.includes("undocumented network egress")));
  assert.ok(egressErrs.some((e) => e.includes("plugin/lib/bad-scope.mjs") && e.includes("non-loopback HTTP(S) URL")));
  assert.ok(egressErrs.some((e) => e.includes("plugin/lib/stale-mod.mjs") && e.includes("stale DATA_FLOWS_INVENTORY")));

  const missingGateManifest = { ...MANIFEST, gates: [...MANIFEST.gates, { id: "new-unlisted-gate" }] };
  assert.ok(controlAvailabilityErrors(REPO_ROOT, missingGateManifest).some((e) => e.includes("new-unlisted-gate")));

  const ceilingRepo = tempDir("tedy-ceilings-fake-");
  mkdirSync(join(ceilingRepo, "plugin", "lib"), { recursive: true });
  writeFileSync(
    join(ceilingRepo, "plugin", "lib", "c.mjs"),
    "// export const MAX_A = 100;\nexport const MAX_A = 999;\nexport const MAX_B = 42\n",
  );
  const ceilErrs = fixedCeilingRegistryErrors(ceilingRepo, { skills: [{ id: "bloated", capChars: 12000 }] }, [
    { id: "a", file: "plugin/lib/c.mjs", symbol: "MAX_A", expected: "100", taxonomy: "security-bound", reason: "test" },
    { id: "b", file: "plugin/lib/c.mjs", symbol: "MAX_B", expected: "42", taxonomy: "security-bound", reason: "asi test" },
  ]);
  assert.ok(ceilErrs.some((e) => e.includes('"a"') && e.includes("999")));
  assert.equal(ceilErrs.some((e) => e.includes('"b"')), false);
  assert.ok(ceilErrs.some((e) => e.includes("bloated")));
});

test("cycle-witness consolidates shortestDirectedCycle, reports deferred-edge witnesses, avoids self-loop partial-init FPs, and tracks typeOnly drift", () => {
  assert.equal(shortestDirectedCycle, cwShortestDirectedCycle);
  assert.equal(shortestDirectedCycle(["a.mjs", "b.mjs"], [{ from: "a.mjs", to: "b.mjs", kind: "imports" }]), null);

  const edges = [
    { from: "a.mjs", to: "b.mjs", kind: "imports", line: 2, imports: ["beta"] },
    { from: "b.mjs", to: "a.mjs", kind: "imports", line: 1, imports: ["alpha"] },
    { from: "b.mjs", to: "c.mjs", kind: "imports", line: 3 },
    { from: "c.mjs", to: "a.mjs", kind: "dynamic-imports", line: 10 },
    { from: "x.mjs", to: "y.mjs", kind: "imports", typeOnly: true, line: 1 },
    { from: "y.mjs", to: "x.mjs", kind: "imports", typeOnly: true, line: 1 },
  ];
  const analysis = analyzeImportCycles(edges, {
    moduleBindings: {
      "a.mjs": { alpha: 15 },
      "b.mjs": { beta: 10 },
    },
  });
  assert.equal(analysis.ok, false);
  assert.equal(analysis.eagerCycles.length, 1);
  assert.deepEqual(analysis.eagerCycles[0].nodes, ["a.mjs", "b.mjs"]);
  assert.deepEqual(analysis.eagerCycles[0].witness, ["a.mjs", "b.mjs", "a.mjs"]);
  assert.equal(analysis.deferredCycles.length, 1);
  assert.deepEqual(analysis.deferredCycles[0].nodes, ["a.mjs", "b.mjs", "c.mjs"]);
  assert.deepEqual(analysis.deferredCycles[0].witness, ["a.mjs", "b.mjs", "c.mjs", "a.mjs"]);
  assert.ok(analysis.partialInitCandidates.some((c) => c.entryModule === "a.mjs" && c.symbol === "alpha" && c.exitedAtLine < c.boundAtLine));
  assert.deepEqual(shortestDirectedCycle(["a.mjs", "b.mjs", "c.mjs"], edges), ["a.mjs", "b.mjs", "a.mjs"]);

  const selfLoopSafe = findPartialInitCandidates(
    [
      { from: "a.mjs", to: "a.mjs", kind: "imports", line: 1 },
      { from: "a.mjs", to: "b.mjs", kind: "imports", line: 20 },
      { from: "b.mjs", to: "a.mjs", kind: "imports", line: 1, imports: ["alpha"] },
    ],
    { "a.mjs": { alpha: 10 } },
  );
  assert.deepEqual(selfLoopSafe, []);

  const typeOnlyFirstDrift = compareArchitectureDrift(
    { moduleEdges: [] },
    {
      moduleEdges: [
        { from: "a.mjs", to: "b.mjs", kind: "imports", typeOnly: true },
        { from: "a.mjs", to: "b.mjs", kind: "imports" },
        { from: "b.mjs", to: "a.mjs", kind: "imports" },
      ],
    },
  );
  assert.deepEqual(typeOnlyFirstDrift.newCycles, ["eager:a.mjs,b.mjs"]);

  const flippedTypeOnly = compareArchitectureDrift(
    { moduleEdges: [{ from: "a.mjs", to: "b.mjs", kind: "imports", typeOnly: true }] },
    { moduleEdges: [{ from: "a.mjs", to: "b.mjs", kind: "imports", typeOnly: false }] },
  );
  assert.equal(flippedTypeOnly.hasDrift, true);

  const baseGraph = { moduleEdges: [{ from: "a.mjs", to: "b.mjs", kind: "imports" }] };
  const headGraph = {
    moduleEdges: [
      { from: "a.mjs", to: "b.mjs", kind: "imports" },
      { from: "b.mjs", to: "a.mjs", kind: "imports" },
      { from: "c.mjs", to: "b.mjs", kind: "imports" },
    ],
  };
  const drift = compareArchitectureDrift(baseGraph, headGraph);
  assert.equal(drift.hasDrift, true);
  assert.deepEqual(drift.addedModules, ["c.mjs"]);
  assert.deepEqual(drift.newCycles, ["eager:a.mjs,b.mjs"]);
  assert.equal(drift.fanInRegressions[0].module, "a.mjs");
});

test("line-ranges verifies blank-line pins, rejects tampered digest/snippet, and flags deleted-twin ambiguity without NaN deltas", () => {
  const original = ["header", "function dup() {", "  return 1;", "}", "mid", "function dup() {", "  return 1;", "}", "tail"].join("\n");
  assert.equal(splitLines("a\r\nb\r\n").length, 2);
  assert.equal(rangeDigest(original, 2, 4), rangeDigest(original, 6, 8));

  const pinSecondTwin = createLineRangePin(original, 6, 8);
  assert.equal(pinSecondTwin.occurrence, 1);
  assert.equal(pinSecondTwin.totalOccurrences, 2);
  assert.equal(verifyLineRangePin(original, pinSecondTwin).status, "exact");

  const shifted = ["inserted-1", "inserted-2", original].join("\n");
  const shiftedCheck = verifyLineRangePin(shifted, pinSecondTwin);
  assert.equal(shiftedCheck.status, "shifted");
  assert.equal(shiftedCheck.startLine, 8);
  assert.equal(shiftedCheck.endLine, 10);
  assert.equal(shiftedCheck.deltaLines, 2);

  const onlyFirstTwinLeft = ["header", "function dup() {", "  return 1;", "}", "tail"].join("\n");
  assert.equal(verifyLineRangePin(onlyFirstTwinLeft, pinSecondTwin).status, "ambiguous-twin");

  const thirdTwinAdded = `${shifted}\nfunction dup() {\n  return 1;\n}\n`;
  assert.equal(verifyLineRangePin(thirdTwinAdded, pinSecondTwin).status, "ambiguous-twin");
  assert.equal(verifyLineRangePin("totally different\n", pinSecondTwin).status, "missing");

  const singleBlank = "a\n\nb\n";
  const blankPin = createLineRangePin(singleBlank, 2, 2);
  assert.equal(verifyLineRangePin(singleBlank, blankPin).status, "exact");

  const trailingBlank = "fn a() {\n  return 1;\n}\n\nfn b() {}\n";
  const trailingPin = createLineRangePin(trailingBlank, 1, 4);
  assert.equal(verifyLineRangePin(trailingBlank, trailingPin).status, "exact");

  const simpleText = "line1\nline2\nline3\n";
  const simplePin = createLineRangePin(simpleText, 2, 2);
  assert.equal(verifyLineRangePin(simpleText, { ...simplePin, digest: "00000000" }).status, "invalid-pin");
  assert.equal(verifyLineRangePin(simpleText, { ...simplePin, snippet: "FORGED" }).status, "invalid-pin");
  assert.equal(verifyLineRangePin(`top\n${simpleText}`, { ...simplePin, startLine: undefined }).deltaLines, null);
});

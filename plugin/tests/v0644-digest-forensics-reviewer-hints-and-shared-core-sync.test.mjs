import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate as evaluateInfra } from "../gates/infra-gate.mjs";
import { publishes, reasonFor as publishQuoteReason, unshown } from "../gates/publish-quote-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { isEphemeralAgyCwd } from "../lib/agy-transcripts.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { writeRecord } from "../lib/infra-run-preview.mjs";
import { cacheForensics, check as runKitDigest, classifyCostMetrics, resolveDigestOwner, spendByModel, transcriptEntries, transcriptForensics } from "../lib/kit-digest.mjs";
import { sharedCoreDriftWarning } from "../lib/profile.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY_BIN = join(REPO, "bin/tedy.mjs");
const SINCE = Date.parse("2026-12-01T00:00:00Z");

test("v0.64.4 kit-digest excludes normal [AP-<8hex>] one-way door holds from errors and tracks them as gateHolds", async () => {
  const claudeRoot = tempDir("tedy-v0644-holds-");
  mkdirSync(join(claudeRoot, "p"), { recursive: true });
  const t0 = "2026-12-10T10:00:00Z";
  const lines = [
    {
      type: "assistant",
      timestamp: t0,
      cwd: "/ws/tedy-kit",
      message: {
        id: "msg_hold_only",
        model: "claude-opus-5-5",
        usage: { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 40_000, output_tokens: 300 },
      },
    },
    {
      type: "user",
      timestamp: "2026-12-10T10:00:05Z",
      cwd: "/ws/tedy-kit",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "tu_1",
            is_error: true,
            content: "PreToolUse:Bash hook error: tedy gate: one-way door held [AP-f64d5eaa] — run tedy sync (rewrites host config).",
          },
        ],
      },
    },
    {
      type: "assistant",
      timestamp: "2026-12-10T10:01:00Z",
      cwd: "/ws/tedy-kit",
      message: {
        id: "msg_mixed",
        model: "claude-opus-5-5",
        usage: { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 41_000, output_tokens: 350 },
      },
    },
    {
      type: "user",
      timestamp: "2026-12-10T10:01:05Z",
      cwd: "/ws/tedy-kit",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "tu_2",
            is_error: true,
            content: [{ type: "text", text: "tedy gate: one-way door held [AP-1234abcd] — push to main" }],
          },
          {
            type: "tool_result",
            tool_use_id: "tu_3",
            is_error: true,
            content: "Command exited with non-zero status code 1",
          },
          {
            type: "tool_result",
            tool_use_id: "tu_4",
            is_error: true,
            content: "PreToolUse:Bash hook error: tedy gate: autonomous session — one-way door [AP-deadbeef] (merge PR) is parked in the session outbox.",
          },
        ],
      },
    },
  ];
  writeFileSync(join(claudeRoot, "p", "s.jsonl"), `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);

  const { items } = await transcriptEntries(SINCE, claudeRoot, []);
  const m1 = items.find((it) => it.id === "msg_hold_only");
  const m2 = items.find((it) => it.id === "msg_mixed");
  assert.equal(m1?.errors, 0);
  assert.equal(m1?.gateHolds, 1);
  assert.equal(m2?.errors, 1);
  assert.equal(m2?.gateHolds, 2);

  const models = spendByModel(items, SINCE);
  assert.equal(models["claude-opus-5-5"].errors, 1);
  assert.equal(models["claude-opus-5-5"].gateHolds, 3);

  const quality = classifyCostMetrics(models);
  assert.equal(quality.totalErrors, 1);
  assert.equal(quality.totalGateHolds, 3);

  const tf = transcriptForensics(items, SINCE);
  assert.equal(tf.dimensions.errorBurst.errorCalls, 1);
  assert.equal(tf.dimensions.errorBurst.gateHoldCalls, 2);
});

test("v0.64.4 agy-transcripts & kit-digest keep real repo sessionCwd across ephemeral scratch/parent turns and map deleted sibling worktrees", async () => {
  assert.equal(isEphemeralAgyCwd("/tmp/foo"), true);
  assert.equal(isEphemeralAgyCwd("/var/tmp/check"), true);
  assert.equal(isEphemeralAgyCwd("/private/tmp/check"), true);
  assert.equal(isEphemeralAgyCwd("/srv/u/.t3/userdata/providers/antigravity/abc/antigravity-acp/brain/conv-1/scratch"), true);
  assert.equal(isEphemeralAgyCwd("/srv/u/.gemini/antigravity/brain/conv-1/scratch"), true);
  assert.equal(isEphemeralAgyCwd("/srv/u/Documents/workspace/tedy-kit"), false);

  const claudeRoot = tempDir("tedy-v0644-empty-claude-");
  const brain = join(tempDir("tedy-v0644-agy-cwd-"), "brain");
  const logsDir = join(brain, "conv-cwd", ".system_generated", "logs");
  mkdirSync(logsDir, { recursive: true });
  writeFileSync(
    join(logsDir, "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-10T10:00:00Z",
        content: "Command Working Directory: /ws\n<user_request>check kit</user_request>",
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-10T10:00:10Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000,
        cache_read_tokens: 20_000,
        output_tokens: 100,
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/ws/demo-kit/plugin/a.mjs") } }],
      },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-10T10:00:20Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000,
        cache_read_tokens: 21_000,
        output_tokens: 100,
        tool_calls: [
          { name: "write_file", args: { Path: JSON.stringify("/var/tmp/scratch-check.mjs") } },
          { name: "read_file", args: { Path: JSON.stringify("/srv/u/.t3/userdata/providers/antigravity/h/antigravity-acp/brain/conv-cwd/scratch/out.json") } },
        ],
      },
      {
        step_index: 3,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-10T10:00:30Z",
        content: "Command Working Directory: /ws\n<user_request>follow up</user_request>",
      },
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-10T10:00:40Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000,
        cache_read_tokens: 22_000,
        output_tokens: 100,
      },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-10T10:00:50Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000,
        cache_read_tokens: 23_000,
        output_tokens: 100,
        tool_calls: [
          { name: "read_file", args: { Path: JSON.stringify("/tmp/ephemeral.log") } },
          { name: "read_file", args: { Path: JSON.stringify("/ws/other-app/src/index.ts") } },
        ],
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );

  const { items } = await transcriptEntries(SINCE, claudeRoot, [brain]);
  const byStep = new Map(items.map((it) => [it.stepIndex, it]));
  assert.equal(byStep.get(1)?.cwd, "/ws/demo-kit/plugin");
  assert.equal(byStep.get(2)?.cwd, "/ws/demo-kit/plugin", "ephemeral /var/tmp and brain/scratch must not hijack repo sessionCwd");
  assert.equal(byStep.get(4)?.cwd, "/ws/demo-kit/plugin", "parent workspace USER_INPUT must not downgrade child repo sessionCwd");
  assert.equal(byStep.get(5)?.cwd, "/ws/other-app/src", "non-ephemeral sibling repo must take precedence over ephemeral /tmp call on same step");

  const fakeResolve = (p) => {
    if (p === "/ws/acme/acme-shop-fe" || p.startsWith("/ws/acme/acme-shop-fe/")) return { map: { name: "acme-fe" } };
    if (p === "/ws/acme" || p.startsWith("/ws/acme/")) return { map: { name: "acme" } };
    if (p === "/ws/demo-kit" || p.startsWith("/ws/demo-kit/")) return { map: { name: "demo-kit" } };
    if (p === "/ws/named-release" || p.startsWith("/ws/named-release/")) return { map: { name: "named-release" } };
    return null;
  };
  assert.equal(resolveDigestOwner("/ws/demo-kit-wt-v0644/plugin/lib", fakeResolve), "demo-kit");
  assert.equal(resolveDigestOwner("/ws/demo-kit-worktree-fix/src", fakeResolve), "demo-kit");
  assert.equal(resolveDigestOwner("/ws/demo-kit-release/plugin", fakeResolve), "demo-kit");
  assert.equal(resolveDigestOwner("/ws/acme-wt-v2/acme-shop-fe/src", fakeResolve), "acme-fe");
  assert.equal(resolveDigestOwner("/ws/named-release/src", fakeResolve), "named-release");
  assert.equal(resolveDigestOwner("/ws/unmapped-app/src", fakeResolve), null);
});

test("v0.64.4 cacheForensics classifies uncheckpointed Agy context shrinks as compactions and cacheStability separates Claude warm drops from transient Agy collapses", () => {
  const t0 = Date.parse("2026-12-10T10:00:00Z");
  const uncheckpointedCompact = [
    {
      id: "agy:c1:1",
      at: new Date(t0).toISOString(),
      host: "agy",
      sessionKey: "agy:c1",
      model: "gemini-4-neon-xhigh",
      stepIndex: 1,
      usage: { input_tokens: 10_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 500_000, output_tokens: 400 },
    },
    {
      id: "agy:c1:2",
      at: new Date(t0 + 20_000).toISOString(),
      host: "agy",
      sessionKey: "agy:c1",
      model: "gemini-4-neon-xhigh",
      stepIndex: 2,
      usage: { input_tokens: 37_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 400 },
    },
  ];
  const compactFx = cacheForensics(uncheckpointedCompact, t0 - 1000);
  assert.equal(compactFx.drops.compactions, 1);
  assert.equal(compactFx.drops.agyWarmCollapse, 0);
  assert.equal(compactFx.drops.warmDrops, 0);
  assert.equal(compactFx.coldExtraTokens, 0);

  const agyZeroError = [
    uncheckpointedCompact[0],
    {
      id: "agy:c1:err",
      at: new Date(t0 + 10_000).toISOString(),
      host: "agy",
      sessionKey: "agy:c1",
      model: "gemini-4-neon-xhigh",
      stepIndex: 2,
      errors: 1,
      usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 },
    },
  ];
  const zeroErrFx = cacheForensics(agyZeroError, t0 - 1000);
  assert.equal(zeroErrFx.drops.compactions, 0);
  assert.equal(zeroErrFx.drops.agyWarmCollapse, 0);
  assert.equal(zeroErrFx.drops.warmDrops, 0);

  const mixedEntries = [];
  for (let i = 0; i < 60; i += 1) {
    const isDrop = i === 10;
    mixedEntries.push({
      id: `msg_c_${i}`,
      at: new Date(t0 + i * 20_000).toISOString(),
      host: "claude",
      sessionKey: "claude:main",
      model: "claude-opus-5-5",
      usage: isDrop
        ? { input_tokens: 500, cache_creation_input_tokens: 55_000, cache_read_input_tokens: 10_000, output_tokens: 300 }
        : { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 100_000, output_tokens: 300 },
    });
  }
  for (let i = 0; i < 40; i += 1) {
    const isCollapse = [4, 10, 16, 22, 28, 34].includes(i);
    mixedEntries.push({
      id: `agy:s2:${i}`,
      at: new Date(t0 + i * 15_000).toISOString(),
      host: "agy",
      sessionKey: "agy:s2",
      model: "gemini-4-neon-xhigh",
      stepIndex: i,
      usage: isCollapse
        ? { input_tokens: 80_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 300 }
        : { input_tokens: 4_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 80_000, output_tokens: 300 },
    });
  }
  const mixedFx = cacheForensics(mixedEntries, t0 - 1000);
  assert.equal(mixedFx.drops.claudeWarmDrops, 1);
  assert.equal(mixedFx.drops.agyWarmCollapse, 6);
  assert.equal(mixedFx.drops.agyRetroHits, 6);
  assert.equal(mixedFx.drops.warmDrops, 7);

  const mixedTf = transcriptForensics(mixedEntries, t0 - 1000);
  assert.equal(mixedTf.dimensions.cacheStability.claudeWarmDrops, 1);
  assert.equal(mixedTf.dimensions.cacheStability.agyWarmCollapse, 6);
  assert.equal(mixedTf.dimensions.cacheStability.agyRetroHits, 6);
  assert.equal(mixedTf.dimensions.cacheStability.status, "warn");

  const brokenClaude = [];
  for (let i = 0; i < 20; i += 1) {
    const isDrop = i > 0 && i % 3 === 0;
    brokenClaude.push({
      id: `msg_b_${i}`,
      at: new Date(t0 + i * 20_000).toISOString(),
      host: "claude",
      sessionKey: "claude:broken",
      model: "claude-opus-5-5",
      usage: isDrop
        ? { input_tokens: 1_000, cache_creation_input_tokens: 70_000, cache_read_input_tokens: 5_000, output_tokens: 300 }
        : { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 80_000, output_tokens: 300 },
    });
  }
  const brokenTf = transcriptForensics(brokenClaude, t0 - 1000);
  assert.equal(brokenTf.dimensions.cacheStability.claudeWarmDrops, 6);
  assert.equal(brokenTf.dimensions.cacheStability.status, "critical");
});

test("v0.64.4 reviewer-gate adds actionable recovery hints for top denied patterns without loosening deny and rewrites tool names on Antigravity", async () => {
  const cases = [
    ['for f in a b; do cat "$f"; done', /loops are not allowed.*rg/i],
    ['while read -r l; do echo "$l"; done', /loops are not allowed/i],
    ["BASE=origin/main git diff", /inline literal paths, refs, and flags/i],
    ["git show $(git rev-parse HEAD)", /run the lookup first/i],
    ["sed 's/a/b/' src/a.ts", /Read with offset\/limit/i],
    ["git diff > /tmp/out.diff", /drop the redirect.*2>\/dev\/null/i],
    ["git log | tee /tmp/out.txt", /omit tee/i],
  ];
  for (const [cmd, pattern] of cases) {
    const verdict = reviewerVerdict(cmd, REPO);
    assert.equal(verdict.decision, "deny", cmd);
    assert.match(verdict.reason, pattern, `${cmd} -> ${verdict.reason}`);
  }
  const agySed = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "sub-rev-1",
      rootConversationId: "root-rev-1",
      agentName: "tedy-reviewer",
      cwd: REPO,
      toolCall: { id: "t1", name: "run_command", args: { CommandLine: "sed 's/a/b/' src/a.ts" } },
    }),
    "PreToolUse",
  );
  assert.equal(agySed.decision, "deny");
  assert.match(agySed.reason, /read_file with StartLine\/EndLine/);
  assert.doesNotMatch(agySed.reason, /\bRead with offset\/limit\b/);

  const agyLoop = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "sub-rev-2",
      rootConversationId: "root-rev-1",
      agentName: "tedy-reviewer",
      cwd: REPO,
      toolCall: { id: "t2", name: "run_command", args: { CommandLine: 'for f in a b; do cat "$f"; done' } },
    }),
    "PreToolUse",
  );
  assert.equal(agyLoop.decision, "deny");
  assert.match(agyLoop.reason, /, or read_file instead\b/);
  assert.doesNotMatch(agyLoop.reason, /, or Read instead\b/);
});

test("v0.64.4 tedy sync --check surfaces shared-core.md vs agent-core.md drift in warnings without failing custom shared-core.md", () => {
  const root = tempDir("tedy-v0644-sync-warn-");
  const gemini = join(root, ".gemini");
  const profile = join(root, ".config/tedy");
  const state = join(root, ".local/state/tedy");
  const t3 = join(root, ".t3/providers");
  const sharedCore = join(root, ".agents/shared-core.md");
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(root, ".agents"), { recursive: true });
  writeFileSync(join(profile, "rules.md"), "# Personal rules\nUse AskUserQuestion.\n");
  writeFileSync(sharedCore, "# Custom Shared Core\nSlightly drifted from agent-core.md.\n");

  const env = {
    ...process.env,
    HOME: root,
    TEDY_GEMINI_DIR: gemini,
    TEDY_PROFILE_DIR: profile,
    TEDY_STATE_DIR: state,
    TEDY_T3_PROVIDERS_DIR: t3,
    TEDY_SHARED_CORE: sharedCore,
    TEDY_RELEASE_DIR: REPO,
    TEDY_KNOWN_MARKETPLACES: join(root, "absent-known.json"),
    TEDY_INSTALLED_PLUGINS: join(root, "absent-installed.json"),
  };
  const firstSync = spawnSync(process.execPath, [TEDY_BIN, "sync", "--json"], { encoding: "utf8", env });
  assert.equal(firstSync.status, 0, firstSync.stderr || firstSync.stdout);
  const parsedFirstSync = JSON.parse(firstSync.stdout);
  assert.ok(Array.isArray(parsedFirstSync.warnings) && parsedFirstSync.warnings.some((w) => /shared-core:.*differs from/.test(w)), firstSync.stdout);

  const jsonDrifted = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { encoding: "utf8", env });
  assert.equal(jsonDrifted.status, 0, jsonDrifted.stderr || jsonDrifted.stdout);
  const parsedDrifted = JSON.parse(jsonDrifted.stdout);
  assert.equal(parsedDrifted.ok, true);
  assert.ok(Array.isArray(parsedDrifted.warnings) && parsedDrifted.warnings.some((w) => /shared-core:.*differs from/.test(w)), jsonDrifted.stdout);

  const textDrifted = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check"], { encoding: "utf8", env });
  assert.equal(textDrifted.status, 0);
  assert.match(textDrifted.stdout, /warn shared-core:.*differs from/);

  writeFileSync(sharedCore, readFileSync(join(REPO, "plugin/shared/agent-core.md"), "utf8"));
  const secondSync = spawnSync(process.execPath, [TEDY_BIN, "sync", "--json"], { encoding: "utf8", env });
  assert.equal(secondSync.status, 0, secondSync.stderr || secondSync.stdout);
  assert.deepEqual(JSON.parse(secondSync.stdout).warnings, []);

  const jsonSynced = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { encoding: "utf8", env });
  assert.equal(jsonSynced.status, 0, jsonSynced.stderr || jsonSynced.stdout);
  const parsedSynced = JSON.parse(jsonSynced.stdout);
  assert.equal(parsedSynced.ok, true);
  assert.deepEqual(parsedSynced.warnings, []);

  const inProcRoot = tempDir("tedy-v0644-inproc-home-");
  const inProcGemini = join(inProcRoot, ".gemini");
  const inProcProfile = join(inProcRoot, ".config/tedy");
  const inProcState = join(inProcRoot, ".local/state/tedy");
  const inProcT3 = join(inProcRoot, ".t3/providers");
  const inProcCore = join(inProcRoot, ".agents/shared-core.md");
  mkdirSync(inProcProfile, { recursive: true });
  mkdirSync(join(inProcRoot, ".agents"), { recursive: true });
  writeFileSync(join(inProcProfile, "rules.md"), "# Rules\nUse AskUserQuestion.\n");
  writeFileSync(inProcCore, readFileSync(join(REPO, "plugin/shared/agent-core.md"), "utf8"));
  const inProcEnv = {
    ...process.env,
    HOME: inProcRoot,
    TEDY_GEMINI_DIR: inProcGemini,
    TEDY_PROFILE_DIR: inProcProfile,
    TEDY_STATE_DIR: inProcState,
    TEDY_T3_PROVIDERS_DIR: inProcT3,
    TEDY_SHARED_CORE: inProcCore,
    TEDY_RELEASE_DIR: REPO,
    TEDY_KNOWN_MARKETPLACES: join(inProcRoot, "absent-known.json"),
    TEDY_INSTALLED_PLUGINS: join(inProcRoot, "absent-installed.json"),
  };
  const origWrite = process.stdout.write.bind(process.stdout);
  const buf = [];
  process.stdout.write = (chunk) => {
    buf.push(String(chunk));
    return true;
  };
  try {
    assert.equal(runTedyCli(["sync", "--json"], inProcEnv), 0);
    buf.length = 0;
    assert.equal(runTedyCli(["sync", "--check", "--json"], inProcEnv), 0);
    assert.equal(JSON.parse(buf.join("")).ok, true);
  } finally {
    process.stdout.write = origWrite;
  }

  const agyOnlyRoot = tempDir("tedy-v0644-agy-only-");
  mkdirSync(join(agyOnlyRoot, "shared"), { recursive: true });
  writeFileSync(join(agyOnlyRoot, "plugin.json"), '{"name":"tedy"}\n');
  writeFileSync(join(agyOnlyRoot, "shared/agent-core.md"), "# Compiled for Antigravity\n");
  assert.equal(
    sharedCoreDriftWarning({ sharedCore, claudeSrc: agyOnlyRoot, sharedDir: join(agyOnlyRoot, "shared"), env }),
    null,
  );
});

test("v0.64.4 send_to_user >4,000-char chunking rules stay consistent with publish-quote-gate and infra-gate", async () => {
  const decisionPoints = readFileSync(join(REPO, "plugin/shared/decision-points.md"), "utf8");
  assert.match(decisionPoints, /through `send_to_user` instead/);
  assert.match(decisionPoints, /each body whole in one call of at most 4,000 characters/);
  assert.match(decisionPoints, /Never end the turn to ask the user to type a word to publish/);
  assert.match(decisionPoints, /3,800/);
  assert.match(decisionPoints, /without inserting .*headers/i);

  assert.match(publishQuoteReason(["comment 1"]), /<= 4,000/);

  const root = tempDir("tedy-v0644-infra-chunk-");
  const state = join(root, "state");
  const tx = join(root, "session.jsonl");
  writeFileSync(tx, "");
  const hash = "a1b2c3d4e5f60718";
  writeRecord(state, {
    hash,
    at: new Date().toISOString(),
    spec: "demo/dev",
    tier: "dev",
    cls: "P",
    shown: "kubectl apply -f deploy.yaml",
    shas: { head: `${"0123456789abcdef".repeat(2)}01234567` },
  });
  const infraRes = evaluateInfra(`node ${join(REPO, "plugin/scripts/infra-run.mjs")} run demo/dev --preview ${hash} -- kubectl apply -f deploy.yaml`, root, { environments: {} }, { state, input: { transcript_path: tx } });
  assert.equal(infraRes.allow, false);
  assert.match(infraRes.reason, /<= 4,000/);

  const chunkA = `${"a".repeat(2_600)}\nline break middle`;
  const chunkB = `tail section\n${"b".repeat(2_600)}`;
  const fullBody = `${chunkA}\n${chunkB}`;
  assert.ok(fullBody.length > 4_000);
  const found = publishes('node /k/github-write.mjs reply 1 2 --body-file /w/body.md', "/", () => fullBody);
  const at = (ms) => new Date(ms).toISOString();
  const entriesClean = [
    { type: "assistant", timestamp: at(2_000), message: { content: [{ type: "tool_use", id: "s1", name: "mcp__t3-code__send_to_user", input: { message: chunkA } }] } },
    { type: "user", timestamp: at(2_100), message: { content: [{ type: "tool_result", tool_use_id: "s1", content: "Shown." }] } },
    { type: "assistant", timestamp: at(2_200), message: { content: [{ type: "tool_use", id: "s2", name: "mcp__t3-code__send_to_user", input: { message: chunkB } }] } },
    { type: "user", timestamp: at(2_300), message: { content: [{ type: "tool_result", tool_use_id: "s2", content: "Shown." }] } },
  ];
  assert.deepEqual(unshown(found, entriesClean, () => 1_000), []);

  const entriesWithInsertedHeader = [
    entriesClean[0],
    entriesClean[1],
    { type: "assistant", timestamp: at(2_200), message: { content: [{ type: "tool_use", id: "s2", name: "mcp__t3-code__send_to_user", input: { message: `(part 2/2)\n${chunkB}` } }] } },
    entriesClean[3],
  ];
  assert.equal(unshown(found, entriesWithInsertedHeader, () => 1_000).length, 1);

  const kitDir = tempDir("tedy-v0644-digest-report-");
  const projDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(join(projDir, "v0644-kit.json"), JSON.stringify({ name: "v0644-kit", paths: [kitDir], repos: [] }), "utf8");
  const origLog = console.log;
  console.log = () => {};
  try {
    const code = await runKitDigest(["--repo", kitDir], {
      now: () => Date.parse("2026-12-11T06:00:00Z"),
      commits: () => ["fix: digest"],
      tags: () => ["v0.64.4"],
      prs: () => ({ items: [] }),
      entries: async () => ({
        skipped: 0,
        prompts: [],
        items: [
          {
            id: "m1",
            at: "2026-12-10T10:00:00Z",
            cwd: `${kitDir}-wt-v0644/plugin`,
            host: "claude",
            sessionKey: "s1",
            model: "claude-opus-5-5",
            errors: 0,
            gateHolds: 3,
            usage: { input_tokens: 1_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 50_000, output_tokens: 500 },
          },
        ],
      }),
      researchLog: () => null,
    });
    assert.equal(code, 0);
  } finally {
    console.log = origLog;
  }
  const digestText = readFileSync(join(kitDir, "plans/reports/digest-261211.md"), "utf8");
  assert.match(digestText, /Output tokens: kit 100%, unmapped 0%\./);
  assert.match(digestText, /One-way door holds \(\[AP-<8hex>\], excluded from errors\): 3\./);
});

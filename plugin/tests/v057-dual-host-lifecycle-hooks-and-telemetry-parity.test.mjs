import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { FIXED_CEILINGS_REGISTRY } from "../lib/kit-invariants-registry.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { memoryHygieneWarnings } from "../lib/profile.mjs";
import {
  buildPreCompactInstructions,
  evaluatePreModelSwitch,
  MAX_PRE_COMPACT_STDOUT_CHARS,
  PRE_MODEL_SWITCH_MIN_TOKENS,
} from "../lib/session-hooks.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SESSION_HOOKS_CLI = join(REPO, "plugin/scripts/session-hooks.mjs");

function runSessionHook(subcommand, payload, env = {}) {
  return spawnSync(process.execPath, [SESSION_HOOKS_CLI, subcommand], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function restoreEnv(key, prev) {
  if (prev === undefined) delete process.env[key];
  else process.env[key] = prev;
}

test("PreModelSwitch asks on warm switches >= 50K tokens and allows cold, small, identical, or null payloads", () => {
  assert.equal(PRE_MODEL_SWITCH_MIN_TOKENS, 50_000);
  assert.ok(FIXED_CEILINGS_REGISTRY.some((c) => c.symbol === "PRE_MODEL_SWITCH_MIN_TOKENS"));

  const warmBig = evaluatePreModelSwitch({
    from_model: "claude-opus-5-5",
    to_model: "claude-sonnet-5-5",
    prompt_cache_warm: true,
    context_tokens: 182_340,
    cache_ttl: "1h",
    estimated_cache_write_usd: 1.1396,
  });
  assert.equal(warmBig.decision, "ask");
  assert.equal(warmBig.why, "warm-cache-switch");
  assert.match(warmBig.reason, /182340-token/);
  assert.match(warmBig.reason, /1h TTL/);
  assert.match(warmBig.reason, /~\$1\.14/);

  const noCost = evaluatePreModelSwitch({
    from_model: "claude-opus-5-5",
    to_model: "claude-sonnet-5-5",
    prompt_cache_warm: true,
    context_tokens: 50_000,
  });
  assert.equal(noCost.decision, "ask");
  assert.doesNotMatch(noCost.reason, /NaN|\$/);

  assert.equal(
    evaluatePreModelSwitch({
      from_model: "claude-opus-5-5",
      to_model: "claude-sonnet-5-5",
      prompt_cache_warm: false,
      context_tokens: 200_000,
    }).decision,
    "allow",
  );
  assert.equal(
    evaluatePreModelSwitch({
      from_model: "claude-opus-5-5",
      to_model: "claude-sonnet-5-5",
      prompt_cache_warm: true,
      context_tokens: 49_999,
    }).decision,
    "allow",
  );
  assert.equal(
    evaluatePreModelSwitch({
      from_model: "claude-opus-5-5",
      to_model: "claude-opus-5-5",
      prompt_cache_warm: true,
      context_tokens: 200_000,
    }).decision,
    "allow",
  );

  const state = tempDir("tedy-v057-pms-state-");
  const askRes = runSessionHook(
    "pre-model-switch",
    {
      session_id: "s-pms",
      hook_event_name: "PreModelSwitch",
      from_model: "claude-opus-5-5",
      to_model: "claude-sonnet-5-5",
      prompt_cache_warm: true,
      context_tokens: 120_000,
      cache_ttl: "1h",
      estimated_cache_write_usd: 0.9,
    },
    { TEDY_STATE_DIR: state },
  );
  assert.equal(askRes.status, 0);
  const parsed = JSON.parse(askRes.stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, "PreModelSwitch");
  assert.equal(parsed.hookSpecificOutput.permissionDecision, "ask");
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /120000-token/);

  const allowRes = runSessionHook(
    "pre-model-switch",
    {
      session_id: "s-pms",
      hook_event_name: "PreModelSwitch",
      from_model: "claude-opus-5-5",
      to_model: "claude-sonnet-5-5",
      prompt_cache_warm: false,
      context_tokens: 120_000,
    },
    { TEDY_STATE_DIR: state },
  );
  assert.equal(allowRes.status, 0);
  assert.equal(allowRes.stdout, "");

  const nullRes = runSessionHook("pre-model-switch", "null", { TEDY_STATE_DIR: state });
  assert.equal(nullRes.status, 0);
  assert.equal(nullRes.stdout, "");
});

test("PreCompact emits bounded redacted anchors, skips empty English sessions, and survives null stdin", () => {
  assert.equal(MAX_PRE_COMPACT_STDOUT_CHARS, 9_500);
  assert.ok(FIXED_CEILINGS_REGISTRY.some((c) => c.symbol === "MAX_PRE_COMPACT_STDOUT_CHARS"));

  assert.equal(buildPreCompactInstructions([], { chatLang: "" }), "");
  assert.equal(buildPreCompactInstructions([], { chatLang: "en" }), "");

  const entries = [
    {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "t1", name: "Skill", input: { skill: "tedy:advisor" } },
          { type: "tool_use", id: "t2", name: "AskUserQuestion", input: { questions: [{ question: "Ship v0.57.0?" }] } },
          { type: "tool_use", id: "t3", name: "Bash", input: { command: "gh pr view https://github.com/Tedydev-web/tedy-kit/pull/24" } },
          { type: "tool_use", id: "t4", name: "AskUserQuestion", input: { questions: [{ question: "Credential?" }] } },
        ],
      },
    },
    {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "t2", content: "Approved PR #24 with draft plans/drafts/review-24.md" },
          { type: "tool_result", tool_use_id: "t4", content: "password=MyProdPass99 api_key=custom_live_key_123" },
        ],
      },
    },
  ];
  const instructions = buildPreCompactInstructions(entries, { chatLang: "vi" });
  assert.match(instructions, /Active role: \/tedy:advisor/);
  assert.match(instructions, /PR\(s\): #24/);
  assert.match(instructions, /plans\/drafts\/review-24\.md/);
  assert.match(instructions, /User reply language: vi/);
  assert.doesNotMatch(instructions, /Past-session memory:/);
  assert.doesNotMatch(instructions, /MyProdPass99|custom_live_key_123/);
  assert.ok(instructions.length <= MAX_PRE_COMPACT_STDOUT_CHARS);

  const bigEntries = Array.from({ length: 6 }, (_, i) => [
    {
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: `q${i}`, name: "AskUserQuestion", input: { questions: [{ question: `Question ${i} ${"x".repeat(80)}` }] } }],
      },
    },
    {
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: `q${i}`, content: `Answer ${i} ${"y".repeat(120)}` }],
      },
    },
  ]).flat();
  const tight = buildPreCompactInstructions(bigEntries, { chatLang: "vi", maxChars: 600 });
  assert.ok(tight.length <= 600);
  assert.match(tight, /User reply language: vi/);
  assert.doesNotMatch(tight, /Past-session/);

  const txDir = tempDir("tedy-v057-pc-tx-");
  const txFile = join(txDir, "session.jsonl");
  writeFileSync(txFile, `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`);
  const profile = profileWith({ language: { chat: "vi" } });
  const state = tempDir("tedy-v057-pc-state-");
  const cliRes = runSessionHook(
    "pre-compact",
    { session_id: "s-pc", hook_event_name: "PreCompact", trigger: "auto", transcript_path: txFile },
    { TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state },
  );
  assert.equal(cliRes.status, 0);
  assert.match(cliRes.stdout, /Active role: \/tedy:advisor/);
  assert.match(cliRes.stdout, /User reply language: vi/);
  assert.ok(cliRes.stdout.length <= MAX_PRE_COMPACT_STDOUT_CHARS + 1);

  const emptyEnProfile = profileWith({ language: { chat: "en" } });
  const emptyEnRes = runSessionHook(
    "pre-compact",
    { session_id: "s-en", hook_event_name: "PreCompact", trigger: "manual", transcript_path: join(txDir, "missing.jsonl") },
    { TEDY_PROFILE_DIR: emptyEnProfile, TEDY_STATE_DIR: state },
  );
  assert.equal(emptyEnRes.status, 0);
  assert.equal(emptyEnRes.stdout, "");

  const nullPcRes = runSessionHook("pre-compact", "null", { TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state });
  assert.equal(nullPcRes.status, 0);
  assert.match(nullPcRes.stdout, /User reply language: vi/);
});

test("Antigravity SessionStart routes configWarning via zero-token metadata.user_markdown on native surfaces and preserves systemMessage on T3 ACP", async () => {
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  const prevState = process.env.TEDY_STATE_DIR;
  const t3Keys = [
    "T3CODE_HOME",
    "T3CODE_THREAD_ID",
    "T3_ACP_MCP_ENDPOINT",
    "T3_ACP_MCP_NODE",
    "T3_CODE",
    "T3_ENVIRONMENT_ID",
    "T3_THREAD_ID",
    "T3_PROVIDER",
    "ANTIGRAVITY_APP_DATA_DIR",
    "ANTIGRAVITY_CONFIG_DIR",
    "GEMINI_HOME",
    "GEMINI_CLI_HOME",
    "TEDY_T3_PROVIDERS_DIR",
  ];
  const prevT3 = Object.fromEntries(t3Keys.map((k) => [k, process.env[k]]));
  const state = tempDir("tedy-v057-agy-state-");
  const cwd = tempDir("tedy-v057-agy-cwd-");
  try {
    process.env.TEDY_STATE_DIR = state;
    for (const k of t3Keys) delete process.env[k];

    const missingProfile = join(tempDir("tedy-v057-agy-missing-"), "no-profile");
    process.env.TEDY_PROFILE_DIR = missingProfile;
    const missingRes = await dispatchAntigravityHook(
      JSON.stringify({ hookEventName: "SessionStart", conversationId: "ag1", rootConversationId: "ag1", cwd }),
      "SessionStart",
    );
    const mdStep = missingRes.injectSteps?.find((s) => s.systemMessage?.metadata?.user_markdown);
    assert.ok(mdStep, "expected zero-token metadata.user_markdown step for missing profile warning");
    assert.equal(mdStep.systemMessage.systemMessage, "");
    assert.match(mdStep.systemMessage.metadata.user_markdown, /\/tedy-setup/);
    assert.doesNotMatch(mdStep.systemMessage.metadata.user_markdown, /Tell the user in this reply|\/tedy:|AskUserQuestion/);

    process.env.T3CODE_HOME = tempDir("tedy-v057-t3home-");
    const t3MissingRes = await dispatchAntigravityHook(
      JSON.stringify({ hookEventName: "SessionStart", conversationId: "ag-t3", rootConversationId: "ag-t3", cwd }),
      "SessionStart",
    );
    assert.equal(t3MissingRes.injectSteps.length, 1);
    assert.match(t3MissingRes.injectSteps[0].systemMessage.systemMessage, /\/tedy-setup/);
    assert.equal(t3MissingRes.injectSteps[0].systemMessage.metadata, undefined);
    delete process.env.T3CODE_HOME;

    const badProfile = tempDir("tedy-v057-agy-badcfg-");
    writeFileSync(join(badProfile, "config.json"), JSON.stringify({ gates: { noComments: "bogus" } }));
    process.env.TEDY_PROFILE_DIR = badProfile;
    const badRes = await dispatchAntigravityHook(
      JSON.stringify({ hookEventName: "SessionStart", conversationId: "ag2", rootConversationId: "ag2", cwd }),
      "SessionStart",
    );
    assert.equal(badRes.injectSteps.length, 2);
    assert.match(badRes.injectSteps[0].systemMessage.systemMessage, /tedy approval mode: strict/);
    assert.equal(badRes.injectSteps[1].systemMessage.systemMessage, "");
    assert.match(badRes.injectSteps[1].systemMessage.metadata.user_markdown, /profile\.mjs doctor/);
    assert.doesNotMatch(badRes.injectSteps[1].systemMessage.metadata.user_markdown, /Tell the user in this reply/);

    process.env.TEDY_PROFILE_DIR = profileWith({ language: { chat: "vi" } });
    const okRes = await dispatchAntigravityHook(
      JSON.stringify({ hookEventName: "SessionStart", conversationId: "ag3", rootConversationId: "ag3", cwd }),
      "SessionStart",
    );
    assert.equal(okRes.injectSteps.length, 1);
    assert.match(okRes.injectSteps[0].systemMessage.systemMessage, /ask_question/);
    assert.equal(okRes.injectSteps[0].systemMessage.metadata, undefined);
  } finally {
    restoreEnv("TEDY_PROFILE_DIR", prevProfile);
    restoreEnv("TEDY_STATE_DIR", prevState);
    for (const k of t3Keys) restoreEnv(k, prevT3[k]);
  }
});

test("memoryHygieneWarnings ignores historical retirement notes while catching active and mixed-clause pointers", () => {
  const dir = tempDir("tedy-v057-mem-");
  const histDir = join(dir, "proj-hist", "memory");
  mkdirSync(histDir, { recursive: true });
  writeFileSync(
    join(histDir, "MEMORY.md"),
    [
      "# Index",
      "- External plugins: all five uninstalled by 2026-12-03; 12-10 measure decides only a context-mode reinstall; leftovers in ~/.claude/disabled-261203-*",
      "- claude-mem retired and quarantined on homelab",
      "- context-mode is disabled",
      "## Retired plugins",
      "- claude-mem",
    ].join("\n") + "\n",
  );
  const mixedDir = join(dir, "proj-mixed", "memory");
  mkdirSync(mixedDir, { recursive: true });
  writeFileSync(
    join(mixedDir, "MEMORY.md"),
    [
      "# Index",
      "- claude-mem retired; keep using context-mode for large logs",
    ].join("\n") + "\n",
  );
  const activeRemovedDir = join(dir, "proj-active-removed", "memory");
  mkdirSync(activeRemovedDir, { recursive: true });
  writeFileSync(join(activeRemovedDir, "MEMORY.md"), "# Index\n- Use context-mode after legacy parser was removed\n");

  const warnings = memoryHygieneWarnings({ TEDY_CLAUDE_PROJECTS_DIR: dir });
  assert.equal(warnings.length, 2);
  assert.ok(warnings.some((w) => w.includes("proj-mixed") && w.includes("(context-mode)") && !w.includes("claude-mem")));
  assert.ok(warnings.some((w) => w.includes("proj-active-removed") && w.includes("(context-mode)")));
});

test("kit-telemetry tracks standing kill criteria through ADR 0084 with ADR fidelity and settles reviewed ADR 0044", () => {
  const kills = evaluateKillCriteria(REPO, { today: "2026-12-08" });
  const standingByAdr = new Map(kills.standing.map((s) => [s.adr, s]));
  for (const adr of ["0077", "0078", "0079", "0080", "0081", "0082", "0083", "0084"]) {
    assert.ok(standingByAdr.has(adr), `missing standing kill criterion for ADR ${adr}`);
  }
  assert.match(standingByAdr.get("0081").rule, /fixture-smoke/);
  assert.match(standingByAdr.get("0082").rule, /process-safety\.mjs.*cycle-witness\.mjs.*line-ranges\.mjs/);
  assert.match(standingByAdr.get("0083").rule, /assessPrMergeReadiness.*hitl-wizard\.sh/);

  const adr44 = kills.datedReviews.find((r) => r.adr === "0044");
  assert.ok(adr44);
  assert.equal(adr44.reviewedOn, "2026-12-08");
  assert.equal(adr44.due, false);
  assert.equal(kills.datedReviews.filter((r) => r.due).length, 0);

  const hooksJson = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8")).hooks;
  assert.ok(hooksJson.PreCompact?.some((g) => g.hooks.some((h) => h.command.includes("pre-compact"))));
  assert.ok(hooksJson.PreModelSwitch?.some((g) => g.hooks.some((h) => h.command.includes("pre-model-switch"))));
});

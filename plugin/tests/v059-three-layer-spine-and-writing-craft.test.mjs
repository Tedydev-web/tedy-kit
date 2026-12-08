import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { holdOrAllow } from "../lib/action-grant.mjs";
import { buildAntigravityPlugin, compileRulesForAgy } from "../lib/antigravity-build.mjs";
import { lintChatComment, lintComment } from "../lib/draft-lint.mjs";
import { createHandoff, extractHandoffSummary, runHandoffCli } from "../lib/handoff.mjs";
import { buildCompactionCarryover, buildPreCompactInstructions } from "../lib/session-hooks.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const PLUGIN_ROOT = join(REPO, "plugin");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

test("v0.59.0 Layer 1 Infra: three-layer spec exists with valid paths, calm refusal text, and UNVERIFIED PreCompact separation", () => {
  const spec = read("docs/specs/three-layer-architecture.md");
  assert.match(spec, /Layer 1 · Infra/);
  assert.match(spec, /Layer 2 · BE/);
  assert.match(spec, /Layer 3 · FE/);
  assert.match(read("README.md"), /docs\/specs\/three-layer-architecture\.md/);
  for (const rel of [
    "plugin/shared/agent-core.md",
    "plugin/shared/writing-craft.md",
    "plugin/shared/decision-points.md",
    "plugin/lib/session-hooks.mjs",
    "plugin/lib/action-grant.mjs",
    "plugin/lib/draft-lint.mjs",
    "plugin/lib/handoff.mjs",
  ]) {
    assert.ok(existsSync(join(REPO, rel)), `missing contracted path ${rel}`);
  }

  const state = tempDir("tedy-v059-grant-");
  try {
    const verdict = holdOrAllow(
      { tool_name: "Bash", cwd: REPO, session_id: "s-v059", tool_input: { command: "gh pr merge 99 --squash" } },
      "merge asks",
      { state, now: 1_700_000_000_000 },
    );
    assert.equal(verdict.allow, false);
    assert.match(verdict.reason, /Local drafts and changes remain untouched; nothing was published or pushed\./);

    const autoTranscript = join(state, "auto.jsonl");
    writeFileSync(
      autoTranscript,
      `${JSON.stringify({ type: "user", message: { role: "user", content: "run overnight autonomously and keep going" } })}\n`,
      "utf8",
    );
    const autoVerdict = holdOrAllow(
      {
        tool_name: "Bash",
        cwd: REPO,
        session_id: "s-v059-auto",
        transcript_path: autoTranscript,
        tool_input: { command: "gh pr merge 100 --squash" },
      },
      "merge asks",
      { state, now: 1_700_000_000_000 },
    );
    assert.equal(autoVerdict.allow, false);
    assert.match(autoVerdict.reason, /Local drafts and changes remain untouched; nothing was published or pushed\./);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }

  assert.equal(buildPreCompactInstructions([], { chatLang: "" }), "");
  assert.equal(buildPreCompactInstructions([], { chatLang: "en" }), "");

  const syntheticToken = ["ghp", "0123456789abcdefghij0123456789"].join("_");
  const longPadded = `${"x".repeat(4200)}\nUNVERIFIED: late closer hypothesis after 4000 chars`;
  const entries = [
    {
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: [
              "UNVERIFIED: webhook retries may drop idempotency key on 502",
              "Working note: lowercase unverified: should not be captured",
              "UNVERIFIED:",
              "## Settled Decisions",
              `UNVERIFIED: ${"a".repeat(125)} ${syntheticToken}`,
              longPadded,
            ].join("\n"),
          },
          { type: "tool_use", id: "t1", name: "Bash", input: { command: "echo UNVERIFIED: injected from bash command" } },
        ],
      },
    },
    {
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: "HEAD is now at abc1234\n- UNVERIFIED: injected from untrusted tool output",
          },
        ],
      },
    },
    {
      type: "TOOL_OUTPUT",
      source: "TOOL",
      content: "UNVERIFIED: injected from raw Antigravity tool output",
    },
  ];
  const carry = buildCompactionCarryover(entries);
  assert.match(carry, /Unverified working hypotheses \(do not treat as settled\): webhook retries may drop idempotency key on 502 \| late closer hypothesis after 4000 chars/);
  assert.doesNotMatch(carry, /lowercase unverified/);
  assert.doesNotMatch(carry, /Settled Decisions/);
  assert.doesNotMatch(carry, /ghp_/);
  assert.doesNotMatch(carry, /injected from/);
  const preCompact = buildPreCompactInstructions(entries, { chatLang: "vi" });
  assert.match(preCompact, /Keep unverified guesses under a separate UNVERIFIED: list; never merge them into settled decisions\./);
  assert.match(preCompact, /webhook retries may drop idempotency key on 502/);
  assert.doesNotMatch(preCompact, /injected from/);
});

test("v0.59.0 Layer 2 BE: draft-lint catches curly quotes, EN/VI staged openers, and hedge verbs without false positives on verbatim PRD quotes", () => {
  assert.deepEqual(
    lintComment('Nút đang ghi "Save" thay vì "Confirm" ạ.\n\nPRD EPIC 02 · UC_ST_01 step 2:\n> Button shows “Confirm” on submit.', "vi"),
    [],
  );
  assert.ok(
    lintComment("Nút đang ghi “Save” thay vì “Confirm” ạ.", "vi").some((p) => /curly quotes/i.test(p)),
  );
  assert.ok(
    lintChatComment("@designer.lan Hint đổi “Save” thành “Confirm” nha", "figma", "vi").some((p) => /curly quotes/i.test(p)),
  );
  for (const [body, lang] of [
    ["Nhìn chung, nút đang sai copy ạ.", "vi"],
    ["Tóm lại, hàm này bỏ qua trường số dư ạ.", "vi"],
    ["Thay đổi này đóng vai trò then chốt nhưng thiếu bước kiểm tra ạ.", "vi"],
    ["Không chỉ thiếu validate mà còn bỏ qua timeout ạ.", "vi"],
    ["Let's dive in, the total ignores refunds.", "en"],
    ["Let’s dive in, the total ignores refunds.", "en"],
    ["In conclusion, the total ignores refunds.", "en"],
    ["To summarize, the total ignores refunds.", "en"],
    ["It's worth noting the total ignores refunds.", "en"],
    ["It’s worth noting the total ignores refunds.", "en"],
  ]) {
    assert.ok(lintComment(body, lang).some((p) => /AI-slop|opener|filler/i.test(p)), `expected filler catch for: ${body}`);
  }
  assert.deepEqual(lintComment("The helper fails to summarize nested refunds.", "en"), []);
  assert.deepEqual(
    lintComment(
      "The checkout flow skips the refund warning.\n\nPRD EPIC 03 · UC_CT_04 BR2:\n> It is important to note that refunds settle in a separate batch.",
      "en",
    ),
    [],
  );
  assert.deepEqual(
    lintComment(
      "Hàm đang bỏ qua hạn mức ngày ạ.\n\nPRD EPIC 02 · UC_ST_01 BR3:\n> Hệ thống không chỉ kiểm tra số dư mà còn kiểm tra hạn mức ngày.",
      "vi",
    ),
    [],
  );
  assert.deepEqual(lintChatComment('@designer.lan Copy "It is important to note your fee" khác PRD', "figma", "en"), []);
  for (const [body, lang] of [
    ["Missing check could potentially skip signature validation.", "en"],
    ["This branch may allow a second debit.", "en"],
    ["Open route could be used to leak tokens.", "en"],
    ["Nhánh này có thể tiềm ẩn khả năng bỏ qua kiểm tra quyền ạ.", "vi"],
  ]) {
    assert.ok(lintComment(body, lang).some((p) => /hedge phrasing/i.test(p)), `expected hedge catch for: ${body}`);
  }
  assert.deepEqual(lintComment("Missing check skips signature validation on empty headers.", "en"), []);
  assert.deepEqual(lintComment("Nhánh này bỏ qua kiểm tra quyền khi token rỗng ạ.", "vi"), []);
});

test("v0.59.0 Layer 2 BE: handoff.mjs supports optional --unverified section and surfaces it cleanly in check", () => {
  const dir = tempDir("tedy-v059-handoff-");
  try {
    mkdirSync(join(dir, "plans/drafts"), { recursive: true });
    const file = createHandoff({
      cwd: dir,
      outDir: join(dir, "plans/drafts"),
      slug: "v059-check",
      settled: ["Keep 9 inline skills"],
      unverified: ["UNVERIFIED: cache TTL resets on model switch", "retry queue depth under peak load"],
      firstSafeStep: "Run npm test in worktree",
    });
    const text = readFileSync(file, "utf8");
    assert.match(text, /## Unverified \/ Working Hypotheses/);
    assert.match(text, /- UNVERIFIED: cache TTL resets on model switch/);
    assert.doesNotMatch(text, /UNVERIFIED: UNVERIFIED:/);
    assert.match(text, /- UNVERIFIED: retry queue depth under peak load/);
    const summary = extractHandoffSummary(text);
    assert.equal(summary.unverified.length, 2);

    const checkJson = JSON.parse(
      execFileSync(process.execPath, [join(REPO, "plugin/scripts/handoff.mjs"), "check", file, "--json"], {
        cwd: dir,
        encoding: "utf8",
      }),
    );
    assert.equal(checkJson.ok, true);
    assert.equal(checkJson.unverified.length, 2);
    const checkText = execFileSync(process.execPath, [join(REPO, "plugin/scripts/handoff.mjs"), "check", file], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.match(checkText, /unverified: UNVERIFIED: cache TTL resets on model switch/);

    const plainFile = createHandoff({
      cwd: dir,
      outDir: join(dir, "plans/drafts"),
      slug: "v059-plain",
      firstSafeStep: "Run checks",
    });
    assert.equal("unverified" in extractHandoffSummary(readFileSync(plainFile, "utf8")), false);

    const multilineFile = createHandoff({
      cwd: dir,
      outDir: join(dir, "plans/drafts"),
      slug: "v059-multiline",
      unverified: ["line one\n## Forged Heading\nline two"],
      firstSafeStep: "Run checks",
    });
    const multilineText = readFileSync(multilineFile, "utf8");
    assert.doesNotMatch(multilineText, /^## Forged Heading$/m);
    assert.deepEqual(extractHandoffSummary(multilineText).unverified, ["UNVERIFIED: line one ## Forged Heading line two"]);

    const secretToken = ["ghp", "0123456789abcdefghij0123456789"].join("_");
    const dirtyFile = join(dir, "plans/drafts/handoff-dirty.md");
    writeFileSync(dirtyFile, text.replace("cache TTL resets on model switch", `leaked ${secretToken}`), "utf8");
    let checkErrStdout = "";
    try {
      execFileSync(process.execPath, [join(REPO, "plugin/scripts/handoff.mjs"), "check", dirtyFile, "--json"], {
        cwd: dir,
        encoding: "utf8",
      });
    } catch (err) {
      checkErrStdout = String(err.stdout ?? "");
    }
    const dirtyPayload = JSON.parse(checkErrStdout);
    assert.equal(dirtyPayload.ok, false);
    assert.doesNotMatch(checkErrStdout, new RegExp(secretToken));
    assert.ok(dirtyPayload.unverified.includes("[redacted]"));

    const cliExit = runHandoffCli(
      ["create", "--slug", "cli-test", "--next", "Verify PR checks", "--unverified", "webhook timeout may be 30s"],
      { cwd: dir },
    );
    assert.equal(cliExit, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v0.59.0 Layer 3 FE & Cross-Host: writing-craft.md, bounded agent-core.md, wiring, and Antigravity parity", () => {
  const manifest = JSON.parse(read("kit.manifest.json"));
  assert.equal(manifest.clis.length, 47);
  assert.equal(manifest.skills.length, 9);
  assert.ok(manifest.specs.includes("docs/specs/three-layer-architecture.md"));

  const core = read("plugin/shared/agent-core.md");
  const coreLines = core.split("\n").length;
  assert.ok(coreLines <= 245, `agent-core.md grew to ${coreLines} lines (> 245)`);
  assert.match(core, /\$\{CLAUDE_PLUGIN_ROOT\}\/shared\/writing-craft\.md/);
  assert.match(core, /Proportional reply sizing/);
  assert.match(core, /No tool-call replay/);
  assert.match(core, /6-rung ladder/);
  assert.match(core, /\*\*Never cut:\*\*/);
  assert.match(core, /Skipped \/ Not checked \/ Risk/);
  assert.match(core, /UNVERIFIED:/);

  const writing = read("plugin/shared/writing-craft.md");
  assert.doesNotMatch(writing, /~\/\.config\/tedy\/style\//);
  assert.match(writing, /<profile>\/style\//);
  for (const needle of [
    "User style samples outrank everything below",
    "Subtract, never add warmth",
    "Style and stance are separate",
    "Zero-invention lock",
    "Staging",
    "Inflation",
    "Rhythm by rule",
    "Formatting by rule",
    "Leftovers",
    "Wrong reader",
    "Auto-Clarity",
    "Preserve Vietnamese grammar and tone particles",
    "Situation-Action",
    "{scene, wrong, correct}",
  ]) {
    assert.ok(writing.includes(needle), `writing-craft.md missing "${needle}"`);
  }

  for (const rel of [
    "plugin/skills/dev/references/opening-the-pr.md",
    "plugin/skills/review-pr/references/draft-format.md",
    "plugin/skills/pm/references/comment-channels.md",
    "plugin/skills/advisor/SKILL.md",
    "docs/specs/roles.md",
  ]) {
    assert.match(read(rel), /writing-craft\.md/, `${rel} missing writing-craft.md pointer`);
  }
  for (const tight of ["plugin/skills/dev/SKILL.md", "plugin/skills/review-pr/SKILL.md", "plugin/skills/pm/SKILL.md"]) {
    assert.ok(read(tight).length <= 8100, `${tight} exceeded 8,100 chars`);
  }

  const outDir = tempDir("tedy-v059-agy-");
  try {
    const dest = join(outDir, "tedy");
    const built = buildAntigravityPlugin(dest, { sourceDir: PLUGIN_ROOT });
    assert.ok(built.fileCount > 0);
    const compiledWriting = readFileSync(join(dest, "shared", "writing-craft.md"), "utf8");
    assert.doesNotMatch(compiledWriting, /\bAskUserQuestion\b/);
    assert.doesNotMatch(compiledWriting, /\$\{CLAUDE_PLUGIN_ROOT\}/);
    const compiledCore = compileRulesForAgy(core, { targetDir: dest });
    assert.doesNotMatch(compiledCore, /\bAskUserQuestion\b/);
    assert.doesNotMatch(compiledCore, /\$\{CLAUDE_PLUGIN_ROOT\}/);
    assert.match(compiledCore, /shared\/writing-craft\.md/);
    assert.match(compiledCore, /6-rung ladder/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { CTX_PUBLISH_REASON, evaluate as gitGateEvaluate } from "../gates/git-gate.mjs";
import { CTX_RUNNER_REASON, evaluate as infraGateEvaluate } from "../gates/infra-gate.mjs";
import { RELEASE_REASON, SETTINGS_REASON } from "../gates/profile-guard-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import * as kitAudit from "../lib/kit-audit.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { bashInputs } from "../lib/shell-unreadable.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = join(import.meta.dirname, "../..");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

test("H1: gate denial messages, context-mode judge path, and skill/tracker references match ADR 0067 [AP-<8hex>] one-way doors", async () => {
  const mergeVerdict = gitGateEvaluate("gh pr merge 34 --squash", REPO);
  assert.equal(mergeVerdict.allow, false);
  assert.equal(mergeVerdict.ask, true);
  assert.doesNotMatch(mergeVerdict.reason, /This prompt is the approval/i);
  assert.match(mergeVerdict.reason, /\[AP-<8hex>\]|one-way/i);

  const retargetVerdict = gitGateEvaluate("gh pr edit 12 --base main", REPO);
  assert.equal(retargetVerdict.allow, false);
  assert.equal(retargetVerdict.ask, true);
  assert.doesNotMatch(retargetVerdict.reason, /This prompt is the approval/i);
  assert.match(retargetVerdict.reason, /\[AP-<8hex>\]|one-way/i);

  assert.doesNotMatch(CTX_PUBLISH_REASON, /permission rules never ask|permission rule asks/i);
  assert.match(CTX_PUBLISH_REASON, /\[AP-<8hex>\]/);

  const ctxRun = spawnSync(process.execPath, [join(REPO, "plugin/scripts/git-gate.mjs")], {
    input: JSON.stringify({
      tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute",
      cwd: REPO,
      tool_input: { language: "shell", code: "node plugin/scripts/publish-batch.mjs b.json --shows x" },
    }),
    encoding: "utf8",
  });
  assert.equal(ctxRun.status, 0);
  const ctxDecision = JSON.parse(ctxRun.stdout).hookSpecificOutput;
  assert.equal(ctxDecision.permissionDecision, "deny");
  assert.equal(ctxDecision.permissionDecisionReason, CTX_PUBLISH_REASON);

  assert.doesNotMatch(CTX_RUNNER_REASON, /permission rules never ask|permission rule asks/i);
  assert.doesNotMatch(RELEASE_REASON, /This prompt is the user's one approval/i);
  assert.doesNotMatch(SETTINGS_REASON, /ask rules every kit publish prompts through/i);

  const ctxCodeVerdict = bashInputs({
    tool_name: "mcp__x__ctx_execute",
    tool_input: { language: "javascript", code: "node plugin/scripts/github-write.mjs post draft.md --repo o/r" },
  });
  assert.ok(ctxCodeVerdict.refused);
  assert.doesNotMatch(ctxCodeVerdict.refused, /permission rules can read|permission rule asks/i);

  const agyCtx = await dispatchAntigravityHook(
    JSON.stringify({
      conversationId: "c-v0642",
      cwd: REPO,
      toolCall: {
        id: "t-v0642",
        name: "call_mcp_tool",
        args: {
          ServerName: "context-mode",
          ToolName: "ctx_execute",
          Arguments: { language: "shell", code: "node plugin/scripts/publish-batch.mjs b.json --shows x" },
        },
      },
    }),
    "PreToolUse",
  );
  assert.equal(agyCtx.decision, "deny");
  assert.match(agyCtx.reason, /as a plain `run_command` call/);
  assert.doesNotMatch(agyCtx.reason, /as a plain Bash command/);

  const operateDoc = read("plugin/skills/devops/references/operate.md");
  assert.match(operateDoc, /outbox\.mjs stage --cmd/);
  assert.match(operateDoc, /non-prod non-class-`D`/);
});

test("H2: reviewer-gate denial names --repo and cd <worktree> fix, and reviewer.md keeps a single accurate Paths rule without duplicate redirect narrowing", () => {
  const verdict = reviewerVerdict("node plugin/scripts/domain-check.mjs scan --repo /tmp/wt --base origin/main --head HEAD", REPO);
  assert.equal(verdict.decision, "deny");
  assert.match(verdict.reason, /--repo/);
  assert.match(verdict.reason, /cd <worktree>/i);

  const reviewerDoc = read("plugin/agents/reviewer.md");
  assert.match(reviewerDoc, /--repo/);
  assert.match(reviewerDoc, /cd <worktree>/i);
  assert.match(reviewerDoc, /> \/dev\/null/);
  assert.doesNotMatch(reviewerDoc, /^- Shell syntax:/m);
});

test("P1/P2/P8: agent-core removes CAPS boosters and resolves comment contradiction; pm/SKILL.md drops stale ADR parenthetical; kit-and-model-evolution carries 4-class taxonomy", () => {
  const core = read("plugin/shared/agent-core.md");
  assert.doesNotMatch(core, /\bALWAYS use `(?:rg|fd)`|\bStrict Prohibition\b|\bNEVER run `grep -r`/);
  assert.doesNotMatch(core, /Keep source code free of comments;/);
  assert.match(core, /Do not add comments to source code/i);
  assert.match(core, /existing comments/i);

  const pmSkill = read("plugin/skills/pm/SKILL.md");
  assert.doesNotMatch(pmSkill, /\(ADR 0067\)/);
  assert.ok(pmSkill.length <= 8100, `pm/SKILL.md length ${pmSkill.length} exceeds 8100`);

  const evo = read("plugin/skills/advisor/references/kit-and-model-evolution.md");
  assert.match(evo, /Class 1.*Model-supplied guard/i);
  assert.match(evo, /Class 2.*Per-model setting/i);
  assert.match(evo, /Class 3.*Measured value/i);
  assert.match(evo, /Class 4.*Model-impossible/i);
});

test("H5: runPromptAndDenialHygiene handles CRLF, unclosed frontmatter, nested/tilde fences, CommonMark double-backtick spans, missing required files, and passes cleanly on the repo", () => {
  assert.equal(typeof kitAudit.runPromptAndDenialHygiene, "function");
  const clean = kitAudit.runPromptAndDenialHygiene(REPO);
  assert.equal(clean.ok, true, JSON.stringify(clean));
  assert.deepEqual(clean.missingRequiredFiles, []);
  assert.deepEqual(clean.staleApprovalPhrases, []);
  assert.deepEqual(clean.unbackedCapsBoosters, []);
  assert.equal(clean.commentContradiction, false);
  assert.equal(clean.reviewerContractOk, true);

  const missingDir = tempDir("tedy-hygiene-missing-");
  const missingResult = kitAudit.runPromptAndDenialHygiene(missingDir);
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.reviewerContractOk, false);
  assert.equal(missingResult.missingRequiredFiles.length, 3);

  const scratch = tempDir("tedy-hygiene-red-");
  mkdirSync(join(scratch, "plugin/gates"), { recursive: true });
  mkdirSync(join(scratch, "plugin/lib"), { recursive: true });
  mkdirSync(join(scratch, "plugin/shared"), { recursive: true });
  mkdirSync(join(scratch, "plugin/agents"), { recursive: true });
  mkdirSync(join(scratch, "plugin/skills/demo"), { recursive: true });
  mkdirSync(join(scratch, "plugin/skills/edge"), { recursive: true });

  writeFileSync(join(scratch, "plugin/gates/sample-gate.mjs"), 'export const R = "This prompt is the approval: allow it";\n');
  writeFileSync(join(scratch, "plugin/lib/sample-writer.mjs"), 'export const E = "so the permission prompt shows it";\n');
  writeFileSync(
    join(scratch, "plugin/shared/agent-core.md"),
    "# Core\n- ALWAYS use rg\n- never delete lines, including comments\n- Keep source code free of comments;\n",
  );
  writeFileSync(
    join(scratch, "plugin/agents/reviewer.md"),
    "---\r\nname: reviewer\r\ndescription: MUST always inspect.\r\n---\r\nRun domain-check.mjs scan.\r\n",
  );
  writeFileSync(join(scratch, "plugin/gates/reviewer-gate.mjs"), 'const refuse = (s) => `${s} flag reads outside cwd`;\n');
  writeFileSync(
    join(scratch, "plugin/skills/demo/SKILL.md"),
    [
      "---",
      "name: demo",
      "description: MUST trigger for demos.",
      "---",
      "CRITICAL: NEVER skip step 1.",
      "````md",
      "```",
      "MUST stay ignored inside 4-backtick nested fence.",
      "```",
      "````",
      "~~~",
      "IMPORTANT stays ignored inside tilde fence.",
      "~~~",
      "Inline double-backtick ``NEVER`` stays ignored.",
      "Avoid `` ` `` and NEVER run `grep` here.",
    ].join("\n"),
  );
  writeFileSync(
    join(scratch, "plugin/skills/edge/SKILL.md"),
    "---\nnot closed frontmatter\nMUST still be caught because frontmatter was unclosed.\n",
  );

  const dirty = kitAudit.runPromptAndDenialHygiene(scratch);
  assert.equal(dirty.ok, false);
  assert.deepEqual(dirty.missingRequiredFiles, []);
  assert.ok(dirty.staleApprovalPhrases.includes("plugin/gates/sample-gate.mjs:1"));
  assert.ok(dirty.staleApprovalPhrases.includes("plugin/lib/sample-writer.mjs:1"));
  assert.ok(dirty.unbackedCapsBoosters.includes("plugin/shared/agent-core.md:2"));
  assert.ok(dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:5"));
  assert.ok(dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:15"));
  assert.ok(dirty.unbackedCapsBoosters.includes("plugin/skills/edge/SKILL.md:3"));
  assert.ok(!dirty.unbackedCapsBoosters.includes("plugin/agents/reviewer.md:3"), "CRLF frontmatter description must be exempt");
  assert.ok(!dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:3"), "frontmatter description must be exempt");
  assert.ok(!dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:8"), "nested 4-backtick fence must be exempt");
  assert.ok(!dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:12"), "tilde fence must be exempt");
  assert.ok(!dirty.unbackedCapsBoosters.includes("plugin/skills/demo/SKILL.md:14"), "CommonMark double-backtick span must be exempt");
  assert.equal(dirty.commentContradiction, true);
  assert.equal(dirty.reviewerContractOk, false);

  const audit = kitAudit.runKitAudit(REPO, { seed: 20261205, runs: 20 });
  assert.equal(audit.ok, true, JSON.stringify(audit.failures));
  assert.equal(audit.promptAndDenialHygiene.ok, true);
  assert.match(kitAudit.formatKitAudit(audit), /prompt\/denial hygiene: PASS/);

  const kills = evaluateKillCriteria(REPO, { today: "2026-12-10" });
  assert.ok(kills.standing.some((s) => s.adr === "0093"));
  const dated93 = kills.datedReviews.find((d) => d.adr === "0093");
  assert.ok(dated93);
  assert.equal(dated93.reviewDate, "2026-12-17");
  assert.equal(dated93.due, false);
});

test("infra-gate direct evaluation emits [AP-<8hex>] refusal instead of stale raw permission prompt copy", () => {
  const result = infraGateEvaluate("node plugin/scripts/infra-run.mjs preview m/dev -- echo hi", REPO, { projects: {} }, { fromContext: true });
  assert.equal(result.allow, false);
  assert.doesNotMatch(result.reason, /permission rules never ask|permission rule asks/i);
});

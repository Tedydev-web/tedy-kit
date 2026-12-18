import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runPromptAndDenialHygiene } from "../lib/kit-audit.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

test("ADR 0110: agent-core.md stays under 190 lines while keeping every core section, law, and prompt-hygiene invariant intact", () => {
  const core = read("plugin/shared/agent-core.md");
  const lines = core.trimEnd().split("\n");
  assert.ok(lines.length < 190, `expected agent-core.md < 190 lines, got ${lines.length}`);

  const requiredHeadings = [
    "# Shared Agent Core",
    "## Identity",
    "## Communication",
    "## Depth Budget",
    "## The Floor (before every answer, no exceptions)",
    "## Think Before Coding",
    "## Knowledge Base",
    "## Claim Discipline",
    "## Simplicity First",
    "## Surgical Changes",
    "## Goal-Driven Execution",
    "## Guardrails",
    "## Search & Inspection Tooling",
    "## Codebase Conventions",
    "## Documentation",
    "## Before Sending",
  ];
  for (const heading of requiredHeadings) {
    assert.ok(core.includes(heading), `missing heading in agent-core.md: ${heading}`);
  }

  for (const phrase of [
    "Proportional reply sizing",
    "No tool-call replay",
    "6-rung ladder",
    "**Never cut:**",
    "Do not add comments to source code",
    "existing comments",
    "Skipped / Not checked / Risk",
    "UNVERIFIED:",
    "${CLAUDE_PLUGIN_ROOT}/shared/decision-points.md",
    "${CLAUDE_PLUGIN_ROOT}/shared/writing-craft.md",
  ]) {
    assert.ok(core.includes(phrase), `missing core invariant in agent-core.md: ${phrase}`);
  }

  const hygiene = runPromptAndDenialHygiene(REPO);
  assert.equal(hygiene.ok, true, JSON.stringify(hygiene));
});

test("ADR 0110: review-pr follow-up enforces 3-round convergence cap and review-pr/SKILL.md reconciles >300-line slice reading under 8100 chars", () => {
  const followUp = read("plugin/skills/review-pr/references/follow-up.md");
  const reReview = followUp.split("## Re-review")[1]?.split("\n## ")[0] ?? "";
  assert.match(reReview, /3\s+(?:review\s+)?rounds/i);
  assert.match(reReview, /convergence cap/i);
  assert.match(reReview, /stop posting/i);
  assert.match(reReview, /New commits in `<last>\.\.<head>` still run Step 3/i);
  assert.match(reReview, /security, authentication, signing, money, or data-loss defects never clear/i);
  assert.match(reReview, /still open.*blocking merge/i);

  const skill = read("plugin/skills/review-pr/SKILL.md");
  assert.ok(skill.length <= 8100, `review-pr/SKILL.md ${skill.length} > 8100`);
  const readStep = skill.split("\n").find((line) => line.startsWith("4. **Read.**")) ?? "";
  assert.match(readStep, />300 lines/);
  assert.match(readStep, /rg -n/);
  assert.match(readStep, /Blast radius in source-access\.md/);
});

test("ADR 0110: reviewer.md mandates live absolute <plugin>/scripts path over relative/worktree copies and reflects read-only git remote", () => {
  const reviewer = read("plugin/agents/reviewer.md");
  assert.match(reviewer, /never relative `plugin\/scripts\/\.\.\.`/i);
  assert.match(reviewer, /live `<plugin>` root|installed `<plugin>`/i);
  const commands = reviewer.split("\n## Commands\n")[1]?.split("\n## ")[0] ?? "";
  const gitLine = commands.split("\n").find((line) => line.startsWith("- git:")) ?? "";
  assert.match(gitLine, /`remote`/);
  assert.match(gitLine, /`remote -v`/);
  assert.match(gitLine, /`remote --verbose`/);
});

test("ADR 0110: advisor/SKILL.md aligns three-host wording across Claude Code, Antigravity, and Codex within 9000 chars", () => {
  const advisor = read("plugin/skills/advisor/SKILL.md");
  assert.ok(advisor.length <= 9000, `advisor/SKILL.md ${advisor.length} > 9000`);
  const frontmatter = advisor.split("---")[1] ?? "";
  assert.match(frontmatter, /Claude Code/);
  assert.match(frontmatter, /Antigravity/);
  assert.match(frontmatter, /Codex/);
  const body = advisor.split("---").slice(2).join("---");
  assert.match(body, /Claude Code/);
  assert.match(body, /Antigravity/);
  assert.match(body, /Codex/);
});

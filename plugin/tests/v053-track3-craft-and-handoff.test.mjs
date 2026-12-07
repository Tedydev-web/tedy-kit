import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkHandoffHeadDrift, createHandoff, extractHandoffSummary, lintHandoffText, runHandoffCli } from "../lib/handoff.mjs";
import { crossHostSkillCompatErrors } from "../lib/kit-governance-checks.mjs";
import { parseReviewerDeclined, parseReviewerMarkdown, verifyReviewerFindings } from "../lib/review-precision.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const HANDOFF_BIN = join(REPO, "plugin/scripts/handoff.mjs");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];
const DEVOPS_REFERENCE_SHAPE = ["## Decision table", "## Checklist", "## Model mistakes", "## Validators", "## Live sources"];

function h2Headings(text) {
  return String(text).match(/^## .+$/gm) ?? [];
}

test("Track 3: all 9 SKILL.md stay under 9000 chars and new on-demand craft references are linked, ordered, and cross-host pure", () => {
  for (const skill of ["advisor", "dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup", "tester"]) {
    const text = readFileSync(join(REPO, "plugin/skills", skill, "SKILL.md"), "utf8");
    assert.ok(text.length <= 9000, `${skill}/SKILL.md is ${text.length} chars (> 9000)`);
  }

  const expectedRefs = [
    "plugin/shared/typescript-craft.md",
    "plugin/skills/dev/references/performance-and-benchmarks.md",
    "plugin/skills/devops/references/web-perimeter-owasp-2025.md",
    "plugin/skills/devops/references/terraform-and-iac.md",
    "plugin/skills/pm/references/discovery-and-issue-hygiene.md",
  ];
  for (const rel of expectedRefs) {
    assert.equal(existsSync(join(REPO, rel)), true, `missing ${rel}`);
  }

  assert.match(readFileSync(join(REPO, "plugin/skills/dev/SKILL.md"), "utf8"), /typescript-craft\.md/);
  assert.match(readFileSync(join(REPO, "plugin/skills/dev/SKILL.md"), "utf8"), /performance-and-benchmarks\.md/);
  assert.match(readFileSync(join(REPO, "plugin/skills/review-pr/references/stack-checks.md"), "utf8"), /typescript-craft\.md/);
  assert.match(readFileSync(join(REPO, "plugin/skills/pm/SKILL.md"), "utf8"), /discovery-and-issue-hygiene\.md/);
  assert.match(readFileSync(join(REPO, "plugin/skills/pending/SKILL.md"), "utf8"), /handoff\.mjs/);

  const devopsIndex = readFileSync(join(REPO, "plugin/skills/devops/references/index.md"), "utf8");
  assert.match(devopsIndex, /`web-perimeter-owasp-2025\.md`/);
  assert.match(devopsIndex, /`terraform-and-iac\.md`/);
  for (const devopsRef of ["web-perimeter-owasp-2025.md", "terraform-and-iac.md"]) {
    const content = readFileSync(join(REPO, "plugin/skills/devops/references", devopsRef), "utf8");
    assert.deepEqual(h2Headings(content), DEVOPS_REFERENCE_SHAPE, `${devopsRef} heading shape drifted`);
  }

  assert.match(readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8"), /Declined to judge:/);
  assert.match(readFileSync(join(REPO, "plugin/shared/reviewer-reply.md"), "utf8"), /Declined to judge:/);
  assert.match(readFileSync(join(REPO, "plugin/shared/domain-overlays.md"), "utf8"), /ASI01/);
  assert.match(readFileSync(join(REPO, "plugin/shared/domain-overlays.md"), "utf8"), /domain-check\.mjs scan/);
  assert.match(readFileSync(join(REPO, "plugin/shared/ui-craft.md"), "utf8"), /100dvh/);
  assert.match(readFileSync(join(REPO, "plugin/shared/browser-driver.md"), "utf8"), /`fill` and `select`/);
  assert.match(readFileSync(join(REPO, "plugin/shared/reconcile-flow.md"), "utf8"), /Converse-Check/);
  assert.match(readFileSync(join(REPO, "docs/specs/roles.md"), "utf8"), /typescript-craft\.md/);

  assert.deepEqual(crossHostSkillCompatErrors(REPO), []);

  const mdWithDeclined = [
    "### 1. CONFIRMED · src/a.ts:1",
    "State: Missing check.",
    "Precondition: Any call.",
    'Evidence: `src/a.ts:1` `"bad"`',
    "",
    "Declined to judge:",
    "- Live production database indexes (run EXPLAIN ANALYZE on staging)",
    "",
    "Read: 1 file; skipped: none; not read: none",
    "Status: DONE_WITH_CONCERNS — Verified static code only.",
  ].join("\n");
  assert.equal(parseReviewerMarkdown(mdWithDeclined).length, 1);
  assert.deepEqual(parseReviewerDeclined(mdWithDeclined), ["Live production database indexes (run EXPLAIN ANALYZE on staging)"]);
  const verified = verifyReviewerFindings(REPO, mdWithDeclined);
  assert.deepEqual(verified.declinedToJudge, ["Live production database indexes (run EXPLAIN ANALYZE on staging)"]);
});

test("Track 3: handoff supports Reversals, HEAD drift containment, prose dash flags, stdout surfacing, and strict CLI checks", () => {
  const repo = tempDir("tedy-handoff-drift-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "v1\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");

  const otherRepo = tempDir("tedy-handoff-other-");
  const oGit = (...args) => execFileSync("git", ["-C", otherRepo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  oGit("init", "-q", "-b", "main");
  writeFileSync(join(otherRepo, "secret.txt"), "private\n");
  oGit("add", ".");
  oGit("commit", "-q", "-m", "other init");
  const otherHead = oGit("rev-parse", "--short=12", "HEAD");

  const outDir = join(repo, "plans/drafts");
  const file = createHandoff({
    cwd: repo,
    outDir,
    slug: "track3",
    settled: ["Use on-demand references", "- Head SHA: `deadbeef1234`"],
    triedAndFailed: ["Inline prose in SKILL.md exceeded budget"],
    reversals: ["--auto-approve was rejected by user"],
    firstSafeStep: "Run npm test",
    pointers: ["docs/adr/0080-track3-on-demand-craft-references-and-role-depth-across-nine-roles.md"],
  });
  const text = readFileSync(file, "utf8");
  assert.match(text, /## Reversals and Do-Not-Repeat/);
  assert.match(text, /--auto-approve was rejected by user/);
  assert.match(text, /- Head SHA: `[0-9a-f]{12}`/);
  assert.equal(lintHandoffText(text).ok, true);
  assert.deepEqual(extractHandoffSummary(text), {
    firstSafeStep: ["Run npm test"],
    reversals: ["--auto-approve was rejected by user"],
  });

  const d0 = checkHandoffHeadDrift(text, repo);
  assert.equal(d0.status, "current");
  assert.equal(d0.drifted, false);

  const untrustedProbe = [
    "## Live Git and PR State",
    `- Repo root: \`${otherRepo}\``,
    "- Head SHA: `000000000000`",
  ].join("\n");
  const probed = checkHandoffHeadDrift(untrustedProbe, repo);
  assert.notEqual(probed.currentHead, otherHead, "handoff check must not probe arbitrary outside git repos");

  const legacyText = "## Live Git and PR State\n- Active branch: `main` (abcdef1 init)\n";
  assert.equal(checkHandoffHeadDrift(legacyText, repo).recordedHead, "abcdef1");

  const nonGitDir = tempDir("tedy-handoff-nongit-");
  assert.equal(checkHandoffHeadDrift(legacyText, nonGitDir).status, "unknown");

  writeFileSync(join(repo, "a.txt"), "v2\n");
  git("commit", "-q", "-am", "advance head");

  const d1 = checkHandoffHeadDrift(text, repo);
  assert.equal(d1.status, "drifted");
  assert.equal(d1.drifted, true);
  assert.notEqual(d1.recordedHead, d1.currentHead);

  const checkJson = spawnSync(process.execPath, [HANDOFF_BIN, "check", file, "--json"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: join(otherRepo, ".git") },
  });
  assert.equal(checkJson.status, 0, checkJson.stderr);
  const parsedOut = JSON.parse(checkJson.stdout);
  assert.equal(parsedOut.headDrift.drifted, true);
  assert.notEqual(parsedOut.headDrift.currentHead, otherHead);
  assert.deepEqual(parsedOut.reversals, ["--auto-approve was rejected by user"]);
  assert.deepEqual(parsedOut.firstSafeStep, ["Run npm test"]);

  const checkTxt = spawnSync(process.execPath, [HANDOFF_BIN, "check", file], { cwd: repo, encoding: "utf8" });
  assert.equal(checkTxt.status, 0);
  assert.match(checkTxt.stdout, /warning: HEAD drifted/);
  assert.match(checkTxt.stdout, /first safe step: Run npm test/);
  assert.match(checkTxt.stdout, /reversals: --auto-approve was rejected by user/);

  const createDashProse = spawnSync(
    process.execPath,
    [HANDOFF_BIN, "create", "--slug", "prose-dash", "--next", "Verify flow", "--reversal", "--auto-approve was rejected"],
    { cwd: repo, encoding: "utf8" },
  );
  assert.equal(createDashProse.status, 0, createDashProse.stderr);

  assert.equal(runHandoffCli(["create", "--slug", "--next", "step"], { cwd: repo }), 2);
  assert.equal(runHandoffCli(["check", repo], { cwd: repo }), 2);
  assert.equal(runHandoffCli(["check", file, "--bogus"], { cwd: repo }), 2);
  assert.equal(runHandoffCli(["list", "--bogus"], { cwd: repo }), 2);
});

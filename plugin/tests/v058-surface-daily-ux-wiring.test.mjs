import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evaluate as evaluateGitGate } from "../gates/git-gate.mjs";
import { evaluate as evaluateProfileGuard } from "../gates/profile-guard-gate.mjs";
import { reviewRunVerdict } from "../gates/review-run-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { testerShellVerdict } from "../gates/tester-gate.mjs";
import { buildAntigravityPlugin } from "../lib/antigravity-build.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "../lib/safe-git-env.mjs";
import { runStudioRiskMap } from "../lib/studio.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const PLUGIN_ROOT = join(REPO, "plugin");
const SCRIPTS = join(PLUGIN_ROOT, "scripts");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

test("v0.58.0: all 9 daily SKILL.md stay under 9,000 chars and zero underground CLIs are added", () => {
  const manifest = JSON.parse(read("kit.manifest.json"));
  assert.equal(manifest.clis.length, 47);
  for (const skill of manifest.skills) {
    const text = read(`plugin/skills/${skill.id}/SKILL.md`);
    assert.ok(text.length <= 9000, `${skill.id}/SKILL.md is ${text.length} chars (> 9000)`);
  }
});

test("v0.58.0 Capability 1: universal domain-check, PR readiness flags, and visual studio risk-map are wired across dev, review-pr, and reviewer", () => {
  const scripted = read("plugin/shared/scripted-checks.md");
  const stackChecks = read("plugin/skills/review-pr/references/stack-checks.md");
  const reviewer = read("plugin/agents/reviewer.md");
  const devSkill = read("plugin/skills/dev/SKILL.md");
  const reviewSkill = read("plugin/skills/review-pr/SKILL.md");
  const decisionPoints = read("plugin/shared/decision-points.md");

  assert.match(scripted, /^4\. In the worktree \(or reviewed repo\), `node <plugin>\/scripts\/domain-check\.mjs scan --base origin\/<integration branch> --head HEAD`/m);
  assert.doesNotMatch(scripted, /When the map sets `domain_profile` other than `web2` or `topology: "multi-team"`, `node <plugin>\/scripts\/domain-check\.mjs/);
  assert.match(stackChecks, /From the reviewed repo, run `node <plugin>\/scripts\/domain-check\.mjs scan --base origin\/<baseRefName> --head refs\/pr\/<n>` on every PR/);
  assert.match(reviewer, /For lenses `bugs` and `standards`, then read `<plugin>\/skills\/review-pr\/references\/stack-checks\.md` and run `node <plugin>\/scripts\/domain-check\.mjs scan --base <base> --head <head>`/);
  assert.match(reviewer, /prd-section\.mjs find\|index\|shard/);

  assert.match(reviewSkill, /gh pr view <n> --json [^\n]*mergeStateStatus,isCrossRepository/);
  assert.match(reviewSkill, /studio\.mjs risk-map/);
  assert.match(devSkill, /studio\.mjs risk-map/);
  assert.ok(devSkill.length <= 8100, `dev/SKILL.md ${devSkill.length} > 8100`);
  assert.ok(reviewSkill.length <= 8100, `review-pr/SKILL.md ${reviewSkill.length} > 8100`);

  assert.match(decisionPoints, /studio\.mjs risk-map --repo <worktree\|reviewed-repo> --base <base> --head <head> --out <path>/);
  assert.match(decisionPoints, /before removing the worktree/);
  assert.match(decisionPoints, /outside the worktree/);
  assert.match(decisionPoints, /html_preview` \+ `html_render/);
});

test("v0.58.0 Capability 2: the layout check is wired to the session the tester has open, signed in or not", () => {
  const appRun = read("plugin/shared/app-run.md");
  const uiCraft = read("plugin/shared/ui-craft.md");
  const testRunner = read("plugin/agents/test-runner.md");
  const testerSkill = read("plugin/skills/tester/SKILL.md");

  assert.match(appRun, /Measure each changed web or Telegram Mini App screen as `<plugin>\/agents\/test-runner\.md`, step 3, says, signed in or not/);
  assert.match(appRun, /ui-layout-check\.mjs <url-or-html-file> --width 1280 --height 800 --json/);
  assert.match(appRun, /--width 390 --height 844 --tma --json/);
  assert.match(uiCraft, /--width 390 --height 844 --tma --json/);
  assert.match(uiCraft, /44x44/);
  assert.match(uiCraft, /focus-outline-suppressed/);
  assert.match(testRunner, /agent-browser --session <your session> set viewport 390 844/);
  assert.match(testRunner, /ui-layout-check\.mjs --session <your session> --within '<css>' --tma --json/);
  assert.match(testRunner, /A `clipped-text`, `outside-box`, `horizontal-overflow` or `nothing-rendered` you can see there is a `fail`/);
  assert.match(testRunner, /the rest goes under `Noticed:` as `<screen>: <kind> <count>`/);
  assert.match(uiCraft, /--session <session>/);
  assert.match(testerSkill, /the `Noticed:` line/);
  assert.match(testerSkill, /under `Noticed:`/);
});

test("v0.58.0 Capability 3: ADR 0061 single-owner continuity and >50 KB prd-section shard are delegated across all daily skills", () => {
  const sourceAccess = read("plugin/shared/source-access.md");
  const decisionPoints = read("plugin/shared/decision-points.md");
  const devSkill = read("plugin/skills/dev/SKILL.md");
  const reviewSkill = read("plugin/skills/review-pr/SKILL.md");
  const testerSkill = read("plugin/skills/tester/SKILL.md");
  const reconcileSkill = read("plugin/skills/reconcile/SKILL.md");

  assert.match(sourceAccess, /prd-section\.mjs shard <file>/);
  assert.match(reconcileSkill, /prd-section\.mjs shard/);
  assert.match(decisionPoints, /tedy\.mjs session search/);
  assert.match(decisionPoints, /handoff\.mjs list/);
  assert.match(decisionPoints, /handoff\.mjs check <file>/);
  assert.match(decisionPoints, /handoff\.mjs create --slug/);

  for (const [name, text] of [
    ["dev", devSkill],
    ["review-pr", reviewSkill],
    ["tester", testerSkill],
    ["reconcile", reconcileSkill],
  ]) {
    assert.match(text, /decision-points\.md/, `${name} missing decision-points delegation`);
    assert.match(text, /session search/, `${name} missing session search trigger`);
    assert.match(text, /handoff\.mjs/, `${name} missing handoff trigger`);
  }
});

test("v0.58.0 Gate parity and live risk-map execution: wired commands pass live gates and generate HTML cleanly outside worktree", async () => {
  const dir = tempDir("tedy-v058-gates-");
  try {
    const projectDir = join(dir, "project");
    const reviewWt = join(projectDir, ".worktrees", "pr-42");
    const profileDir = join(dir, "profile");
    const releaseDir = join(dir, "release");
    const stateDir = join(dir, "state");
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(releaseDir, { recursive: true });
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(projectDir, "spec.md"), "# Spec\n");
    writeFileSync(join(projectDir, "app.js"), "export const a = 1;\n");
    const git = (cwd, ...args) => execFileSync("git", [...SAFE_GIT_FLAGS, "-C", cwd, ...args], { env: scrubGitEnv(process.env), stdio: "ignore" });
    git(projectDir, "init", "-q");
    git(projectDir, "config", "user.email", "test@example.com");
    git(projectDir, "config", "user.name", "Test");
    git(projectDir, "add", "spec.md", "app.js");
    git(projectDir, "commit", "-q", "-m", "init");
    git(projectDir, "branch", "-M", "main");
    writeFileSync(join(projectDir, "app.js"), "export const a = 2;\n");
    git(projectDir, "add", "app.js");
    git(projectDir, "commit", "-q", "-m", "change");
    git(projectDir, "update-ref", "refs/pr/42", "HEAD");
    git(projectDir, "worktree", "add", "-q", "--detach", reviewWt, "refs/pr/42");

    const riskOut = join(projectDir, "plans/reports/pr42-risk-map.html");
    const riskExit = runStudioRiskMap(["--repo", reviewWt, "--base", "HEAD~1", "--head", "refs/pr/42", "--out", riskOut], { cwd: dir });
    assert.equal(riskExit, 0);
    assert.ok(existsSync(riskOut), "risk-map HTML must be written to --out outside worktree");
    assert.equal(execFileSync("git", [...SAFE_GIT_FLAGS, "-C", reviewWt, "status", "--porcelain"], { encoding: "utf8", env: scrubGitEnv(process.env) }).trim(), "");

    const rDomain = reviewerVerdict(`node ${join(SCRIPTS, "domain-check.mjs")} scan --base origin/main --head HEAD`, projectDir);
    assert.equal(rDomain.decision, "allow", `reviewer-gate denied domain-check scan: ${rDomain.reason}`);

    const rShard = reviewerVerdict(`node ${join(SCRIPTS, "prd-section.mjs")} shard ${join(projectDir, "spec.md")}`, projectDir);
    assert.equal(rShard.decision, "allow", `reviewer-gate denied prd-section shard: ${rShard.reason}`);

    const tUi = await testerShellVerdict(`node ${join(SCRIPTS, "ui-layout-check.mjs")} http://127.0.0.1:3000 --width 390 --height 844 --tma --json`);
    assert.equal(tUi.decision, "allow", `tester-gate denied ui-layout-check --tma: ${tUi.reason}`);

    const rrBlocked = reviewRunVerdict(
      { tool_name: "Bash", cwd: reviewWt, tool_input: { command: "npm test" } },
      { dir: join(stateDir, "review-runs") },
    );
    assert.ok(rrBlocked && rrBlocked.reason, "negative control: unapproved npm test in review worktree must be refused");

    const rrRisk = reviewRunVerdict(
      {
        tool_name: "Bash",
        cwd: reviewWt,
        tool_input: { command: `node ${join(SCRIPTS, "studio.mjs")} risk-map --repo ${reviewWt} --base origin/main --head refs/pr/42 --out ${riskOut}` },
      },
      { dir: join(stateDir, "review-runs") },
    );
    assert.equal(rrRisk, null, `review-run-gate denied studio risk-map before run approval: ${rrRisk?.reason}`);

    const rrDomain = reviewRunVerdict(
      {
        tool_name: "Bash",
        cwd: reviewWt,
        tool_input: { command: `node ${join(SCRIPTS, "domain-check.mjs")} scan --base origin/main --head refs/pr/42` },
      },
      { dir: join(stateDir, "review-runs") },
    );
    assert.equal(rrDomain, null, `review-run-gate denied domain-check scan before run approval: ${rrDomain?.reason}`);

    const pgOpts = { profile: profileDir, release: releaseDir, state: stateDir, settings: join(dir, "settings.json"), gemini: join(dir, "gemini"), t3Providers: join(dir, "t3") };
    const pgNeg = evaluateProfileGuard(
      { tool_name: "Bash", cwd: projectDir, tool_input: { command: `node ${join(SCRIPTS, "studio.mjs")} risk-map --out ${join(profileDir, "config.json")}` } },
      pgOpts,
    );
    assert.ok(typeof pgNeg === "string" && pgNeg.length > 0, "negative control: studio risk-map writing to guarded profile must be asked");

    const safeCommands = [
      `node ${join(SCRIPTS, "tedy.mjs")} session search "risk map"`,
      `node ${join(SCRIPTS, "handoff.mjs")} list`,
      `node ${join(SCRIPTS, "handoff.mjs")} check ${join(projectDir, "plans/drafts/handoff-1.md")}`,
      `node ${join(SCRIPTS, "handoff.mjs")} create --slug pr-42 --next "post draft"`,
      `node ${join(SCRIPTS, "studio.mjs")} risk-map --repo ${reviewWt} --base origin/main --head HEAD --out ${riskOut}`,
      `node ${join(SCRIPTS, "domain-check.mjs")} scan --base origin/main --head HEAD`,
      `node ${join(SCRIPTS, "prd-section.mjs")} shard ${join(projectDir, "spec.md")}`,
      `node ${join(SCRIPTS, "ui-layout-check.mjs")} http://127.0.0.1:3000 --width 390 --height 844 --tma --json`,
    ];
    for (const cmd of safeCommands) {
      const pgVerdict = evaluateProfileGuard({ tool_name: "Bash", cwd: projectDir, tool_input: { command: cmd } }, pgOpts);
      assert.equal(pgVerdict, null, `profile-guard denied safe wired command "${cmd}": ${pgVerdict}`);
      const ggVerdict = evaluateGitGate(cmd, projectDir, { projectsDir: join(profileDir, "projects") });
      assert.equal(ggVerdict.allow, true, `git-gate denied safe wired command "${cmd}": ${ggVerdict.reason}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v0.58.0 Cross-host compilation: Antigravity compiled daily skills preserve wired commands without Claude-root leaks", () => {
  const outDir = tempDir("tedy-v058-agy-");
  try {
    const pluginDest = join(outDir, "tedy");
    const built = buildAntigravityPlugin(pluginDest, { sourceDir: PLUGIN_ROOT });
    assert.ok(built && built.fileCount > 0);
    for (const [skillId, needles] of [
      ["tedy-dev", ["studio.mjs risk-map", "session search", "handoff.mjs"]],
      ["tedy-review-pr", ["studio.mjs risk-map", "mergeStateStatus,isCrossRepository", "session search", "handoff.mjs"]],
      ["tedy-tester", ["the `Noticed:` line", "session search", "handoff.mjs"]],
      ["tedy-reconcile", ["prd-section.mjs shard", "session search", "handoff.mjs"]],
    ]) {
      const file = join(pluginDest, "skills", skillId, "SKILL.md");
      assert.ok(existsSync(file), `missing compiled ${skillId}`);
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(text, /\$\{CLAUDE_PLUGIN_ROOT\}/, `${skillId} leaked CLAUDE_PLUGIN_ROOT`);
      for (const needle of needles) {
        assert.ok(text.includes(needle), `${skillId} missing compiled wiring "${needle}"`);
      }
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

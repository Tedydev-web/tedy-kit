import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildAntigravityPlugin } from "../lib/antigravity-build.mjs";
import { isProfileGuardReadTedyArgs, isReadOnlyTedyArgs } from "../lib/cli-registry.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { checkKit } from "../lib/kit-ctl.mjs";
import { formatPriorRulingApplied } from "../lib/review-calibration.mjs";
import { buildLiveHelpSnapshot } from "../lib/tedy-cli.mjs";
import { evaluateSkillRoutingLexical } from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const PLUGIN_ROOT = join(REPO, "plugin");
const read = (rel) => readFileSync(join(REPO, rel), "utf8");

test("v0.60.0 Layer 1 Infra: tight-skill 8,100-char manifest caps and 31+ bilingual routing non-collision pass mechanically", () => {
  const manifest = JSON.parse(read("kit.manifest.json"));
  assert.equal(manifest.clis.length, 47);
  assert.equal(manifest.skills.length, 9);
  for (const id of ["dev", "review-pr", "pm"]) {
    const entry = manifest.skills.find((s) => s.id === id);
    assert.equal(entry?.capChars, 8100, `expected capChars=8100 for ${id}`);
    assert.ok(read(entry.path).length <= 8100, `${entry.path} exceeded 8,100 chars`);
  }

  const routing = evaluateSkillRoutingLexical(REPO);
  assert.ok(routing.casesChecked >= 31, `expected >= 31 routing cases, got ${routing.casesChecked}`);
  assert.deepEqual(routing.failures, []);
  assert.deepEqual(checkKit(REPO), []);
});

test("v0.60.0 Layer 2 BE: review-calibration surfaces Prior ruling applied on direct diff matches and skips unverified pinned items", () => {
  assert.equal(
    formatPriorRulingApplied({ title: "Amounts use BigInt", sourceDate: "2026-10-14", lastMatched: "2026-10-20" }),
    "Prior ruling applied: Amounts use BigInt (2026-10-14)",
  );
  assert.equal(
    formatPriorRulingApplied({ title: "Legacy check", sourceDate: null, lastMatched: null }),
    "Prior ruling applied: Legacy check (undated)",
  );

  const profile = tempDir("tedy-v060-cal-prof-");
  const repo = tempDir("tedy-v060-cal-repo-");
  try {
    mkdirSync(join(profile, "projects", "p"), { recursive: true });
    writeFileSync(join(profile, "projects", "p.json"), JSON.stringify({ name: "p", paths: [repo] }));
    writeFileSync(
      join(profile, "projects", "p", "review-calibration.md"),
      [
        "# Calibration",
        "",
        "### Empty name is not a finding",
        "- Kind: dismissal",
        "- Trigger: `src/wallet/**`",
        '- Decision: "Drop empty-name comment"',
        "- Source: review cut, 2026-10-29",
        "",
        "### Pinned copy rule",
        "- Kind: decision",
        "- Trigger: `src/wallet/**`; `prd:UC_AB_01 BR2`",
        '- Decision: "Follow PRD"',
        "- Source: AskUserQuestion, 2026-11-05",
        "- Pin: `prd:UC_AB_01 BR2` 0123456789ab",
        "",
        "### Stack lesson on amounts",
        "- Trigger: `src/wallet/**`",
        "- Check: use BigInt for amounts.",
        "- Source: PR #912, 2026-10-14",
        "",
      ].join("\n"),
    );
    const diffFile = join(repo, "d.diff");
    writeFileSync(diffFile, "diff --git a/src/wallet/a.ts b/src/wallet/a.ts\n+++ b/src/wallet/a.ts\n+const x = 1;\n");
    const out = execFileSync(process.execPath, [join(REPO, "plugin/scripts/review-calibration.mjs"), "match", "--diff", diffFile], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, TEDY_PROFILE_DIR: profile },
    });
    assert.match(out, /^Prior ruling applied: Empty name is not a finding \(2026-10-29\)$/m);
    assert.doesNotMatch(out, /^Prior ruling applied: Pinned copy rule/m);
    assert.doesNotMatch(out, /^Prior ruling applied: Stack lesson on amounts/m);
    assert.match(out, /^pinned: 1 fired item carries a PRD or Figma pin/m);
  } finally {
    rmSync(profile, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("v0.60.0 Layer 2 BE: tedy help --live --json returns read-only profile, map, and skills state and stays pure-read across gates", () => {
  assert.equal(isReadOnlyTedyArgs(["help", "--live", "--json"]), true);
  assert.equal(isProfileGuardReadTedyArgs(["help", "--live", "--json"]), true);

  const profile = tempDir("tedy-v060-help-prof-");
  const repo = tempDir("tedy-v060-help-repo-");
  try {
    mkdirSync(join(profile, "projects"), { recursive: true });
    writeFileSync(
      join(profile, "config.json"),
      JSON.stringify({ gates: { noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true, approvals: "standard" }, language: { chat: "vi" } }),
    );
    writeFileSync(
      join(profile, "projects", "demo.json"),
      JSON.stringify({ name: "demo", paths: [repo], tracker: { type: "github" }, domain_profile: "fintech-ledger", topology: "solo" }),
    );
    const env = { ...process.env, TEDY_PROFILE_DIR: profile };
    const snap = buildLiveHelpSnapshot({ cwd: repo, env });
    assert.equal(snap.profile.initialized, true);
    assert.equal(snap.profile.chatLanguage, "vi");
    assert.equal(snap.profile.approvalMode, "standard");
    assert.equal(snap.projectMap.found, true);
    assert.equal(snap.projectMap.name, "demo");
    assert.equal(snap.projectMap.domainProfile, "fintech-ledger");
    assert.equal(snap.skills.length, 9);

    const cliJson = execFileSync(process.execPath, [join(REPO, "plugin/scripts/tedy.mjs"), "help", "--live", "--json"], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    const parsed = JSON.parse(cliJson);
    assert.equal(parsed.projectMap.name, "demo");
    assert.equal(parsed.profile.chatLanguage, "vi");

    const cliText = execFileSync(process.execPath, [join(REPO, "plugin/scripts/tedy.mjs"), "help", "--live"], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    assert.match(cliText, /read-only live help snapshot/);
    assert.match(cliText, /Project map: demo/);
    assert.match(cliText, /\/tedy:setup/);

    const helpJson = JSON.parse(
      execFileSync(process.execPath, [join(REPO, "plugin/scripts/tedy.mjs"), "help", "--json"], {
        cwd: repo,
        encoding: "utf8",
        env,
      }),
    );
    assert.equal(helpJson.ok, true);
    assert.match(helpJson.usage, /usage: tedy <command>/);

    const helpPrecedence = execFileSync(process.execPath, [join(REPO, "plugin/scripts/tedy.mjs"), "help", "--live", "--help"], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    assert.match(helpPrecedence, /^usage: tedy help \[--live\] \[--json\]/m);

    const failClosedProf = tempDir("tedy-v060-failclosed-");
    try {
      mkdirSync(join(failClosedProf, "projects"), { recursive: true });
      writeFileSync(join(failClosedProf, "rules.md"), "# rules\n");
      writeFileSync(join(failClosedProf, "projects", "broken.json"), "{ invalid json");
      const fcSnap = buildLiveHelpSnapshot({ cwd: repo, env: { ...process.env, TEDY_PROFILE_DIR: failClosedProf } });
      assert.equal(fcSnap.profile.failClosed, true);
      assert.equal(fcSnap.profile.approvalMode, ALL_GATES_ON.approvals);
      assert.equal(fcSnap.profile.gates.noComments, ALL_GATES_ON.noComments);
      assert.equal(fcSnap.profile.gates.draftPrOnly, ALL_GATES_ON.draftPrOnly);
      assert.equal(fcSnap.profile.gates.ghWrites, ALL_GATES_ON.ghWrites);
      assert.equal(fcSnap.profile.gates.publishQuote, ALL_GATES_ON.publishQuote);
      assert.equal(fcSnap.projectMap.found, false);
      assert.ok(fcSnap.projectMap.error);
    } finally {
      rmSync(failClosedProf, { recursive: true, force: true });
    }

    let badStatus = 0;
    try {
      execFileSync(process.execPath, [join(REPO, "plugin/scripts/tedy.mjs"), "help", "--unknown-flag"], {
        cwd: repo,
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      badStatus = err.status;
    }
    assert.equal(badStatus, 2);
  } finally {
    rmSync(profile, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("v0.60.0 Layer 3 FE & Cross-Host: discovery playbook, D<N> briefs, /aside & /wait-what, dev focus, 7 Track 3 assets, setup help, and Antigravity parity", () => {
  const discovery = read("plugin/skills/advisor/references/discovery-and-elicitation.md");
  for (const needle of [
    "Explore Stance",
    "Open before options",
    "Want vs Should Want",
    "HYPOTHESIS + CONFIDENCE %",
    "Q + GUESS",
    "6-Line Statement of Intent",
    "Play It Back",
    "Builder Check",
    "Out of scope",
    "1-page throwaway proposal",
    "3-Tier OKR",
    "Design It Twice",
    "4 Scope Postures",
    "18.",
    "Ten-Category Ambiguity Scan",
    "to-questionnaire",
    "Six EARS Requirement Patterns",
    "Ubiquitous",
    "Event-driven",
    "State-driven",
    "Unwanted",
    "Optional",
    "Complex",
  ]) {
    assert.ok(discovery.includes(needle), `discovery-and-elicitation.md missing "${needle}"`);
  }

  const decisions = read("plugin/shared/decision-points.md");
  for (const needle of [
    "Decision Brief Cards (`D<N>`)",
    "Why it matters / Stakes if wrong",
    "Effort (`human / AI`)",
    "Verb-led options",
    "old -> new",
    "/aside",
    "/wait-what",
    "7 plain-language lines",
  ]) {
    assert.ok(decisions.includes(needle), `decision-points.md missing "${needle}"`);
  }

  const preBuild = read("plugin/skills/dev/references/pre-build-and-focus.md");
  for (const needle of [
    "Four-Field Session-Start Intent Playback",
    "## Review Focus",
    "Error & Rescue Map",
    "Design It Twice",
    "Expand–Contract & Idempotency Key",
    "root-cause-debug.md",
  ]) {
    assert.ok(preBuild.includes(needle), `pre-build-and-focus.md missing "${needle}"`);
  }

  assert.match(read("plugin/skills/dev/SKILL.md"), /references\/pre-build-and-focus\.md/);
  assert.match(read("plugin/skills/advisor/SKILL.md"), /discovery-and-elicitation\.md/);
  assert.match(read("plugin/skills/setup/SKILL.md"), /help \[question\]/);
  assert.match(read("plugin/skills/setup/SKILL.md"), /tedy\.mjs help --live --json/);
  assert.match(read("plugin/shared/domain-overlays.md"), /## 0\. Baseline for All Profiles \(including `web2`\)/);
  assert.match(read("plugin/agents/reviewer.md"), /## 0` baseline for `web2`/);
  assert.match(read("plugin/agents/reviewer.md"), /Prior ruling applied: <title> \(<date>\)/);
  assert.match(read("plugin/skills/review-pr/references/stack-checks.md"), /Prior ruling applied: <title> \(<date>\)/);
  assert.match(read("plugin/shared/scripted-checks.md"), /## 0` baseline Expand–Contract & Idempotency Key apply to `web2`/);
  assert.match(read("plugin/shared/standing-decisions.md"), /Prior ruling applied: <title> \(<date>\)/);
  assert.match(read("plugin/shared/reconcile-flow.md"), /to-questionnaire/);
  assert.match(read("docs/specs/research-governance.md"), /31-case bilingual/);

  const outDir = tempDir("tedy-v060-agy-");
  try {
    const dest = join(outDir, "tedy");
    const built = buildAntigravityPlugin(dest, { sourceDir: PLUGIN_ROOT });
    assert.ok(built.fileCount > 0);
    for (const rel of [
      "skills/tedy-advisor/references/discovery-and-elicitation.md",
      "skills/tedy-dev/references/pre-build-and-focus.md",
      "skills/tedy-setup/SKILL.md",
      "shared/decision-points.md",
    ]) {
      const compiled = readFileSync(join(dest, rel), "utf8");
      assert.doesNotMatch(compiled, /\bAskUserQuestion\b/, `${rel} leaked AskUserQuestion`);
      assert.doesNotMatch(compiled, /\$\{CLAUDE_PLUGIN_ROOT\}/, `${rel} leaked CLAUDE_PLUGIN_ROOT`);
    }
    const agyHelpOut = execFileSync(process.execPath, [join(dest, "scripts", "tedy.mjs"), "help", "--live"], {
      cwd: outDir,
      encoding: "utf8",
      env: { ...process.env, TEDY_PROFILE_DIR: join(outDir, "empty-profile") },
    });
    assert.match(agyHelpOut, /\(run \/tedy-setup\)/);
    assert.doesNotMatch(agyHelpOut, /\(run \/tedy:setup\)/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

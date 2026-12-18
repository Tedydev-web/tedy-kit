import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gitVerdict, reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { testerShellVerdict } from "../gates/tester-gate.mjs";
import * as dualSmoke from "../lib/dual-host-smoke.mjs";
import * as mutMod from "../lib/kit-audit-mutations.mjs";
import { runKitAudit } from "../lib/kit-audit.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("ADR 0109: gate coverage radar reaches 12/12 directly from SOURCE_MUTANTS and catches newly added uncovered gates", () => {
  assert.equal(typeof mutMod.deriveCoveredGates, "function");
  const radar = mutMod.runGateCoverageRadar(REPO);
  const gatesOnDisk = readdirSync(join(REPO, "plugin", "gates")).filter((f) => f.endsWith(".mjs")).sort();
  assert.equal(radar.total, gatesOnDisk.length);
  assert.equal(radar.covered.length, gatesOnDisk.length);
  assert.deepEqual(radar.covered, gatesOnDisk);
  assert.deepEqual(radar.uncovered, []);

  const derived = mutMod.deriveCoveredGates(mutMod.SOURCE_MUTANTS);
  for (const gate of gatesOnDisk) {
    assert.equal(derived.has(gate), true, `missing direct SOURCE_MUTANTS entry for ${gate}`);
  }

  const mutantFiles = new Set(mutMod.SOURCE_MUTANTS.map((m) => m.file));
  assert.equal(mutantFiles.has("plugin/lib/gate-dispatch.mjs"), true);
  assert.equal(mutantFiles.has("plugin/lib/shell-unreadable.mjs"), true);
  assert.equal(mutMod.SOURCE_MUTANTS.some((m) => m.id === "profile-guard-claude-md"), true);
  assert.equal(mutMod.SOURCE_MUTANTS.some((m) => m.id === "gate-dispatch-preskill-deny"), true);
  assert.equal(mutMod.SOURCE_MUTANTS.some((m) => m.id === "shell-unreadable-decoded-file-exec"), true);
  assert.equal(mutMod.SOURCE_MUTANTS.some((m) => m.id === "shell-unreadable-process-kill"), true);

  const syntheticRepo = tempDir("tedy-radar-uncovered-");
  try {
    mkdirSync(join(syntheticRepo, "plugin", "gates"), { recursive: true });
    writeFileSync(join(syntheticRepo, "plugin", "gates", "git-gate.mjs"), "");
    writeFileSync(join(syntheticRepo, "plugin", "gates", "phantom-new-gate.mjs"), "");
    const synthRadar = mutMod.runGateCoverageRadar(syntheticRepo);
    assert.deepEqual(synthRadar.covered, ["git-gate.mjs"]);
    assert.deepEqual(synthRadar.uncovered, ["phantom-new-gate.mjs"]);
  } finally {
    rmSync(syntheticRepo, { recursive: true, force: true });
  }
});

test("ADR 0109: every real source mutant across all 12 gates and ADR 0108 closures is killed cleanly", () => {
  const result = mutMod.runSourceMutationAudit(REPO);
  assert.equal(result.baselinePassed, true, result.baselineDetail);
  assert.equal(result.ok, true, JSON.stringify(result.results.filter((r) => r.verdict !== "killed")));
  assert.ok(result.total >= 40, `expected >= 40 real mutants, got ${result.total}`);
  assert.equal(result.killed, result.total);
  assert.equal(result.survived, 0);
  assert.equal(result.infraErrors, 0);
  assert.equal(result.notApplied, 0);
});

test("ADR 0109: reviewer-gate and tester-gate allow read-only git remote inspection while denying every mutating or network remote subcommand", async () => {
  const allowed = [
    "git remote",
    "git remote -v",
    "git remote --verbose",
    "git -C . remote -v",
    "git remote get-url origin",
    "git remote get-url --push origin",
    "git remote get-url --all origin",
    "git remote get-url --push --all upstream_1.2",
  ];
  for (const cmd of allowed) {
    assert.equal(reviewerVerdict(cmd, REPO).decision, "allow", `reviewer should allow: ${cmd}`);
    assert.equal((await testerShellVerdict(cmd)).decision, "allow", `tester should allow: ${cmd}`);
  }

  const denied = [
    "git remote add evil https://evil.example/repo.git",
    "git remote set-url origin https://evil.example/repo.git",
    "git remote set-url --push origin https://evil.example/repo.git",
    "git remote rename origin old",
    "git remote remove origin",
    "git remote rm origin",
    "git remote prune origin",
    "git remote update",
    "git remote set-head origin -a",
    "git remote set-branches origin main",
    "git remote show origin",
    "git remote get-url",
    "git remote get-url origin extra",
    "git remote get-url --unknown origin",
    "git remote get-url -- -origin",
    "git remote -v add evil https://evil.example/repo.git",
  ];
  for (const cmd of denied) {
    assert.equal(reviewerVerdict(cmd, REPO).decision, "deny", `reviewer should deny: ${cmd}`);
    assert.equal((await testerShellVerdict(cmd)).decision, "deny", `tester should deny: ${cmd}`);
  }
  assert.equal(gitVerdict("git remote -v", ["remote", "-v"]).decision, "allow");
  assert.equal(gitVerdict("git remote set-url origin https://x", ["remote", "set-url", "origin", "https://x"]).decision, "deny");
});

test("ADR 0109: ADR 0093 overdue dated kill criterion is settled on 2026-12-18 and kit-audit enforces 0 uncovered gates", () => {
  const kills = evaluateKillCriteria(REPO, { today: "2026-12-18" });
  const dated93 = kills.datedReviews.find((d) => d.adr === "0093");
  assert.ok(dated93);
  assert.equal(dated93.reviewDate, "2026-12-17");
  assert.equal(dated93.reviewedOn, "2026-12-18");
  assert.equal(dated93.due, false);
  assert.match(String(dated93.outcome ?? ""), /0109/);

  const audit = runKitAudit(REPO, { seed: 20261205, runs: 20, today: "2026-12-18" });
  assert.equal(audit.ok, true, JSON.stringify(audit.failures));
  assert.equal(audit.coverageRadar.uncovered.length, 0);
  assert.equal(audit.killCriteria.datedReviews.filter((r) => r.due).length, 0);

  const syntheticAuditRepo = tempDir("tedy-audit-uncovered-");
  try {
    cpSync(join(REPO, "plugin"), join(syntheticAuditRepo, "plugin"), { recursive: true, filter: (src) => !src.includes("/tests") && !src.includes("/evals") });
    cpSync(join(REPO, "kit.manifest.json"), join(syntheticAuditRepo, "kit.manifest.json"));
    writeFileSync(join(syntheticAuditRepo, "plugin", "gates", "phantom-new-gate.mjs"), "export function evaluate() { return null; }\n");
    const failAudit = runKitAudit(syntheticAuditRepo, { seed: 20261205, runs: 5, today: "2026-12-18" });
    assert.equal(failAudit.ok, false);
    assert.deepEqual(failAudit.coverageRadar.uncovered, ["phantom-new-gate.mjs"]);
    assert.equal(
      failAudit.failures.some((f) => /coverageRadar uncovered gates.*phantom-new-gate\.mjs/.test(f)),
      true,
      JSON.stringify(failAudit.failures),
    );
  } finally {
    rmSync(syntheticAuditRepo, { recursive: true, force: true });
  }
});

test("ADR 0109: dual-host-smoke exports and wires PreSkillShellCommand live loopback verification helper", () => {
  assert.equal(typeof dualSmoke.preskillSmokePassed, "function");
  assert.equal(
    dualSmoke.preskillSmokePassed([
      { hook: "git-gate", decision: "ask" },
      { hook: "gate-dispatch", decision: "deny-skill-shell" },
    ]),
    true,
  );
  assert.equal(dualSmoke.preskillSmokePassed([{ hook: "git-gate", decision: "ask" }]), false);
  assert.equal(dualSmoke.preskillSmokePassed([{ hook: "gate-dispatch", decision: "deny-skill-shell" }]), false);
  assert.equal(dualSmoke.preskillSmokePassed([]), false);
  assert.equal(dualSmoke.preskillSmokePassed(null), false);
  for (const badDecision of ["granted-one-way", "held-one-way", "deny-on-error", "allow"]) {
    assert.equal(
      dualSmoke.preskillSmokePassed([
        { hook: "git-gate", decision: "ask" },
        { hook: "gate-dispatch", decision: "deny-skill-shell" },
        { hook: "gate-dispatch", decision: badDecision },
      ]),
      false,
      `should reject mixed gate-dispatch decision: ${badDecision}`,
    );
  }

  const smokeSource = readFileSync(join(REPO, "plugin", "lib", "dual-host-smoke.mjs"), "utf8");
  assert.match(smokeSource, /live-claude-preskill-shell-command/);
  assert.match(smokeSource, /git push origin HEAD:main/);
});

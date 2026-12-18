import "./test-isolation.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLI_CAPABILITIES } from "../lib/cli-registry.mjs";
import { runArchiveExportSmoke, runCodexDistributionAcceptance } from "../lib/distribution-acceptance.mjs";
import { OFFLINE_TRANSITIVE_ROOTS, offlineCapabilityInvariantErrors } from "../lib/kit-invariants-registry.mjs";
import { SECRET_SHAPE, redact } from "../lib/secret-redact.mjs";
import { checkFrozenRedTests, clearFrozenRedTests, freezeFilePath, freezeRedTests, weakenedTests } from "../lib/weakened-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const WEAKENED_SCRIPT = fileURLToPath(new URL("../scripts/weakened-tests.mjs", import.meta.url));

function makeGitRepo() {
  const repo = tempDir("tedy-v078-freeze-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(repo, "app.mjs"), "export const add = (a, b) => a + b;\n");
  git("add", ".");
  git("commit", "-m", "init");
  git("checkout", "-b", "feat/fix");
  return { repo, git };
}

test("ADR 0101 #1: weakened-tests freezes untracked red-step test files outside working tree and detects literal edits, weakening, suppression, deletion, and corrupt store", () => {
  const { repo, git } = makeGitRepo();
  const redTest = "red-repro.test.mjs";
  const initial = 'test("rejects negative transfer", () => {\n  assert.equal(transfer(-5), "ERR_NEGATIVE");\n  expect(balance()).toBe(100);\n});\n';
  writeFileSync(join(repo, redTest), initial);

  const frozen = freezeRedTests(repo, [redTest]);
  assert.equal(frozen.recorded.length, 1);
  assert.equal(frozen.recorded[0].path, redTest);
  assert.equal(frozen.recorded[0].reFrozenCount, 0);
  assert.ok(existsSync(freezeFilePath(repo)));
  assert.equal(git("status", "--porcelain", "--untracked-files=no").trim(), "");
  assert.deepEqual(checkFrozenRedTests(repo), []);
  assert.deepEqual(weakenedTests(repo, "main"), []);

  const literalTweak = initial.replace('"ERR_NEGATIVE"', '"OK"');
  writeFileSync(join(repo, redTest), literalTweak);
  const literalFindings = weakenedTests(repo, "main");
  assert.equal(literalFindings.length, 1);
  assert.equal(literalFindings[0].path, redTest);
  assert.ok(literalFindings[0].reasons.some((r) => r.startsWith("frozen red-test modified since red run")));

  const skipCall = ["test", "skip"].join(".");
  const weakened = `${skipCall}("rejects negative transfer", () => {\n  // @ts-ignore\n  expect(true).toBe(true);\n});\n`;
  writeFileSync(join(repo, redTest), weakened);
  const weakFindings = checkFrozenRedTests(repo);
  assert.equal(weakFindings.length, 1);
  assert.ok(weakFindings[0].reasons.some((r) => r.includes("frozen red-test modified since red run")));
  assert.ok(weakFindings[0].reasons.includes("fewer assertions"));
  assert.ok(weakFindings[0].reasons.includes("new skip, only or todo"));
  assert.ok(weakFindings[0].reasons.includes("new ts-suppression"));

  unlinkSync(join(repo, redTest));
  const delFindings = checkFrozenRedTests(repo);
  assert.deepEqual(delFindings, [{ path: redTest, reasons: ["frozen red-test deleted"] }]);

  const outside = tempDir("tedy-v078-outside-");
  const outsideFile = join(outside, "escape.test.mjs");
  writeFileSync(outsideFile, "test('x', () => expect(1).toBe(1));\n");
  symlinkSync(outsideFile, join(repo, redTest));
  const symFindings = checkFrozenRedTests(repo);
  assert.deepEqual(symFindings, [{ path: redTest, reasons: ["frozen red-test replaced with external symlink"] }]);
  unlinkSync(join(repo, redTest));

  assert.throws(() => freezeRedTests(repo, [outsideFile]), /escapes repository root/);

  writeFileSync(join(repo, redTest), initial);
  const refrozen = freezeRedTests(repo, [redTest]);
  assert.equal(refrozen.recorded[0].reFrozenCount, 1);

  const oversized = "huge.test.mjs";
  writeFileSync(join(repo, oversized), "x".repeat(256 * 1024 + 1));
  assert.throws(() => freezeRedTests(repo, [oversized]), /exceeds 262144 bytes/);
  unlinkSync(join(repo, oversized));

  mkdirSync(join(repo, "apps", "web"), { recursive: true });
  const subTest = join(repo, "apps", "web", "sub.test.mjs");
  writeFileSync(subTest, 'test("sub", () => { expect(1).toBe(1); });\n');
  const subFrozen = freezeRedTests(join(repo, "apps", "web"), ["sub.test.mjs"]);
  assert.equal(subFrozen.recorded[0].path, "apps/web/sub.test.mjs");
  assert.deepEqual(checkFrozenRedTests(repo), []);
  writeFileSync(subTest, 'test("sub", () => { expect(1).toBe(2); });\n');
  const subDrift = checkFrozenRedTests(repo);
  assert.ok(subDrift.some((f) => f.path === "apps/web/sub.test.mjs" && f.reasons[0].startsWith("frozen red-test modified since red run")));

  const wtDir = tempDir("tedy-v078-wt-");
  unlinkSync(subTest);
  clearFrozenRedTests(repo);
  git("worktree", "add", "-b", "feat/wt2", wtDir, "main");
  const wtTest = "wt2.test.mjs";
  writeFileSync(join(wtDir, wtTest), 'test("wt2", () => { expect(2).toBe(2); });\n');
  freezeRedTests(wtDir, [wtTest]);
  assert.deepEqual(checkFrozenRedTests(repo), []);
  assert.deepEqual(checkFrozenRedTests(wtDir), []);
  writeFileSync(join(wtDir, wtTest), 'test("wt2", () => { expect(2).toBe(3); });\n');
  assert.equal(checkFrozenRedTests(wtDir).length, 1);
  assert.deepEqual(checkFrozenRedTests(repo), []);
  git("worktree", "remove", "--force", wtDir);

  writeFileSync(freezeFilePath(repo), "{bad json");
  assert.throws(() => checkFrozenRedTests(repo), /corrupt red-test freeze file/);

  const cleared = clearFrozenRedTests(repo);
  assert.equal(cleared.cleared, true);
  assert.deepEqual(checkFrozenRedTests(repo), []);
});

test("ADR 0101 #1 CLI: weakened-tests.mjs --freeze, --check-freeze, --base, and --clear-freeze exit codes", () => {
  const { repo } = makeGitRepo();
  const redTest = "cli-repro.test.mjs";
  writeFileSync(join(repo, redTest), 'test("sum", () => { expect(1 + 1).toBe(2); });\n');

  const runCli = (...args) => spawnSync(process.execPath, [WEAKENED_SCRIPT, ...args], { cwd: repo, encoding: "utf8" });

  const fr = runCli("--freeze", redTest);
  assert.equal(fr.status, 0, fr.stderr);
  assert.match(fr.stdout, /cli-repro\.test\.mjs: frozen [0-9a-f]{12}/);

  const okCheck = runCli("--check-freeze");
  assert.equal(okCheck.status, 0, okCheck.stderr);

  writeFileSync(join(repo, redTest), 'test("sum", () => { expect(1 + 1).toBe(3); });\n');
  const driftCheck = runCli("--check-freeze");
  assert.equal(driftCheck.status, 1);
  assert.match(driftCheck.stdout, /cli-repro\.test\.mjs: frozen red-test modified since red run/);

  const driftBase = runCli("--base", "main");
  assert.equal(driftBase.status, 1);
  assert.match(driftBase.stdout, /cli-repro\.test\.mjs: frozen red-test modified since red run/);

  writeFileSync(freezeFilePath(repo), "not-json");
  const corruptCheck = runCli("--check-freeze");
  assert.equal(corruptCheck.status, 2);
  assert.match(corruptCheck.stderr, /corrupt red-test freeze file/);

  const badCombo = runCli("--freeze", redTest, "--base", "main");
  assert.equal(badCombo.status, 2);

  const clr = runCli("--clear-freeze");
  assert.equal(clr.status, 0);
  const afterClear = runCli("--base", "main");
  assert.equal(afterClear.status, 0);
});

test("ADR 0101 #4: secret-redact is pure offline and offlineCapabilityInvariantErrors catches transitive outbound leaks and networkWrite:false violations", () => {
  assert.ok(SECRET_SHAPE instanceof RegExp);
  const sampleToken = ["ghp", "1234567890abcdefghijklmno"].join("_");
  assert.equal(redact(`token=${sampleToken}`), "token=***");

  const fakeRepo = tempDir("tedy-v078-offline-");
  mkdirSync(join(fakeRepo, "plugin", "lib"), { recursive: true });
  mkdirSync(join(fakeRepo, "plugin", "gates"), { recursive: true });
  mkdirSync(join(fakeRepo, "plugin", "deployers", "demo"), { recursive: true });
  writeFileSync(join(fakeRepo, "plugin", "gates", "clean-gate.mjs"), "export const ok = true;\n");
  writeFileSync(join(fakeRepo, "plugin", "gates", "deployer-leak-gate.mjs"), "export const ok = true;\n");
  writeFileSync(join(fakeRepo, "plugin", "deployers", "demo", "client.mjs"), 'export const call = () => fetch("https://ci.example.com/api");\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "bad-post.mjs"), 'export async function run() { return fetch("https://example.com", { method: "POST" }); }\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "bad-import.mjs"), 'import { post } from "./github-write.mjs"; export { post };\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "bad-cli.mjs"), 'import { execFileSync } from "node:child_process"; export const go = () => execFileSync("gh", ["pr", "merge", "1"]);\n');
  writeFileSync(join(fakeRepo, "plugin", "lib", "clean-read.mjs"), 'export const note = "method: POST inside string is fine";\n');

  const fakeGraph = {
    moduleEdges: [
      { from: "plugin/gates/clean-gate.mjs", to: "plugin/lib/helper.mjs", kind: "imports" },
      { from: "plugin/lib/helper.mjs", to: "plugin/lib/api-request.mjs", kind: "imports" },
      { from: "plugin/gates/deployer-leak-gate.mjs", to: "plugin/deployers/demo/client.mjs", kind: "imports" },
    ],
  };
  const fakeCaps = {
    "bad-post.mjs": { effects: { networkWrite: false } },
    "bad-import.mjs": { effects: { networkWrite: false } },
    "bad-cli.mjs": { effects: { networkWrite: false } },
    "clean-read.mjs": { effects: { networkWrite: false } },
  };
  const errs = offlineCapabilityInvariantErrors(
    fakeRepo,
    fakeGraph,
    fakeCaps,
    [{ path: "plugin/lib/api-request.mjs", scope: "outbound-http" }],
    ["plugin/gates/clean-gate.mjs", "plugin/gates/deployer-leak-gate.mjs"],
  );
  assert.ok(errs.some((e) => e.includes("clean-gate.mjs") && e.includes("api-request.mjs")), JSON.stringify(errs));
  assert.ok(errs.some((e) => e.includes("deployer-leak-gate.mjs") && e.includes("plugin/deployers/demo/client.mjs")), JSON.stringify(errs));
  assert.ok(errs.some((e) => e.includes("bad-post.mjs") && e.includes("mutating HTTP method")), JSON.stringify(errs));
  assert.ok(errs.some((e) => e.includes("bad-import.mjs") && e.includes("network-writing module")), JSON.stringify(errs));
  assert.ok(errs.some((e) => e.includes("bad-cli.mjs") && e.includes("mutating gh/git push")), JSON.stringify(errs));
  assert.ok(!errs.some((e) => e.includes("clean-read.mjs")), JSON.stringify(errs));

  assert.ok(OFFLINE_TRANSITIVE_ROOTS.includes("plugin/lib/hook-io.mjs"));
  assert.ok(OFFLINE_TRANSITIVE_ROOTS.includes("plugin/lib/secret-redact.mjs"));
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].effects.networkWrite, false);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--base", "origin/main"]), true);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--check-freeze"]), true);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--freeze", "a.test.mjs"]), false);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--freeze=true", "a.test.mjs"]), false);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--clear-freeze"]), false);
  assert.equal(CLI_CAPABILITIES["weakened-tests.mjs"].readPredicate(["--clear-freeze=true"]), false);
});

test("ADR 0101 #5: runCodexDistributionAcceptance and runArchiveExportSmoke verify .git-free export and Codex bundle lifecycle", () => {
  const codexRes = runCodexDistributionAcceptance();
  assert.equal(codexRes.ok, true, JSON.stringify(codexRes, null, 2));
  assert.ok(codexRes.bundleFileCount > 20);

  const archiveRes = runArchiveExportSmoke(REPO, { ref: "HEAD" });
  assert.equal(archiveRes.ok, true, JSON.stringify(archiveRes, null, 2));
  assert.equal(archiveRes.agyOk, true);
  assert.equal(archiveRes.codexOk, true);
});

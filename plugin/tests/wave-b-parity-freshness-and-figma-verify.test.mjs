import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verifyComment } from "../lib/github-write.mjs";
import { extractFigmaNodeRefs, visibleTextLines } from "../lib/figma-read.mjs";
import { staleCheckoutNotice } from "../lib/session-hooks.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { STYLE_ENFORCEMENT_REGISTRY, styleEnforcementRegistryErrors } from "../lib/kit-invariants-registry.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

test("extractFigmaNodeRefs and visibleTextLines handle %3A/%3B, branch URLs, adjacent links, hidden layers, and missing characters", () => {
  assert.deepEqual(extractFigmaNodeRefs("[Figma](https://www.figma.com/design/AbC123/App?node-id=3846%3A8503)"), [
    { file: "AbC123", node: "3846:8503", key: "AbC123:3846:8503" },
  ]);
  assert.deepEqual(extractFigmaNodeRefs("https://www.figma.com/design/MainKey/branch/BranchKey/App?node-id=I14836-88085%3B12-34"), [
    { file: "BranchKey", node: "I14836:88085;12:34", key: "BranchKey:I14836:88085;12:34" },
  ]);
  assert.deepEqual(
    extractFigmaNodeRefs("https://www.figma.com/design/FileA/X?node-id=1-2,https://www.figma.com/design/FileB/Y?node-id=3-4"),
    [
      { file: "FileA", node: "1:2", key: "FileA:1:2" },
      { file: "FileB", node: "3:4", key: "FileB:3:4" },
    ],
  );

  const tree = {
    type: "FRAME",
    name: "SecretFrameName",
    id: "1:2",
    children: [
      { type: "TEXT", characters: "Plan [pro]" },
      { type: "TEXT", visible: false, characters: "Hidden old copy" },
      { type: "TEXT", opacity: 0, characters: "Zero opacity copy" },
      { type: "TEXT" },
    ],
  };
  assert.deepEqual(visibleTextLines(tree), ["Plan [pro]"]);
});

test("github-write verifyComment verifies verbatim Figma copy (including bracket tags), handles partial loads, and refuses missing nodes", () => {
  const base = { prd: {}, diff: "", inRepo: () => false };
  const comment = {
    body: 'Nút đang sai chữ, [Figma](https://www.figma.com/design/AbC123/App-UI?node-id=3846%3A8503&m=dev) ghi "Plan [pro]" ạ.',
  };

  const unavail = verifyComment(comment, base);
  assert.deepEqual(unavail.refusals, []);
  assert.deepEqual(unavail.unverified, ['"Plan [pro]" (Figma 3846:8503)']);

  const matched = verifyComment(comment, { ...base, figmaTexts: { "AbC123:3846:8503": "Plan [pro]\nSave" } });
  assert.deepEqual(matched.refusals, []);
  assert.deepEqual(matched.unverified, []);

  const mismatched = verifyComment(comment, { ...base, figmaTexts: { "AbC123:3846:8503": "Plan [free]\nSave" } });
  assert.equal(mismatched.refusals.length, 1);
  assert.match(mismatched.refusals[0], /"Plan \[pro\]" is not in the cited Figma frame \(3846:8503\)/);

  const deletedNode = verifyComment(comment, { ...base, figmaTexts: { "AbC123:3846:8503": null } });
  assert.equal(deletedNode.refusals.length, 1);
  assert.match(deletedNode.refusals[0], /cited Figma node\(s\) \(3846:8503\) were not found/);

  const multi = {
    body: 'So sánh [A](https://www.figma.com/design/FileA/X?node-id=1-1) và [B](https://www.figma.com/design/FileB/Y?node-id=2-2) có "Confirm" ạ.',
  };
  const partial = verifyComment(multi, { ...base, figmaTexts: { "FileA:1:1": "Cancel" } });
  assert.deepEqual(partial.refusals, []);
  assert.deepEqual(partial.unverified, ['"Confirm" (Figma 2:2)']);
});

test("staleCheckoutNotice warns on lag, guards minBehind <= 0, ignores prerelease tags, and stays silent when current", () => {
  const repo = tempDir("tedy-stale-notice-");
  const git = (args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test"]);
  writeFileSync(join(repo, "kit.manifest.json"), "{}\n");
  git(["add", "kit.manifest.json"]);
  git(["commit", "-q", "-m", "chore: c1"]);
  const firstSha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  writeFileSync(join(repo, "a.txt"), "2\n");
  git(["add", "a.txt"]);
  git(["commit", "-q", "-m", "chore: c2"]);
  git(["tag", "v0.76.4"]);
  git(["tag", "v0.76.5-rc.1"]);

  assert.equal(staleCheckoutNotice(repo), "");
  assert.equal(staleCheckoutNotice(repo, { minBehind: 0 }), "");

  git(["checkout", "-q", "--detach", firstSha]);
  const warn = staleCheckoutNotice(repo);
  assert.match(warn, /Stale checkout warning/);
  assert.match(warn, /1 commit\(s\) behind (?:v0\.76\.4|main)/);
  assert.doesNotMatch(warn, /rc\.1/);

  const nonGit = tempDir("tedy-non-git-");
  assert.equal(staleCheckoutNotice(nonGit), "");
});

test("reviewer-gate gives exact live plugin path hint when reviewer calls a worktree copy of a kit read script", () => {
  const wt = tempDir("tedy-rev-wt-");
  mkdirSync(join(wt, "plugin", "scripts"), { recursive: true });
  writeFileSync(join(wt, "plugin", "scripts", "project-map.mjs"), "export {};\n");

  const denied = reviewerVerdict(`node ${join(wt, "plugin", "scripts", "project-map.mjs")} resolve`, wt);
  assert.equal(denied.decision, "deny");
  assert.match(denied.reason, /project-map\.mjs must run from the live plugin \(.*project-map\.mjs\) rather than a worktree copy/);

  const wrongVerb = reviewerVerdict(`node ${join(wt, "plugin", "scripts", "project-map.mjs")} mutate`, wt);
  assert.equal(wrongVerb.decision, "deny");
  assert.match(wrongVerb.reason, /only the kit's read scripts/);
});

test("styleEnforcementRegistryErrors validates live repo, escapes regex symbols, rejects empty symbols, and requires active tracker calls", () => {
  const repoRoot = join(import.meta.dirname, "../..");
  assert.deepEqual(styleEnforcementRegistryErrors(repoRoot, STYLE_ENFORCEMENT_REGISTRY), []);

  const broken = styleEnforcementRegistryErrors(repoRoot, [
    { id: "missing-file", adr: "0098", file: "plugin/lib/does-not-exist.mjs", symbols: ["x"], reason: "test" },
    { id: "missing-sym", adr: "0098", file: "plugin/lib/task-lint.mjs", symbols: ["$nonExistent", "a[b"], reason: "test" },
    { id: "empty-syms", adr: "0098", file: "plugin/lib/task-lint.mjs", symbols: [], reason: "test" },
    { id: "blank-sym", adr: "0098", file: "plugin/lib/task-lint.mjs", symbols: [""], reason: "test" },
    { id: "dup", adr: "0098", file: "plugin/lib/task-lint.mjs", symbols: ["DRAFT_SLUG_RE"], reason: "test" },
    { id: "dup", adr: "0098", file: "plugin/lib/task-lint.mjs", symbols: ["DRAFT_SLUG_RE"], reason: "test" },
  ]);
  assert.equal(broken.length, 6);
  assert.ok(broken.some((e) => e.includes('references missing file "plugin/lib/does-not-exist.mjs"')));
  assert.ok(broken.some((e) => e.includes("missing required symbol $nonExistent")));
  assert.ok(broken.some((e) => e.includes("missing required symbol a[b")));
  assert.ok(broken.some((e) => e.includes("must declare at least one symbol")));
  assert.ok(broken.some((e) => e.includes("contains an empty symbol name")));
  assert.ok(broken.some((e) => e.includes('duplicate id "dup"')));

  const fakeRepo = tempDir("tedy-style-reg-");
  mkdirSync(join(fakeRepo, "plugin", "trackers", "sample"), { recursive: true });
  writeFileSync(join(fakeRepo, "plugin", "trackers", "sample", "cli.mjs"), 'import { findBareFigmaNodeIds } from "../../lib/draft-prose-lint.mjs";\nexport const ok = 1;\n');
  const trackerErrs = styleEnforcementRegistryErrors(fakeRepo, STYLE_ENFORCEMENT_REGISTRY);
  assert.ok(trackerErrs.some((e) => e.includes('tracker pack "sample" missing findBareFigmaNodeIds(...) call')));
});

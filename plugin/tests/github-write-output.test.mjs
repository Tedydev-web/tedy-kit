import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runWithFakeGh } from "./fake-gh-for-tests.mjs";
import { world } from "./fake-services-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const GITHUB_WRITE = new URL("../lib/github-write.mjs", import.meta.url).pathname;
const DIFF = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -9,2 +10,2 @@\n context line\n+added line\n";
const BODY = "The label is wrong.";

async function linted(gh) {
  const w = world({ pr: 701, gh: { diff: DIFF, ...gh } });
  const head = w.checkout.pr(701);
  w.file("d.md", `# PR #701: comment line by line (head ${head.slice(0, 7)})\n\n## 1. \`src/a.ts:10\`\n${BODY}\n`);
  assert.equal((await w.run("draft-lint", ["pr-comment", "d.md", "--repo", "o/r"])).code, 0);
  return { w };
}

test("post prints each posted comment's line, taking the drafted line when the API reply has none", async () => {
  const { w } = await linted({ reviewComments: [{ id: 41, path: "src/a.ts", body: BODY, commit_id: "c".repeat(40) }], write: { id: 9, html_url: "https://x/9" } });
  const posted = await w.run("github-write", ["post", "d.md", "--repo", "o/r"]);
  assert.equal(posted.code, 0, posted.out);
  assert.match(posted.out, /^41 src\/a\.ts:10 RIGHT cccccccc$/m);
  assert.doesNotMatch(posted.out, /undefined/);
});

test("in T3 Code a complete post ends with the call that leaves a watch on the PR, and prints no such line elsewhere, on a dry run or on a partial post", async () => {
  const comment = { id: 41, path: "src/a.ts", body: BODY, commit_id: "c".repeat(40) };
  const outside = Object.fromEntries(Object.keys(process.env).filter((name) => /^T3/.test(name)).map((name) => [name, undefined]));
  const run = async ({ host, reviewComments = [comment], args = [] }) => {
    const { w } = await linted({ reviewComments, write: { id: 9, html_url: "https://x/9" } });
    Object.assign(w.env, outside, host);
    return w.run("github-write", ["post", "d.md", "--repo", "o/r", ...args]);
  };
  for (const host of [{ CLAUDE_CODE_ENTRYPOINT: "t3-code" }, { T3CODE_THREAD_ID: "thread:1" }]) {
    const posted = await run({ host });
    assert.equal(posted.code, 0, posted.out);
    const [last, before] = posted.out.trimEnd().split("\n").reverse();
    assert.equal(before, "posted 1/1: https://x/9");
    assert.equal(last, 'next in T3 Code: finish the closing steps of the review (archive the draft, remove the worktree, name the next step), then call watch_pull_request on https://github.com/o/r/pull/701 without `until` as the last call of the turn; a wake is handled by "On a wake" in review-pr\'s references/follow-up.md');
  }
  const t3 = { CLAUDE_CODE_ENTRYPOINT: "t3-code" };
  for (const [name, code, options] of [
    ["a terminal", 0, { host: { CLAUDE_CODE_ENTRYPOINT: "cli" } }],
    ["a dry run", 0, { host: t3, args: ["--dry-run"] }],
    ["a partial post", 1, { host: t3, reviewComments: [] }],
  ]) {
    const result = await run(options);
    assert.equal(result.code, code, `${name}: ${result.out}`);
    assert.doesNotMatch(result.out, /watch_pull_request/, name);
  }
});

test("a failure says whether anything was written: nothing before the first write call, and a check on GitHub once one was sent", () => {
  const dir = tempDir("tedy-gw-fail-");
  const sent = runWithFakeGh(GITHUB_WRITE, ["minimize", "IC_x"], { fixture: { graphql: { errors: [{ message: "fetch failed" }] } }, cwd: dir });
  assert.equal(sent.status, 1, sent.out);
  assert.match(sent.out, /^github-write: IC_x is not minimized: .*fetch failed.*$/m);
  assert.match(sent.out, /^github-write: a write was sent before this failed; check on GitHub what it changed before running this again$/m);
  const failing = runWithFakeGh(GITHUB_WRITE, ["reply", "701", "5", "--body", "fixed", "--repo", "o/r"], { cwd: dir });
  assert.equal(failing.status, 1, failing.out);
  assert.match(failing.out, /^github-write: nothing was written$/m);
  assert.deepEqual(failing.writes, []);
});

test("a read that cannot reach GitHub says so and tells the session to stop instead of running the write again", () => {
  for (const fail of ['Post "https://api.github.com/graphql": dial tcp 140.82.0.1:443: connect: connection timed out\n', "error connecting to api.github.com\n", 'Get "https://api.github.com/user": net/http: TLS handshake timeout\n']) {
    const result = runWithFakeGh(GITHUB_WRITE, ["reply", "701", "5", "--body", "Fixed.", "--repo", "o/r"], { fixture: { fail } });
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /^github-write: GitHub could not be reached, so nothing was written\. Stop and tell the user; run this again only once `gh api user -q \.login` answers\.$/m, fail);
    assert.doesNotMatch(result.out, /^github-write: nothing was written$/m, fail);
    assert.deepEqual(result.writes, [], fail);
  }
});

test("every github-write write that has a target repository names it with --repo, so the prompt shows it; a dry run does not need it", () => {
  for (const args of [["post", "d.md"], ["edit", "5", "--body-file", "b.md"], ["reply", "701", "5", "--body-file", "b.md"], ["pr-body", "3", "--body-file", "b.md"]]) {
    const result = runWithFakeGh(GITHUB_WRITE, args, { fixture: { repo: "o/r" } });
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.out, new RegExp(`^github-write: refused: name the target repository with --repo <owner/repo> on the command line, so the one-way \\[AP-<8hex>\\] approval card shows it: github-write\\.mjs ${args[0]} `, "m"), args.join(" "));
    assert.match(result.out, /^github-write: nothing was written$/m, args.join(" "));
    assert.deepEqual(result.writes, [], args.join(" "));
  }
});

test("a PRD without epic tabs is cited as PRD · <id>: post reads the whole Doc, or the prd.files markdown, and checks the id with prd.heading", async () => {
  const spec = "FR-12: Refunds\nRules\nRefunds lower the total.\n";
  const document = { tabs: [{ tabProperties: { tabId: "t.1" }, documentTab: { body: { content: [{ paragraph: { elements: [{ startIndex: 1, textRun: { content: spec } }] } }] } } }] };
  const format = { heading: "^(FR-\\d+): (\\S.*)$", fields: ["Rules"] };
  const layouts = [
    { label: "doc", map: { name: "w", prd: { doc: "D", ...format } }, web: { tabs: { "": spec }, document } },
    { label: "files", map: { name: "w", prd: { files: ["req.md"], ...format } }, web: {} },
  ];
  for (const { label, map, web } of layouts) {
    for (const [id, posts] of [["FR-12", true], ["FR-99", false]]) {
      const w = world({ pr: 701, gh: { diff: DIFF, reviewComments: [{ id: 41, path: "src/a.ts", body: "x", commit_id: "c".repeat(40) }], write: { id: 9, html_url: "https://x/9" } }, web, map });
      const head = w.checkout.pr(701);
      w.file("req.md", spec);
      w.file("d.md", `# PR #701: comment line by line (head ${head.slice(0, 7)})\n\n## 1. \`src/a.ts:10\`\nThe total ignores refunds.\n\nPRD · ${id} rule 1:\n> Refunds lower the total.\n`);
      const lint = await w.run("draft-lint", ["pr-comment", "d.md", "--repo", "o/r"]);
      assert.equal(lint.code, 0, `${label} ${id}: ${lint.out}`);
      const posted = await w.run("github-write", ["post", "d.md", "--repo", "o/r"]);
      assert.equal(posted.code === 0, posts, `${label} ${id}: ${posted.out}`);
      if (!posts) {
        assert.match(posted.out, /FR-99 is not a use case in the PRD/, label);
        assert.deepEqual(w.writes(), [], label);
      }
    }
    const epic = world({ pr: 701, gh: { diff: DIFF, reviewComments: [{ id: 41, path: "src/a.ts", body: "x", commit_id: "c".repeat(40) }], write: { id: 9, html_url: "https://x/9" } }, web, map });
    const head = epic.checkout.pr(701);
    epic.file("req.md", spec);
    epic.file("d.md", `# PR #701: comment line by line (head ${head.slice(0, 7)})\n\n## 1. \`src/a.ts:10\`\nThe total ignores refunds.\n\nPRD EPIC 03 · FR-12 rule 1:\n> Refunds lower the total.\n`);
    assert.equal((await epic.run("draft-lint", ["pr-comment", "d.md", "--repo", "o/r"])).code, 0, label);
    const dry = await epic.run("github-write", ["post", "d.md", "--dry-run", "--repo", "o/r"]);
    assert.notEqual(dry.code, 0, `${label}: ${dry.out}`);
    assert.match(dry.out, /"PRD EPIC 03 · FR-12 rule 1:" names an epic, but the project map does not split the PRD into epic tabs/, label);
    const refused = await epic.run("github-write", ["post", "d.md", "--repo", "o/r"]);
    assert.notEqual(refused.code, 0, `${label}: ${refused.out}`);
    assert.match(refused.out, /"PRD EPIC 03 · FR-12 rule 1:" names an epic, but the project map does not split the PRD into epic tabs; write "PRD · FR-12 <locator>:"/, label);
    assert.deepEqual(epic.writes(), [], label);
  }
});

test("a PRD id from the map's prd.heading passes draft-lint, and post refuses it when the epic tab has no such use case", async () => {
  const tab = "FR-12: Refunds\nRules\nRefunds lower the total.\n";
  const document = { tabs: [{ tabProperties: { tabId: "t.1" }, documentTab: { body: { content: [{ paragraph: { elements: [{ startIndex: 1, textRun: { content: tab } }] } }] } } }] };
  const map = { name: "w", prd: { doc: "D", tabs: { "03": { tab: "t.1" } }, heading: "^(FR-\\d+): (\\S.*)$", fields: ["Rules"] } };
  for (const [id, posts] of [["FR-12", true], ["FR-99", false]]) {
    const w = world({ pr: 701, gh: { diff: DIFF, reviewComments: [{ id: 41, path: "src/a.ts", body: "x", commit_id: "c".repeat(40) }], write: { id: 9, html_url: "https://x/9" } }, web: { tabs: { "t.1": tab }, document }, map });
    const head = w.checkout.pr(701);
    w.file("d.md", `# PR #701: comment line by line (head ${head.slice(0, 7)})\n\n## 1. \`src/a.ts:10\`\nThe total ignores refunds.\n\nPRD EPIC 03 · ${id} rule 1:\n> Refunds lower the total.\n`);
    const lint = await w.run("draft-lint", ["pr-comment", "d.md", "--repo", "o/r"]);
    assert.equal(lint.code, 0, lint.out);
    const posted = await w.run("github-write", ["post", "d.md", "--repo", "o/r"]);
    assert.equal(posted.code === 0, posts, posted.out);
    if (!posts) {
      assert.match(posted.out, /FR-99 is not a use case in PRD EPIC 03/);
      assert.deepEqual(w.writes(), []);
    }
  }
});


import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, commitTypes, prOutcomes, spendBy } from "../lib/kit-digest.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SINCE = Date.parse("2026-11-15T00:00:00Z");

test("commitTypes counts conventional types and keeps feat and fix subjects", () => {
  const facts = commitTypes(["feat(compat): add --handled", "fix: stop a crash", "docs: add CLAUDE.md", "build: release 0.19.0", "Merge branch x"]);
  assert.deepEqual(facts.types, { feat: 1, fix: 1, docs: 1, build: 1, other: 1 });
  assert.deepEqual(facts.changes, ["feat(compat): add --handled", "fix: stop a crash"]);
});

test("prOutcomes counts only what happened inside the window", () => {
  const prs = [
    { state: "MERGED", createdAt: "2026-11-10T00:00:00Z", mergedAt: "2026-11-16T00:00:00Z", closedAt: "2026-11-16T00:00:00Z" },
    { state: "OPEN", createdAt: "2026-11-17T00:00:00Z", mergedAt: null, closedAt: null },
    { state: "CLOSED", createdAt: "2026-11-01T00:00:00Z", mergedAt: null, closedAt: "2026-11-18T00:00:00Z" },
    { state: "CLOSED", createdAt: "2026-11-01T00:00:00Z", mergedAt: null, closedAt: "2026-11-02T00:00:00Z" },
  ];
  assert.deepEqual(prOutcomes(prs, SINCE), { opened: 1, merged: 1, closedUnmerged: 1, open: 1 });
});

test("spendBy dedupes by message id, skips entries before the window and attributes each entry by its own cwd", () => {
  const usage = { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 5 };
  const entries = [
    { id: "m1", at: "2026-11-16T00:00:00Z", cwd: "/w/kit", usage },
    { id: "m1", at: "2026-11-16T00:00:00Z", cwd: "/w/kit", usage },
    { id: "m2", at: "2026-11-16T00:00:00Z", cwd: "/w/shop/src", usage },
    { id: "m3", at: "2026-11-01T00:00:00Z", cwd: "/w/shop", usage },
    { id: "m4", at: "2026-11-16T00:00:00Z", cwd: "/elsewhere", usage },
  ];
  const owner = (cwd) => (cwd.startsWith("/w/kit") ? "kit" : cwd.startsWith("/w/shop") ? "shop" : null);
  assert.deepEqual(spendBy(entries, SINCE, owner), {
    kit: { calls: 1, input: 12, cacheRead: 100, output: 5 },
    shop: { calls: 1, input: 12, cacheRead: 100, output: 5 },
    unmapped: { calls: 1, input: 12, cacheRead: 100, output: 5 },
  });
});

function setup() {
  const kit = tempDir("tedy-digest-kit-");
  const shop = tempDir("tedy-digest-shop-");
  const projects = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "digest-kit.json"), JSON.stringify({ name: "digest-kit", paths: [kit], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  writeFileSync(join(projects, "digest-shop.json"), JSON.stringify({ name: "digest-shop", paths: [shop], repos: [{ path: ".", role: "app" }], language: { pr_review: "en" }, tracker: false }));
  const usage = { input_tokens: 1, cache_creation_input_tokens: 9, cache_read_input_tokens: 50, output_tokens: 30 };
  const deps = {
    now: () => Date.parse("2026-11-22T06:00:00Z"),
    commits: () => ["feat(compat): add --handled", "docs: add CLAUDE.md"],
    tags: () => ["v0.19.0"],
    prs: (dir) => (dir === shop ? { items: [{ state: "MERGED", createdAt: "2026-11-16T00:00:00Z", mergedAt: "2026-11-17T00:00:00Z", closedAt: "2026-11-17T00:00:00Z" }] } : { items: [] }),
    entries: async () => ({ skipped: 2, items: [{ id: "a", at: "2026-11-20T00:00:00Z", cwd: kit, usage }, { id: "b", at: "2026-11-20T00:00:00Z", cwd: shop, usage: { ...usage, output_tokens: 90 } }] }),
    researchLog: () => '{"week":"2026-11-22","misses":0}',
  };
  return { kit, shop, deps };
}

test("check writes the report into the kit's plans/reports and one stub that points at it", async () => {
  const { kit, deps } = setup();
  assert.equal(await check(["--repo", kit], deps), 0);
  const report = readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  assert.match(report, /^# Kit digest 2026-11-22, 7 days from 2026-11-15$/m);
  assert.match(report, /2 commits on main: feat 1, docs 1\. Releases: v0\.19\.0/);
  assert.match(report, /^\| project \| opened \| merged \| closed unmerged \| open, updated in the window \| waiting drafts \|$/m);
  assert.match(report, /^\| digest-shop \| 1 \| 1 \| 0 \| 0 \| 0 \|$/m);
  assert.match(report, /^\| digest-kit \| 1 \| 10 \| 50 \| 30 \|$/m);
  assert.match(report, /^2 transcript lines with usage did not parse and are not counted\.$/m);
  assert.match(report, /Output tokens: kit 25%, unmapped 0%\./);
  assert.match(report, /"misses":0/);
  const drafts = readdirSync(join(kit, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(kit, "plans/drafts", drafts[0]), "utf8"), /^kit digest 261122: 2 kit commits, 1 client PRs merged, output tokens kit 25% unmapped 0%\n\n.*plans\/reports\/digest-261122\.md\n$/);
});

test("the report lists at most 15 feat and fix subjects and counts the rest", async () => {
  const { kit, deps } = setup();
  const commits = () => Array.from({ length: 20 }, (_, i) => `fix: change ${i}`);
  const entries = async () => ({ skipped: 0, items: [{ id: "u", at: "2026-11-20T00:00:00Z", cwd: "/nowhere", usage: { output_tokens: 10 } }] });
  assert.equal(await check(["--repo", kit], { ...deps, commits, entries }), 0);
  const report = readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  assert.equal(report.match(/^- fix: /gm).length, 15);
  assert.match(report, /^- and 5 more$/m);
  assert.match(report, /Output tokens: kit 0%, unmapped 100%\./);
});

test("a gh failure is printed in the report instead of a zero row", async () => {
  const { kit, deps } = setup();
  assert.equal(await check(["--repo", kit], { ...deps, prs: () => ({ items: [], error: "HTTP 401" }) }), 0);
  assert.match(readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8"), /^\| digest-shop \| gh failed: HTTP 401 \|$/m);
});

test("three open digest stubs stop the digest and leave one kill stub, written once", async () => {
  const { kit, deps } = setup();
  mkdirSync(join(kit, "plans/drafts"), { recursive: true });
  for (const day of ["01", "08", "15"]) writeFileSync(join(kit, `plans/drafts/2611${day}-0600-kit-digest.md`), `kit digest 2611${day}: x\n`);
  assert.equal(await check(["--repo", kit], deps), 0);
  assert.equal(await check(["--repo", kit], deps), 0);
  const kills = readdirSync(join(kit, "plans/drafts")).filter((file) => readFileSync(join(kit, "plans/drafts", file), "utf8").startsWith("kit-digest kill"));
  assert.equal(kills.length, 1);
  assert.equal(readdirSync(join(kit, "plans")).includes("reports"), false);
});

test("check needs --repo and a map that covers it", async () => {
  assert.equal(await check([], {}), 2);
  await assert.rejects(check(["--repo", tempDir("tedy-digest-none-")], setup().deps), /no project map/);
});

import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheReadMultiplier, check, classifyCostMetrics, commitTypes, compareCacheCost, earlierWork, prOutcomes, spendBy, spendByModel, transcriptEntries } from "../lib/kit-digest.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SINCE = Date.parse("2026-11-15T00:00:00Z");

test("a known 5m split, including zero, determines the missing 1h remainder", () => {
  for (const five of [4_000, 0]) {
    const usage = { cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_5m_input_tokens: five } };
    const entries = [{ id: "partial", at: "2026-11-20T00:00:00Z", model: "test", usage }];
    const model = spendByModel(entries, SINCE).test;
    assert.equal(model.ephemeral5m, five);
    assert.equal(model.ephemeral1h, 10_000 - five);
    assert.equal(compareCacheCost(entries, SINCE).effectiveInputMultiplier, five ? 1.7 : 2);
  }
});

test("missing or malformed billing does not report a measured dollar amount", () => {
  for (const costUsd of [null, undefined, "Infinity", -1, true]) {
    const entries = [{ id: "unpriced", at: "2026-11-20T00:00:00Z", model: "test", usage: { input_tokens: 20 }, costUsd }];
    const metrics = classifyCostMetrics(spendByModel(entries, SINCE));
    assert.equal(metrics.costStatus, "UNAVAILABLE");
    assert.equal(metrics.measuredUsd, null);
    assert.equal(metrics.unpricedCalls, 1);
  }
});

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
  assert.deepEqual(prOutcomes(prs, SINCE), { opened: 1, merged: 1, closedUnmerged: 1, open: 1, reviewed: 0, changesRequested: 0, reworked: 0 });
});

test("prOutcomes counts reviews by someone else, requests for changes and commits after the first review, inside the window", () => {
  const me = { login: "me" };
  const other = { login: "other" };
  const pr = (reviews, commits) => ({ state: "OPEN", createdAt: "2026-11-01T00:00:00Z", mergedAt: null, closedAt: null, author: me, reviews, commits });
  const facts = (reviews, commits) => {
    const { reviewed, changesRequested, reworked } = prOutcomes([pr(reviews, commits)], SINCE);
    return [reviewed, changesRequested, reworked];
  };
  const before = { committedDate: "2026-11-16T00:00:00Z" };
  const after = { committedDate: "2026-11-18T00:00:00Z" };
  assert.deepEqual(facts([], [before, after]), [0, 0, 0], "no review");
  assert.deepEqual(facts([{ author: me, state: "COMMENTED", submittedAt: "2026-11-17T00:00:00Z" }], [after]), [0, 0, 0], "the author's own review does not count");
  assert.deepEqual(facts([{ author: other, state: "APPROVED", submittedAt: "2026-11-17T00:00:00Z" }], [before]), [1, 0, 0], "approved with no later commit");
  assert.deepEqual(facts([{ author: other, state: "CHANGES_REQUESTED", submittedAt: "2026-11-17T00:00:00Z" }], [before, after]), [1, 1, 1], "changes requested, then a commit");
  assert.deepEqual(facts([{ author: other, state: "COMMENTED", submittedAt: "2026-11-17T00:00:00Z" }], [after]), [1, 0, 1], "a comment review, then a commit");
  assert.deepEqual(facts([{ author: other, state: "CHANGES_REQUESTED", submittedAt: "2026-11-02T00:00:00Z" }], [{ committedDate: "2026-11-03T00:00:00Z" }]), [0, 0, 0], "review and commit before the window");
  assert.deepEqual(facts([{ author: other, state: "CHANGES_REQUESTED", submittedAt: "2026-11-02T00:00:00Z" }], [after]), [0, 0, 1], "an old review, a commit inside the window");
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
    prs: (dir) => (dir === shop ? { items: [{ state: "MERGED", createdAt: "2026-11-16T00:00:00Z", mergedAt: "2026-11-17T00:00:00Z", closedAt: "2026-11-17T00:00:00Z", author: { login: "me" }, reviews: [{ author: { login: "other" }, state: "CHANGES_REQUESTED", submittedAt: "2026-11-16T06:00:00Z" }], commits: [{ committedDate: "2026-11-16T09:00:00Z" }] }] } : { items: [] }),
    entries: async () => ({ skipped: 2, items: [{ id: "a", at: "2026-11-20T00:00:00Z", cwd: kit, usage }, { id: "b", at: "2026-11-20T00:00:00Z", cwd: shop, usage: { ...usage, output_tokens: 90 } }] }),
    researchLog: () => '{"week":"2026-11-22","misses":0}',
  };
  return { kit, shop, deps };
}

test("weekly JSON is private and stale files remain visible even when PR lookup fails", async () => {
  const { kit, shop, deps } = setup();
  mkdirSync(join(shop, "plans/drafts"), { recursive: true });
  const file = join(shop, "plans/drafts/private.md");
  writeFileSync(file, "private draft");
  utimesSync(file, 0, (deps.now() - 16 * 86400000) / 1000);
  const rc = await check(["--repo", kit], { ...deps, history: () => null, prs: () => ({ items: [], error: "unavailable" }) });
  assert.equal(rc, 0);
  const path = join(kit, "plans/reports/digest-261122.outcomes.json");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const text = readFileSync(path, "utf8");
  assert.doesNotMatch(text, /private|digest-shop|unavailable/);
  assert.equal(JSON.parse(text).drafts.overdue, 1);
  assert.match(readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8"), /Waiting drafts: 1 untouched/);
  assert.equal(readFileSync(file, "utf8"), "private draft");
});

test("check writes the report into the kit's plans/reports and one stub that points at it", async () => {
  const { kit, deps } = setup();
  assert.equal(await check(["--repo", kit], deps), 0);
  const report = readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  assert.match(report, /^# Kit digest 2026-11-22, 7 days from 2026-11-15$/m);
  assert.match(report, /2 commits on main: feat 1, docs 1\. Releases: v0\.19\.0/);
  assert.match(report, /^\| project \| opened \| merged \| closed unmerged \| open, updated in the window \| reviewed \| changes requested \| commits after review \| waiting drafts \|$/m);
  assert.match(report, /^\| digest-shop \| 1 \| 1 \| 0 \| 0 \| 1 \| 1 \| 1 \| 0 \|$/m);
  assert.match(report, /^\| digest-kit \| 1 \| 10 \| 50 \| 30 \|$/m);
  assert.match(report, /^2 transcript lines with usage did not parse and are not counted\.$/m);
  assert.match(report, /Output tokens: kit 25%, unmapped 0%\./);
  assert.match(report, /"misses":0/);
  const drafts = readdirSync(join(kit, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(kit, "plans/drafts", drafts[0]), "utf8"), /^kit digest 261122: 2 kit commits, 1 client PRs merged, 1 changed after review, output tokens kit 25% unmapped 0%\n\n.*plans\/reports\/digest-261122\.md\n$/);
});

test("shared repos keep their project rows while both digest windows and the stub count each PR once", async (t) => {
  const { kit, shop, deps } = setup();
  const second = tempDir("tedy-digest-second-");
  const map = join(process.env.TEDY_PROFILE_DIR, "projects", "digest-second.json");
  writeFileSync(map, JSON.stringify({ name: "digest-second", paths: [second], repos: [{ path: shop, role: "app" }], language: { pr_review: "en" }, tracker: false }));
  t.after(() => unlinkSync(map));
  let fetched = 0;
  const current = { ...deps.prs(shop).items[0], number: 7, url: "https://example.org/a/b/pull/7" };
  const prior = { ...current, number: 3, url: "https://example.org/a/b/pull/3", mergedAt: "2026-11-14T00:00:00Z", commits: [] };
  const other = { ...current, url: "https://example.org/c/d/pull/7", commits: [] };
  const prs = (dir) => {
    if (dir === shop) {
      fetched += 1;
      return { items: [current, prior] };
    }
    return { items: dir === second ? [{ ...current }, other] : [] };
  };
  assert.equal(await check(["--repo", kit, "--compare"], { ...deps, prs }), 0);
  const report = readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  assert.match(report, /Hero: 2 kit commits · 2 merged PR\(s\) · 1 reworked/);
  assert.match(report, /merged \+1 · reworked \+1/);
  assert.match(report, /Rework: 1 PR\(s\)/);
  assert.match(report, /^\| digest-shop \| 2 \| 1 \|/m);
  assert.match(report, /^\| digest-second \| 3 \| 2 \|/m);
  assert.match(readFileSync(join(kit, "plans/drafts", readdirSync(join(kit, "plans/drafts"))[0]), "utf8"), /2 client PRs merged, 1 changed after review/);
  assert.equal(fetched, 1);
});

test("a second run for the same report rewrites its stub, and a run for another day adds one", async () => {
  const { kit, deps } = setup();
  const stubs = () => readdirSync(join(kit, "plans/drafts")).map((file) => readFileSync(join(kit, "plans/drafts", file), "utf8")).sort();
  assert.equal(await check(["--repo", kit], deps), 0);
  assert.equal(await check(["--repo", kit], { ...deps, commits: () => ["fix: one", "fix: two", "fix: three"] }), 0);
  assert.equal(stubs().length, 1);
  assert.match(stubs()[0], /^kit digest 261122: 3 kit commits, 1 client PRs merged, 1 changed after review, output tokens kit 25% unmapped 0%\n\n.*plans\/reports\/digest-261122\.md\n$/);
  assert.equal(await check(["--repo", kit], { ...deps, now: () => Date.parse("2026-11-23T06:00:00Z") }), 0);
  assert.deepEqual(stubs().map((text) => text.slice(0, 17)), ["kit digest 261122", "kit digest 261123"]);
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

test("earlierWork counts typed prompts that point at earlier work, per owner, inside the window", () => {
  const at = "2026-11-16T00:00:00Z";
  const prompts = [
    { at, cwd: "/w/kit", text: "lúc trước mình đã cài agent-reach rồi mà" },
    { at, cwd: "/w/shop/src", text: "viết mail giống lần trước nhé" },
    { at, cwd: "/w/shop", text: "hôm qua tôi gửi 2 link cho họ rồi" },
    { at, cwd: "/elsewhere", text: "as I said, keep the old port" },
    { at, cwd: "/w/shop", text: "trước khi merge hãy chạy test" },
    { at, cwd: "/w/shop", text: "lần này làm khác đi" },
    { at: "2026-11-01T00:00:00Z", cwd: "/w/shop", text: "giống lần trước" },
  ];
  const owner = (cwd) => (cwd.startsWith("/w/kit") ? "kit" : cwd.startsWith("/w/shop") ? "shop" : null);
  const result = earlierWork(prompts, SINCE, owner);
  assert.deepEqual(result.counts, { kit: 1, shop: 2, unmapped: 1 });
  assert.equal(result.total, 4);
  assert.deepEqual(result.samples.map((sample) => sample.split(": ")[0]), ["kit 2026-11-16", "shop 2026-11-16", "shop 2026-11-16", "unmapped 2026-11-16"]);
});

test("earlierWork counts a prompt copied into a forked transcript once, and skips host notifications", () => {
  const at = "2026-11-16T00:00:00Z";
  const prompts = [
    { at, cwd: "/w/shop", text: "giống lần trước nhé" },
    { at, cwd: "/w/shop", text: "giống lần trước nhé" },
    { at, cwd: "/w/shop", text: "Delegated task node:x (Research) [completed]: lần trước đã làm" },
    { at, cwd: "/w/shop", text: "Another Claude session sent a message: lúc trước" },
  ];
  assert.deepEqual(earlierWork(prompts, SINCE, () => "shop").counts, { shop: 1 });
});

test("transcriptEntries keeps typed prompts with their cwd and skips agent text, sidechains and tool results", async () => {
  const root = tempDir("tedy-digest-transcripts-");
  mkdirSync(join(root, "p"), { recursive: true });
  const at = "2026-11-20T00:00:00Z";
  const lines = [
    { type: "user", entrypoint: "cli", cwd: "/w/shop", timestamp: at, message: { content: "giống lần trước nhé" } },
    { type: "user", entrypoint: "cli", cwd: "/w/shop", timestamp: at, message: { content: "This session is being continued from a previous conversation" } },
    { type: "user", entrypoint: "cli", cwd: "/w/shop", timestamp: at, isSidechain: true, message: { content: "lúc trước sub" } },
    { type: "user", entrypoint: "cli", cwd: "/w/shop", timestamp: at, message: { content: [{ type: "tool_result", content: "lúc trước" }] } },
    { type: "assistant", cwd: "/w/shop", timestamp: at, message: { id: "m1", usage: { output_tokens: 3 } } },
  ];
  writeFileSync(join(root, "p", "s.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\nnot json "usage"\n`);
  const result = await transcriptEntries(SINCE, root);
  assert.deepEqual(result.prompts, [{ at, cwd: "/w/shop", text: "giống lần trước nhé" }]);
  assert.equal(result.items.length, 1);
  assert.equal(result.skipped, 1);
});

test("the report lists earlier-work references with at most 5 samples", async () => {
  const { kit, shop, deps } = setup();
  const prompts = Array.from({ length: 7 }, (_, i) => ({ at: "2026-11-20T00:00:00Z", cwd: shop, text: `mail giống lần trước số ${i}` }));
  const entries = async () => ({ ...(await deps.entries()), prompts });
  assert.equal(await check(["--repo", kit], { ...deps, entries }), 0);
  const report = readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  assert.match(report, /^## Earlier-work references \(typed prompts\)$/m);
  assert.match(report, /^7 prompts pointed at earlier work: digest-shop 7\.$/m);
  assert.equal(report.match(/^- digest-shop 2026-11-20: mail giống lần trước/gm).length, 5);
});

const CACHE_READ_PRICES = [
  [0.025, ["claude-fable-5-2", "claude-mythos-5-2", "claude-fable-5-1", "claude-mythos-5-1", "claude-fable-5-2[1m]"]],
  [0.05, ["claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-opus-5-6[1m]", "claude-sonnet-5-6-20261201", "gemini-4-neon-xhigh"]],
  [0.1, ["claude-fable-5", "claude-mythos-5", "claude-opus-5", "claude-sonnet-5", "claude-opus-5-20260801", "claude-opus-4-8", "claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-5-5", "claude-haiku-4-5-20251001"]],
];
const read = (id, model, tokens) => ({ id, at: "2026-11-20T00:00:00Z", cwd: "/w", model, usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: tokens, output_tokens: 1 } });

test("a cache read costs the official share of the input price for every current model, and each of them counts as known", () => {
  for (const [share, models] of CACHE_READ_PRICES) {
    for (const model of models) {
      assert.equal(cacheReadMultiplier(model), share, model);
      assert.deepEqual(compareCacheCost([read("a", model, 1000)], SINCE).unpricedCacheReads, {}, model);
    }
  }
});

test("the report counts a model with no known price at the highest share and names it, and says nothing when it knows them all", async () => {
  const report = async (items) => {
    const { kit, deps } = setup();
    assert.equal(await check(["--repo", kit], { ...deps, entries: async () => ({ items }) }), 0);
    return readFileSync(join(kit, "plans/reports/digest-261122.md"), "utf8");
  };
  for (const model of ["claude-opus-6", "claude-fable-6-1", "claude-opus-5-7", "claude-sonnet-5-60", "claude-haiku-6", "other-9", "constructor", "__proto__"]) {
    assert.equal(cacheReadMultiplier(model), 0.1, model);
    assert.deepEqual(Object.entries(compareCacheCost([read("a", model, 1000), read("b", model, 500)], SINCE).unpricedCacheReads), [[model, 1500]]);
  }
  const mixed = await report([read("a", "claude-opus-6", 2_000_000), read("b", "claude-opus-5-6", 1_000_000), read("c", "claude-opus-6", 500_000)]);
  assert.match(mixed, /effectiveInputMultiplier=0\.086x/);
  assert.match(mixed, /^No known cache price, counted at 0\.1x: claude-opus-6 \(2\.5M tokens read\)\. Add it to CACHE_READ_PRICES in kit-digest\.mjs\.$/m);
  assert.doesNotMatch(await report([read("a", "claude-opus-5-6", 1_000_000), read("b", "claude-opus-6", 0)]), /No known cache price/);
});

test("check needs --repo and a map that covers it", async () => {
  assert.equal(await check([], {}), 2);
  await assert.rejects(check(["--repo", tempDir("tedy-digest-none-")], setup().deps), /no project map/);
});

test("transcriptEntries aggregates Antigravity token spend (including subagents) and user earlier-work prompts (excluding subagents)", async () => {
  const claudeRoot = tempDir("tedy-digest-empty-claude-");
  const brain = join(tempDir("tedy-digest-agy-brain-"), "brain");
  mkdirSync(join(brain, "main-conv", ".system_generated", "logs"), { recursive: true });
  mkdirSync(join(brain, "main-conv", ".system_generated", "subagents"), { recursive: true });
  writeFileSync(join(brain, "main-conv", ".system_generated", "subagents", "sub-conv.json"), "{}");
  mkdirSync(join(brain, "sub-conv", ".system_generated", "logs"), { recursive: true });

  const at = "2026-11-20T00:00:00Z";
  writeFileSync(
    join(brain, "main-conv", ".system_generated", "logs", "transcript.jsonl"),
    [
      JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: at, content: "Command Working Directory: /w/shop\n<user_request>viết mail giống lần trước</user_request>" }),
      JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", created_at: at, input_tokens: 120, cache_read_tokens: 400, output_tokens: 55 }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(brain, "sub-conv", ".system_generated", "logs", "transcript.jsonl"),
    [
      JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: at, content: "giống lần trước subagent prompt" }),
      JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", created_at: at, input_tokens: 30, cache_read_tokens: 0, output_tokens: 15, tool_calls: [{ name: "read_file", args: { Path: "/w/shop/src/index.ts" } }] }),
    ].join("\n") + "\n",
  );

  const result = await transcriptEntries(SINCE, claudeRoot, [brain]);
  assert.deepEqual(result.prompts, [{ at, cwd: "/w/shop", text: "viết mail giống lần trước" }]);
  const spend = spendBy(result.items, SINCE, (cwd) => (cwd.startsWith("/w/shop") ? "shop" : null));
  assert.deepEqual(spend, { shop: { calls: 2, input: 150, cacheRead: 400, output: 70 } });
});

test("spendByModel, spendBy and compareCacheCost reconcile aggregate and partial cache_creation splits", () => {
  const entries = [
    {
      id: "m-agg",
      at: "2026-11-20T00:00:00Z",
      cwd: "/w/shop",
      model: "claude-opus-5-5",
      usage: { input_tokens: 100, cache_creation_input_tokens: 10_000, cache_read_input_tokens: 0, output_tokens: 50 },
    },
    {
      id: "m-partial",
      at: "2026-11-20T00:01:00Z",
      cwd: "/w/shop",
      model: "claude-opus-5-5",
      usage: { input_tokens: 100, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_1h_input_tokens: 3_000 }, cache_read_input_tokens: 0, output_tokens: 50 },
    },
    {
      id: "m-split-only",
      at: "2026-11-20T00:02:00Z",
      cwd: "/w/shop",
      model: "claude-opus-5-5",
      usage: { input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 4_000, ephemeral_1h_input_tokens: 6_000 }, cache_read_input_tokens: 0, output_tokens: 50 },
    },
  ];
  const models = spendByModel(entries, SINCE);
  assert.equal(models["claude-opus-5-5"].cacheWrite, 30_000);
  assert.equal(models["claude-opus-5-5"].ephemeral5m, 21_000);
  assert.equal(models["claude-opus-5-5"].ephemeral1h, 9_000);
  const byOwner = spendBy(entries, SINCE, () => "shop");
  assert.equal(byOwner.shop.input, 30_300);
  const cost = compareCacheCost(entries, SINCE);
  assert.equal(cost.cacheWrite, 30_000);
  assert.equal(cost.cacheWrite5m, 21_000);
  assert.equal(cost.cacheWrite1h, 9_000);
});

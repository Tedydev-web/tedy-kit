import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { utimesSync, mkdirSync, writeFileSync } from "node:fs";
import { draftAge, historySignals, localHistory } from "../lib/outcome-seeds.mjs";
import { outcomeSeeds } from "../lib/kit-digest.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const now = Date.parse("2026-01-12T00:00:00Z");
const day = 86400000;
const since = now - 7 * day;
const start = since - day;
const first = { at: start, sha: "a".repeat(40), files: ["private"], message: "feat: private" };
const fix = { ...first, at: start + 3 * day, sha: "b".repeat(40), message: "Merge pull request #8\n\nfix(api): private" };
const revert = { ...first, at: now - 1, sha: "c".repeat(40), message: "Revert something\n\nThis reverts commit " + fix.sha + "." };

test("local first-parent signal extraction handles files with spaces, deduplicates clones and separates missing history", () => {
  const dir = tempDir("tedy-signal-");
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=test", "-c", "user.email=t@e", "-c", "commit.gpgsign=false", ...args]);
  assert.equal(localHistory(dir, since), null);
  git("init", "-q", "-b", "main");
  for (const message of ["feat: new", "fix: follow up"]) {
    writeFileSync(join(dir, "one two"), message);
    git("add", ".");
    git("commit", "-qm", message);
  }
  const history = localHistory(dir, 0);
  assert.deepEqual(history.map(c => c.files), [["one two"], ["one two"]]);
  const result = historySignals([history, history, null], 0, Infinity);
  assert.equal(result.missing, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].basis, "same-file");

  const prevTz = process.env.TZ;
  process.env.TZ = "UTC";
  try {
    assert.equal(localHistory(dir, 0).length, 2);
    assert.equal(localHistory(dir, 1000).length, 2);
    assert.deepEqual(localHistory(dir, Date.now() + 365 * day), []);
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});

test("72h inclusive, link before window, no unrelated, future or late fix", () => {
  const signal = change => historySignals([[{ ...fix, ...change }, first]], since, now).rows;
  assert.equal(signal({}).length, 1);
  for (const histories of [[[fix, first], [revert, fix]], [[revert, fix], [fix, first]]]) {
    const { rows, groups } = historySignals(histories, since, now);
    assert.equal(groups.get(fix.sha), first.sha);
    assert.equal(groups.get(revert.sha), first.sha);
    assert.equal(rows[0].group, rows[1].group);
  }
  for (const change of [{ at: fix.at + 1 }, { at: now }, { files: ["different"] }, { message: "docs: fix" }]) assert.deepEqual(signal(change), []);
  assert.equal(signal({ files: [], message: "fix: repair\nFixes: " + first.sha.slice(0, 10) })[0].basis, "trailer");
});

test("one split for linked rework and fixes, costs stay separate, sensitive input stays out", () => {
  const pr = { url: "private", mergeCommit: { oid: first.sha }, reviews: [{ author: { login: "peer" }, submittedAt: new Date(since).toISOString() }], commits: [{ committedDate: new Date(fix.at).toISOString() }] };
  const e = { id: "private", sessionKey: "private", model: "private", host: "claude", at: new Date(fix.at).toISOString(), usage: { input_tokens: 201000, output_tokens: 1 } };
  const data = outcomeSeeds({ histories: [[revert, fix, first]], prs: [pr, pr], entries: [e, e], since, now,
    gates: [{ hook: "git-gate", decision: "deny", at: e.at, command: "private" }] });
  assert.deepEqual(data.rows.map(r => r.kind), ["fix-forward-candidate", "revert", "pr", "session"]);
  assert.equal(new Set(data.rows.slice(0, 3).map(r => r.group)).size, 1);
  assert.equal(data.rows[2].reworked, true);
  assert.equal(data.rows[2].model, null);
  assert.equal(data.rows[3].calls, 1);
  assert.equal(data.rows[3].reportedUsd, null);
  assert.equal(data.rows[3].over200k, 1);
  assert.equal(data.gates[0].denials, 1);
  assert.equal(data.gates[0].falsePositives, null);
  assert.doesNotMatch(JSON.stringify(data), /private/);
});

test("age counts distinct files older than 14 days only", () => {
  const root = tempDir("tedy-drafts-");
  mkdirSync(join(root, "plans/drafts"), { recursive: true });
  for (const days of [14, 15]) {
    const file = join(root, "plans/drafts", days + ".md");
    writeFileSync(file, "sample");
    utimesSync(file, 0, (now - days * day) / 1000);
  }
  assert.deepEqual(draftAge([root, root], now), { count: 2, overdue: 1, oldestDays: 15, unreadable: 0 });
});

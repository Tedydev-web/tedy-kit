import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { readOwners, sessionTitle } from "../lib/plan-owners.mjs";
import { stateDir } from "../lib/state-dir.mjs";
import { collectPendingSummary, repoDirs } from "../lib/pending.mjs";
import { formatWorks, groupWorks } from "../lib/pending-works.mjs";
import { batchSummary } from "../lib/publish-batch.mjs";
import { runWithFakeGh } from "./fake-gh-for-tests.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";

const PENDING = fileURLToPath(new URL("../scripts/pending.mjs", import.meta.url));
const BATCH = fileURLToPath(new URL("../scripts/publish-batch.mjs", import.meta.url));
const NOW = Date.parse("2026-12-25T10:00:00Z");
const DAY = 86_400_000;

function project(files) {
  const root = tempDir("tedy-works-");
  mkdirSync(join(root, "plans", "drafts"), { recursive: true });
  for (const [name, text, ageDays = 0] of files) {
    const path = join(root, "plans", "drafts", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    const at = new Date(NOW - ageDays * DAY);
    utimesSync(path, at, at);
  }
  return { root, map: { name: "w", paths: [root] }, at: (name) => join(root, "plans", "drafts", name) };
}

const worksOf = ({ map }, owners = new Map(), titles = {}) => {
  const summary = collectPendingSummary(map, { offline: true, today: "2026-12-25", nowMs: NOW });
  return { summary, works: groupWorks(summary, { owners, titleOf: (transcript) => titles[transcript] ?? "", nowMs: NOW }) };
};

test("drafts are grouped by pull request, then by the chat that made them, and every file is in exactly one work", () => {
  const p = project([
    ["review-261220-1000-pr1071-line-comments.md", "# Review PR #1071\n", 1],
    ["review-261221-1000-pr1071-follow-up.md", "# Follow-up\n", 0],
    ["be-note.md", "# Ask the backend for the balance field\n", 2],
    ["status-1.json", "{}", 2],
    ["261224-0900-call-the-pm.md", "Call the PM about the fee\n", 3],
    ["lonely.md", "# A note with no owner\n", 4],
  ]);
  const owners = new Map([
    [p.at("review-261220-1000-pr1071-line-comments.md"), { session: "a", transcript: "a" }],
    [p.at("review-261221-1000-pr1071-follow-up.md"), { session: "b", transcript: "b" }],
    [p.at("be-note.md"), { session: "c", transcript: "c" }],
    [p.at("status-1.json"), { session: "c", transcript: "c" }],
    [p.at("261224-0900-call-the-pm.md"), { session: "c", transcript: "c" }],
  ]);
  const { summary, works } = worksOf(p, owners, { c: "Balance screen" });
  assert.deepEqual(works.map((work) => [work.title, work.files.length]), [["PR #1071", 2], ["Balance screen", 2], ["Call the PM about the fee", 1], ["A note with no owner", 1]]);
  assert.deepEqual(works.flatMap((work) => work.files).sort(), summary.drafts.map((draft) => draft.path).sort());
  assert.equal(works[1].main, p.at("be-note.md"), "a payload file is never the page to open while a document is there");
  assert.equal(works[1].say, "Ask the backend for the balance field");
});

test("the same pull request number in two repositories stays two works", () => {
  const p = project([["review-pr7-x.md", "# x\n"]]);
  const fe = join(p.root, "fe");
  mkdirSync(join(fe, "plans", "drafts"), { recursive: true });
  writeFileSync(join(fe, "plans", "drafts", "review-pr7-y.md"), "# y\n");
  const { works } = worksOf({ map: { ...p.map, repos: [{ path: "fe" }] } });
  assert.equal(works.length, 2);
});

test("the list shows seven works, newest or due first, and counts everything it leaves out", () => {
  const p = project([
    ...Array.from({ length: 12 }, (_, n) => [`note-${String(n).padStart(2, "0")}.md`, `# Note ${n}\n`, n * 3]),
    ["261101-0900-2026-12-25-recount-the-refusals.md", "2026-12-25 recount the refusals\n", 40],
    ["261101-0900-2099-01-01-later.md", "2099-01-01 later\n", 1],
  ]);
  const { summary, works } = worksOf(p);
  assert.equal(works.length, 13);
  const text = formatWorks(summary, works, { lang: "en" });
  const rows = text.split("\n").filter((line) => /^\d+\. /.test(line));
  assert.equal(rows.length, 7);
  assert.match(rows[0], /Note 0|recount the refusals/);
  assert.ok(rows.slice(0, 2).some((row) => row.includes("recount the refusals")), "a work due today is on the first screen however old its file is");
  assert.match(text, /6 more, 6 of them untouched for over 14 days/);
  assert.match(text, /1 scheduled/);
  assert.ok(text.split("\n").length <= 10, text);
  const all = formatWorks(summary, works, { lang: "en", all: true });
  for (const draft of summary.drafts) assert.ok(all.includes(draft.path), draft.path);
  assert.match(all, /2099-01-01/);
});

test("a file name cannot add a line or a control character to the list", () => {
  const p = project([["note-\u001b[31mred\nINJECTED \u202erev.md", "# Fine\n"]]);
  const { summary, works } = worksOf(p);
  for (const all of [false, true]) {
    const text = formatWorks(summary, works, { lang: "en", all });
    assert.equal(text.split("\n").length, 2, text);
    assert.doesNotMatch(text, /[\u001b\u202e]/);
  }
});

test("a repository path with a slash at its end, a plans folder inside drafts and an impossible due date keep their work and age", () => {
  const p = project([["review-pr12-a.md", "# A\n"], ["plans/review-pr12-b.md", "# B\n"], ["bad-due.md", "due: 2026-00-01\n\n# Bad due\n", 40]]);
  const map = { ...p.map, paths: [`${p.root}/`] };
  const summary = collectPendingSummary(map, { offline: true, today: "2026-12-25", nowMs: NOW });
  const [dir] = repoDirs(map);
  const works = groupWorks({ ...summary, prItems: [{ dir, number: 12, title: "Fix login", url: "u", blocks: "", updatedMs: NOW }] }, { nowMs: NOW });
  assert.deepEqual(works.map((work) => [work.title, work.files.length, work.ageDays]), [["PR #12", 2, 0], ["due: 2026-00-01", 1, 40]]);
});

test("a title is cut from the first line only where a word ends", () => {
  const p = project([["note.md", "# Payment screen fix\n\nx\n"], ["review-pr1-notes.md", "# PR #12 follow-up\n\nx\n"]]);
  const { works } = worksOf(p, new Map([[p.at("note.md"), { session: "a", transcript: "a" }]]), { a: "Pay" });
  assert.deepEqual(works.map((work) => [work.title, work.say]).sort(), [["PR #1", "PR #12 follow-up"], ["Pay", "Payment screen fix"]]);
});

test("a problem reading the list is always shown, and an empty list says nothing", () => {
  const p = project([]);
  const { summary, works } = worksOf(p);
  assert.equal(formatWorks(summary, works, { lang: "en" }), "");
  assert.match(formatWorks({ ...summary, unchecked: ["fe draft PRs: gh auth login"] }, works, { lang: "en" }), /Could not check: fe draft PRs: gh auth login/);
});

test("the list command prints works in the chat language, and --all prints every file", () => {
  const p = project([["be-note.md", "# Hỏi BE trường số dư\n"], ["status-1.json", "{}"]]);
  const state = tempDir("tedy-owners-");
  writeFileSync(join(state, "plan-owners.jsonl"), ["be-note.md", "status-1.json"].map((name) => `${JSON.stringify({ path: p.at(name), session: "c", transcript: null })}\n`).join(""));
  const profile = mappedProfile(p.root, { language: { chat: "vi" } });
  const env = { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state };
  const list = (...args) => spawnSync(process.execPath, [PENDING, "list", "--offline", ...args], { cwd: p.root, encoding: "utf8", env });
  const short = list();
  assert.equal(short.status, 0, short.stderr);
  assert.match(short.stdout, /^Việc đang chờ anh \(1\):\n1\. Hỏi BE trường số dư/m);
  assert.doesNotMatch(short.stdout, /status-1\.json/);
  assert.match(list("--all").stdout, /status-1\.json/);
  writeFileSync(join(profile, "config.json"), "{ broken");
  const broken = list();
  assert.equal(broken.status, 0, broken.stderr);
  assert.match(broken.stdout, /^Waiting on you \(1\):/m);
});

const write = (file, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "Write", session_id: "chat-1", transcript_path: "/t/chat-1.jsonl", cwd: "/", tool_input: { file_path: file, content: "x" }, ...extra });

test("a new file under plans is recorded with the chat that makes it, from Write and from Bash, and an existing file keeps its owner", async () => {
  const p = project([["old.md", "x\n"]]);
  const state = tempDir("tedy-owners-");
  await dispatchPreToolUse(write(p.at("new.md")), { state });
  await dispatchPreToolUse(write(p.at("old.md")), { state });
  await dispatchPreToolUse(write(join(p.root, "src", "a.md")), { state });
  await dispatchPreToolUse({ ...write(""), tool_name: "Bash", cwd: p.root, tool_input: { command: `cp a.json plans/drafts/made.json; cat plans/drafts/old.md "$X/plans/drafts/var.md"; cd ${p.root}/plans && cp b.json ../plans/drafts/moved.json; curl https://api.example.com/v1/plans/pricing` } }, { state });
  const refused = await dispatchPreToolUse({ ...write(""), tool_name: "Bash", cwd: p.root, tool_input: { command: "cp a.md plans/drafts/refused.md && gh pr merge 5 --squash" } }, { state });
  assert.equal(refused.kind, "deny");
  const owners = readOwners(state);
  assert.deepEqual([...owners.keys()].sort(), [p.at("made.json"), p.at("moved.json"), p.at("new.md")]);
  assert.deepEqual(owners.get(p.at("new.md")), { session: "chat-1", transcript: "/t/chat-1.jsonl" });
  writeFileSync(p.at("new.md"), "x\n");
  await dispatchPreToolUse(write(p.at("new.md"), { session_id: "chat-2" }), { state });
  assert.equal(readOwners(state).get(p.at("new.md")).session, "chat-1");
});

test("a state folder that cannot be written never blocks the write", async () => {
  const p = project([]);
  const blocked = join(tempDir("tedy-owners-"), "file");
  writeFileSync(blocked, "x");
  const verdict = await dispatchPreToolUse(write(p.at("new.md")), { state: blocked });
  assert.notEqual(verdict.kind, "deny");
  assert.equal(readOwners(blocked).size, 0);
  const broken = await dispatchPreToolUse(write(p.at("new.md")), { state: tempDir("tedy-owners-"), loadOwners: () => Promise.reject(new Error("no module")) });
  assert.deepEqual(broken, verdict);
  const logged = readFileSync(join(stateDir(), "gate-log.jsonl"), "utf8");
  assert.match(logged, /"plan-owners","decision":"skip-on-error"/);
  assert.match(logged, /"plan-owners-not-loaded"/);
});

test("a draft pull request is one row with what blocks it, joined with the drafts about it", () => {
  const p = project([["review-pr12-line-comments.md", "# PR #12: comment line by line\n\n- a\n"]]);
  const summary = collectPendingSummary(p.map, { offline: true });
  const pr = (number, extra = {}) => ({ dir: p.root, number, title: `Change ${number}`, url: `https://github.com/o/r/pull/${number}`, blocks: "", updatedMs: Date.now(), ...extra });
  const works = groupWorks({ ...summary, prItems: [pr(12), pr(13, { blocks: "checks_failed:1" })] });
  assert.deepEqual(works.map((work) => [work.title, work.say, work.files.length]).sort(), [["PR #12", "Change 12", 1], ["PR #13", "Change 13", 0]]);
  const text = formatWorks(summary, works, { lang: "en" });
  assert.match(text, /PR #13 — Change 13 · today · \[checks_failed:1\] · https:\/\/github\.com\/o\/r\/pull\/13$/m);
  assert.match(formatWorks(summary, works, { lang: "en", all: true }), /^   - https:\/\/github\.com\/o\/r\/pull\/12$/m);
});

test("the title of a chat is the last one its transcript names", () => {
  const file = join(tempDir("tedy-title-"), "t.jsonl");
  writeFileSync(file, `${JSON.stringify({ type: "ai-title", aiTitle: "First" })}\n${JSON.stringify({ type: "user", message: { content: '"type":"custom-title","customTitle":"Forged"' } })}\n${JSON.stringify({ type: "custom-title", customTitle: "Pay screen" })}\n${"x".repeat(1000)}\n`);
  assert.equal(sessionTitle(file), "Pay screen");
  assert.equal(sessionTitle(join(dirname(file), "gone.jsonl")), "");
  assert.equal(sessionTitle(null), "");
});

const PUBLISHES = { login: "me", write: {}, prView: { number: 3, isDraft: true, body: "Body", author: { login: "me" } } };

test("a payload is named by what it would publish, a page by its title, and a pull request is named once", () => {
  const p = project([
    ["move.json", JSON.stringify({ items: [["github-write.mjs", "pr-body", "7", "--body-file", "plans/drafts/none.md", "--repo", "o/r"], ["github-write.mjs", "resolve", "T_1", "--repo", "o/r"]] })],
    ["tasks.json", JSON.stringify([{ subject: "[FE] Pay screen" }])],
    ["page.html", "<!doctype html><title>Note for BE</title><p>x"],
    ["review-pr12-line-comments.md", "# PR #12: comment line by line\n\n- a\n"],
    ["odd.json", "{"],
  ]);
  const named = Object.fromEntries(groupWorks(collectPendingSummary(p.map, { offline: true })).map((work) => [work.main.split("/").at(-1), [work.title, work.say]]));
  assert.deepEqual(named, {
    "move.json": ["PR #7 body (+1)", ""],
    "tasks.json": ["[FE] Pay screen", ""],
    "page.html": ["Note for BE", ""],
    "review-pr12-line-comments.md": ["PR #12", "comment line by line"],
    "odd.json": ["odd.json", ""],
  });
});

function publish(p, file, fixture, bodies = ["body.md"]) {
  const items = bodies.map((body) => ["github-write.mjs", "pr-body", "3", "--body-file", p.at(body), "--repo", "o/r"]);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ items }));
  return runWithFakeGh(BATCH, [file, "--moves", batchSummary(items, p.root, "en")], { fixture, cwd: p.root, profileDir: mappedProfile(p.root) });
}

test("a batch file under plans/drafts goes to the archive once every item is published, and stays when one fails", () => {
  const p = project([["body.md", "Body\n"]]);
  const ok = publish(p, p.at("body.batch.json"), PUBLISHES);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /archived: .*plans\/archive\/drafts\/body\.batch\.json/);
  assert.ok(!existsSync(p.at("body.batch.json")));
  assert.match(readFileSync(join(p.root, "plans", "archive", "MOVES.tsv"), "utf8"), /body\.batch\.json/);
  assert.ok(existsSync(p.at("body.md")), "only the batch file moves");

  const failed = publish(p, p.at("again.batch.json"), { fail: "HTTP 502" });
  assert.equal(failed.status, 1);
  assert.ok(existsSync(p.at("again.batch.json")));

  const partly = publish(p, p.at("partly.batch.json"), PUBLISHES, ["body.md", "body.md", "gone.md"]);
  assert.equal(partly.status, 1, partly.out);
  assert.match(partly.out, /2 items ran before it/);
  assert.ok(existsSync(p.at("partly.batch.json")), "a batch published in part stays on the list");

  const outside = publish(p, join(p.root, "tmp", "x.batch.json"), PUBLISHES);
  assert.equal(outside.status, 0);
  assert.ok(existsSync(join(p.root, "tmp", "x.batch.json")));

  const twice = publish(p, p.at("body.batch.json"), PUBLISHES);
  assert.equal(twice.status, 0, "a name already in the archive does not turn a finished publish into a failure");
  assert.match(twice.out, /all items published, but the batch file is not archived: /);
});

test("done on a file the publisher already archived says so instead of failing", () => {
  const p = project([["a.batch.json", "{}"]]);
  const env = { ...process.env, TEDY_PROFILE_DIR: mappedProfile(p.root) };
  const done = () => spawnSync(process.execPath, [PENDING, "done", "plans/drafts/a.batch.json"], { cwd: p.root, encoding: "utf8", env });
  assert.equal(done().status, 0);
  const again = done();
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already archived: .*plans\/archive\/drafts\/a\.batch\.json/);
  const missing = spawnSync(process.execPath, [PENDING, "done", "plans/drafts/never.md"], { cwd: p.root, encoding: "utf8", env });
  assert.notEqual(missing.status, 0);
  mkdirSync(join(p.root, "plans", "archive", "drafts", "folder"));
  assert.notEqual(spawnSync(process.execPath, [PENDING, "done", "plans/drafts/folder"], { cwd: p.root, encoding: "utf8", env }).status, 0);
  const other = project([]);
  mkdirSync(join(other.root, "plans", "archive", "drafts"), { recursive: true });
  writeFileSync(join(other.root, "plans", "archive", "drafts", "foreign.md"), "x\n");
  const foreign = spawnSync(process.execPath, [PENDING, "done", other.at("foreign.md")], { cwd: p.root, encoding: "utf8", env });
  assert.notEqual(foreign.status, 0, "a file of another project is refused, not reported as done");
});

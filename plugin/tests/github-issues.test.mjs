import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TRACKERS } from "../lib/tracker.mjs";
import { batchItems, planLines, sweepPlan } from "../lib/status-plan.mjs";
import { TRACKER, githubWorld, issueOf } from "./fake-github-issues-for-tests.mjs";

const github = TRACKERS.github;
const runtime = await github.runtime();

const TASK = "## Goal\nShow the empty state.\n\n## Checklist\n- [ ] Render the empty card\n\n## AC\n- [ ] The card shows when the list is empty";

test("the GitHub pack reads #n, owner/name#n and issue links, and its own PR body header first", () => {
  assert.deepEqual(github.linkedIds("acme/app#12\n\nTask read at 2026-11-17T00:00:00Z\n\nmentions #13"), [12]);
  assert.deepEqual(github.linkedIds("Fixes #12, see acme/app#7 and https://github.com/acme/app/issues/9; C#1, &#38;, page#4 and `#61` are not refs"), [12, 7, 9]);
  assert.equal(github.ref.first("body acme/app#44 and #45"), "44");
  assert.equal(github.ref.hasRef("no reference, #none here"), false);
  assert.equal(github.ref.hasNone("#none: spike only"), true);
  assert.equal(github.ref.hasNone("#none:"), false);
  assert.equal(github.ref.format(21), "#21");
});

test("the GitHub pack owns raw issue writes: gh issue and gh api on an issues endpoint", () => {
  assert.equal(github.ownsGhWrite(["issue", "create", "--title", "x"]), true);
  assert.equal(github.ownsGhWrite(["api", "-X", "POST", "repos/acme/app/issues/5/labels"]), true);
  assert.equal(github.ownsGhWrite(["api", "-X", "PATCH", "/repos/acme/app/issues/5"]), true);
  assert.equal(github.ownsGhWrite(["api", "-X", "POST", "repos/acme/app/pulls/5/reviews"]), false);
  assert.equal(github.ownsGhWrite(["pr", "comment", "5"]), false);
  assert.equal(github.ownsGhWrite(["api", "graphql", "-f", "query=mutation { addSubIssue(input: {issueId: \"I_1\", subIssueId: \"I_2\"}) { clientMutationId } }"]), true);
  assert.equal(github.ownsGhWrite(["api", "graphql", "-f", "query=mutation { updateIssue(input: {id: \"I_1\", title: \"x\"}) { clientMutationId } }"]), true);
  assert.equal(github.ownsGhWrite(["api", "graphql", "-f", "query=mutation { addPullRequestReview(input: {}) { clientMutationId } }"]), false);
  assert.match(github.rawWriteReason, /^tedy gate: .*github-issues\.mjs/);
});

const pr = (fields) => ({ number: 30, state: "OPEN", baseRefName: "dev", title: "feat: empty state", mergedAt: null, url: "https://github.com/acme/app/pull/30", body: "#5", ...fields });

test("gatherFacts links a bare #n only from a PR of the tracker repo, reads status from labels and refuses a pull request", async () => {
  const issues = { "repos/acme/app/issues/5": issueOf(5, { labels: [{ name: "status:in-progress" }, { name: "area:fe" }], assignees: [{ login: "me", id: 1 }], type: { name: "Task" } }), "repos/acme/app/issues/6": issueOf(6, { pull_request: {} }) };
  const request = async (path) => issues[path];
  const listPrs = () => [pr({}), pr({ number: 31, url: "https://github.com/acme/web/pull/31", body: "#5 of web" }), pr({ number: 32, url: "https://github.com/acme/web/pull/32", body: "acme/app#5", state: "MERGED", mergedAt: "2026-11-17T01:00:00Z" })];
  const repos = [{ name: "app", integration: "dev" }];
  const { item, facts } = await runtime.gatherFacts(5, { request, listPrs, repos, tracker: TRACKER, started: false });
  assert.deepEqual(item, { id: 5, subject: "[FE] Issue 5", lock: "status:in-progress", author: "me", assigneeId: 1 });
  assert.equal(facts.type, "Task");
  assert.equal(facts.status, "status:in-progress");
  assert.deepEqual(facts.prs.map((one) => one.number), [30, 32]);
  await assert.rejects(runtime.gatherFacts(6, { request, listPrs, repos, tracker: TRACKER, started: false }), /#6 in acme\/app is a pull request/);
});

test("the core status plan runs on the GitHub runtime: a merged PR closes the issue, locked at the status it left", async () => {
  const issue = issueOf(5, { labels: [{ name: "status:in-review" }], assignees: [{ login: "me", id: 1 }] });
  const request = async () => issue;
  const listPrs = () => [pr({ state: "MERGED", mergedAt: "2026-11-17T01:00:00Z" })];
  const gathered = await runtime.gatherFacts(5, { request, listPrs, repos: [{ name: "app", integration: "dev" }], tracker: TRACKER, started: false });
  const lines = planLines(gathered, TRACKER, runtime);
  assert.match(lines[0], /^#5 Issue \[status:in-review\] → closed · merged: app#30/);
  assert.equal(lines[1], 'node <plugin>/scripts/github-issues.mjs set 5 --status "closed"');
  const { updates } = sweepPlan({ gathered: [{ id: 5, ...gathered }], meId: 1, tracker: TRACKER });
  assert.deepEqual(batchItems(updates, runtime), [["github-issues.mjs", "set", "5", "--status", "closed", "--apply", "--lock", "status:in-review"]]);
  const chained = batchItems([{ id: 7, from: "open", via: ["status:in-progress"], to: "closed", assign: null }], runtime);
  assert.deepEqual(chained.map((item) => item.at(-1)), ["open", "status:in-progress"]);
});

test("set previews a status move with the status as its lock, refuses a stale lock, then moves the labels and reads back", () => {
  const world = githubWorld({ issues: [issueOf(5, { labels: [{ name: "status:in-progress" }, { name: "area:fe" }] })] });
  const shown = world.run(["set", "5", "--status", "status:in-review"]);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /#5 "\[FE\] Issue 5" \[status:in-progress\] \| status status:in-progress → status:in-review \| form ok \| lock status:in-progress/);
  assert.match(shown.stdout, /WRITE → github\.com · acme\/app : #5 1 update; run again with --apply --lock "status:in-progress"/);
  assert.deepEqual(world.writes(), []);
  const stale = world.run(["set", "5", "--status", "status:in-review", "--apply", "--lock", "open"]);
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /refused: #5 is status:in-progress, not the previewed open/);
  assert.deepEqual(world.writes(), []);
  const moved = world.run(["set", "5", "--status", "status:in-review", "--apply", "--lock", "status:in-progress"]);
  assert.equal(moved.status, 0, moved.stdout + moved.stderr);
  assert.deepEqual(world.db().issues[0].labels.map((label) => label.name).sort(), ["area:fe", "status:in-review"]);
  const closed = world.run(["set", "5", "--status", "closed", "--assignee", "ana", "--apply", "--lock", "status:in-review"]);
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  const issue = world.db().issues[0];
  assert.equal(issue.state, "closed");
  assert.deepEqual(issue.labels.map((label) => label.name), ["area:fe"]);
  assert.deepEqual(issue.assignees.map((one) => one.login), ["ana"]);
  assert.ok(world.writes().every((args) => args.includes("-X") && !args.some((word) => /token|ghp_/i.test(word))));
});

test("set refuses a status outside the flow, a missing label and the fields GitHub issues lack", () => {
  const world = githubWorld({ issues: [issueOf(5)], labels: [] });
  assert.match(world.run(["set", "5", "--status", "Done"]).stdout, /form errors: status "Done" is not open, closed or a label/);
  const missing = world.run(["set", "5", "--status", "status:in-progress"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /label status:in-progress does not exist in acme\/app/);
  const estimate = world.run(["set", "5", "--estimate", "2"]);
  assert.equal(estimate.status, 2);
  assert.match(estimate.stderr, /--estimate: the estimate lives in the issue body/);
  const accountable = world.run(["set", "5", "--status", "closed", "--accountable", "ana"]);
  assert.equal(accountable.status, 2);
  assert.match(accountable.stderr, /--accountable: GitHub issues have no Accountable/);
  assert.deepEqual(world.writes(), []);
});

const drafts = () => [
  { slug: "task-fe-empty", type: "Task", subject: "[FE] Empty state", description: TASK, estimate: 2, dueDate: "2026-11-20", labels: ["area:fe"], assignee: "ana", status: "status:in-progress", relates: [1] },
  { slug: "task-fe-empty-copy", type: "Task", subject: "[FE] Empty state copy", description: TASK, parent: "task-fe-empty", blocks: [1] },
];

test("apply refuses without a preview; preview writes nothing; apply creates, links, sets status and reads back", () => {
  const world = githubWorld({ issues: [issueOf(1)], types: [{ name: "Task" }, { name: "Bug" }] });
  const file = world.file("drafts.json", drafts());
  const early = world.run(["apply", file]);
  assert.equal(early.status, 1);
  assert.match(early.stdout, /refused: run preview on this drafts file first/);
  assert.deepEqual(world.writes(), []);
  const shown = world.run(["preview", file]);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  assert.match(shown.stdout, /^create task-fe-empty \| lint clean \(\d+ words\) \| form ok$/m);
  assert.match(shown.stdout, /WRITE → github\.com · acme\/app : 2 create · 0 update/);
  assert.match(shown.stdout, /approval lines:\ntask task-fe-empty\naction create/);
  assert.match(shown.stdout, /Estimate: 2 h · Due: 2026-11-20/);
  assert.deepEqual(world.writes(), []);
  const applied = world.run(["apply", file]);
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.match(applied.stdout, /verified 2\/2$/m);
  const [, parent, child] = world.db().issues;
  assert.equal(parent.body, `${TASK}\n\nEstimate: 2 h · Due: 2026-11-20`);
  assert.deepEqual(parent.labels.map((label) => label.name), ["area:fe", "status:in-progress"]);
  assert.deepEqual(parent.assignees.map((one) => one.login), ["ana"]);
  assert.equal(parent.type.name, "Task");
  assert.deepEqual(parent.relates, [1]);
  assert.equal(child.parent, parent.number);
  assert.deepEqual(world.db().issues[0].blocked_by, [child.number]);
  const rollback = world.run(["rollback"]);
  assert.equal(rollback.status, 0, rollback.stdout + rollback.stderr);
  assert.match(rollback.stdout, /close 2 issue\(s\) it created/);
  assert.match(rollback.stdout, /approval lines:\n#2 \[FE\] Empty state\n\n#3 \[FE\] Empty state copy/);
  assert.match(world.run(["rollback", "--delete"]).stdout, /refused: GitHub deletes an issue only through an admin GraphQL mutation/);
  const closed = world.run(["rollback", "--apply"]);
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.deepEqual(world.db().issues.map((issue) => issue.state), ["open", "closed", "closed"]);
  assert.match(world.run(["rollback"]).stdout, /nothing to roll back/);
});

test("applying the same drafts again updates the issues and adds no link twice", () => {
  const world = githubWorld({ issues: [issueOf(1)], types: [{ name: "Task" }] });
  const file = world.file("drafts.json", drafts());
  for (const round of [1, 2]) {
    assert.equal(world.run(["preview", file]).status, 0, `preview ${round}`);
    const applied = world.run(["apply", file]);
    assert.equal(applied.status, 0, applied.stdout + applied.stderr);
    assert.match(applied.stdout, /verified 2\/2$/m);
    assert.doesNotMatch(applied.stdout, /relation failed/);
  }
  const [blocked, parent, child] = world.db().issues;
  assert.equal(world.db().issues.length, 3);
  assert.deepEqual(parent.relates, [1]);
  assert.deepEqual(blocked.blocked_by, [child.number]);
  assert.equal(child.parent, parent.number);
});

test("preview refuses what GitHub issues cannot hold or what the repo lacks, and writes nothing", () => {
  const world = githubWorld({ issues: [issueOf(1)] });
  const file = world.file("bad.json", [
    { slug: "a", type: "Task", subject: "[FE] A", description: TASK, labels: ["area:none"], assignee: "zed", merge: 1, fields: { Env: "Dev" } },
    { slug: "b", subject: "[FE] B", description: "x", status: "Done", parent: "later", precedes: [1] },
  ]);
  const shown = world.run(["preview", file]);
  assert.equal(shown.status, 1);
  assert.match(shown.stdout, /merge is not supported by the GitHub pack/);
  assert.match(shown.stdout, /GitHub issues have no custom fields/);
  assert.match(shown.stdout, /type "Task" needs organisation issue types, and acme has none/);
  assert.match(shown.stdout, /label area:none does not exist in acme\/app/);
  assert.match(shown.stdout, /zed cannot be assigned in acme\/app/);
  assert.match(shown.stdout, /status "Done" is not open, closed or a label/);
  assert.match(shown.stdout, /parent later is neither a known slug nor a draft earlier in the file/);
  assert.match(shown.stdout, /GitHub has no precedes link/);
  assert.deepEqual(world.writes(), []);
});

test("an issue changed on GitHub after the preview is not overwritten", () => {
  const world = githubWorld({ issues: [issueOf(1)] });
  const file = world.file("update.json", [{ slug: "issue-one", id: 1, subject: "[FE] Issue 1 renamed", description: "Body." }]);
  assert.equal(world.run(["preview", file]).status, 0);
  world.edit((db) => ({ ...db, issues: db.issues.map((issue) => ({ ...issue, updated_at: "2026-11-17T09:00:00Z" })) }));
  const refused = world.run(["apply", file]);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /refused: issue-one changed on GitHub since the preview/);
  assert.deepEqual(world.writes(), []);
  assert.equal(world.run(["preview", file]).status, 0);
  const applied = world.run(["apply", file]);
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.equal(world.db().issues[0].title, "[FE] Issue 1 renamed");
});

test("comment refuses a twin, previews without writing, then posts and reads back", () => {
  const world = githubWorld({ issues: [issueOf(5)] });
  const body = world.file("c.md", "Ready for test on dev.\n");
  const shown = world.run(["comment", "5", "--body-file", body]);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  assert.match(shown.stdout, /WRITE → github\.com · acme\/app : #5 1 comment; run again with --apply/);
  assert.deepEqual(world.writes(), []);
  const posted = world.run(["comment", "5", "--body-file", body, "--apply"]);
  assert.equal(posted.status, 0, posted.stdout + posted.stderr);
  assert.match(posted.stdout, /commented #5 comment \d+/);
  assert.match(world.run(["comment", "5", "--body-file", body]).stdout, /refused: #5 already has this comment/);
});

test("relation sets a parent through sub-issues, refuses a link already there and any type GitHub lacks", () => {
  const world = githubWorld({ issues: [issueOf(1), issueOf(2)] });
  const shown = world.run(["relation", "1", "2", "--type", "parent"]);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  assert.match(shown.stdout, /#2 parent none → #1/);
  assert.deepEqual(world.writes(), []);
  assert.equal(world.run(["relation", "1", "2", "--type", "parent", "--apply"]).status, 0);
  assert.equal(world.db().issues[1].parent, 1);
  assert.match(world.run(["relation", "1", "2", "--type", "parent"]).stdout, /refused: parent between #1 and #2 is already set/);
  assert.match(world.run(["relation", "1", "2", "--type", "follows"]).stderr, /relation takes --type parent, relates or blocks/);
});

test("get, list and pr-body read only; pr-body writes the qualified reference the runtime recognises", () => {
  const world = githubWorld({ issues: [issueOf(5, { body: TASK, labels: [{ name: "status:in-progress" }] }), issueOf(6), issueOf(7, { pull_request: {} })], state: process.env.TEDY_STATE_DIR });
  assert.equal(JSON.parse(world.run(["get", "5"]).stdout).number, 5);
  const listed = world.run(["list", "--status", "status:in-progress"]);
  assert.match(listed.stdout, /^#5 Issue \[status:in-progress\] unassigned - \[FE\] Issue 5\n1 issue\(s\) in acme\/app/m);
  assert.match(world.run(["list"]).stdout, /2 issue\(s\) in acme\/app/);
  const body = world.run(["pr-body", "5"]);
  assert.equal(body.status, 0, body.stderr);
  assert.equal(body.stdout, "acme/app#5\n<!-- task read at 2026-11-16T00:00:00Z -->\n");
  assert.deepEqual(github.linkedIds(body.stdout), [5]);
  assert.equal(runtime.generatedFor(body.stdout), "5");
  assert.equal(runtime.generatedFor(`${body.stdout}edited`), null);
  assert.match(world.run(["pr-body", "7"]).stderr, /#7 in acme\/app is a pull request, not an issue/);
  assert.deepEqual(world.writes(), []);
});

test("op-status hands the map's tracker to the GitHub runtime, which reads the issue from tracker.repo", () => {
  const world = githubWorld({ issues: [issueOf(5, { labels: [{ name: "status:in-progress" }] })] });
  const plan = world.run(["plan", "5", "--started"], { script: "op-status.mjs" });
  assert.equal(plan.status, 0, plan.stdout + plan.stderr);
  assert.match(plan.stdout, /^#5 Issue \[status:in-progress\] skip: already status:in-progress · \[FE\] Issue 5$/m);
  assert.ok(world.calls().some((args) => args.includes("repos/acme/app/issues/5")));
});

test("the merged sweep plans the user's own issue from a merged PR, and publish-batch runs the set item it wrote", () => {
  const mergedAt = new Date(Date.now() - 3_600_000).toISOString();
  const merged = { number: 30, title: "feat: empty state", body: "acme/app#5 and acme/app#6", state: "MERGED", baseRefName: "dev", mergedAt, createdAt: mergedAt, url: "https://github.com/acme/app/pull/30" };
  const world = githubWorld({ repos: [{ path: ".", role: "FE", branch: "dev" }], prs: [merged], issues: [issueOf(5, { labels: [{ name: "status:in-review" }], assignees: [{ login: "me", id: 1 }] }), issueOf(6, { labels: [{ name: "status:in-review" }], assignees: [{ login: "ana", id: 2 }] })] });
  const sweep = world.run([], { script: "merged-sweep.mjs" });
  assert.equal(sweep.status, 0, sweep.stdout + sweep.stderr);
  assert.match(sweep.stdout, /^update #5 Issue status:in-review → closed · merged \.#30$/m);
  assert.match(sweep.stdout, /^skip #6: assigned to someone else$/m);
  const batch = sweep.stdout.match(/^batch: (.+)$/m)[1];
  assert.deepEqual(JSON.parse(readFileSync(batch, "utf8")).items, [["github-issues.mjs", "set", "5", "--status", "closed", "--apply", "--lock", "status:in-review"]]);
  const summary = world.run([batch, "--summary"], { script: "publish-batch.mjs" });
  assert.match(summary.stdout, /1\) GitHub #5 set status=closed/);
  const shows = summary.stdout.split("\n")[0];
  assert.deepEqual(world.writes(), []);
  const ran = world.run([batch, "--shows", shows], { script: "publish-batch.mjs" });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.equal(world.db().issues[0].state, "closed");
  assert.equal(world.db().issues[1].state, "open");
});

test("doctor checks the tracker repo and names the flow's labels the repo lacks", () => {
  const world = githubWorld({ labels: ["status:in-progress"] });
  const doctor = world.run(["doctor"], { script: "project-map.mjs" });
  assert.match(doctor.stdout, /^ok tracker type: github$/m);
  assert.match(doctor.stdout, /^ok tracker repo: acme\/app issues on$/m);
  assert.match(doctor.stdout, /^warn status labels: acme\/app lacks status:in-review; a status move to one of them is refused until the label exists$/m);
  const unset = githubWorld({ tracker: { type: "github" } }).run(["doctor"], { script: "project-map.mjs" });
  assert.match(unset.stdout, /^fail tracker repo: no --repo and no tracker\.repo \(owner\/name\) in the project map$/m);
});

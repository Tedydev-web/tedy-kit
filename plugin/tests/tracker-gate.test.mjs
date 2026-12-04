import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { TRACKERS } from "../lib/tracker.mjs";
import { batchItems, planLines, sweepPlan } from "../lib/status-plan.mjs";
import { fakeTracker } from "./fake-tracker-for-tests.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

const gates = { ...ALL_GATES_ON, ghWrites: false };

function project(tracker) {
  const root = tempDir("tedy-tracker-gate-");
  const work = join(root, "w");
  const projects = join(root, "projects");
  mkdirSync(work);
  mkdirSync(projects);
  const map = { name: "w", paths: [work], repos: [{ path: ".", role: "FE" }], language: { pr_review: "en" }, ...(tracker === undefined ? {} : { tracker }) };
  writeFileSync(join(projects, "w.md"), `\`\`\`json\n${JSON.stringify(map)}\n\`\`\`\n`);
  return { work, projects };
}

const create = ({ work, projects }, body, trackers) => evaluate(`gh pr create --draft --body "${body}"`, work, { gates, projectsDir: projects, trackers });

test("a project with no tracker, or tracker: false, opens a PR with no reference and no tracker wording", () => {
  for (const tracker of [undefined, false]) {
    const result = create(project(tracker), "plain body");
    assert.equal(result.allow, true, JSON.stringify(result));
    assert.doesNotMatch(result.reason ?? "", /OP#|OpenProject|work package/);
  }
});

test("every registered pack makes a PR carry its reference or its no-item line, worded from the pack", () => {
  for (const adapter of Object.values(TRACKERS)) {
    const mapped = project({ type: adapter.type, instance: "https://tracker.example", project: 1 });
    const refused = create(mapped, "plain body");
    assert.equal(refused.allow, false, adapter.type);
    assert.ok(refused.reason.includes(`tracks work in ${adapter.label}, so every PR body carries its work package as \`${adapter.ref.example}\``), adapter.type);
    assert.ok(refused.reason.includes(`first line is \`${adapter.ref.noneExample}\``), adapter.type);
    assert.equal(create(mapped, `${adapter.ref.format(21)} fixes it`).allow, true, adapter.type);
    assert.equal(create(mapped, adapter.ref.noneExample.replace("<reason>", "spike only")).allow, true, adapter.type);
  }
  assert.match(create(project({ type: "openproject" }), "plain body").reason, /tracks work in OpenProject, so every PR body carries its work package as `OP#<id>`/);
});

test("a fake tracker added to the registry drives the same check with its own reference, with no core change", () => {
  const fake = project({ type: "fake" });
  const registry = { ...TRACKERS, fake: fakeTracker };
  const refused = create(fake, "OP#21 is not this tracker", registry);
  assert.equal(refused.allow, false);
  assert.match(refused.reason, /tracks work in Fake Tracker, so every PR body carries its work package as `GH-<n>`/);
  assert.match(refused.reason, /first line is `GH-none: <reason>`/);
  assert.equal(create(fake, "GH-12 fixes it", registry).allow, true);
  assert.equal(create(fake, "GH-none: spike only", registry).allow, true);
});

test("a pack that owns raw gh issue writes denies them in its projects even with ghWrites off, and only there", () => {
  const owned = project({ type: "github", repo: "acme/app" });
  for (const command of ["gh issue create --title x --body y", "gh issue comment 5 --body hi", "gh issue edit 5 --add-label status:in-review", "gh api -X POST repos/acme/app/issues/5/labels -f labels[]=x", "gh api graphql -f query='mutation { closeIssue(input: {issueId: \"I_1\"}) { clientMutationId } }'"]) {
    const result = evaluate(command, owned.work, { gates, projectsDir: owned.projects });
    assert.equal(result.allow, false, command);
    assert.match(result.reason, /tracks work in GitHub Issues, so every issue write .* goes through `github-issues\.mjs`/, command);
  }
  for (const command of ["gh issue view 5", "gh issue list --label status:in-review", "gh api repos/acme/app/issues/5"]) assert.equal(evaluate(command, owned.work, { gates, projectsDir: owned.projects }).allow, true, command);
  const other = project({ type: "openproject" });
  assert.equal(evaluate("gh issue create --title x --body y", other.work, { gates, projectsDir: other.projects }).allow, true);
  const unreadable = project({ type: "github" });
  writeFileSync(join(unreadable.projects, "w.md"), "```json\n{ not json\n```\n");
  assert.equal(evaluate("gh issue create --title x --body y", unreadable.work, { gates, projectsDir: unreadable.projects }).ask, true);
});

test("a map naming a tracker type with no pack asks instead of passing or refusing", () => {
  const result = create(project({ type: "jira" }), "plain body");
  assert.equal(result.ask, true);
  assert.match(result.reason, /unsupported tracker jira; registered: openproject/);
});

test("the status scripts say a map without a tracker has nothing to move, and exit 0", () => {
  for (const tracker of [undefined, false]) {
    const { work } = project(tracker);
    const profile = mappedProfile(work, undefined, tracker === undefined ? {} : { tracker });
    for (const [script, args] of [["op-status.mjs", ["plan", "21"]], ["merged-sweep.mjs", []]]) {
      const result = spawnSync(process.execPath, [join(PLUGIN, "scripts", script), ...args], { cwd: work, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: tempDir("tedy-tracker-state-") } });
      assert.equal(result.status, 0, `${script}: ${result.stderr}`);
      assert.match(result.stdout, /the map w has no tracker, so no work item status moves/);
    }
  }
});

test("a fake tracker's items run through the core plan, sweep and batch with its own commands and no lock", async () => {
  const tracker = { not_started: ["To do"], flow: { Issue: { start: "Doing", review: "Review", merged: ["Verified", "Done"], revert: "Doing" } } };
  const pr = { repo: "fe", number: 3, state: "merged", base: "main", integration: "main", title: "fix: fee", mergedAt: "2026-11-16T00:00:00Z" };
  const facts = (status) => ({ type: "Issue", status, authorRoles: [], started: false, assigneeIsAuthor: true, prs: [pr] });
  const issues = {
    7: { item: { id: 7, subject: "Fee shows twice", author: "Ann", assigneeId: "me" }, facts: facts("Review") },
    8: { item: { id: 8, subject: "Someone else's", author: "Bo", assigneeId: "bo" }, facts: facts("Review") },
  };
  const runtime = await fakeTracker.runtime();
  const ids = fakeTracker.linkedIds("GH-7 and GH-8, not OP#9");
  assert.deepEqual(ids, [7, 8]);
  const gathered = await Promise.all(ids.map(async (id) => ({ id, ...(await runtime.gatherFacts(id, { issues })) })));
  assert.deepEqual(planLines(gathered[0], tracker, runtime), [
    "#7 Issue [Review] → Verified → Done · merged: fe#3 · Fee shows twice",
    'node <plugin>/scripts/fake-tracker.mjs move 7 "Verified"',
    'node <plugin>/scripts/fake-tracker.mjs move 7 "Done"',
  ]);
  const { updates, skipped } = sweepPlan({ gathered, meId: await runtime.connect().me(), tracker });
  assert.deepEqual(skipped, [{ id: 8, why: "assigned to someone else" }]);
  assert.deepEqual(batchItems(updates, runtime), [
    ["fake-tracker.mjs", "move", "7", "Verified"],
    ["fake-tracker.mjs", "move", "7", "Done"],
  ]);
});

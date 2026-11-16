import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { TRACKERS } from "../lib/tracker.mjs";
import { planStatus } from "../lib/status-flow.mjs";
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

test("an OpenProject project still needs OP#<id> or the OP#none line, worded from its pack", () => {
  const op = project({ type: "openproject", instance: "https://op.example", project: 1 });
  const refused = create(op, "plain body");
  assert.equal(refused.allow, false);
  assert.match(refused.reason, /tracks work in OpenProject, so every PR body carries its work package as `OP#<id>`/);
  assert.match(refused.reason, /first line is `OP#none: <reason>`/);
  assert.equal(create(op, "OP#21 fixes it").allow, true);
  assert.equal(create(op, "OP#none: spike only").allow, true);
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
      const result = spawnSync("node", [join(PLUGIN, "scripts", script), ...args], { cwd: work, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: tempDir("tedy-tracker-state-") } });
      assert.equal(result.status, 0, `${script}: ${result.stderr}`);
      assert.match(result.stdout, /the map w has no tracker, so no work item status moves/);
    }
  }
});

test("the status flow plans a fake tracker's items from its own references, with no lock in the plan", () => {
  const tracker = { not_started: ["To do"], flow: { Issue: { start: "Doing", review: "Review", merged: "Done", revert: "Doing" } } };
  const body = "GH-7 fixes the fee";
  const pr = { number: 3, state: "merged", base: "main", integration: "main", title: "fix: fee", mergedAt: "2026-11-16T00:00:00Z" };
  assert.deepEqual(fakeTracker.linkedIds(body), [7]);
  assert.deepEqual(planStatus({ type: "Issue", status: "Review", authorRoles: [], started: false, assigneeIsAuthor: true, prs: [pr] }, tracker), { to: "Done", assign: null, event: "merged" });
});

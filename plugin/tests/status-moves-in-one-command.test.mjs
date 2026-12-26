import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordActionGrants } from "../lib/action-grant.mjs";
import { TRACKER, githubWorld, issueOf } from "./fake-github-issues-for-tests.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const REPOS = [{ path: ".", role: "FE", branch: "dev" }];
const LABELS = ["status:in-progress", "status:in-review"];

const at = (number, status, fields = {}) => issueOf(number, { labels: status === "open" ? [] : [{ name: status }], ...fields });
const pr = (body, fields = {}) => ({ number: 30, title: "fix: fee once", body, state: "OPEN", baseRefName: "dev", mergedAt: null, createdAt: "2026-12-26T00:00:00Z", url: "https://github.com/acme/app/pull/30", ...fields });
const planned = (world, ...args) => {
  const result = world.run(["plan", ...args], { script: "op-status.mjs" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout.trimEnd().split("\n");
};
const batches = (state) => (existsSync(join(state, "status-batches")) ? readdirSync(join(state, "status-batches")) : []);
const onlyBatch = (state) => {
  assert.equal(batches(state).length, 1);
  return batches(state)[0];
};
const itemsIn = (state) => JSON.parse(readFileSync(join(state, "status-batches", onlyBatch(state)), "utf8")).items;
const typed = (world, command) => spawnSync("sh", ["-c", command], { cwd: world.project, env: world.env, encoding: "utf8" });
const gateSays = (world, command) => {
  const gate = spawnSync(process.execPath, [join(SCRIPTS, "gate-dispatch.mjs")], { cwd: world.project, env: world.env, encoding: "utf8", input: JSON.stringify({ session_id: "s1", hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "t1", cwd: world.project, tool_input: { command } }) });
  assert.equal(gate.status, 0, gate.stderr);
  return gate.stdout.match(/"permissionDecision":"(\w+)"/)?.[1] ?? "none";
};
const statusOf = (world, number) => world.db().issues.find((one) => one.number === number).labels.map((label) => label.name).filter((name) => LABELS.includes(name)).join();
const approvals = (world, mode) => writeFileSync(join(world.env.TEDY_PROFILE_DIR, "config.json"), JSON.stringify({ language: { chat: "en" }, gates: { approvals: mode } }));

test("a plan ends in the one command that makes the move: the gate lets it through as printed, the item moves and the batch file goes", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5")], issues: [at(5, "status:in-progress")] });
  const lines = planned(world, "5");
  assert.equal(lines[0], "#5 Issue [status:in-progress] → status:in-review · review: .#30 · [FE] Issue 5");
  const file = join(world.env.TEDY_STATE_DIR, "status-batches", onlyBatch(world.env.TEDY_STATE_DIR));
  assert.equal(lines.at(-1), `node ${SCRIPTS}publish-batch.mjs ${file} --moves "Publish 1 items under your name: 1) GitHub #5 set status=status:in-review"`);
  assert.deepEqual(lines.filter((line) => line.startsWith("node ")), [lines.at(-1)]);
  assert.deepEqual(itemsIn(world.env.TEDY_STATE_DIR), [["github-issues.mjs", "set", "5", "--status", "status:in-review", "--apply", "--lock", "status:in-progress"]]);
  assert.deepEqual(world.writes(), []);
  assert.equal(gateSays(world, lines.at(-1)), "allow");
  const ran = typed(world, lines.at(-1));
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.equal(statusOf(world, 5), "status:in-review");
  assert.deepEqual(batches(world.env.TEDY_STATE_DIR), []);
});

test("several items move in one command: a skipped one stays out of it and a repeated id counts once", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5, acme/app#6 and acme/app#7")], issues: [at(5, "status:in-progress"), at(6, "open"), at(7, "status:in-review")] });
  const lines = planned(world, "5", "6", "7", "5");
  assert.deepEqual(lines.slice(0, 3).map((line) => line.split(" · ")[0]), ["#5 Issue [status:in-progress] → status:in-review", "#6 Issue [open] → status:in-review", "#7 Issue [status:in-review] skip: already status:in-review"]);
  assert.deepEqual(itemsIn(world.env.TEDY_STATE_DIR).map((item) => item[2]), ["5", "6"]);
  const ran = typed(world, lines.at(-1));
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.deepEqual([5, 6, 7].map((number) => statusOf(world, number)), ["status:in-review", "status:in-review", "status:in-review"]);
});

test("the command is refused in a folder of another project, where the same number is another issue, and runs in any folder of its own", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5")], issues: [at(5, "status:in-progress")] });
  const command = planned(world, "5").at(-1);
  const calls = world.calls().length;
  const [other, unmapped, inside] = [tempDir("tedy-other-project-"), tempDir("tedy-no-project-"), join(world.project, "src")];
  mkdirSync(inside);
  writeFileSync(join(world.env.TEDY_PROFILE_DIR, "projects", "other.json"), JSON.stringify({ name: "w", paths: [other], repos: REPOS, language: { pr_review: "en" }, tracker: TRACKER }));
  const runIn = (cwd, line = command) => spawnSync("sh", ["-c", line], { cwd, env: world.env, encoding: "utf8" });
  for (const [cwd, why] of [[other, "belongs to other"], [unmapped, "has no project map"]]) {
    const refused = runIn(cwd);
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.ok(refused.stderr.includes(`the batch was planned in the project w, and this folder ${why}; run the command in the folder the plan ran in, or plan again there\nrefused by publish-batch: nothing was written`), refused.stderr);
  }
  assert.equal(world.calls().length, calls);
  assert.equal(runIn(inside).status, 0);
  assert.equal(statusOf(world, 5), "status:in-review");
  world.edit((db) => ({ ...db, issues: [at(5, "status:in-progress")] }));
  assert.equal(runIn(other, runIn(other, `node ${SCRIPTS}op-status.mjs plan 5`).stdout.trimEnd().split("\n").at(-1)).status, 0);
  assert.equal(statusOf(world, 5), "status:in-review");
});

test("an item that cannot be read is named and does not keep the others from their command", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5 and acme/app#6")], issues: [at(5, "status:in-progress"), at(6, "status:in-progress")] });
  const result = world.run(["plan", "5", "77", "6"], { script: "op-status.mjs" });
  assert.equal(result.status, 1);
  const lines = result.stdout.trimEnd().split("\n");
  assert.match(lines[1], /^#77 not planned: .*Not Found/);
  assert.deepEqual(itemsIn(world.env.TEDY_STATE_DIR).map((item) => item[2]), ["5", "6"]);
  assert.equal(typed(world, lines.at(-1)).status, 0);
  assert.deepEqual([5, 6].map((number) => statusOf(world, number)), ["status:in-review", "status:in-review"]);
});

test("a plan with nothing to move, and a preview of a merge, print no command and write no file", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5")], issues: [at(5, "status:in-review")] });
  assert.deepEqual(planned(world, "5"), ["#5 Issue [status:in-review] skip: already status:in-review · [FE] Issue 5"]);
  spawnSync("git", ["init", "-q", world.project]);
  assert.deepEqual(planned(world, "5", "--merging", "30"), ["#5 Issue [status:in-review] → closed · merged: .#30 · [FE] Issue 5"]);
  assert.deepEqual(batches(world.env.TEDY_STATE_DIR), []);
  assert.deepEqual(world.writes(), []);
});

test("an item that changed after the plan is refused at its lock, also once a second plan of the same item lies beside the first", () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5")], issues: [at(5, "open")] });
  const command = planned(world, "5").at(-1);
  world.edit((db) => ({ ...db, issues: [at(5, "status:in-progress")] }));
  const refused = typed(world, command);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /refused: #5 is status:in-progress, not the previewed open/);
  const first = onlyBatch(world.env.TEDY_STATE_DIR);
  const second = planned(world, "5").at(-1);
  assert.notEqual(second, command);
  assert.equal(typed(world, command).status, 1);
  assert.equal(statusOf(world, 5), "status:in-progress");
  assert.equal(typed(world, second).status, 0);
  assert.equal(statusOf(world, 5), "status:in-review");
  assert.deepEqual(batches(world.env.TEDY_STATE_DIR), [first]);
});

const strictWorld = () => {
  const world = githubWorld({ repos: REPOS, prs: [pr("acme/app#5")], issues: [at(5, "status:in-progress")] });
  world.env.TEDY_SESSION_ID = "s1";
  approvals(world, "strict");
  const lines = planned(world, "5");
  return { world, command: lines.find((line) => line.startsWith("node ")), last: lines.at(-1) };
};

test("in strict mode the plan's command is held as printed, and as --moves too", () => {
  const { world, command } = strictWorld();
  assert.match(command, /^node \S+publish-batch\.mjs \S+status-batches\/[0-9a-f]{12}\.json --shows "Publish 1 items under your name: 1\) GitHub #5 set status=status:in-review"$/);
  assert.equal(gateSays(world, command), "deny");
  assert.equal(gateSays(world, command.replace("--shows", "--moves")), "deny");
  assert.deepEqual(world.writes(), []);
});

test("in strict mode a yes on the approval code that the plan printed lets its command through once", () => {
  const { world, command, last } = strictWorld();
  const [, token] = last.match(/^Approval token: \[AP-([0-9a-f]{8})\]/);
  const question = `Move #5? [AP-${token}]`;
  recordActionGrants({ session_id: "s1", tool_use_id: "q1", tool_input: { questions: [{ question, options: [{ label: "(Recommended) Move it" }, { label: "Hold" }] }] }, tool_response: { answers: { [question]: "(Recommended) Move it" } } }, { state: world.env.TEDY_STATE_DIR });
  assert.equal(gateSays(world, command), "allow");
  assert.equal(gateSays(world, command), "deny");
  assert.equal(typed(world, command).status, 0);
  assert.equal(statusOf(world, 5), "status:in-review");
  assert.deepEqual(batches(world.env.TEDY_STATE_DIR), []);
});

const NAMES = ["New", "In progress", "Merged/Code Review", "Fixed (Dev Done)", "Closed"];
const STATUSES = NAMES.map((name, index) => ({ name, isClosed: name === "Closed", _links: { self: { href: `/api/v3/statuses/${index + 1}` } } }));
const PEOPLE = { 9: "Tess Ter", 140: "Dev One" };
const person = (id) => ({ href: `/api/v3/users/${id}`, title: PEOPLE[id] });

async function openProjectWorld({ ids, status, roles, merged }) {
  const work = Object.fromEntries(ids.map((id) => [id, { id, status, assignee: 140, lockVersion: 4 }]));
  const writes = [];
  const show = (row) => ({ id: row.id, subject: `Bug ${row.id}`, lockVersion: row.lockVersion, updatedAt: "2026-12-24T01:00:00Z", _links: { type: { title: "Bug" }, status: { title: row.status }, author: person(9), assignee: person(row.assignee), project: { href: "/api/v3/projects/183" }, priority: { title: "Normal" } } });
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const path = new URL(request.url, "http://x").pathname;
      const send = (data, code = 200) => response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(data));
      const list = (elements) => send({ total: elements.length, _embedded: { elements } });
      if (path === "/api/v3/statuses") return list(STATUSES);
      if (path === "/api/v3/memberships") return list([{ _links: { roles: roles.map((title) => ({ title })) } }]);
      if (path.endsWith("/available_assignees")) return list(Object.keys(PEOPLE).map((id) => ({ name: PEOPLE[id], _links: { self: person(id) } })));
      if (path.endsWith("/types") || path === "/api/v3/priorities") return list([]);
      if (path.endsWith("/form")) return send({ _embedded: { validationErrors: {} } });
      const row = work[path.match(/^\/api\/v3\/work_packages\/(\d+)$/)?.[1]];
      if (!row) return send({}, 404);
      if (request.method === "PATCH") {
        const wanted = JSON.parse(body);
        if (wanted.lockVersion !== row.lockVersion) return send({ message: "updated in the meantime" }, 409);
        row.status = STATUSES.find((one) => one._links.self.href === wanted._links?.status?.href)?.name ?? row.status;
        row.assignee = Number(wanted._links?.assignee?.href?.split("/").pop() ?? row.assignee);
        row.lockVersion += 1;
        writes.push(`#${row.id} ${row.status} ${PEOPLE[row.assignee]}`);
      }
      return send(show(row));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = tempDir("tedy-status-moves-");
  const project = join(root, "shop");
  const bin = join(root, "bin");
  for (const dir of [project, bin, join(root, ".config", "op")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".config", "op", "config.json"), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, token: "test-" + "token-value" }));
  const done = "2026-12-25T00:00:00Z";
  writeFileSync(join(root, "prs.json"), JSON.stringify([{ number: 7, title: "fix: fee once", body: ids.map((id) => `OP#${id}`).join(" "), state: merged ? "MERGED" : "OPEN", baseRefName: "dev", mergedAt: merged ? done : null, url: "https://github.com/acme/shop/pull/7" }]));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\ncat "${join(root, "prs.json")}"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const flow = { Bug: { start: "In progress", review: "Merged/Code Review", merged: ["Fixed (Dev Done)", "Closed"], revert: "In progress", by_role: { Tester: { merged: "Fixed (Dev Done)", assign: "author" } } } };
  const profile = mappedProfile(project, { language: { chat: "en" } }, { repos: REPOS, tracker: { type: "openproject", project: 183, not_started: ["New"], flow } });
  const env = { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(root, "state") };
  const shell = (command) => new Promise((resolve) => execFile("sh", ["-c", command], { cwd: project, env, encoding: "utf8" }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr })));
  const plan = async (...args) => {
    const out = await shell(`node ${SCRIPTS}op-status.mjs plan ${args.join(" ")}`);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    return out.stdout.trimEnd().split("\n");
  };
  return { work, writes, state: env.TEDY_STATE_DIR, plan, shell, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("on OpenProject a merged list of two steps runs in order from one command, each at the lock the step before it left", async () => {
  const world = await openProjectWorld({ ids: [21], status: "Merged/Code Review", roles: ["Developer"], merged: true });
  try {
    const lines = await world.plan("21");
    assert.equal(lines[0], "#21 Bug [Merged/Code Review] → Fixed (Dev Done) → Closed · merged: .#7 · Bug 21");
    const ran = await world.shell(lines.at(-1));
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.deepEqual(world.writes, ["#21 Fixed (Dev Done) Dev One", "#21 Closed Dev One"]);
    assert.deepEqual(batches(world.state), []);
  } finally {
    await world.close();
  }
});

test("on OpenProject a tester's bug goes back to its author in the same command, and the plan line names them", async () => {
  const world = await openProjectWorld({ ids: [21], status: "Merged/Code Review", roles: ["Tester"], merged: true });
  try {
    const lines = await world.plan("21");
    assert.equal(lines[0], "#21 Bug [Merged/Code Review] → Fixed (Dev Done), assign Tess Ter · merged: .#7 · Bug 21");
    const ran = await world.shell(lines.at(-1));
    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.deepEqual(world.writes, ["#21 Fixed (Dev Done) Tess Ter"]);
  } finally {
    await world.close();
  }
});

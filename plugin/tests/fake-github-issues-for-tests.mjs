import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";

const FAKE_GH = `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.GH_LOG, JSON.stringify(args) + "\\n");
const db = JSON.parse(readFileSync(process.env.GH_STATE, "utf8"));
const save = () => writeFileSync(process.env.GH_STATE, JSON.stringify(db));
const notFound = () => { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); };
const stamp = () => { db.clock = (db.clock ?? 0) + 1; return new Date(Date.parse("2026-11-17T00:00:00Z") + db.clock * 1000).toISOString().replace(".000", ""); };
if (args[0] === "auth" && args[1] === "status") process.exit(0);
if (args[0] === "pr" && args[1] === "list") {
  const wanted = args[args.indexOf("--state") + 1];
  process.stdout.write(JSON.stringify((db.prs ?? []).filter((pr) => wanted === "all" || pr.state.toLowerCase() === wanted)));
  process.exit(0);
}
const refuse = () => { process.stderr.write("gh: Validation Failed (HTTP 422)\\n"); process.exit(1); };
if (args[0] !== "api" || args[1] !== "-X") { process.stderr.write("fake gh: unsupported " + args.join(" ") + "\\n"); process.exit(3); }
const method = args[2];
const [path, query = ""] = args[3].split("?");
const params = new URLSearchParams(query);
const input = args.includes("--input") ? JSON.parse(readFileSync(0, "utf8")) : null;
const out = (value) => { save(); process.stdout.write(value === undefined ? "" : JSON.stringify(args.includes("--slurp") ? [value] : value)); process.exit(0); };
const issue = (number) => db.issues.find((one) => one.number === Number(number)) ?? notFound();
const byId = (id) => db.issues.find((one) => one.id === Number(id)) ?? notFound();
const touch = (one) => { one.updated_at = stamp(); };
const parts = path.split("/");
if (path === "user") out(db.me);
if (parts[0] === "orgs" && parts[2] === "issue-types") out(db.types ?? notFound());
if (parts[0] !== "repos" || \`\${parts[1]}/\${parts[2]}\` !== db.repo.full_name) notFound();
const rest = parts.slice(3);
if (!rest.length) out(db.repo);
if (rest[0] === "labels") out(rest[1] ? db.labels.find((name) => name === decodeURIComponent(rest[1])) ? { name: decodeURIComponent(rest[1]) } : notFound() : db.labels.map((name) => ({ name })));
if (rest[0] === "assignees") out(db.assignable.includes(rest[1]) ? undefined : notFound());
if (rest[0] === "milestones") out(db.milestones ?? []);
if (rest[0] !== "issues") notFound();
if (rest[1] === "comments") out(db.comments.find((one) => one.id === Number(rest[2])) ?? notFound());
if (rest.length === 1 && method === "GET") {
  const state = params.get("state") ?? "open";
  out(db.issues.filter((one) => (state === "all" || one.state === state) && (!params.get("labels") || one.labels.some((label) => label.name === params.get("labels"))) && (!params.get("assignee") || one.assignees.some((one_) => one_.login === params.get("assignee")))));
}
if (rest.length === 1 && method === "POST") {
  const number = db.issues.reduce((top, one) => Math.max(top, one.number), 0) + 1;
  const created = { number, id: 9000 + number, title: input.title, body: input.body, state: "open", labels: (input.labels ?? []).map((name) => ({ name })), assignees: (input.assignees ?? []).map((login) => ({ login, id: db.ids[login] })), milestone: input.milestone ? { number: input.milestone, title: (db.milestones ?? []).find((one) => one.number === input.milestone)?.title } : null, type: input.type ? { name: input.type } : null, user: { login: db.me.login }, author_association: "OWNER", updated_at: stamp() };
  db.issues.push(created);
  out(created);
}
const target = issue(rest[1]);
if (rest.length === 2 && method === "GET") out(target);
if (rest.length === 2 && method === "PATCH") {
  if (input.title !== undefined) target.title = input.title;
  if (input.body !== undefined) target.body = input.body;
  if (input.state) target.state = input.state;
  if (input.state_reason) target.state_reason = input.state_reason;
  if (input.assignees) target.assignees = input.assignees.map((login) => ({ login, id: db.ids[login] }));
  if (input.type) target.type = { name: input.type };
  touch(target);
  out(target);
}
if (rest[2] === "labels" && method === "POST") { for (const name of input.labels) if (!target.labels.some((label) => label.name === name)) target.labels.push({ name }); touch(target); out(target.labels); }
if (rest[2] === "labels" && method === "DELETE") { target.labels = target.labels.filter((label) => label.name !== decodeURIComponent(rest[3])); touch(target); out(target.labels); }
if (rest[2] === "comments" && method === "GET") out(db.comments.filter((one) => one.issue === target.number));
if (rest[2] === "comments" && method === "POST") { const made = { id: 500 + db.comments.length, issue: target.number, body: input.body }; db.comments.push(made); touch(target); out(made); }
if (rest[2] === "parent") out(target.parent ? issue(target.parent) : notFound());
if (rest[2] === "sub_issues" && method === "GET") out(db.issues.filter((one) => one.parent === target.number));
if (rest[2] === "sub_issues" && method === "POST") { const child = byId(input.sub_issue_id); if (child.parent === target.number) refuse(); if (child.parent && !input.replace_parent) { process.stderr.write("gh: Validation Failed (HTTP 422)\\n"); process.exit(1); } child.parent = target.number; out(target); }
if (rest[2] === "relates_to" && method === "GET") out((target.relates ?? []).map(issue));
if (rest[2] === "relates_to" && method === "POST") { if ((target.relates ?? []).includes(byId(input.issue_id).number)) refuse(); target.relates = [...(target.relates ?? []), byId(input.issue_id).number]; out(target); }
if (rest[2] === "dependencies" && method === "GET") out((target.blocked_by ?? []).map(issue));
if (rest[2] === "dependencies" && method === "POST") { if ((target.blocked_by ?? []).includes(byId(input.issue_id).number)) refuse(); target.blocked_by = [...(target.blocked_by ?? []), byId(input.issue_id).number]; out(target); }
notFound();
`;

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const BIN = tempDir("tedy-gh-issues-bin-");
writeFileSync(join(BIN, "gh"), FAKE_GH);
chmodSync(join(BIN, "gh"), 0o755);

export const FLOW = { start: "status:in-progress", review: "status:in-review", merged: "closed", revert: "status:in-progress" };
export const TRACKER = { type: "github", repo: "acme/app", flow: { Task: FLOW, Issue: FLOW }, not_started: ["open"] };

export const issueOf = (number, fields = {}) => ({ number, id: 9000 + number, title: `[FE] Issue ${number}`, body: "", state: "open", labels: [], assignees: [], milestone: null, type: null, user: { login: "me" }, author_association: "OWNER", updated_at: "2026-11-16T00:00:00Z", ...fields });

export function githubWorld({ issues = [], labels = ["status:in-progress", "status:in-review", "area:fe"], tracker = TRACKER, types = null, milestones = [], prs = [], repos = [], state = tempDir("tedy-gh-issues-state-") } = {}) {
  const project = tempDir("tedy-gh-issues-project-");
  const profile = mappedProfile(project, { language: { chat: "en" } }, { repos, language: { pr_review: "en" }, tracker });
  const db = join(tempDir("tedy-gh-issues-db-"), "db.json");
  writeFileSync(db, JSON.stringify({ me: { login: "me", id: 1 }, ids: { me: 1, ana: 2 }, assignable: ["me", "ana"], repo: { full_name: "acme/app", has_issues: true }, labels, types, milestones, issues, prs, comments: [] }));
  const log = join(tempDir("tedy-gh-issues-log-"), "log");
  writeFileSync(log, "");
  const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, GH_STATE: db, GH_LOG: log, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state };
  const run = (args, { script = "github-issues.mjs" } = {}) => {
    const result = spawnSync(process.execPath, [join(PLUGIN, "scripts", script), ...args], { cwd: project, env, encoding: "utf8", timeout: 30000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const file = (name, value) => {
    mkdirSync(join(project, "plans"), { recursive: true });
    const path = join(project, "plans", name);
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
    return path;
  };
  return {
    project,
    env,
    run,
    file,
    db: () => JSON.parse(readFileSync(db, "utf8")),
    edit: (change) => writeFileSync(db, JSON.stringify(change(JSON.parse(readFileSync(db, "utf8"))))),
    calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    writes: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((args) => args[0] !== "pr" && args[2] !== "GET"),
  };
}

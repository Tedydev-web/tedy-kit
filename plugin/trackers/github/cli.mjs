import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolveMap } from "../../lib/project-map.mjs";
import { secretShaped } from "../../lib/public-scan.mjs";
import { findUnsafeUnicode, stripTerminalControls } from "../../lib/unicode-safety.mjs";
import { findBareFigmaNodeIds } from "../../lib/draft-prose-lint.mjs";
import { approvalLines, renderRollbackItem } from "../../lib/publish-approval-render.mjs";
import { withRecords } from "../../lib/record-lock.mjs";
import { describePin } from "../../lib/source-pins.mjs";
import { exitAfterOutput } from "../../lib/cli-exit.mjs";
import { recordUndo } from "../../lib/undo.mjs";
import { api, apiPages, unlessMissing } from "./gh.mjs";
import { CLOSED, OPEN, RELATIONS, assignable, describe, missingLabels, prBodyFrom, readIssue, recordPrBody, repoOf, statusLabels, statusOf, typeOf, writeStatus } from "./issues.mjs";
import { apply, pinText, planWrites, preview, readSidecar, recheckLinks, sidecarPath, writeSidecar } from "./drafts.mjs";

const NUMBER = /^\d+$/;
const NOT_HERE = { accountable: "GitHub issues have no Accountable; use --assignee", priority: "GitHub issues have no priority; use a label", estimate: "the estimate lives in the issue body; update it through a drafts file", start: "the start date lives in the issue body; update it through a drafts file", due: "the due date lives in the issue body; update it through a drafts file" };
const USAGE = "usage: github-issues.mjs get <n> [--comments] [--sub-issues] [--parent] | get <api path> | list [--parent <n>] [--assignee <login>] [--status open|closed|<label>] [--type <name>] | preview <drafts.json> [--pinned-at <ledger>] | apply <drafts.json> | set <n> [--status <open|closed|label>] [--assignee <login>] [--apply --lock <status>] | comment <n> --body-file <file> [--pinned-at <ledger>] [--apply] | relation <from> <to> --type parent|relates|blocks [--apply] | pr-body <n> | rollback [--apply]; every command takes --repo <owner/name> to override the map's tracker.repo";

const lineOf = (issue, labels) => stripTerminalControls(`#${issue.number} ${typeOf(issue)} [${statusOf(issue, labels)}] ${(issue.assignees ?? []).map((one) => one.login).join(",") || "unassigned"} ${issue.milestone?.title ?? "-"} ${issue.title}`);
const writeLine = (repo, what, rerun) => `WRITE → github.com · ${repo} : ${what}; run again with ${rerun}`;

function get(repo, target, flags) {
  if (!NUMBER.test(target)) {
    if (!/^\/?[\w.-]+\//.test(target)) throw new Error(`get takes an issue number or an API path such as repos/<owner>/<name>/labels, not "${target}"`);
    return [target.replace(/^\//, "")];
  }
  const base = `repos/${repo}/issues/${target}`;
  const parts = [["comments", "comments"], ["sub-issues", "sub_issues"], ["parent", "parent"]].filter(([flag]) => flags[flag] !== undefined).map(([, part]) => `${base}/${part}`);
  return parts.length ? parts : [base];
}

function list(repo, flags, labels) {
  const status = flags.status === undefined ? undefined : String(flags.status);
  const query = new URLSearchParams({ per_page: "100", state: status === OPEN || (status && status !== CLOSED) ? "open" : status === CLOSED ? "closed" : "all" });
  if (status && status !== OPEN && status !== CLOSED) query.set("labels", status);
  if (flags.assignee !== undefined) query.set("assignee", String(flags.assignee));
  if (flags.type !== undefined) query.set("type", String(flags.type));
  if (flags.parent !== undefined && !NUMBER.test(String(flags.parent))) throw new Error(`--parent takes an issue number, not "${flags.parent}"`);
  const issues = (flags.parent === undefined ? apiPages(`repos/${repo}/issues?${query}`) : apiPages(`repos/${repo}/issues/${flags.parent}/sub_issues?per_page=100`)).filter((issue) => !issue.pull_request);
  for (const issue of issues) console.log(lineOf(issue, labels));
  console.log(`${issues.length} issue(s) in ${repo}`);
  return 0;
}

function quickSet(repo, number, flags, labels, recorded) {
  const unsupported = Object.keys(NOT_HERE).filter((key) => flags[key] !== undefined);
  if (unsupported.length) {
    console.error(`refused: ${unsupported.map((key) => `--${key}: ${NOT_HERE[key]}`).join("; ")}`);
    return 2;
  }
  if (flags.status === undefined && flags.assignee === undefined) throw new Error("nothing to set; pass --status or --assignee");
  const current = readIssue(repo, number);
  const before = statusOf(current, labels);
  const errors = [];
  if (flags.status !== undefined && flags.status !== OPEN && flags.status !== CLOSED && !labels.has(flags.status)) errors.push(`status "${flags.status}" is not open, closed or a label in the map's tracker.flow`);
  else if (labels.has(flags.status) && missingLabels(repo, [flags.status]).length) errors.push(`label ${flags.status} does not exist in ${repo}`);
  if (flags.assignee !== undefined && flags.assignee !== "none" && !assignable(repo, flags.assignee)) errors.push(`${flags.assignee} cannot be assigned in ${repo}`);
  const changes = [flags.status === undefined ? null : `status ${before} → ${flags.status}`, flags.assignee === undefined ? null : `assignee ${(current.assignees ?? []).map((one) => one.login).join(",") || "none"} → ${flags.assignee}`].filter(Boolean);
  console.log(`${describe(current, labels)} | ${changes.join(", ")} | ${errors.length ? `form errors: ${errors.join("; ")}` : "form ok"} | lock ${before}`);
  if (errors.length) return 1;
  if (flags.apply === undefined) {
    console.log(writeLine(repo, `#${number} 1 update`, `--apply --lock "${before}"`));
    return 0;
  }
  if (flags.lock !== before) {
    console.log(`refused: #${number} is ${before}, not the previewed ${flags.lock}; read the issue, then preview again`);
    return 1;
  }
  if (flags.status !== undefined) writeStatus(repo, current, flags.status, labels);
  if (flags.assignee !== undefined) api(`repos/${repo}/issues/${number}`, { method: "PATCH", body: { assignees: flags.assignee === "none" ? [] : [flags.assignee] } });
  recorded();
  const read = readIssue(repo, number);
  const assignees = (read.assignees ?? []).map((one) => one.login);
  try {
    const prevAssignee = (current.assignees ?? []).map((one) => one.login)[0] ?? "none";
    const restoreFlags = [
      ...(flags.status !== undefined ? ["--status", String(before)] : []),
      ...(flags.assignee !== undefined ? ["--assignee", prevAssignee] : []),
      "--repo",
      repo,
    ];
    recordUndo({
      kind: "tracker-set",
      script: "github-issues.mjs",
      args: ["set", String(number), ...restoreFlags, "--apply", "--lock", String(statusOf(read, labels))],
      summary: `GH ${repo}#${number} ${changes.join(", ")}`,
      cwd: process.cwd(),
    });
  } catch {}
  console.log(`set ${describe(read, labels)} assignee ${assignees.join(",") || "none"}`);
  return (flags.status === undefined || statusOf(read, labels) === flags.status) && (flags.assignee === undefined || (flags.assignee === "none" ? assignees.length === 0 : assignees.includes(flags.assignee))) ? 0 : 1;
}

async function comment(repo, number, flags, recorded) {
  const file = flags["body-file"];
  if (typeof file !== "string") throw new Error("comment needs --body-file <file>");
  const text = readFileSync(file, "utf8");
  const body = text.trim();
  if (!body) throw new Error("comment body is empty");
  if (body.split("\n").some(secretShaped)) {
    console.log("refused: credential-shaped text in the comment body; remove it");
    return 1;
  }
  const unsafeUni = findUnsafeUnicode(body);
  if (unsafeUni.length) {
    console.log(`refused: unsafe invisible/Bidi Unicode (${unsafeUni[0].kind} ${unsafeUni[0].codePoint} at line ${unsafeUni[0].line}) in the comment body; remove it`);
    return 1;
  }
  const bareFigma = findBareFigmaNodeIds(body, { stripCode: true });
  if (bareFigma.length) {
    console.log(`refused: bare Figma node id(s) ${bareFigma.slice(0, 3).join(", ")} in the comment body; link the Figma frame URL instead`);
    return 1;
  }
  const current = readIssue(repo, number);
  const same = () => apiPages(`repos/${repo}/issues/${number}/comments?per_page=100`).find((one) => (one.body ?? "").trim() === body);
  const twin = same();
  if (twin) {
    console.log(`refused: #${number} already has this comment as ${twin.id}`);
    return 1;
  }
  console.log(`#${current.number} "${current.title}" | comment of ${body.length} characters`);
  if (flags.apply === undefined) {
    const pins = await pinText(file, text, body, flags["pinned-at"]);
    if (!pins) return 1;
    console.log(pins.length ? pins.map(describePin).join("\n") : "pinned: no repo in the project map and no Figma or Google Doc link in the text");
    console.log(writeLine(repo, `#${number} 1 comment`, "--apply"));
    return 0;
  }
  if (!(await recheckLinks(file, `github-issues.mjs comment ${number} --body-file ${file}`, [body]))) return 1;
  const posted = api(`repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body } });
  recorded();
  const read = unlessMissing(() => api(`repos/${repo}/issues/comments/${posted.id}`));
  const ok = (read?.body ?? "").trim() === body;
  console.log(ok ? `commented #${number} comment ${posted.id}` : `posted but not found on read-back; open #${number} and check`);
  return ok ? 0 : 1;
}

function relation(repo, from, to, flags, recorded) {
  const kind = RELATIONS[flags.type];
  if (!kind) throw new Error(`relation takes --type parent, relates or blocks, not "${flags.type}"; GitHub has no other link between issues`);
  readIssue(repo, from);
  readIssue(repo, to);
  if (kind.current(repo, from, to)) {
    console.log(`refused: ${flags.type} between #${from} and #${to} is already set; nothing to write`);
    return 1;
  }
  console.log(kind.shown(repo, from, to));
  if (flags.apply === undefined) {
    console.log(writeLine(repo, "1 relation", "--apply"));
    return 0;
  }
  kind.write(repo, from, to);
  recorded();
  const ok = kind.current(repo, from, to);
  console.log(ok ? `set ${flags.type} #${from} → #${to}` : `written, but the read-back does not show it; open #${to} and check`);
  return ok ? 0 : 1;
}

function rollback(repo, flags, labels, recorded) {
  if (flags.delete !== undefined) {
    console.log("refused: GitHub deletes an issue only through an admin GraphQL mutation this pack does not run; close the issues with rollback --apply, and delete them by hand if they must go");
    return 1;
  }
  const path = sidecarPath(repo);
  const last = JSON.parse(readSidecar(path))._last_apply;
  if (!last?.created?.length) {
    console.log("nothing to roll back: the last apply created no issue");
    return 0;
  }
  const issues = last.created.map((number) => readIssue(repo, number));
  const touched = issues.filter((issue) => new Date(issue.updated_at).getTime() > new Date(last.at).getTime() + 60_000);
  console.log(`rollback of the apply at ${last.at}: close ${issues.length} issue(s) it created; nothing else is touched`);
  for (const issue of issues) console.log(`  ${describe(issue, labels)} updated ${issue.updated_at}${touched.includes(issue) ? " changed after the apply" : ""}`);
  if (flags.apply === undefined) {
    console.log(approvalLines(issues.map((issue) => renderRollbackItem({ id: issue.number, subject: issue.title }))));
    console.log(writeLine(repo, `${issues.length} close`, "--apply"));
    return 0;
  }
  const failed = [];
  for (const issue of issues.toReversed()) {
    try {
      if (issue.state !== CLOSED) api(`repos/${repo}/issues/${issue.number}`, { method: "PATCH", body: { state: CLOSED, state_reason: "not_planned" } });
      recorded();
    } catch (error) {
      console.log(`  ! #${issue.number} close failed: ${error.message}`);
      failed.push(issue.number);
    }
  }
  const mapping = JSON.parse(readSidecar(path));
  if (failed.length) mapping._last_apply = { ...mapping._last_apply, created: failed };
  else delete mapping._last_apply;
  writeSidecar(path, JSON.stringify(mapping, null, 2));
  console.log(`close ${issues.length - failed.length}/${issues.length}${failed.length ? "; the failed ones stay recorded, run rollback again to retry them" : ""}`);
  return failed.length ? 1 : 0;
}

export const flagsOf = (args) => Object.fromEntries(args.flatMap((arg, index) => (arg.startsWith("--") ? [[arg.slice(2), args[index + 1] === undefined || args[index + 1].startsWith("--") ? true : args[index + 1]]] : [])));

async function main(input) {
  const [command, target, ...rest] = input;
  const args = command === "rollback" || command === "list" ? [target, ...rest].filter((arg) => arg !== undefined) : rest;
  const flags = flagsOf(args);
  const map = resolveMap(process.cwd())?.map;
  const repo = repoOf(map?.tracker, flags);
  const labels = statusLabels(map?.tracker);
  const record = (number) => `github:${repo.toLowerCase()}:issue:${number}`;
  const writing = (keys, write) => withRecords(flags.apply === undefined ? [] : keys, write);
  if (command === "get" && target) {
    for (const path of get(repo, target, flags)) console.log(stripTerminalControls(JSON.stringify(api(path), null, 1)));
    return 0;
  }
  if (command === "list") return list(repo, flags, labels);
  if (command === "set" && NUMBER.test(target ?? "")) return writing([record(target)], (recorded) => quickSet(repo, Number(target), flags, labels, recorded));
  if (command === "comment" && NUMBER.test(target ?? "")) return writing([record(target)], (recorded) => comment(repo, Number(target), flags, recorded));
  if (command === "relation" && NUMBER.test(target ?? "") && NUMBER.test(rest[0] ?? "")) return writing([record(target), record(rest[0])], (recorded) => relation(repo, Number(target), Number(rest[0]), flags, recorded));
  if (command === "pr-body" && NUMBER.test(target ?? "")) {
    const body = prBodyFrom(repo, readIssue(repo, target));
    recordPrBody(body, target);
    process.stdout.write(body);
    return 0;
  }
  if (command === "rollback") {
    const created = JSON.parse(readSidecar(sidecarPath(repo)))._last_apply?.created ?? [];
    return writing([`github:${repo.toLowerCase()}:repo`, ...created.map(record)], (recorded) => rollback(repo, flags, labels, recorded));
  }
  if ((command === "preview" || command === "apply") && target) {
    const drafts = JSON.parse(readFileSync(target, "utf8"));
    if (!Array.isArray(drafts)) throw new Error(`${target} must hold a JSON array of drafts`);
    if (command === "preview") return preview(repo, drafts, target, map, flags["pinned-at"]);
    const updated = planWrites(drafts, JSON.parse(readSidecar(sidecarPath(repo)))).flatMap((step) => (step.id ? [record(step.id)] : []));
    return withRecords([`github:${repo.toLowerCase()}:repo`, ...updated], (recorded) => apply(repo, drafts, target, map, recorded));
  }
  console.error(USAGE);
  return 2;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`github-issues: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

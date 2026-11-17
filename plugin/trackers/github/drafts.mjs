import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { STATE_DIR } from "../../lib/state-dir.mjs";
import { snapshotPath } from "../../lib/draft-lint.mjs";
import { chatLanguage } from "../../lib/labels.mjs";
import { approvalLines, renderWorkPackageDraft } from "../../lib/publish-approval-render.mjs";
import { describePin, pinSourcesOf, recheckPinned, recordPins, sayNotices } from "../../lib/source-pins.mjs";
import { countWords, lintDrafts, lintWorkPackage, readiness, readinessLine, trackerRules } from "../../lib/task-lint.mjs";
import { api, apiPages, unlessMissing } from "./gh.mjs";
import { CLOSED, OPEN, assignable, labelNames, missingLabels, readIssue, statusLabels, typeOf, writeStatus } from "./issues.mjs";

const RESERVED = /^_/;
const UNSUPPORTED = { merge: "merge is not supported by the GitHub pack; update the issue with id instead", fields: "GitHub issues have no custom fields, and this pack writes no Projects field", precedes: "GitHub has no precedes link; use blocks", follows: "GitHub has no follows link; use blocks on the other issue" };

export const sidecarPath = (repo) => join(STATE_DIR, "trackers", "github", `${repo.replace("/", "__")}.json`);
export const readSidecar = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "{}");

export function writeSidecar(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function addSlugs(text, added) {
  const mapping = JSON.parse(text);
  for (const [slug, number] of Object.entries(added)) {
    if (mapping[slug] !== undefined && mapping[slug] !== number) throw new Error(`slug "${slug}" already maps to #${mapping[slug]}`);
    mapping[slug] = number;
  }
  return JSON.stringify(mapping, null, 2);
}

export const recordLastApply = (text, at, created) => JSON.stringify({ ...JSON.parse(text), _last_apply: { at, created } }, null, 2);

export function planWrites(drafts, mapping) {
  const seen = new Set();
  return drafts.map(({ slug, id }) => {
    if (!slug || RESERVED.test(slug)) throw new Error(`slug "${slug}" is missing or reserved (keys starting with _ belong to the sidecar)`);
    if (seen.has(slug)) throw new Error(`duplicate slug "${slug}" in the drafts`);
    seen.add(slug);
    if (id && mapping[slug] && mapping[slug] !== id) throw new Error(`slug "${slug}" maps to #${mapping[slug]} in the sidecar, not #${id}`);
    if (mapping[slug]) return { slug, action: "update", id: mapping[slug] };
    return id ? { slug, action: "update", id, adopt: true } : { slug, action: "create", id: null };
  });
}

export function bodyOf(draft) {
  const planning = [["Estimate", draft.estimate === undefined ? undefined : `${draft.estimate} h`], ["Start", draft.startDate], ["Due", draft.dueDate]].filter(([, value]) => value !== undefined).map(([name, value]) => `${name}: ${value}`);
  return [(draft.description ?? "").trim(), planning.length ? planning.join(" · ") : null].filter(Boolean).join("\n\n");
}

const isType = (draft) => draft.type !== undefined && String(draft.type).toLowerCase() !== "issue";
const target = (value, mapping, created) => (typeof value === "string" ? (mapping[value] ?? created[value]) : value);

function validate(draft, index, drafts, { repo, mapping, statuses, types, milestones }) {
  const errors = Object.keys(UNSUPPORTED).filter((key) => draft[key] !== undefined).map((key) => UNSUPPORTED[key]);
  const earlier = new Set(drafts.slice(0, index).map((other) => other.slug));
  for (const key of ["parent", "relates", "blocks"]) {
    for (const value of [draft[key] ?? []].flat()) {
      if (typeof value === "string" && !mapping[value] && !earlier.has(value)) errors.push(`${key} ${value} is neither a known slug nor a draft earlier in the file`);
      else if (typeof value !== "string" && !Number.isInteger(value)) errors.push(`${key} takes issue numbers or slugs, not ${JSON.stringify(value)}`);
    }
  }
  if (isType(draft) && !types.has(String(draft.type).toLowerCase())) errors.push(types.size ? `type "${draft.type}" is not an issue type of this owner: ${[...types].join(", ")}` : `type "${draft.type}" needs organisation issue types, and ${repo.split("/")[0]} has none; drop type or use Issue`);
  if (draft.status !== undefined && draft.status !== OPEN && draft.status !== CLOSED && !statuses.has(draft.status)) errors.push(`status "${draft.status}" is not open, closed or a label in the map's tracker.flow`);
  const missing = missingLabels(repo, [...(draft.labels ?? []), ...(statuses.has(draft.status) ? [draft.status] : [])]);
  if (missing.length) errors.push(`label ${missing.join(", ")} does not exist in ${repo}`);
  if (draft.assignee && !assignable(repo, draft.assignee)) errors.push(`${draft.assignee} cannot be assigned in ${repo}`);
  if (draft.milestone !== undefined && !milestones.has(String(draft.milestone))) errors.push(`milestone "${draft.milestone}" is not an open milestone of ${repo}`);
  return errors;
}

export async function check(repo, drafts, map) {
  const mapping = JSON.parse(readSidecar(sidecarPath(repo)));
  const plan = planWrites(drafts, mapping);
  const statuses = statusLabels(map?.tracker);
  const types = new Set(drafts.some(isType) ? (unlessMissing(() => api(`orgs/${repo.split("/")[0]}/issue-types`)) ?? []).map((one) => one.name.toLowerCase()) : []);
  const milestones = new Map(drafts.some((draft) => draft.milestone !== undefined) ? apiPages(`repos/${repo}/milestones?state=open&per_page=100`).flatMap((one) => [[one.title, one.number], [String(one.number), one.number]]) : []);
  const rules = trackerRules(map);
  const locks = {};
  let failed = false;
  for (const [index, draft] of drafts.entries()) {
    const step = plan[index];
    const findings = lintWorkPackage(draft, rules);
    const blocks = findings.filter((finding) => finding.severity === "BLOCK");
    const warns = findings.filter((finding) => finding.severity === "WARN").map((finding) => finding.rule);
    const errors = validate(draft, index, drafts, { repo, mapping, statuses, types, milestones });
    if (step.action === "update") {
      const current = unlessMissing(() => readIssue(repo, step.id));
      if (current) locks[draft.slug] = current.updated_at;
      else errors.push(`#${step.id} does not exist in ${repo}`);
    }
    failed ||= blocks.length > 0 || errors.length > 0;
    const lint = blocks.length ? `lint ${blocks.map((finding) => finding.rule).join(", ")}` : `lint clean (${countWords(draft.description ?? "")} words)`;
    console.log(`${step.action}${step.id ? ` #${step.id}` : ""} ${draft.slug} | ${lint} | ${errors.length ? `form errors: ${errors.join("; ")}` : "form ok"}${warns.length ? ` | warn ${warns.join(", ")}` : ""}`);
  }
  for (const finding of lintDrafts(drafts, { glossary: map?.glossary ?? {}, split: rules.split })) console.log(`warn ${finding.slug}: ${finding.rule}: ${finding.message}`);
  console.log(readinessLine(readiness(drafts, { updating: new Set(drafts.filter((_, index) => plan[index].action === "update").map((draft) => draft.slug)), ...rules }), chatLanguage()));
  const count = (action) => plan.filter((step) => step.action === action).length;
  console.log(`WRITE → github.com · ${repo} : ${count("create")} create · ${count("update")} update`);
  return { failed, plan, mapping, locks, statuses, milestones };
}

const locksPath = (file) => `${snapshotPath(file)}.locks.json`;

export async function pinText(file, text, posted, pinnedAt) {
  const taken = await pinSourcesOf(posted, {}, { readKey: pinnedAt ?? file });
  for (const problem of taken.problems) console.log(`sources: ${problem}`);
  if (taken.problems.length) return null;
  return recordPins(file, text, taken.pins, { pinnedAt, texts: [posted], warnings: taken.warnings });
}

export async function recheckLinks(file, relint, texts) {
  const { refusals, notices } = await recheckPinned(file, relint, { texts });
  for (const line of refusals) console.log(line);
  if (refusals.length) return false;
  sayNotices(notices);
  return true;
}

export async function preview(repo, drafts, file, map, pinnedAt) {
  const { failed, locks, plan } = await check(repo, drafts, map);
  if (failed) return 1;
  const text = readFileSync(file, "utf8");
  const pins = await pinText(file, text, text, pinnedAt);
  if (!pins) return 1;
  writeFileSync(locksPath(file), JSON.stringify(locks));
  for (const pin of pins) console.log(describePin(pin));
  console.log(approvalLines(drafts.map((draft, index) => renderWorkPackageDraft({ ...draft, description: bodyOf(draft) }, plan[index]))));
  return 0;
}

function payloadOf(draft, milestones, create) {
  const payload = { title: draft.subject, body: bodyOf(draft) };
  if (create && draft.labels?.length) payload.labels = draft.labels;
  if (draft.assignee) payload.assignees = [draft.assignee];
  if (draft.milestone !== undefined) payload.milestone = milestones.get(String(draft.milestone));
  if (isType(draft)) payload.type = draft.type;
  return payload;
}

function relate(repo, saved, draft, mapping, created) {
  const failures = [];
  const idOf = (number) => readIssue(repo, number).id;
  const links = [
    ...(draft.parent === undefined ? [] : [["parent", draft.parent, (number) => api(`repos/${repo}/issues/${number}/sub_issues`, { method: "POST", body: { sub_issue_id: saved.id, replace_parent: true } })]]),
    ...(draft.relates ?? []).map((value) => ["relates", value, (number) => api(`repos/${repo}/issues/${saved.number}/relates_to`, { method: "POST", body: { issue_id: idOf(number) } })]),
    ...(draft.blocks ?? []).map((value) => ["blocks", value, (number) => api(`repos/${repo}/issues/${number}/dependencies/blocked_by`, { method: "POST", body: { issue_id: saved.id } })]),
  ];
  for (const [kind, value, write] of links) {
    try {
      write(target(value, mapping, created));
    } catch (error) {
      failures.push(`${draft.slug} ${kind} ${value}: ${error.message}`);
    }
  }
  return failures;
}

function differences(read, draft, statuses) {
  const wrong = [];
  if (read.title !== draft.subject) wrong.push("title");
  if ((read.body ?? "").trim() !== bodyOf(draft)) wrong.push("body");
  if ((draft.labels ?? []).some((name) => !labelNames(read).includes(name))) wrong.push("labels");
  if (draft.assignee && !(read.assignees ?? []).some((one) => one.login === draft.assignee)) wrong.push("assignee");
  if (isType(draft) && typeOf(read).toLowerCase() !== String(draft.type).toLowerCase()) wrong.push("type");
  if (draft.status === CLOSED ? read.state !== CLOSED : draft.status && (read.state !== OPEN || (statuses.has(draft.status) && !labelNames(read).includes(draft.status)))) wrong.push("status");
  return wrong;
}

export async function apply(repo, drafts, file, map, recorded) {
  const { failed, plan, mapping, locks, statuses, milestones } = await check(repo, drafts, map);
  if (failed) {
    console.log("refused: fix the lint and form findings above, then preview again");
    return 1;
  }
  if (!existsSync(locksPath(file))) {
    console.log("refused: run preview on this drafts file first");
    return 1;
  }
  const previewed = JSON.parse(readFileSync(locksPath(file), "utf8"));
  const moved = Object.entries(locks).filter(([slug, version]) => previewed[slug] !== version);
  if (moved.length) {
    for (const [slug] of moved) console.log(`refused: ${slug} changed on GitHub since the preview; read the issue, then preview again`);
    return 1;
  }
  if (!(await recheckLinks(file, `github-issues.mjs preview ${file}`, [readFileSync(file, "utf8")]))) return 1;
  const path = sidecarPath(repo);
  const created = {};
  const failures = [];
  const appliedAt = new Date().toISOString();
  writeSidecar(path, recordLastApply(readSidecar(path), appliedAt, []));
  for (const [index, draft] of drafts.entries()) {
    const step = plan[index];
    let saved;
    if (step.action === "create") {
      saved = api(`repos/${repo}/issues`, { method: "POST", body: payloadOf(draft, milestones, true) });
      recorded();
      created[draft.slug] = saved.number;
      writeSidecar(path, recordLastApply(addSlugs(readSidecar(path), { [draft.slug]: saved.number }), appliedAt, Object.values(created)));
    } else {
      saved = api(`repos/${repo}/issues/${step.id}`, { method: "PATCH", body: payloadOf(draft, milestones, false) });
      recorded();
      const lacking = (draft.labels ?? []).filter((name) => !labelNames(saved).includes(name));
      if (lacking.length) api(`repos/${repo}/issues/${step.id}/labels`, { method: "POST", body: { labels: lacking } });
      if (step.adopt) writeSidecar(path, addSlugs(readSidecar(path), { [draft.slug]: step.id }));
    }
    failures.push(...relate(repo, saved, draft, mapping, created));
    if (draft.status) {
      writeStatus(repo, readIssue(repo, saved.number), draft.status, statuses);
      recorded();
    }
  }
  let verified = 0;
  for (const [index, draft] of drafts.entries()) {
    const number = plan[index].id ?? created[draft.slug];
    const read = readIssue(repo, number);
    const wrong = differences(read, draft, statuses);
    verified += wrong.length ? 0 : 1;
    console.log(`#${number} ${wrong.length ? `DIFFERS (${wrong.join(", ")})` : "matches"} ${read.title}`);
  }
  for (const failure of failures) console.log(`relation failed: ${failure}`);
  console.log(`verified ${verified}/${drafts.length}${failures.length ? `; ${failures.length} relation(s) failed` : ""}`);
  return verified === drafts.length && !failures.length ? 0 : 1;
}

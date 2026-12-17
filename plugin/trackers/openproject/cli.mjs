import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { STATE_DIR } from "../../lib/hook-io.mjs";
import { addSlugs, buildPayload, foreignActivity, forgetSlugs, isOnHold, loadConfig, loadRefs, mergePayload, planWrites, readSidecar, recordLastApply, setPayload, sidecarPath, workPackageFilters, workPackageLine, writeSidecar } from "./client.mjs";
import { closedStatuses, closestWorkPackage, listWorkPackages } from "./dedup.mjs";
import { deleteRelation, setRelation } from "./relation.mjs";
import { collectEvidence } from "./evidence.mjs";
import { resolveMap } from "../../lib/project-map.mjs";
import { secretShaped } from "../../lib/public-scan.mjs";
import { findUnsafeUnicode, stripTerminalControls } from "../../lib/unicode-safety.mjs";
import { approvalLines, renderRollbackItem, renderWorkPackageDraft } from "../../lib/publish-approval-render.mjs";
import { snapshotPath } from "../../lib/draft-lint.mjs";
import { findBareFigmaNodeIds } from "../../lib/draft-prose-lint.mjs";
import { chatLanguage } from "../../lib/labels.mjs";
import { withRecords } from "../../lib/record-lock.mjs";
import { describePin, pinSourcesOf, recheckPinned, recordPins, sayNotices } from "../../lib/source-pins.mjs";
import { countWords, lintDrafts, lintWorkPackage, readiness, readinessLine, trackerRules } from "../../lib/task-lint.mjs";
import { bareWorkPackageRefs, foreignRefsAdvice, foreignWorkPackageRefs } from "./refs.mjs";
import { exitAfterOutput } from "../../lib/cli-exit.mjs";
import { recordUndo } from "../../lib/undo.mjs";

function projectOf(flags) {
  const project = flags.project ?? resolveMap(process.cwd())?.map.tracker?.project;
  if (!project) throw new Error("no --project and no tracker.project in the project map");
  return project;
}

const today = () => new Date().toLocaleDateString("en-CA");
const similarNote = (similar) => ` | similar ${similar.band} #${similar.id} ${similar.score.toFixed(2)} [${stripTerminalControls(similar.status)}] "${stripTerminalControls(similar.subject)}"${similar.closed ? " closed: never merge, create new with relates" : ""}`;

const resolveParent = (draft, mapping, created) => (typeof draft.parent === "string" ? mapping[draft.parent] ?? created[draft.parent] : draft.parent);

async function check(client, project, drafts) {
  const mapping = JSON.parse(readSidecar(sidecarPath(client.host, project)));
  const plan = planWrites(drafts, mapping);
  const refs = await loadRefs(client, project, drafts);
  const closed = plan.some((step) => step.action !== "update") ? await closedStatuses(client) : new Set();
  const existing = plan.some((step) => step.action === "create") ? await listWorkPackages(client, project, closed) : [];
  let failed = false;
  const locks = {};
  const map = resolveMap(process.cwd())?.map;
  const rules = trackerRules(map);
  const projectHref = drafts.some((draft) => bareWorkPackageRefs(draft.description ?? "").length) ? (await client.request(`/api/v3/projects/${project}`))._links.self.href : null;
  for (const [index, draft] of drafts.entries()) {
    const step = plan[index];
    const findings = lintWorkPackage(draft, rules);
    const foreign = projectHref ? await foreignWorkPackageRefs(client, projectHref, draft.description ?? "") : [];
    if (foreign.length) findings.push({ severity: "BLOCK", rule: `foreign-ref ${foreignRefsAdvice(foreign)}` });
    const blocks = findings.filter((finding) => finding.severity === "BLOCK");
    const warns = findings.filter((finding) => finding.severity === "WARN").map((finding) => finding.rule);
    const similar = step.action === "create" ? closestWorkPackage(draft, existing) : null;
    let form = "form skipped: parent not created yet";
    let mergeNote = "";
    const parent = resolveParent(draft, mapping, {});
    if (step.action === "merge") {
      const current = await client.request(`/api/v3/work_packages/${step.id}`);
      locks[draft.slug] = current.lockVersion;
      const payload = mergePayload(current, draft, today());
      const added = payload.description ? payload.description.raw.slice((current.description?.raw ?? "").trimEnd().length).split("\n").filter((line) => line.startsWith("- [ ]")).length : 0;
      mergeNote = ` | +${added} checklist line(s), estimate ${payload.estimatedTime ? "set" : "kept"}`;
      const refusal = closed.has(current._links.status.title) ? `refused: #${step.id} is ${current._links.status.title}; create a new work package with relates instead` : draft.status ? "refused: a merge keeps the work package's status; drop status from the draft" : null;
      if (refusal) {
        form = refusal;
        failed = true;
      } else {
        const result = await client.request(`/api/v3/work_packages/${step.id}/form`, { method: "POST", body: payload });
        const errors = Object.values(result?._embedded?.validationErrors ?? {}).map((error) => error.message);
        form = errors.length ? `form errors: ${errors.join("; ")}` : "form ok";
        failed ||= errors.length > 0;
      }
    } else if (!(typeof draft.parent === "string" && !parent)) {
      const target = step.action === "create" ? `/api/v3/projects/${project}/work_packages/form` : `/api/v3/work_packages/${step.id}/form`;
      const lockVersion = step.action === "update" ? (await client.request(`/api/v3/work_packages/${step.id}`)).lockVersion : undefined;
      if (lockVersion !== undefined) locks[draft.slug] = lockVersion;
      const result = await client.request(target, { method: "POST", body: buildPayload({ ...draft, parent }, refs, lockVersion) });
      const errors = Object.values(result?._embedded?.validationErrors ?? {}).map((error) => error.message);
      form = errors.length ? `form errors: ${errors.join("; ")}` : "form ok";
      failed ||= errors.length > 0;
    }
    failed ||= blocks.length > 0;
    const lint = blocks.length ? `lint ${blocks.map((finding) => finding.rule).join(", ")}` : `lint clean (${countWords(draft.description ?? "")} words)`;
    const notes = `${mergeNote}${warns.length ? ` | warn ${warns.join(", ")}` : ""}${similar ? similarNote(similar) : ""}`;
    console.log(`${step.action}${step.id ? ` #${step.id}` : ""} ${draft.slug} | ${lint} | ${form}${notes}`);
  }
  for (const finding of lintDrafts(drafts, { glossary: map?.glossary ?? {}, split: rules.split })) console.log(`warn ${finding.slug}: ${finding.rule}: ${finding.message}`);
  console.log(readinessLine(readiness(drafts, { updating: new Set(drafts.filter((_, index) => plan[index].action === "update").map((draft) => draft.slug)), ...rules }), chatLanguage()));
  const count = (action) => plan.filter((step) => step.action === action).length;
  console.log(`WRITE → ${client.host} · project ${project} : ${count("create")} create · ${count("update")} update · ${count("merge")} merge`);
  return { failed, plan, refs, mapping, locks };
}

const locksPath = (file) => `${snapshotPath(file)}.locks.json`;

async function recheckLinks(file, relint, texts) {
  const { refusals, notices } = await recheckPinned(file, relint, { texts });
  for (const line of refusals) console.log(line);
  return refusals.length ? null : { notices };
}

async function pinText(file, text, posted, pinnedAt) {
  const taken = await pinSourcesOf(posted, {}, { readKey: pinnedAt ?? file });
  for (const problem of taken.problems) console.log(`sources: ${problem}`);
  if (taken.problems.length) return null;
  return recordPins(file, text, taken.pins, { pinnedAt, texts: [posted], warnings: taken.warnings });
}

async function pinComment(file, text, posted, pinnedAt) {
  const pins = await pinText(file, text, posted, pinnedAt);
  if (pins) console.log(pins.length ? pins.map(describePin).join("\n") : "pinned: no repo in the project map and no Figma or Google Doc link in the text");
  return pins;
}

async function apply(client, project, drafts, file, recorded) {
  const { failed, plan, refs, mapping, locks } = await check(client, project, drafts);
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
    for (const [slug] of moved) console.log(`refused: ${slug} changed in OpenProject since the preview; read its activity, then preview again`);
    return 1;
  }
  const fresh = await recheckLinks(file, `openproject.mjs preview ${file} --project ${project}`, [readFileSync(file, "utf8")]);
  if (!fresh) return 1;
  sayNotices(fresh.notices);
  const path = sidecarPath(client.host, project);
  const created = {};
  const expected = {};
  const relationFailures = [];
  const appliedAt = new Date().toLocaleString("sv-SE").replace(" ", "T");
  writeSidecar(path, recordLastApply(readSidecar(path), appliedAt, []));
  const statuses = drafts.some((draft) => draft.status) ? (await client.request("/api/v3/statuses"))._embedded.elements : [];
  for (const [index, draft] of drafts.entries()) {
    const step = plan[index];
    const parent = resolveParent(draft, mapping, created);
    let saved;
    if (step.action === "create") {
      saved = await client.request(`/api/v3/projects/${project}/work_packages`, { method: "POST", body: buildPayload({ ...draft, parent }, refs) });
      recorded();
      created[draft.slug] = saved.id;
      writeSidecar(path, recordLastApply(addSlugs(readSidecar(path), { [draft.slug]: saved.id }), appliedAt, Object.values(created)));
    } else if (step.action === "merge") {
      const current = await client.request(`/api/v3/work_packages/${step.id}`);
      const payload = mergePayload(current, draft, today());
      saved = Object.keys(payload).length > 1 ? await client.request(`/api/v3/work_packages/${step.id}`, { method: "PATCH", body: payload }) : current;
      if (saved !== current) recorded();
      expected[draft.slug] = { subject: current.subject, description: payload.description?.raw ?? current.description?.raw ?? "" };
      writeSidecar(path, addSlugs(readSidecar(path), { [draft.slug]: step.id }));
    } else {
      const current = await client.request(`/api/v3/work_packages/${step.id}`);
      saved = await client.request(`/api/v3/work_packages/${step.id}`, { method: "PATCH", body: buildPayload({ ...draft, parent }, refs, current.lockVersion) });
      recorded();
      if (step.adopt) writeSidecar(path, addSlugs(readSidecar(path), { [draft.slug]: step.id }));
    }
    for (const [type, targets] of [["relates", draft.relates ?? []], ["blocks", draft.blocks ?? []]]) {
      for (const target of targets) {
        await client.request(`/api/v3/work_packages/${saved.id}/relations`, { method: "POST", body: { type, _links: { from: { href: `/api/v3/work_packages/${saved.id}` }, to: { href: `/api/v3/work_packages/${mapping[target] ?? created[target] ?? target}` } } } }).then(recorded, (error) => relationFailures.push(`${draft.slug} ${type} ${target}: ${error.message}`));
      }
    }
    if (draft.status) {
      const status = statuses.find((candidate) => candidate.name.toLowerCase() === draft.status.toLowerCase());
      if (!status) throw new Error(`status "${draft.status}" does not exist`);
      const current = await client.request(`/api/v3/work_packages/${saved.id}`);
      const cleared = isOnHold(status.name, resolveMap(process.cwd())?.map.tracker?.on_hold) ? { startDate: null, dueDate: null, scheduleManually: true } : {};
      await client.request(`/api/v3/work_packages/${saved.id}`, { method: "PATCH", body: { lockVersion: current.lockVersion, ...cleared, _links: { status: { href: status._links.self.href } } } });
      recorded();
    }
  }
  let verified = 0;
  for (const [index, draft] of drafts.entries()) {
    const id = plan[index].id ?? created[draft.slug];
    const read = await client.request(`/api/v3/work_packages/${id}`);
    const want = expected[draft.slug] ?? { subject: draft.subject, description: draft.description };
    const same = read.subject === want.subject && (read.description?.raw ?? "").trim() === want.description.trim();
    verified += same ? 1 : 0;
    console.log(`#${id} ${same ? "matches" : "DIFFERS"} ${stripTerminalControls(read.subject)}`);
  }
  for (const failure of relationFailures) console.log(`relation failed: ${failure}`);
  console.log(`verified ${verified}/${drafts.length}${relationFailures.length ? `; ${relationFailures.length} relation(s) failed` : ""}`);
  return verified === drafts.length && !relationFailures.length ? 0 : 1;
}

const describe = (workPackage) => `#${workPackage.id} "${stripTerminalControls(workPackage.subject)}" [${stripTerminalControls(workPackage._links.status.title)}]`;

async function quickSet(client, id, flags, recorded) {
  const current = await client.request(`/api/v3/work_packages/${id}`);
  const project = current._links.project.href.split("/").pop();
  const refs = {
    statuses: flags.status ? (await client.request("/api/v3/statuses"))._embedded.elements : [],
    priorities: flags.priority ? (await client.request("/api/v3/priorities"))._embedded.elements : [],
    assignees: flags.assignee || flags.accountable ? (await loadRefs(client, project)).assignees : [],
  };
  const payload = setPayload(current.lockVersion, { status: flags.status, assignee: flags.assignee, accountable: flags.accountable, priority: flags.priority, estimate: flags.estimate === undefined ? undefined : Number(flags.estimate), start: flags.start, due: flags.due }, refs, resolveMap(process.cwd())?.map.tracker?.on_hold);
  const before = { status: current._links.status?.title, assignee: current._links.assignee?.title ?? "none", accountable: current._links.responsible?.title ?? "none", priority: current._links.priority?.title, estimate: current.estimatedTime ?? "none", start: current.startDate ?? "none", due: current.dueDate ?? "none" };
  const after = { ...flags, start: payload.startDate === undefined ? undefined : payload.startDate ?? "none", due: payload.dueDate === undefined ? undefined : payload.dueDate ?? "none" };
  const changes = ["status", "assignee", "accountable", "priority", "estimate", "start", "due"].filter((field) => after[field] !== undefined).map((field) => `${field} ${before[field]} → ${after[field]}`);
  const form = await client.request(`/api/v3/work_packages/${id}/form`, { method: "POST", body: payload });
  const errors = Object.values(form?._embedded?.validationErrors ?? {}).map((error) => error.message);
  console.log(`${describe(current)} | ${changes.join(", ")} | ${errors.length ? `form errors: ${errors.join("; ")}` : "form ok"} | lock ${current.lockVersion}`);
  if (errors.length) return 1;
  if (flags.apply === undefined) {
    console.log(`WRITE → ${client.host} · #${id} : 1 update; run again with --apply --lock ${current.lockVersion}`);
    return 0;
  }
  if (Number(flags.lock) !== current.lockVersion) {
    console.log(`refused: #${id} is at lock ${current.lockVersion}, not the previewed ${flags.lock}; read its activity, then preview again`);
    return 1;
  }
  await client.request(`/api/v3/work_packages/${id}`, { method: "PATCH", body: payload });
  recorded();
  const read = await client.request(`/api/v3/work_packages/${id}`);
  try {
    const changedFields = ["status", "assignee", "accountable", "priority", "estimate", "start", "due"].filter((field) => after[field] !== undefined);
    if (changedFields.length) {
      const restoreFlags = changedFields.flatMap((field) => {
        const val = before[field];
        if (field === "estimate" && typeof val === "string" && val.startsWith("PT")) {
          const hours = (Number(/(\d+)H/.exec(val)?.[1] ?? 0) * 60 + Number(/(\d+)M/.exec(val)?.[1] ?? 0)) / 60;
          return ["--estimate", String(hours)];
        }
        return [`--${field}`, String(val ?? "none")];
      });
      recordUndo({
        kind: "tracker-set",
        script: "openproject.mjs",
        args: ["set", String(id), ...restoreFlags, "--apply", "--lock", String(read.lockVersion)],
        summary: `OP #${id} ${changes.join(", ")}`,
        cwd: process.cwd(),
      });
    }
  } catch {}
  console.log(`set ${describe(read)} assignee ${read._links.assignee?.title ?? "none"} accountable ${read._links.responsible?.title ?? "none"} priority ${read._links.priority?.title} estimate ${read.estimatedTime ?? "none"} dates ${read.startDate ?? "none"}..${read.dueDate ?? "none"}`);
  return 0;
}

export const prBodyFrom = (wp) => `OP#${wp.id}\n<!-- task read at ${wp.updatedAt} -->\n`;

const prBodyRecord = (body) => join(STATE_DIR, "pr-bodies", createHash("sha256").update(body.trim()).digest("hex"));

export function recordPrBody(body) {
  const path = prBodyRecord(body);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body.match(/^OP#(\d+)/)[1]);
}

export const generatedPrBodyOp = (body) => {
  const path = prBodyRecord(body);
  return existsSync(path) ? readFileSync(path, "utf8").trim() : null;
};

export const sameComment = (activities, body) => activities.find((activity) => (activity.comment?.raw ?? "").trim() === body.trim()) ?? null;

async function comment(client, id, flags, recorded) {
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
  const current = await client.request(`/api/v3/work_packages/${id}`);
  const foreign = await foreignWorkPackageRefs(client, current._links.project?.href, body);
  if (foreign.length) {
    console.log(`refused: ${foreignRefsAdvice(foreign)}`);
    return 1;
  }
  const activities = (await client.request(`/api/v3/work_packages/${id}/activities`))._embedded.elements;
  const twin = sameComment(activities, body);
  if (twin) {
    console.log(`refused: #${id} already has this comment as activity ${twin.id}`);
    return 1;
  }
  console.log(`${describe(current)} | comment of ${body.length} characters`);
  if (flags.apply === undefined) {
    if (!(await pinComment(file, text, body, flags["pinned-at"]))) return 1;
    console.log(`WRITE → ${client.host} · #${id} : 1 comment; run again with --apply`);
    return 0;
  }
  const fresh = await recheckLinks(file, `openproject.mjs comment ${id} --body-file ${file}`, [body]);
  if (!fresh) return 1;
  sayNotices(fresh.notices);
  await client.request(`/api/v3/work_packages/${id}/activities`, { method: "POST", body: { comment: { raw: body } } });
  recorded();
  const read = sameComment((await client.request(`/api/v3/work_packages/${id}/activities`))._embedded.elements, body);
  console.log(read ? `commented #${id} activity ${read.id}` : `posted but not found on read-back; open #${id} and check`);
  return read ? 0 : 1;
}

async function commentEdit(client, id, flags, recorded) {
  const file = flags["body-file"];
  if (typeof file !== "string") throw new Error("comment-edit needs --body-file <file>");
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
  const activity = await client.request(`/api/v3/activities/${id}`);
  const refusal = foreignActivity(activity, await client.request("/api/v3/users/me"));
  if (refusal) {
    console.log(refusal);
    return 1;
  }
  const old = (activity.comment?.raw ?? "").trim();
  if (!old) {
    console.log(`refused: activity ${id} has no comment to edit; post a new one with comment <work package id>`);
    return 1;
  }
  if (old === body) {
    console.log(`refused: activity ${id} already says this`);
    return 1;
  }
  const wpPath = activity._links.workPackage.href;
  const current = await client.request(wpPath);
  const foreign = await foreignWorkPackageRefs(client, current._links.project?.href, body);
  if (foreign.length) {
    console.log(`refused: ${foreignRefsAdvice(foreign)}`);
    return 1;
  }
  const twin = sameComment((await client.request(`${wpPath}/activities`))._embedded.elements.filter((other) => other.id !== activity.id), body);
  if (twin) {
    console.log(`refused: #${current.id} already has this comment as activity ${twin.id}`);
    return 1;
  }
  console.log(`${describe(current)} | activity ${id} | comment of ${old.length} → ${body.length} characters`);
  if (flags.apply === undefined) {
    if (!(await pinComment(file, text, body, flags["pinned-at"]))) return 1;
    console.log(`WRITE → ${client.host} · #${current.id} : 1 comment edit; run again with --apply`);
    return 0;
  }
  const fresh = await recheckLinks(file, `openproject.mjs comment-edit ${id} --body-file ${file}`, [body]);
  if (!fresh) return 1;
  sayNotices(fresh.notices);
  await client.request(`/api/v3/activities/${id}`, { method: "PATCH", body: { comment: { raw: body } } });
  recorded();
  const read = (await client.request(`/api/v3/activities/${id}`)).comment?.raw?.trim() === body;
  console.log(read ? `edited #${current.id} activity ${id}` : `sent but the read-back differs; open #${current.id} and check activity ${id}`);
  return read ? 0 : 1;
}

export const getPaths = (target, flags) => {
  if (!/^\d+$/.test(target)) {
    if (/^\/api\/v3\/attachments\/\d+\/content\b/.test(target)) throw new Error("binary attachment: use evidence <work-package-id> --only <attachment-id>");
    if (!target.startsWith("/")) throw new Error(`get takes a work package id or an API path starting with /, not "${target}"`);
    return [target];
  }
  const base = `/api/v3/work_packages/${target}`;
  const parts = ["relations", "activities"].filter((part) => flags[part] !== undefined);
  return parts.length ? parts.map((part) => `${base}/${part}`) : [base];
};

async function list(client, flags) {
  const project = projectOf(flags);
  const refs = {
    statuses: flags.status !== undefined && String(flags.status).toLowerCase() !== "open" ? (await client.request("/api/v3/statuses"))._embedded.elements : [],
    ...(flags.assignee !== undefined || flags.type !== undefined ? await loadRefs(client, project) : { types: {}, assignees: [] }),
  };
  const filters = encodeURIComponent(JSON.stringify(workPackageFilters({ parent: flags.parent, assignee: flags.assignee, status: flags.status, type: flags.type }, refs)));
  const sort = encodeURIComponent(JSON.stringify([["id", "asc"]]));
  let shown = 0;
  for (let offset = 1; ; offset += 1) {
    const page = await client.request(`/api/v3/projects/${project}/work_packages?pageSize=100&offset=${offset}&filters=${filters}&sortBy=${sort}`);
    const elements = page._embedded.elements;
    for (const wp of elements) console.log(workPackageLine(wp));
    shown += elements.length;
    if (!elements.length || shown >= page.total) {
      console.log(`${shown} work package(s) in project ${project}`);
      return 0;
    }
  }
}

async function rollback(client, project, flags, recorded) {
  const path = sidecarPath(client.host, project);
  const last = JSON.parse(readSidecar(path))._last_apply;
  if (!last?.created?.length) {
    console.log("nothing to roll back: the last apply created no work package");
    return 0;
  }
  const action = flags.delete === undefined ? "close" : "delete";
  const items = [];
  for (const id of last.created) items.push(await client.request(`/api/v3/work_packages/${id}`));
  const touched = items.filter((item) => new Date(item.updatedAt).getTime() > new Date(last.at).getTime() + 60_000);
  console.log(`rollback of the apply at ${last.at}: ${action} ${items.length} work package(s) it created; nothing else is touched`);
  for (const item of items) console.log(`  ${describe(item)} updated ${item.updatedAt}${touched.includes(item) ? " changed after the apply" : ""}`);
  if (action === "delete" && touched.length) {
    console.log(`refused: ${touched.map((item) => `#${item.id}`).join(", ")} changed after the apply; close instead, or delete by hand after reading its activity`);
    return 1;
  }
  if (flags.apply === undefined) {
    console.log(approvalLines(items.map(renderRollbackItem)));
    console.log(`WRITE → ${client.host} · project ${project} : ${items.length} ${action}; run again with --apply${action === "delete" ? " --delete" : ""}`);
    return 0;
  }
  const statuses = (await client.request("/api/v3/statuses"))._embedded.elements.filter((status) => status.isClosed);
  const closedStatus = statuses.find((status) => status.name.toLowerCase() === "closed") ?? statuses[0];
  if (action === "close" && !closedStatus) throw new Error("this instance has no closed status");
  const done = [];
  const failed = [];
  for (const item of items.toReversed()) {
    try {
      if (action === "delete") await client.request(`/api/v3/work_packages/${item.id}`, { method: "DELETE" });
      else await client.request(`/api/v3/work_packages/${item.id}`, { method: "PATCH", body: { lockVersion: item.lockVersion, _links: { status: { href: closedStatus._links.self.href } } } });
      done.push(item.id);
      recorded();
    } catch (error) {
      console.log(`  ! #${item.id} ${action} failed: ${error.message}`);
      failed.push(item.id);
    }
  }
  writeSidecar(path, forgetSlugs(readSidecar(path), action === "delete" ? done : [], failed));
  console.log(`${action} ${done.length}/${items.length}${failed.length ? "; the failed ones stay recorded, run rollback again to retry them" : ""}`);
  return failed.length ? 1 : 0;
}

async function main(input) {
  const [command, target, ...rest] = input;
  const args = command === "rollback" || command === "list" ? [target, ...rest].filter((arg) => arg !== undefined) : rest;
  const flags = { ...Object.fromEntries(args.flatMap((arg, index) => (arg.startsWith("--") ? [[arg.slice(2), args[index + 1] === undefined || args[index + 1].startsWith("--") ? true : args[index + 1]]] : []))) };
  const client = loadConfig();
  if (command === "evidence") {
    console.log(JSON.stringify(await collectEvidence(client, target, rest), null, 1));
    return 0;
  }
  if (command === "get" && target) {
    for (const path of getPaths(target, flags)) console.log(stripTerminalControls(JSON.stringify(await client.request(path), null, 1)));
    return 0;
  }
  if (command === "list") return list(client, flags);
  const record = (kind, id) => `op:${client.host}:${kind}:${id}`;
  const writing = (keys, write) => withRecords(flags.apply === undefined ? [] : keys, write);
  if (command === "set" && /^\d+$/.test(target ?? "")) return writing([record("wp", target)], (recorded) => quickSet(client, Number(target), flags, recorded));
  if (command === "comment" && /^\d+$/.test(target ?? "")) return writing([record("wp", target)], (recorded) => comment(client, Number(target), flags, recorded));
  if (command === "comment-edit" && /^\d+$/.test(target ?? "")) return writing([record("activity", target)], (recorded) => commentEdit(client, Number(target), flags, recorded));
  if (command === "relation" && /^\d+$/.test(target ?? "") && /^\d+$/.test(rest[0] ?? "")) return writing([record("wp", target), record("wp", rest[0])], (recorded) => setRelation(client, Number(target), Number(rest[0]), flags, recorded));
  if (command === "relation-delete" && /^\d+$/.test(target ?? "")) return writing([record("relation", target)], (recorded) => deleteRelation(client, Number(target), flags, recorded));
  if (command === "pr-body" && /^\d+$/.test(target ?? "")) {
    const body = prBodyFrom(await client.request(`/api/v3/work_packages/${target}`));
    recordPrBody(body);
    process.stdout.write(body);
    return 0;
  }
  if (command === "rollback") {
    const project = projectOf(flags);
    const created = JSON.parse(readSidecar(sidecarPath(client.host, project)))._last_apply?.created ?? [];
    return writing([record("project", project), ...created.map((id) => record("wp", id))], (recorded) => rollback(client, project, flags, recorded));
  }
  if ((command === "preview" || command === "apply") && target) {
    const drafts = JSON.parse(readFileSync(target, "utf8"));
    const project = projectOf(flags);
    if (command === "preview") {
      const { failed, locks, plan } = await check(client, project, drafts);
      if (failed) return 1;
      const text = readFileSync(target, "utf8");
      const pins = await pinText(target, text, text, flags["pinned-at"]);
      if (!pins) return 1;
      writeFileSync(locksPath(target), JSON.stringify(locks));
      for (const pin of pins) console.log(describePin(pin));
      console.log(approvalLines(drafts.map((draft, index) => renderWorkPackageDraft(draft, plan[index]))));
      return 0;
    }
    const updated = planWrites(drafts, JSON.parse(readSidecar(sidecarPath(client.host, project)))).flatMap((step) => (step.id ? [record("wp", step.id)] : []));
    return withRecords([record("project", project), ...updated], (recorded) => apply(client, project, drafts, target, recorded));
  }
  console.error("usage: openproject.mjs evidence <id> [--inventory|--only <attachment-id> [--at <seconds>|--page <number>]] | get <id> [--relations] [--activities] | get <api path> | list [--parent <id>] [--assignee <name>] [--status open|<name>] [--type <name>] [--project <id>] | preview <drafts.json> [--project <id>] | apply <drafts.json> [--project <id>] | set <id> [--status <name>] [--assignee <name>] [--accountable <name|none>] [--priority <name>] [--estimate <hours>] [--start <YYYY-MM-DD|none>] [--due <YYYY-MM-DD|none>] [--apply --lock <n>] | comment <id> --body-file <file> [--apply] | comment-edit <activity-id> --body-file <file> [--apply] | relation <from-id> <to-id> --type <relates|blocks|precedes|follows|…> [--apply] | relation-delete <relation-id> [--apply] | pr-body <id> | rollback [--project <id>] [--delete] [--apply]");
  return 2;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`openproject: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

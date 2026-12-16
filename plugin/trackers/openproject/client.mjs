import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { requestJson, redact } from "../../lib/api-request.mjs";
import { stripTerminalControls, stripInvisibleAndControls } from "../../lib/unicode-safety.mjs";

const RESERVED = /^_/;
const CHECK_LINE = /^\s*[-*]\s*\[[ xX]\]\s*(.+?)\s*$/;
const lineKey = (text) => (text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").toLowerCase().match(/[\p{L}\p{M}\p{N}_]+/gu) ?? []).join(" ");
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

export function isoDuration(hours) {
  const minutes = Math.round(hours * 60);
  return `PT${Math.floor(minutes / 60)}H${minutes % 60 ? `${minutes % 60}M` : ""}`;
}

export function matchName(people, wanted) {
  const hits = people.filter((person) => fold(person.name).includes(fold(wanted)));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`no assignee in the project matches "${wanted}"`);
  throw new Error(`"${wanted}" matches ${hits.length} people: ${hits.map((person) => person.name).join(", ")}`);
}

export function buildPayload(draft, refs, lockVersion) {
  const type = refs.types[String(draft.type).toLowerCase()];
  if (!type) throw new Error(`type "${draft.type}" does not exist in this project`);
  const links = { type: { href: type } };
  if (draft.assignee) links.assignee = { href: matchName(refs.assignees, draft.assignee).href };
  if (draft.accountable) links.responsible = { href: matchName(refs.assignees, draft.accountable).href };
  if (draft.parent) links.parent = { href: `/api/v3/work_packages/${draft.parent}` };
  const payload = { subject: draft.subject, description: { format: "markdown", raw: draft.description } };
  if (draft.estimate !== undefined) payload.estimatedTime = isoDuration(draft.estimate);
  if (draft.startDate) payload.startDate = draft.startDate;
  if (draft.dueDate) payload.dueDate = draft.dueDate;
  if (draft.startDate || draft.dueDate) payload.scheduleManually = true;
  if (lockVersion !== undefined) payload.lockVersion = lockVersion;
  const fields = fieldValues(draft.fields, refs.fields?.[type] ?? {});
  Object.assign(payload, fields.payload);
  payload._links = { ...links, ...fields.links };
  return payload;
}

export function fieldValues(fields, schema) {
  const payload = {};
  const links = {};
  for (const [name, value] of Object.entries(fields ?? {})) {
    const entry = Object.entries(schema).find(([, field]) => fold(field.name) === fold(name));
    if (!entry) throw new Error(`no custom field named "${name}" on this type`);
    const [key, field] = entry;
    if (!field.type.endsWith("CustomOption")) {
      payload[key] = field.type === "Formattable" ? { format: "markdown", raw: value } : value;
      continue;
    }
    const hrefs = [value].flat().map((wanted) => {
      const option = field.options.find((candidate) => fold(candidate.name) === fold(wanted));
      if (!option) throw new Error(`"${wanted}" is not an option of ${field.name}: ${field.options.map((candidate) => candidate.name).join(", ")}`);
      return { href: option.href };
    });
    links[key] = field.type.startsWith("[]") ? hrefs : hrefs[0];
  }
  return { payload, links };
}

export function mergeDescription(old, incoming, date) {
  if (!old?.trim()) return incoming;
  const have = new Set(old.split("\n").flatMap((line) => line.match(CHECK_LINE)?.[1] ?? []).map(lineKey));
  const added = [];
  for (const line of (incoming ?? "").split("\n")) {
    const item = line.match(CHECK_LINE)?.[1];
    if (!item || have.has(lineKey(item))) continue;
    have.add(lineKey(item));
    added.push(`- [ ] ${item}`);
  }
  return added.length ? `${old.trimEnd()}\n\n## Added ${date}\n${added.join("\n")}` : old;
}

export function mergePayload(current, draft, date) {
  const payload = { lockVersion: current.lockVersion };
  const old = current.description?.raw ?? "";
  const merged = mergeDescription(old, draft.description ?? "", date);
  if (merged !== old) payload.description = { format: "markdown", raw: merged };
  if (draft.estimate !== undefined && !current.estimatedTime) payload.estimatedTime = isoDuration(draft.estimate);
  return payload;
}

export function planWrites(drafts, mapping) {
  const seen = new Set();
  return drafts.map(({ slug, id, merge }) => {
    if (!slug || RESERVED.test(slug)) throw new Error(`slug "${slug}" is missing or reserved (keys starting with _ belong to the sidecar)`);
    if (seen.has(slug)) throw new Error(`duplicate slug "${slug}" in the drafts`);
    seen.add(slug);
    if (id && merge) throw new Error(`draft "${slug}" takes either id or merge, not both`);
    const target = id ?? merge;
    if (target && mapping[slug] && mapping[slug] !== target) throw new Error(`slug "${slug}" maps to #${mapping[slug]} in the sidecar, not #${target}`);
    if (merge) return { slug, action: "merge", id: merge, adopt: true };
    if (mapping[slug]) return { slug, action: "update", id: mapping[slug] };
    return id ? { slug, action: "update", id, adopt: true } : { slug, action: "create", id: null };
  });
}

export function addSlugs(text, added) {
  const mapping = JSON.parse(text);
  for (const [slug, id] of Object.entries(added)) {
    if (mapping[slug] !== undefined && mapping[slug] !== id) throw new Error(`slug "${slug}" already maps to ${mapping[slug]}`);
    mapping[slug] = id;
  }
  return JSON.stringify(mapping, null, 2);
}

export function networkCapture(text) {
  return /["'](?:log|headers|cookies|postData|queryString)["']\s*:\s*[\[{]|["']name["']\s*:\s*["'](?:(?:set-)?cookie|(?:proxy-)?authorization|x-api-key)["']/i.test(stripInvisibleAndControls(text));
}

export function clean(text) {
  if (networkCapture(text)) return "[network capture omitted]";
  const safe = stripInvisibleAndControls(text).replace(/\b(?:(?:set-)?cookie|(?:proxy-)?authorization|x-api-key)["']?[ \t]*[:=][^\r\n]*/gi, "[private header omitted]");
  return redact(safe.replace(/(?:https?:\/\/|\/\/|\/api\/v3\/)[^\s"'<>\])]+/gi, (link) => {
    const url = URL.parse(link, "https://local.invalid");
    if (!url || url.username || url.password) return "[private link]";
    if (!url.search && !url.hash) return link;
    const node = url.searchParams.get("node-id");
    const base = link.split(/[?#]/, 1)[0];
    if (/^(?:www\.)?figma\.com$/.test(url.hostname) && /^\d+[-:]\d+$/.test(node)) return base + "?node-id=" + node;
    return base + "[parameters omitted]";
  }));
}

async function readEvidence(url, auth, path, budget) {
  const binary = /^\/api\/v3\/attachments\/[1-9]\d*\/content$/.test(path);
  if (!binary && !/^\/api\/v3\/work_packages\/[1-9]\d*(?:\/(?:attachments|activities|file_links|relations)(?:\?offset=\d+)?)?$/.test(path)) throw new Error("invalid evidence path");
  const limit = Math.min(binary ? 64 * 1024 ** 2 : 4 * 1024 ** 2, budget.bytes);
  const remaining = budget.until - Date.now();
  if (limit <= 0 || remaining <= 0) throw new Error("evidence budget exhausted");
  const signal = AbortSignal.timeout(Math.min(remaining, binary ? 30000 : 15000));
  const response = await fetch(url + path, { headers: { Authorization: auth, Accept: binary ? "*/*" : "application/hal+json" }, redirect: "manual", signal })
    .catch(() => { throw new Error(signal.aborted ? "timeout" : "connection failed"); });
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
  const length = Number(response.headers.get("content-length"));
  const chunks = [];
  let size = 0;
  try {
    if (response.status >= 300 && response.status < 400) throw new Error("redirect refused");
    if (response.status !== 200) throw new Error("HTTP " + response.status);
    if (length > limit) throw new Error("download limit");
    if (binary ? /html|xml/.test(type) : !type.endsWith("json")) throw new Error("unexpected content type");
    if (!response.body) throw new Error("empty response");
    for await (const chunk of response.body) {
      size += chunk.length;
      budget.bytes -= chunk.length;
      if (size > limit || budget.bytes < 0) throw new Error("download limit");
      chunks.push(chunk);
    }
  } finally {
    if (!response.bodyUsed) await response.body?.cancel();
  }
  const bytes = Buffer.concat(chunks, size);
  if (binary) return { bytes, type };
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("invalid evidence JSON");
  }
}

export function loadConfig() {
  const config = JSON.parse(readFileSync(join(homedir(), ".config", "op", "config.json"), "utf8"));
  const auth = `Basic ${Buffer.from(`apikey:${config.token}`).toString("base64")}`;
  const host = config.url.split("://").pop().split("/")[0].split("@").pop().replace(/:/g, "_");
  return {
    url: config.url.replace(/\/$/, ""),
    host,
    readEvidence: (path, budget) => readEvidence(config.url.replace(/\/$/, ""), auth, path, budget),
    request: (path, options = {}) => requestJson(`${config.url.replace(/\/$/, "")}${path}`, { ...options, headers: { Authorization: auth, "Content-Type": "application/json", ...options.headers } }),
  };
}

export function sidecarPath(host, project) {
  return join(process.env.OP_SYNC_DIR ?? join(homedir(), ".config", "op", "sync"), `${host}__${project}.map.json`);
}

export function recordLastApply(text, at, created) {
  const mapping = JSON.parse(text);
  delete mapping._last_apply;
  mapping._last_apply = { at, created };
  return JSON.stringify(mapping, null, 2);
}

export function forgetSlugs(text, deleted, failed) {
  const mapping = JSON.parse(text);
  const gone = new Set(deleted);
  for (const [key, value] of Object.entries(mapping)) if (!key.startsWith("_") && gone.has(value)) delete mapping[key];
  if (failed.length) mapping._last_apply = { ...mapping._last_apply, created: failed };
  else delete mapping._last_apply;
  return JSON.stringify(mapping, null, 2);
}

const byName = (items, wanted, kind) => {
  const hit = items.find((item) => item.name.toLowerCase() === String(wanted).toLowerCase());
  if (!hit) throw new Error(`${kind} "${wanted}" does not exist; choose one of: ${items.map((item) => item.name).join(", ")}`);
  return hit._links.self.href;
};

const isoDate = (value, flag) => {
  if (value === "none") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error(`--${flag} takes a date as YYYY-MM-DD, not "${value}"`);
  return value;
};

export const isOnHold = (status, onHold = []) => Boolean(status) && onHold.some((name) => name.toLowerCase() === String(status).toLowerCase());

export function setPayload(lockVersion, { status, assignee, accountable, priority, estimate, start, due }, refs, onHold = []) {
  if (isOnHold(status, onHold)) {
    start ??= "none";
    due ??= "none";
  }
  const links = {};
  if (status) links.status = { href: byName(refs.statuses, status, "status") };
  if (assignee) links.assignee = assignee === "none" ? { href: null } : { href: matchName(refs.assignees, assignee).href };
  if (accountable) links.responsible = accountable === "none" ? { href: null } : { href: matchName(refs.assignees, accountable).href };
  if (priority) links.priority = { href: byName(refs.priorities, priority, "priority") };
  if (!Object.keys(links).length && estimate === undefined && start === undefined && due === undefined) throw new Error("nothing to set; pass --status, --assignee, --accountable, --priority, --estimate, --start or --due");
  const payload = { lockVersion };
  if (estimate !== undefined) payload.estimatedTime = isoDuration(estimate);
  if (start !== undefined) payload.startDate = isoDate(start, "start");
  if (due !== undefined) payload.dueDate = isoDate(due, "due");
  if (payload.startDate && payload.dueDate && start > due) throw new Error(`--start ${start} is after --due ${due}`);
  if (start !== undefined || due !== undefined) payload.scheduleManually = true;
  if (Object.keys(links).length) payload._links = links;
  return payload;
}

const idOf = (href) => href.split("/").pop();

export function workPackageFilters({ parent, assignee, status, type }, refs) {
  const filters = [];
  if (parent !== undefined) {
    if (!/^\d+$/.test(String(parent))) throw new Error(`--parent takes a work package id, not "${parent}"`);
    filters.push({ parent: { operator: "=", values: [String(parent)] } });
  }
  if (assignee !== undefined) filters.push({ assignee: { operator: "=", values: [idOf(matchName(refs.assignees, assignee).href)] } });
  if (status !== undefined) filters.push(String(status).toLowerCase() === "open" ? { status: { operator: "o", values: [] } } : { status: { operator: "=", values: [idOf(byName(refs.statuses, status, "status"))] } });
  if (type !== undefined) {
    const href = refs.types[String(type).toLowerCase()];
    if (!href) throw new Error(`type "${type}" does not exist in this project; choose one of: ${Object.keys(refs.types).join(", ")}`);
    filters.push({ type: { operator: "=", values: [idOf(href)] } });
  }
  return filters;
}

export const workPackageLine = (wp) =>
  stripTerminalControls(
    `#${wp.id} ${wp._links.type?.title ?? "?"} [${wp._links.status?.title ?? "?"}] ${wp._links.assignee?.title ?? "unassigned"} ${wp.startDate ?? "-"}..${wp.dueDate ?? wp.date ?? "-"} ${wp.subject}`,
  );

export function foreignActivity(activity, me) {
  const author = activity._links?.user?.href;
  return author && author === me._links.self.href ? null : `refused: activity ${activity.id} was written by ${activity._links?.user?.title ?? author ?? "an unknown user"}, not ${me.name} (${me._links.self.href}); only your own comments can be edited`;
}

export function readSidecar(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : JSON.stringify({ _relations: [], _merged: {} }, null, 2);
}

export function writeSidecar(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export async function loadRefs(client, project, drafts = []) {
  const types = await client.request(`/api/v3/projects/${project}/types`);
  const assignees = await client.request(`/api/v3/projects/${project}/available_assignees?pageSize=200`);
  const refs = {
    types: Object.fromEntries(types._embedded.elements.map((type) => [type.name.toLowerCase(), type._links.self.href])),
    assignees: assignees._embedded.elements.map((user) => ({ name: user.name, href: user._links.self.href })),
    fields: {},
  };
  const typed = new Set(drafts.filter((draft) => draft.fields).map((draft) => refs.types[String(draft.type).toLowerCase()]).filter(Boolean));
  for (const href of typed) {
    const form = await client.request(`/api/v3/projects/${project}/work_packages/form`, { method: "POST", body: { _links: { type: { href } } } });
    refs.fields[href] = Object.fromEntries(
      Object.entries(form._embedded.schema)
        .filter(([key]) => key.startsWith("customField"))
        .map(([key, field]) => [key, { name: field.name, type: field.type, options: (field._embedded?.allowedValues ?? []).map((option) => ({ name: option.value ?? option.name, href: option._links.self.href })) }]),
    );
  }
  return refs;
}

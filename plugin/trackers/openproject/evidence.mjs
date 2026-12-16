import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { clean } from "./client.mjs";
import { preview } from "./media.mjs";

const validId = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const linkedId = (link) => Number(link?.href?.match(/\/work_packages\/(\d+)$/)?.[1]) || undefined;
const label = (value) => value == null ? undefined : clean(String(value).slice(0, 512));

function parse(id, args) {
  if (!validId(id)) throw new Error("evidence requires a positive work package id");
  const string = { type: "string" };
  const { values: { only, at, page, inventory } } = parseArgs({ args, options: { inventory: { type: "boolean" }, only: string, at: string, page: string } });
  if (only !== undefined && (!validId(only) || inventory)) throw new Error("use --only <attachment-id> without --inventory");
  if (page !== undefined || at !== undefined) {
    if (!only || (page !== undefined && at !== undefined)) throw new Error("--at or --page requires --only, one at a time");
    if (page !== undefined && (!validId(page) || Number(page) > 10000)) throw new Error("invalid page");
    if (at !== undefined && (!/^\d{1,6}(?:\.\d{1,3})?$/.test(at))) throw new Error("invalid timestamp in seconds");
  }
  return { only: Number(only) || undefined, page, at: at === undefined ? undefined : Number(at), inventory };
}

async function collection(read, path, gaps) {
  const name = path.split("/").at(-1);
  const items = new Map();
  let total;
  for (let offset = 1; offset <= 20; offset++) {
    try {
      const page = await read(path + (offset === 1 ? "" : "?offset=" + offset));
      const rows = page?._embedded?.elements;
      if (!Array.isArray(rows)) throw new Error("invalid collection");
      total ??= page.total;
      const before = items.size;
      for (const row of rows) {
        if (!validId(row?.id)) { gaps.add(name + " missing id"); continue; }
        if (items.size >= 1000) throw new Error("item limit");
        items.set(row.id, row);
      }
      const next = page._links?.nextByOffset?.href;
      if (page.total != null && total !== page.total) gaps.add(name + " changed while paging");
      if (!next && (total == null || items.size >= total)) return [...items.values()];
      if (next) {
        const url = new URL(next, "https://local.invalid");
        if (url.pathname !== path || Number(url.searchParams.get("offset")) !== offset + 1) throw new Error("invalid next page");
      }
      if (before === items.size || offset === 20) throw new Error("incomplete pagination");
    } catch (error) {
      gaps.add(name + " " + error.message);
      break;
    }
  }
  return [...items.values()];
}

function summarize(wp, activities, scan, gaps) {
  const links = wp._links ?? {};
  const custom = {};
  for (const [key, field] of Object.entries({ ...links, ...wp })) {
    if (!/^customField\d+$/.test(key) || field == null) continue;
    custom[key] = [field].flat().map((v) => scan(key, v?.title ?? v));
  }
  const task = {
    id: wp.id, subject: label(wp.subject), updatedAt: wp.updatedAt, lockVersion: wp.lockVersion,
    ...Object.fromEntries(["project", "type", "status", "assignee", "responsible", "author", "priority", "version"].map((k) => [k, label(links[k]?.title)])),
    startDate: wp.startDate, dueDate: wp.dueDate, parent: linkedId(links.parent),
    children: (links.children ?? []).map(linkedId), description: scan("description", wp.description), custom,
  };
  const history = [];
  for (const row of activities) {
    const owner = row._links?.workPackage;
    if (owner && linkedId(owner) !== wp.id) { gaps.add("activities wrong owner " + row.id); continue; }
    const prefix = "activity/" + row.id;
    history.push({
      id: row.id, author: label(row._links?.user?.title), createdAt: row.createdAt, updatedAt: row.updatedAt,
      comment: scan(prefix + "/comment", row.comment),
      details: (row.details ?? []).map((detail, i) => scan(prefix + "/detail/" + (i + 1), detail)),
    });
  }
  return { task, activities: history };
}

function scanner(origin, files, gaps) {
  let remaining = 64000;
  let references = 4000;
  const names = new Map();
  for (const file of files.values()) {
    if (file.name) names.set(file.name, names.has(file.name) ? null : file);
  }
  function inspect(source, text) {
    if (text.length > 128000) gaps.add(source + " scan truncated");
    let index = 0;
    for (const line of text.slice(0, 128000).split("\n")) {
      const where = source + ":" + ++index;
      const added = line.match(/^File (.+) added$/)?.[1];
      if (added && names.get(added)) names.get(added).sources.add(where);
      if (added && !names.get(added)) gaps.add(where + " historical file missing or ambiguous");
      const media = /\b(?:src|poster)\s*=|!\[|\.(?:mp4|mov|webm|png|gif|webp|jpe?g|pdf)\b|\/attachments\//i.test(line);
      if (/\b(?:src|poster)\s*=\s*["']?(?:data|blob):/i.test(line)) gaps.add(where + " embedded data not fetched");
      for (const match of line.matchAll(/(?:https?:\/\/|\/\/)[^\s"'<>\])]+|\/(?:api\/v3\/)?attachments\/(?:download\/)?\d+\b/gi)) {
        if (--references < 0) { gaps.add("reference limit"); return; }
        const url = URL.parse(match[0], origin);
        if (!url) continue;
        if (url.origin !== origin) {
          if (media) gaps.add(where + " external media not fetched");
          continue;
        }
        const ref = url.pathname.match(/^\/(?:api\/v3\/)?attachments\/(?:download\/)?(\d+)\b/);
        if (!ref) continue;
        const file = files.get(Number(ref[1]));
        if (file) file.sources.add(where);
        else gaps.add(where + " attachment " + ref[1] + " not in Files");
      }
    }
  }
  return (source, value) => {
    if (value == null) return undefined;
    const raw = typeof value === "object" ? value.raw : String(value);
    if (raw) inspect(source, raw);
    if (value.html) inspect(source + ".html", value.html);
    const text = raw || value.html || "";
    const length = Math.min(remaining, 16000, text.length);
    remaining -= length;
    if (length < text.length) gaps.add(source + " text truncated");
    return clean(text.slice(0, length).replace(/\b(?:data|blob):[^\s"'<>]+/gi, "[embedded data omitted]"));
  };
}

export async function collectEvidence(client, id, args) {
  const options = parse(id, args);
  const budget = { bytes: 128 * 1024 ** 2, output: 96 * 1024 ** 2, until: Date.now() + 120000 };
  const gaps = new Set();
  const read = (path) => client.readEvidence(path, budget);
  const base = "/api/v3/work_packages/" + id;
  const wp = await read(base);
  if (wp?.id !== Number(id)) throw new Error("wrong work package");
  const [attachments, activities, links, relations] = await Promise.all(
    ["attachments", "activities", "file_links", "relations"].map((name) => collection(read, base + "/" + name, gaps)),
  );
  const files = new Map();
  const metadata = new Map();
  const embedded = wp._embedded?.attachments?._embedded?.elements ?? [];
  const listed = new Set(attachments.map((item) => item.id));
  const incomplete = [...gaps].some((gap) => gap.startsWith("attachments "));
  for (const item of [...embedded, ...attachments]) {
    if (!incomplete && !listed.has(item?.id)) {
      gaps.add("attachment " + item?.id + " missing from current Files");
      continue;
    }
    const owner = item?._links?.container?.href;
    if (!validId(item?.id) || owner !== base) {
      gaps.add("unconfirmed attachment owner " + item?.id);
      files.delete(item?.id);
      continue;
    }
    metadata.set(item.id, item);
    files.set(item.id, { id: item.id, name: label(item.fileName), size: item.fileSize, type: label(item.contentType), createdAt: item.createdAt, author: label(item._links?.author?.title), sources: new Set(["Files"]) });
  }
  if (options.only && !files.has(options.only)) throw new Error("attachment not available on this work package");
  const scan = scanner(new URL(client.url).origin, files, gaps);
  const result = summarize(wp, activities, scan, gaps);
  result.relations = relations.map((r) => ({ id: r.id, type: label(r.type), from: linkedId(r._links?.from), to: linkedId(r._links?.to), description: scan("relation/" + r.id, r.description) }));
  result.fileLinks = links.map((l) => ({ id: l.id, name: label(l.originData?.name ?? l._links?.self?.title) }));
  if (links.length) gaps.add("external file links not fetched");
  for (const file of files.values()) file.description = scan("attachment/" + file.id, metadata.get(file.id).description);
  result.files = [...files.values()];
  const directory = () => result.directory ??= mkdtempSync(join(tmpdir(), "tedy-op-media-"));
  let selected = 0;
  for (const file of result.files) {
    file.sources = [...file.sources];
    if (options.inventory || (options.only && file.id !== options.only)) { file.status = "inventory"; continue; }
    try {
      if (++selected > 16) throw new Error("file limit, use --only");
      Object.assign(file, await preview(client, metadata.get(file.id), options, budget, directory));
      file.status = "preview";
      if (file.truncated || file.missed?.length || file.duration === null) gaps.add("partial preview " + file.id);
    } catch (error) {
      file.status = "unavailable";
      file.error = label(error.message);
      gaps.add("attachment " + file.id + " " + file.error);
    }
  }
  if (result.directory && !result.files.some((f) => f.image || f.frames)) {
    rmSync(result.directory, { recursive: true, force: true });
    delete result.directory;
  }
  if (wp.lockVersion != null || wp.updatedAt) {
    try {
      const current = await read(base);
      if (current?.id !== wp.id || current.lockVersion !== wp.lockVersion || current.updatedAt !== wp.updatedAt) gaps.add("task changed during read, refresh evidence");
    } catch (error) {
      gaps.add("task freshness unconfirmed " + error.message);
    }
  }
  const { files: previews, directory: folder, ...context } = result;
  return { gaps: [...gaps], directory: folder, files: previews, ...context };
}

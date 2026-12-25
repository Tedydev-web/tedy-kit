import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { chatLanguage, fill, labels } from "./labels.mjs";
import { readOwners, sessionTitle } from "./plan-owners.mjs";
import { itemSummary, readBatch } from "./publish-batch.mjs";
import { clean, clip, collectPendingSummary, formatPendingSummary } from "./pending.mjs";

export { MORE } from "./pending.mjs";

const SHOWN = 7;
const OLD_DAYS = 14;
const DAY_MS = 86_400_000;
const DOCUMENTS = new Set([".md", ".html"]);
const PR_IN_NAME = /(?:^|[-_])pr-?(\d+)(?=[-_.]|$)/i;
const PR_IN_HEADLINE = /\bPR #(\d+)\b/;

const repoOf = (path) => path.slice(0, path.lastIndexOf("/plans/drafts/"));

function listLanguage() {
  try {
    return chatLanguage();
  } catch {
    return "en";
  }
}

function restOf(headline, title) {
  const rest = headline.slice(title.length);
  return headline.startsWith(title) && !/^[^\s:—-]/.test(rest) ? rest.replace(/^[\s:—-]+/, "") : headline;
}

function workKey(draft, owners) {
  const named = basename(draft.path).match(PR_IN_NAME)?.[1];
  if (named) return `pr:${repoOf(draft.path)}#${named}`;
  if (draft.oneLine) return `file:${draft.path}`;
  const headed = draft.headline.match(PR_IN_HEADLINE)?.[1];
  if (headed) return `pr:${repoOf(draft.path)}#${headed}`;
  const owner = owners.get(draft.path);
  return owner ? `chat:${owner.session}` : `file:${draft.path}`;
}

const attention = (draft) => Math.max(draft.mtimeMs, draft.due ? Date.parse(`${draft.due}T00:00:00Z`) : 0);
const mainFirst = (a, b) => Number(DOCUMENTS.has(extname(b.path))) - Number(DOCUMENTS.has(extname(a.path))) || b.mtimeMs - a.mtimeMs;

export function payloadHeadline(path) {
  if (extname(path) !== ".json") return "";
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    const names = Array.isArray(data) ? data.map((item) => item.subject) : readBatch(path).map((item) => itemSummary(item, repoOf(path)));
    return names[0] ? `${names[0]}${names.length > 1 ? ` (+${names.length - 1})` : ""}` : "";
  } catch {
    return "";
  }
}

export function groupWorks(summary, { owners = new Map(), titleOf = () => "", nowMs = Date.now() } = {}) {
  const groups = new Map();
  const groupAt = (key) => groups.get(key) ?? groups.set(key, { drafts: [], pr: null }).get(key);
  for (const draft of summary.drafts) groupAt(workKey(draft, owners)).drafts.push(draft);
  for (const pr of summary.prItems ?? []) groupAt(`pr:${pr.dir}#${pr.number}`).pr = pr;
  return [...groups].map(([key, { drafts, pr }]) => {
    const [main] = [...drafts].sort(mainFirst);
    const headline = clean(pr?.title || main?.headline || (main && payloadHeadline(main.path)) || (main ? basename(main.path) : ""));
    const chat = key.startsWith("chat:") ? clean(titleOf(owners.get(main.path)?.transcript)) : "";
    const title = key.startsWith("pr:") ? `PR #${key.slice(key.lastIndexOf("#") + 1)}` : chat || headline;
    const seenMs = Math.max(...drafts.map(attention), pr?.updatedMs ?? 0);
    return {
      title,
      say: restOf(headline, title),
      main: main?.path ?? pr.url,
      files: drafts.map((draft) => draft.path),
      prUrl: pr?.url ?? "",
      seenMs,
      ageDays: Math.max(0, Math.floor((nowMs - seenMs) / DAY_MS)),
      prBlocks: pr?.blocks ?? "",
      blockedBy: drafts.find((draft) => draft.blockedBy)?.blockedBy ?? "",
    };
  }).sort((a, b) => Number(Boolean(a.blockedBy)) - Number(Boolean(b.blockedBy)) || b.seenMs - a.seenMs);
}

function row(work, index, words) {
  const what = [clip(work.title, 70), work.say && clip(work.say, 90)].filter(Boolean).join(" — ");
  const facts = [
    work.ageDays ? fill(words["works.days"], { count: work.ageDays }) : words["works.today"],
    work.files.length > 1 && fill(words["works.files"], { count: work.files.length }),
    work.blockedBy && fill(words["works.blocked"], { what: clip(work.blockedBy, 60) }),
    work.prBlocks && `[${work.prBlocks}]`,
    clean(work.main),
  ];
  return `${index + 1}. ${what} · ${facts.filter(Boolean).join(" · ")}`;
}

export function formatWorks(summary, works, { lang, all = false, limit = SHOWN, clipReasons = false } = {}) {
  const words = labels(lang ?? listLanguage());
  const shown = all ? works : works.slice(0, limit);
  const rest = works.slice(shown.length);
  const lines = works.length ? [`${fill(words["works.header"], { count: works.length })}:`] : [];
  for (const [index, work] of shown.entries()) {
    lines.push(row(work, index, words));
    if (all) lines.push(...[work.prUrl, ...work.files].filter((item) => item && item !== work.main).map((item) => `   - ${clean(item)}`));
  }
  if (all) return [lines.join("\n"), formatPendingSummary({ ...summary, drafts: [], draftPrs: [] }, { includeScheduled: true })].filter(Boolean).join("\n\n");
  if (rest.length) lines.push(fill(words["works.more"], { count: rest.length, old: rest.filter((work) => work.ageDays > OLD_DAYS).length }));
  const other = [
    ["works.unpushed", summary.unpushed],
    ["works.dirty", summary.hazardousWorktrees],
    ["works.prune", summary.safeToPruneWorktrees],
    ["works.scheduled", summary.scheduled],
  ].filter(([, items]) => items?.length).map(([key, items]) => fill(words[key], { count: items.length }));
  if (other.length) lines.push(fill(words["works.other"], { items: other.join(", ") }));
  if (summary.unchecked?.length) lines.push(`Could not check: ${summary.unchecked.map((problem) => (clipReasons ? clip(problem) : clean(problem))).join("; ")}`);
  return lines.join("\n");
}

export function worksText(map, { all = false, lang, clipReasons = false, ...options } = {}) {
  const summary = collectPendingSummary(map, { ...options, clipReasons, includeScheduled: all });
  const titles = new Map();
  const titleOf = (transcript) => titles.get(transcript) ?? titles.set(transcript, sessionTitle(transcript)).get(transcript);
  return formatWorks(summary, groupWorks(summary, { owners: readOwners(), titleOf }), { lang, all, clipReasons });
}

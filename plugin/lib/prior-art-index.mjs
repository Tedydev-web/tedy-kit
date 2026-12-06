import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DOMAINS = {
  "agent-skills": "writing skills, agents, plugins and their instructions",
  "ai-models": "model generations, their traits, and choosing or switching models",
  backend: "services, APIs, data stores and server-side code",
  blockchain: "wallets, exchanges, chains and smart contracts",
  cost: "tokens, prompt cache and quota",
  evals: "measuring agent behaviour with scenarios, baselines, arms and judges",
  frontend: "web and mobile UI, design systems and client code",
  governance: "standards, rule ledgers, decision records and drift",
  guardrails: "gates and hooks that stop unsafe agent actions",
  infra: "servers, CI/CD, containers, networking and high availability",
  platform: "Claude Code and other hosts: their surfaces and compatibility",
  "product-pm": "requirements, trackers, reviews of specs and design",
  qa: "testers, end users and acceptance of what is built",
  release: "versioning, changelogs, distribution and published docs",
  research: "finding, screening, ranking and distilling sources",
  security: "secrets, permissions, supply chain and attack surface",
  testing: "test-first work, verification and tests that can fail",
};
export const CHANNELS = ["github", "docs", "blog", "reddit", "x", "youtube", "facebook", "substack", "npm", "hacker-news", "paper", "report"];

const CARD = /^---\n(?:(?!---\n)[^\n]*\n)*?name: /;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORM_HOSTS = new Set([
  "github.com", "www.github.com", "x.com", "www.x.com", "twitter.com", "www.twitter.com",
  "reddit.com", "www.reddit.com", "old.reddit.com", "news.ycombinator.com",
  "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be",
  "medium.com", "www.medium.com", "substack.com", "dev.to",
  "arxiv.org", "export.arxiv.org", "npmjs.com", "www.npmjs.com",
  "lobste.rs", "google.com", "www.google.com", "bing.com", "www.bing.com",
  "facebook.com", "www.facebook.com", "linkedin.com", "www.linkedin.com", "stackoverflow.com",
]);

export function isGenericNonSpecificUrl(rawLine) {
  const token = String(rawLine ?? "").trim().split(/\s+/)[0];
  if (!/^https?:\/\//i.test(token)) return false;
  let parsed;
  try {
    parsed = new URL(token);
  } catch {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, "");
  if (!path && !parsed.search && !parsed.hash && PLATFORM_HOSTS.has(host)) return true;
  if (/^\/(?:search|explore|trending|topics|hashtag|tag|tags)(?:\/|$)/i.test(path)) return true;
  if ((host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") && path === "/results") return true;
  return false;
}

const split = (text) => {
  const [, front = "", body = ""] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const field = (key) => front.match(new RegExp(`^${key}: (.*)$`, "m"))?.[1]?.trim();
  const list = (key) => (field(key) ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return { body, field, list };
};

export function parseCard({ slug, text }) {
  const { body, field, list } = split(text);
  const lessonsBlock = body.split(/^## Lessons\n/m)[1]?.split(/^## /m)[0] ?? "";
  const lessons = lessonsBlock.split("\n").filter((line) => line.startsWith("- ") && !/^- Not covered\b/.test(line))
    .map((line) => line.slice(2).split(/: |[.;] [Tt]ouches /)[0].replace(/[;,]\s*but\b.*$/, "").trim());
  return { kind: "card", slug, name: field("name"), domains: list("domains"), useWhen: field("use-when") ?? "", lessons };
}

export function parseNote({ slug, text, place }) {
  const { body, field, list } = split(text);
  const sourcesBlock = body.split(/^## Sources\n/m)[1]?.split(/^## /m)[0] ?? "";
  const sources = sourcesBlock.split("\n").filter((line) => /^- (https?:\/\/|plans\/)/.test(line)).map((line) => line.slice(2).trim());
  return { kind: "note", slug, place, name: field("title"), domains: list("domains"), useWhen: field("use-when") ?? "", channels: list("channels"), verified: field("verified"), read: field("read"), tier: field("tier"), positions: list("positions"), sources, lessons: [] };
}

export const TIERS = ["officially-documented", "community-validated", "owner-implemented", "technically-verified", "theoretical-recommendation", "unverified-experimental"];
export const DOMAIN_TTL_DAYS = {
  "ai-models": 45,
  platform: 45,
  cost: 45,
  "agent-skills": 90,
  guardrails: 90,
  evals: 90,
  research: 90,
};

export function domainTtlDays(domains = []) {
  if (!domains.length) return 180;
  return Math.min(...domains.map((d) => DOMAIN_TTL_DAYS[d] ?? 180));
}

const rank = (entry) => {
  const at = TIERS.indexOf(entry.kind === "card" ? "owner-implemented" : entry.tier);
  return (at < 0 ? TIERS.length : at) * 2 + (entry.kind === "card" || entry.verified === "yes" ? 0 : 1);
};

export function staleEntries(entries, today, days) {
  const nowMs = Date.parse(today);
  return entries.filter((entry) => {
    if (entry.kind !== "note") return false;
    const ttl = days ?? domainTtlDays(entry.domains);
    return Date.parse(entry.read) < nowMs - ttl * 86400000;
  });
}

export function volatileStaleEntries(repo, entries, today) {
  const nowMs = Date.parse(today);
  const out = [];
  for (const entry of entries) {
    let dateStr = entry.kind === "note" ? entry.read : undefined;
    if (entry.kind === "card") {
      const cardPath = join(repo, "docs/prior-art", `${entry.slug}.md`);
      if (existsSync(cardPath)) {
        dateStr = split(readFileSync(cardPath, "utf8")).field("studied");
      }
    }
    if (!DATE.test(dateStr ?? "")) continue;
    const ttlDays = domainTtlDays(entry.domains);
    const ageDays = Math.floor((nowMs - Date.parse(dateStr)) / 86400000);
    if (ageDays > ttlDays) {
      out.push({ slug: entry.slug, kind: entry.kind, date: dateStr, ttlDays, ageDays });
    }
  }
  return out.sort((a, b) => b.ageDays - b.ttlDays - (a.ageDays - a.ttlDays));
}

export function entryErrors(entries) {
  return entries.flatMap((entry) => {
    const id = entry.kind === "note" ? `notes/${entry.slug}` : entry.slug;
    const errors = [];
    if (!entry.domains.length) errors.push(`${id}: no domains: line; pick from ${Object.keys(DOMAINS).join(", ")}`);
    errors.push(...entry.domains.filter((domain) => !(domain in DOMAINS)).map((domain) => `${id}: domain ${domain} is not in the vocabulary`));
    if (!entry.useWhen) errors.push(`${id}: no use-when: line`);
    if (entry.kind !== "note") return errors;
    if (!entry.name) errors.push(`${id}: no title: line`);
    if (!entry.channels.length) errors.push(`${id}: no channels: line`);
    errors.push(...entry.channels.filter((channel) => !CHANNELS.includes(channel)).map((channel) => `${id}: channel ${channel} is not one of ${CHANNELS.join(", ")}`));
    if (!["yes", "no"].includes(entry.verified)) errors.push(`${id}: verified must be yes or no`);
    if (!entry.tier) errors.push(`${id}: no tier: line; pick from ${TIERS.join(", ")}`);
    else if (!TIERS.includes(entry.tier)) errors.push(`${id}: tier must be one of ${TIERS.join(", ")}`);
    if (!DATE.test(entry.read ?? "")) errors.push(`${id}: read must be the YYYY-MM-DD the sources were read`);
    if (!entry.sources.length) errors.push(`${id}: no source URL under ## Sources`);
    for (const source of entry.sources) {
      if (isGenericNonSpecificUrl(source)) errors.push(`${id}: source URL "${source.split(/\s+/)[0]}" is a generic hub or search page; cite the specific item URL`);
    }
    if (entry.place === "public" && !entry.sources.some((source) => source.startsWith("http"))) errors.push(`${id}: a public note needs a public source URL`);
    return errors;
  });
}

const HEAD = "Every studied source and distilled finding, grouped by what it teaches. Read the domain before you design something in it, then open the entries. A card is one GitHub source read at file:line with pinned evidence; a note is one finding distilled from posts, videos, docs or reports, with its sources and whether they were re-read. Generated by `node plugin/scripts/prior-art-index.mjs write`; `npm test` fails when this file and the entries disagree.";

export function renderIndex(entries, { link = (entry) => (entry.kind === "note" ? `notes/${entry.slug}.md` : `${entry.slug}.md`), title = "Prior-art knowledge index" } = {}) {
  const groups = Object.entries(DOMAINS).map(([domain, about]) => [domain, about, entries.filter((entry) => entry.domains.includes(domain)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))]).filter(([, , members]) => members.length);
  const lines = [`# ${title}`, "", HEAD, "", "## Contents", "", ...groups.map(([domain, , members]) => `- ${domain}: ${members.length} ${members.length === 1 ? "entry" : "entries"}`)];
  for (const [domain, about, members] of groups) {
    lines.push("", `## ${domain}: ${about}`, "");
    for (const entry of members) {
      const tag = entry.kind === "note" ? ` (note, ${entry.tier ?? "unrated"}, ${entry.channels.join(", ")}, ${entry.verified === "yes" ? "verified" : "unverified"} ${entry.read})` : "";
      lines.push(`- [${entry.name}](${link(entry)})${tag}: ${entry.useWhen}`);
      for (const lesson of entry.lessons) lines.push(`  - ${lesson}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function kitEntries(repo, { withPrivate = false, privateDir = join(repo, "docs/prior-art/private") } = {}) {
  const tracked = execFileSync("git", ["-C", repo, "ls-files", "docs/prior-art"], { encoding: "utf8" }).split("\n");
  const cards = tracked.filter((file) => /^docs\/prior-art\/[^/]+\.md$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") }))
    .filter(({ text }) => CARD.test(text))
    .map(({ file, text }) => parseCard({ slug: file.slice("docs/prior-art/".length, -3), text }));
  const notes = tracked.filter((file) => /^docs\/prior-art\/notes\/[^/]+\.md$/.test(file))
    .map((file) => parseNote({ slug: file.slice("docs/prior-art/notes/".length, -3), text: readFileSync(join(repo, file), "utf8"), place: "public" }));
  const notesDir = join(privateDir, "notes");
  const privateNotes = withPrivate && existsSync(notesDir)
    ? readdirSync(notesDir).filter((file) => file.endsWith(".md")).map((file) => parseNote({ slug: file.slice(0, -3), text: readFileSync(join(notesDir, file), "utf8"), place: "private" }))
    : [];
  return [...cards, ...notes, ...privateNotes];
}

const AGENDA_COLUMNS = ["id", "question", "asked", "surface", "status", "tier", "answer", "next", "keywords"];
const STATUSES = ["open", "answered", "rejected", "parked", "unmeasured"];
const TRIGGERS = ["release", "model", "failure"];
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

export function agendaErrors(text, today) {
  const lines = text.split("\n").filter((line) => line.trim().startsWith("|"));
  if (!lines.length || cells(lines[0]).join() !== AGENDA_COLUMNS.join()) return { errors: [`agenda: the header must be | ${AGENDA_COLUMNS.join(" | ")} |`], open: 0, due: 0 };
  const rows = lines.slice(2).map(cells);
  const errors = rows.length > 40 ? [`agenda: ${rows.length} rows, the cap is 40; merge or displace a row`] : [];
  const stamp = today.slice(2).replaceAll("-", "");
  let open = 0;
  let due = 0;
  for (const [id, , , , status, tier, answer, next, keywords = ""] of rows) {
    if (!STATUSES.includes(status)) errors.push(`agenda ${id}: status must be one of ${STATUSES.join(", ")}`);
    else if (!TIERS.includes(tier) && !(tier === "-" && status === "open")) errors.push(`agenda ${id}: tier must be one of ${TIERS.join(", ")}, or - while open`);
    if (["answered", "rejected"].includes(status) && (!answer || answer === "-")) errors.push(`agenda ${id}: an ${status} row needs an answer link`);
    if (!/^\d{6}$/.test(next) && !TRIGGERS.includes(next)) errors.push(`agenda ${id}: next must be yymmdd or one of ${TRIGGERS.join(", ")}`);
    const terms = keywords.split(",").map((term) => term.trim()).filter(Boolean);
    if (terms.length < 2 || terms.length > 6) errors.push(`agenda ${id}: keywords needs 2 to 6 terms`);
    if (status === "open") open += 1;
    if (!["answered", "rejected"].includes(status) && /^\d{6}$/.test(next) && next <= stamp) due += 1;
  }
  return { errors, open, due };
}

export function agendaLine(file, today) {
  if (!existsSync(file)) return null;
  const { open, due } = agendaErrors(readFileSync(file, "utf8"), today);
  return `Agenda: ${open} open, ${due} due → ${file}`;
}

export function positionErrors(positions, repo) {
  const adrs = existsSync(join(repo, "docs/adr")) ? readdirSync(join(repo, "docs/adr")) : [];
  return positions.flatMap(({ slug, text }) => {
    const { field, list } = split(text);
    const id = `positions/${slug}`;
    if (!field("kit-status")) return [];
    if (!field("kit-surfaces")) return [`${id}: a kit-status line needs a kit-surfaces line`];
    return list("kit-surfaces").flatMap((surface) => {
      const skill = surface.match(/^tedy:([a-z-]+)$/);
      if (skill) return existsSync(join(repo, "plugin/skills", skill[1])) ? [] : [`${id}: kit-surfaces names ${surface}, which has no plugin/skills/${skill[1]}`];
      const adr = surface.match(/^ADR (\d{4})$/);
      if (adr) return adrs.some((file) => file.startsWith(`${adr[1]}-`)) ? [] : [`${id}: kit-surfaces names ${surface}, which has no docs/adr/${adr[1]}-*.md`];
      return existsSync(join(repo, surface)) ? [] : [`${id}: kit-surfaces names ${surface}, which does not exist`];
    });
  });
}

export function privateLink(entry) {
  if (entry.kind === "card") return `../${entry.slug}.md`;
  return entry.place === "private" ? `notes/${entry.slug}.md` : `../notes/${entry.slug}.md`;
}

export function run(argv = process.argv.slice(2), repo = fileURLToPath(new URL("../../", import.meta.url))) {
  const [command, ...rest] = argv;
  const flag = rest.indexOf("--private");
  if (!["check", "write"].includes(command) || (flag !== -1 && !rest[flag + 1])) {
    console.error("usage: prior-art-index.mjs check | write   [--private <private folder>]");
    process.exit(2);
  }
  const privateDir = flag === -1 ? join(repo, "docs/prior-art/private") : rest[flag + 1];
  if (flag !== -1 && !existsSync(privateDir)) {
    console.error(`prior-art-index: the private folder ${privateDir} does not exist`);
    process.exit(1);
  }
  const publicEntries = kitEntries(repo);
  const allEntries = kitEntries(repo, { withPrivate: true, privateDir });
  const agenda = join(privateDir, "agenda.md");
  const positionsDir = join(privateDir, "positions");
  const positions = existsSync(positionsDir) ? readdirSync(positionsDir).filter((file) => file.endsWith(".md")).map((file) => ({ slug: file.slice(0, -3), text: readFileSync(join(positionsDir, file), "utf8") })) : [];
  const errors = [
    ...entryErrors(allEntries),
    ...(existsSync(agenda) ? agendaErrors(readFileSync(agenda, "utf8"), new Date().toISOString().slice(0, 10)).errors : []),
    ...positionErrors(positions, repo),
  ];
  for (const error of errors) console.error(error);
  if (errors.length) process.exit(1);
  const targets = [[join(repo, "docs/prior-art/index.md"), renderIndex(publicEntries)]];
  if (existsSync(privateDir)) targets.push([join(privateDir, "index.md"), renderIndex(allEntries, { link: privateLink, title: "Prior-art knowledge index (private, this machine only)" })]);
  let stale = 0;
  for (const [file, text] of targets) {
    if ((existsSync(file) ? readFileSync(file, "utf8") : "") === text) continue;
    if (command === "write") writeFileSync(file, text);
    else stale += 1;
    console.log(`${command === "write" ? "wrote" : "stale"}: ${file.startsWith(repo) ? file.slice(repo.length) : file}`);
  }
  console.log(`${publicEntries.length} public entries, ${allEntries.length - publicEntries.length} private notes`);
  const due = volatileStaleEntries(repo, allEntries, new Date().toISOString().slice(0, 10));
  if (due.length) {
    console.log(
      `re-sweep due: ${due.length} entries past domain TTL (${due.slice(0, 5).map((entry) => `${entry.slug}[${entry.ageDays}d>${entry.ttlDays}d]`).join(", ")}${due.length > 5 ? ", ..." : ""})`,
    );
  }
  if (stale) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

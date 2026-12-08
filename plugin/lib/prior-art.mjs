import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const FIRST_POSITION_ADR = 17;
export const FIRST_SURFACE_ADR = 65;
export const FIRST_SWEEP_ADR = 66;
export const GRANDFATHERED = new Set([
  "0001-re-architecture-consolidation.md",
  "0002-publishing-and-push-approval.md",
  "0003-session-roles-and-pending-list.md",
  "0004-pull-requests-follow-work-packages.md",
  "0005-comments-for-non-developers.md",
  "0006-rules-size-budget.md",
  "0007-considered-and-rejected.md",
  "0008-derived-waiting-list.md",
]);
export const TRAILER_CORRECTIONS = new Map([
  ["5f471ed633c0709e48e974e13660a2c9fb9ffa90", "https://platform.openai.com/docs/api-reference/chat"],
  ["9069df620b984a25c26e8d67c3c991221e7abf6c", "https://code.claude.com/docs/en/tools-reference"],
]);
export const SOCIAL = new Set(["x", "reddit", "youtube", "facebook"]);
const CHANNELS = new Set(["github", "web", "local", ...SOCIAL]);
const ADR_NAME = /^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE = /^- (.+?) \((.+), studied (\S+), via (\S+)\)$/;
const PROPRIETARY = "proprietary (installed)";
export const PINNED_BLOB = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/([0-9a-f]{40})\/([^?#\s]+)(?:\?plain=1)?#L(\d+)(?:-L(\d+))?$/;
export const ISSUE_OR_PR = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d+)$/;
const COMMAND = /^(`[^`]+` \([^)]*\d+\.\d+[^)]*\))(?: "(.+)")?$/;
const LOCAL_PATH = /^(?:~\/|[\w.-]+\/)\S*:\d+(?:-\d+)?$/;
const FEAT_OR_FIX = /^(feat|fix)(?:\([^)]+\))?!?:/;

function outsideFences(text) {
  let fence = "";
  return text.split("\n").map((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker && (!fence || marker[1].startsWith(fence))) {
      fence = fence ? "" : marker[1];
      return "";
    }
    return fence ? "" : line;
  });
}

const SWEEP_RECEIPT = /^sweep-receipt: sha256:[0-9a-f]{16,64} \(([a-z0-9_:-]+(?:, [a-z0-9_:-]+)+), (\d+) hits\)$/;
const DECISION_PLUGIN_PATH = /`(plugin\/[A-Za-z0-9_./-]+\.(?:mjs|cjs|js|json|md|sh))(?::\d+(?:-\d+)?)?`/g;

function namedSection(text, heading) {
  const lines = outsideFences(text);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return null;
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

function priorArtSection(text) {
  return namedSection(text, "## Prior art");
}

function decisionSurfaceErrors(text, pathExists) {
  const section = namedSection(text, "## Decision");
  if (!section) return [];
  const seen = new Set();
  const errors = [];
  for (const line of section) {
    for (const [, relPath] of line.matchAll(DECISION_PLUGIN_PATH)) {
      if (seen.has(relPath)) continue;
      seen.add(relPath);
      if (!pathExists(relPath)) errors.push(`Decision names missing path "${relPath}"`);
    }
  }
  return errors;
}

export function parseQueries(text) {
  const queries = text.split(/;\s*/).map((part) => part.trim().match(/^(\S+): "(.+)"$/));
  if (queries.some((query) => !query || !CHANNELS.has(query[1]))) return null;
  return queries.map((query) => ({ channel: query[1], query: query[2] }));
}

function queryLineErrors(label, rest, needSocial) {
  const [date, ...others] = rest.split(" ");
  if (!DATE.test(date)) return [`${label}: needs a YYYY-MM-DD date before the queries`];
  const queries = parseQueries(others.join(" "));
  if (!queries) return [`${label}: queries must read <channel>: "<query>"; <channel>: "<query>"`];
  const channels = new Set(queries.map((query) => query.channel));
  const social = [...channels].filter((channel) => SOCIAL.has(channel));
  if (needSocial === "all") return social.length >= 2 ? [] : [`${label}: needs two social channels (x, reddit, youtube, facebook)`];
  if (channels.size < 2) return [`${label}: needs at least two channels`];
  return social.length ? [] : [`${label}: needs at least two channels, one of them social`];
}

function evidenceErrors(name, text, proprietary) {
  const command = text.match(COMMAND);
  const [, ref, quoted] = command ? command : text.match(/^(\S+)(?: (.*))?$/);
  const excerpt = command ? quoted : quoted?.match(/^"(.+)"$/)?.[1];
  if (!command && quoted !== undefined && excerpt === undefined) return [`${name}: unknown evidence "${text}"`];
  if (ref.startsWith("https://github.com/") && !PINNED_BLOB.test(ref) && !ISSUE_OR_PR.test(ref)) return [`${name}: unpinned GitHub link ${ref}`];
  const known = command || ref.startsWith("https://") || LOCAL_PATH.test(ref);
  if (!known) return [`${name}: unknown evidence "${text}"`];
  if (/youtube\.com|youtu\.be/.test(ref) && !/[?&]t=/.test(ref)) return [`${name}: YouTube link needs t=`];
  if (proprietary) return excerpt === undefined ? [] : [`${name}: a proprietary source must not quote its text`];
  return excerpt === undefined ? [`${name}: ${ref} needs a quoted excerpt`] : [];
}

function sourceErrors(source, cardExists) {
  const [, name, license, date, channel] = source.header;
  const errors = [];
  if (!DATE.test(date)) errors.push(`${name}: studied date must be YYYY-MM-DD`);
  if (!CHANNELS.has(channel)) errors.push(`${name}: unknown channel "${channel}"`);
  const items = source.items;
  const card = items.find((item) => item.startsWith("card: "));
  if (channel === "github" && !card) errors.push(`${name}: a GitHub source needs "card: <slug>" as its first sub-bullet`);
  if (card) {
    const slug = card.slice(6).trim();
    if (!SLUG.test(slug) || !cardExists(slug)) errors.push(`${name}: card "${slug}" not found in docs/prior-art`);
  }
  if (!items.some((item) => item.startsWith("Lesson: "))) errors.push(`${name}: no Lesson line`);
  if (!items.some((item) => /^(Taken|Not taken): /.test(item))) errors.push(`${name}: no Taken or Not taken line`);
  const evidence = items.filter((item) => !/^(card|Lesson|Taken|Not taken): /.test(item));
  if (!evidence.length) errors.push(`${name}: no evidence`);
  for (const item of evidence) errors.push(...evidenceErrors(name, item, license === PROPRIETARY));
  return errors;
}

const POSITION_FORMS = '"position: <slug> conforms", "position: <slug> deviates: <reason>" or "position: none (<why>)"';
const POSITION_LINE = /^position: (?:none \(.+\)|([a-z0-9]+(?:-[a-z0-9]+)*) (?:conforms|deviates: \S.*))$/;

function positionErrors(section, positionRequired, positionExists) {
  const line = section.find((item) => item.startsWith("position: "));
  if (!line) return positionRequired ? [`no ${POSITION_FORMS} line`] : [];
  const match = line.match(POSITION_LINE);
  if (!match) return [`position line must read ${POSITION_FORMS}: ${line}`];
  if (match[1] && positionExists && !positionExists(match[1])) return [`position "${match[1]}" has no page in docs/prior-art/private/positions`];
  return [];
}

export function checkAdrText(text, { cardExists, positionRequired = false, positionExists = null, sweepRequired = false, pathExists = null }) {
  const section = priorArtSection(text);
  if (!section) return ['no "## Prior art" section'];
  return [
    ...sourcesErrors(section, cardExists, sweepRequired),
    ...positionErrors(section, positionRequired, positionExists),
    ...(pathExists ? decisionSurfaceErrors(text, pathExists) : []),
  ];
}

function receiptErrors(section) {
  const line = section.find((entry) => entry.trim().startsWith("sweep-receipt:"));
  if (!line) return { hasReceipt: false, errors: [] };
  const match = line.trim().match(SWEEP_RECEIPT);
  if (!match) return { hasReceipt: false, errors: [`malformed sweep-receipt line: ${line.trim()}`] };
  const tokens = match[1].split(", ").map((t) => t.trim());
  const healthy = tokens.filter((t) => !t.includes(":"));
  if (healthy.length < 2) {
    return { hasReceipt: true, errors: [`sweep-receipt has only ${healthy.length} healthy channel(s) (${tokens.join(", ")}); at least 2 must succeed`] };
  }
  return { hasReceipt: true, errors: [] };
}

function sourcesErrors(section, cardExists, sweepRequired = false) {
  const { hasReceipt, errors: receiptErrs } = receiptErrors(section);
  const none = section.find((line) => line.startsWith("no prior art: "));
  if (none) {
    const errs = [...queryLineErrors("no prior art", none.slice(14), "one"), ...receiptErrs];
    if (sweepRequired && !hasReceipt) {
      errs.push('from ADR 0066 on, a "no prior art:" line requires a "sweep-receipt: sha256:<hash> (<channels>, <n> hits)" line from prior-art-sweep.mjs');
    }
    return errs;
  }
  const sources = [];
  const errors = [...receiptErrs];
  for (const line of section) {
    if (line.startsWith("- ")) {
      const header = line.match(SOURCE);
      if (!header) errors.push(`source line must read "- <name> (<license>, studied <date>, via <channel>)": ${line}`);
      sources.push({ header: header || [line, line, "", "", ""], items: [] });
    } else if (/^ {2}- /.test(line) && sources.length) sources.at(-1).items.push(line.slice(4).trim());
  }
  if (!sources.length) return ['no sources and no "no prior art:" line'];
  for (const source of sources) errors.push(...sourceErrors(source, cardExists));
  const noSocial = section.find((line) => line.startsWith("no social prior art: "));
  if (noSocial) {
    errors.push(...queryLineErrors("no social prior art", noSocial.slice(21), "all"));
    if (sweepRequired && !hasReceipt) {
      errors.push('from ADR 0066 on, a "no social prior art:" line requires a "sweep-receipt: sha256:<hash> (<channels>, <n> hits)" line from prior-art-sweep.mjs');
    }
  } else if (!sources.some((source) => SOCIAL.has(source.header[4]))) {
    errors.push('no social source and no "no social prior art:" line');
  }
  if (sweepRequired && !noSocial && new Set(sources.map((source) => source.header[4])).size < 2) {
    errors.push("from ADR 0066 on, ## Prior art requires sources from at least two channels");
  }
  return errors;
}

export function checkAdrFolder(adrDir, cardsDir) {
  const names = existsSync(adrDir) ? readdirSync(adrDir).sort() : [];
  if (!names.length) return [{ file: "docs/adr", error: "no ADR files" }];
  const cardExists = (slug) => existsSync(join(cardsDir, `${slug}.md`));
  const positionsDir = join(cardsDir, "private", "positions");
  const positionExists = existsSync(positionsDir) ? (slug) => existsSync(join(positionsDir, `${slug}.md`)) : null;
  const repoRoot = dirname(dirname(adrDir));
  const hasPluginTree = existsSync(join(repoRoot, "plugin"));
  return names.flatMap((file) => {
    if (!ADR_NAME.test(file)) return [{ file, error: "name is not NNNN-kebab-case.md" }];
    if (GRANDFATHERED.has(file)) return [];
    const num = Number(file.slice(0, 4));
    const positionRequired = num >= FIRST_POSITION_ADR;
    const sweepRequired = num >= FIRST_SWEEP_ADR;
    const pathExists = num >= FIRST_SURFACE_ADR && hasPluginTree ? (rel) => existsSync(join(repoRoot, rel)) : null;
    return checkAdrText(readFileSync(join(adrDir, file), "utf8"), { cardExists, positionRequired, positionExists, sweepRequired, pathExists }).map((error) => ({ file, error }));
  });
}

function trailerErrors(type, value, repo) {
  if (value.startsWith("n/a ")) {
    if (type !== "fix") return ["Prior-art n/a is for fix commits only"];
    const hasReason = value.startsWith("n/a (") && value.endsWith(")") && /\S/.test(value.slice(5, -1));
    return hasReason ? [] : [`invalid Prior-art "${value}"`];
  }
  if (value.startsWith("none ")) {
    const queries = value.match(/^none \((.+)\)$/) && parseQueries(value.slice(6, -1));
    if (!queries) return [`invalid Prior-art "${value}"`];
    return new Set(queries.map((query) => query.channel)).size >= 2 ? [] : ["Prior-art none needs at least two channels"];
  }
  if (/^https:\/\/\S+$/.test(value)) return [];
  if (SLUG.test(value) && existsSync(join(repo, "docs", "prior-art", `${value}.md`))) return [];
  return SLUG.test(value) ? [`card "${value}" not found in docs/prior-art`] : [`invalid Prior-art "${value}"`];
}

function adrExists(repo, number) {
  const dir = join(repo, "docs", "adr");
  return existsSync(dir) && readdirSync(dir).some((file) => file.startsWith(`${number}-`));
}

function parseTrailingTrailerBlock(blockText) {
  const paragraphs = blockText.trim().split(/\n\n+/);
  if (paragraphs.length < 2) return { adrs: [], sources: [] };
  const last = paragraphs.at(-1)?.trim() ?? "";
  if (!last) return { adrs: [], sources: [] };
  const lines = last.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length || !lines.every((line) => /^[A-Za-z][A-Za-z0-9-]*:[ \t]*\S/.test(line))) {
    return { adrs: [], sources: [] };
  }
  const adrs = [];
  const sources = [];
  for (const line of lines) {
    const match = line.match(/^(adr|prior-art):[ \t]*(\S[^\n]*)$/i);
    if (!match) continue;
    if (match[1].toLowerCase() === "adr") adrs.push(match[2].trim());
    else sources.push(match[2].trim());
  }
  return { adrs, sources };
}

function parseGitHubSquashTrailers(subject, rawBody, fallbackType) {
  if (!/\(#\d+\)$/.test(subject)) return null;
  const norm = rawBody.replace(/\r\n/g, "\n").trim();
  if (!norm.startsWith("* ")) return null;
  const blocks = norm.slice(2).split(/\n\n+\* /);
  if (blocks.length < 2) return null;
  const adrs = [];
  const sources = [];
  for (const block of blocks) {
    const firstLine = block.split("\n", 1)[0].trim();
    const subType = firstLine.match(FEAT_OR_FIX)?.[1] ?? fallbackType;
    const parsed = parseTrailingTrailerBlock(block);
    for (const value of parsed.adrs) adrs.push(value);
    for (const value of parsed.sources) sources.push({ type: subType, value });
  }
  return { adrs: [...new Set(adrs)], sources };
}

export function checkCommits(repo, corrections = TRAILER_CORRECTIONS) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let tag;
  try {
    tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*").trim();
  } catch {
    return [{ commit: "HEAD", error: "no tag reachable from HEAD; the trailer check needs the latest release tag" }];
  }
  const format = "%H%x00%h%x00%s%x00%(trailers:key=ADR,valueonly,separator=%x1d)%x00%(trailers:key=Prior-art,valueonly,separator=%x1d)%x00%b";
  const raw = git("log", "-z", `--format=${format}`, `${tag}..HEAD`);
  if (!raw) return [];
  const fields = raw.split("\0");
  const records = [];
  for (let i = 0; i + 5 < fields.length; i += 6) {
    records.push(fields.slice(i, i + 6));
  }
  return records.flatMap(([sha, commit, subject, adrs, sources, rawBody]) => {
    const type = subject.match(FEAT_OR_FIX)?.[1];
    if (!type) return [];
    const split = (text) => text.split("\x1d").map((value) => value.trim()).filter(Boolean);
    const squash = !corrections.has(sha) ? parseGitHubSquashTrailers(subject, rawBody, type) : null;
    const adrValues = squash && (squash.adrs.length || squash.sources.length) ? squash.adrs : split(adrs);
    const sourceEntries = corrections.has(sha)
      ? [{ type, value: corrections.get(sha) }]
      : squash && (squash.adrs.length || squash.sources.length)
        ? squash.sources
        : split(sources).map((value) => ({ type, value }));
    if (!adrValues.length && !sourceEntries.length) return [{ commit, error: `${subject}: no ADR: or Prior-art: trailer` }];
    const errors = [
      ...adrValues.flatMap((value) => (/^\d{4}$/.test(value) && adrExists(repo, value) ? [] : [`ADR ${value} not found in docs/adr`])),
      ...sourceEntries.flatMap(({ type: entryType, value }) => trailerErrors(entryType, value, repo)),
    ];
    return errors.map((error) => ({ commit, error: `${subject}: ${error}` }));
  });
}

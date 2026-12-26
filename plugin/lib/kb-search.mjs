import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { releaseDir } from "../gates/profile-guard-gate.mjs";
import { resolveClaudeSource } from "./antigravity-build.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseKbArgs, VALID_KB_KINDS } from "./kb-args.mjs";
import { parseAdrRecord } from "./kit-graph.mjs";
import { DOMAIN_TTL_DAYS } from "./prior-art-index.mjs";
import { stateDir } from "./state-dir.mjs";

const PRIVATE_NOTES = "docs/prior-art/private";
const selfRepo = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function kbCandidates(cwd, env) {
  const claudeSrc = resolveClaudeSource(undefined, env);
  const claudeRepo = claudeSrc ? dirname(claudeSrc) : null;
  const devCheckout = env.TEDY_DEV_DIR || join(homedir(), "Documents", "workspace", "tedy-kit");
  const live = releaseDir(env);
  return [resolve(cwd), selfRepo, devCheckout, live, claudeRepo].filter(Boolean);
}

export const notesElsewhere = (repo, candidates) => (existsSync(join(repo, PRIVATE_NOTES)) ? null : (candidates.find((c) => existsSync(join(c, PRIVATE_NOTES))) ?? null));

export function resolveDefaultKbRepo(cwd = process.cwd(), env = process.env) {
  if (existsSync(join(cwd, "kit.manifest.json")) && existsSync(join(cwd, "docs/prior-art"))) return resolve(cwd);
  const candidates = kbCandidates(cwd, env);
  for (const c of candidates) {
    if (existsSync(join(c, PRIVATE_NOTES))) return c;
  }
  for (const c of candidates) {
    if (existsSync(join(c, "docs/prior-art"))) return c;
  }
  return selfRepo;
}

const SKIP_PRIOR_ART = new Set([
  "index.md",
  "procedure.md",
  "templates.md",
  "weekly-run.md",
  "claude-code-surfaces.md",
  "problems-quota.md",
  "quality-criteria-v4.md",
]);

export function foldVietnameseD(text) {
  return String(text ?? "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/\b[A-Za-z][A-Za-z0-9]{2,}\b/g, (word) => {
      if (!/[a-z0-9][A-Z]|[A-Z]{2,}[a-z]/.test(word)) return word;
      const split = word
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
      return split === word ? word : `${split} ${word}`;
    });
}

function parseFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return { meta, body: m[2] };
}

function computeStaleInfo(domainsStr, dateStr, todayIso) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const domains = String(domainsStr ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);
  const ttl = domains.length ? Math.min(...domains.map((d) => DOMAIN_TTL_DAYS[d] ?? 180)) : 180;
  const ageDays = Math.floor((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dateStr}T00:00:00Z`)) / 86_400_000);
  return ageDays > ttl ? { date: dateStr, ttlDays: ttl, ageDays } : null;
}

export function estimateTokensMultilingual(text) {
  const str = String(text ?? "");
  if (!str) return 0;
  let tokens = 0;
  const cjk = str.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g);
  if (cjk) tokens += cjk.length * 1.5;
  const withoutCjk = str.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g, " ");
  const words = withoutCjk.match(/[\p{L}\p{N}_-]+|[^\s\p{L}\p{N}_-]+/gu) ?? [];
  for (const w of words) {
    if (/[^\x00-\x7f]/.test(w)) {
      tokens += Math.max(1.8, w.length * 0.55);
    } else if (/^[\w-]+$/.test(w)) {
      tokens += w.length <= 4 ? 1 : Math.ceil(w.length / 3.8);
    } else {
      tokens += Math.max(0.5, w.length * 0.5);
    }
  }
  return Math.max(1, Math.ceil(tokens));
}

function collectDocuments(repo, todayIso) {
  const docs = [];
  const readErrors = [];
  const hash = createHash("sha256").update(resolve(repo) + "\n");
  const recordStat = (abs, rel) => {
    const st = statSync(abs);
    hash.update(`${rel}:${st.mtimeMs}:${st.size}\n`);
  };
  const safeRead = (abs, rel) => {
    try {
      const content = readFileSync(abs, "utf8");
      recordStat(abs, rel);
      return content;
    } catch (err) {
      readErrors.push(`${rel}: ${err?.code || err?.message || "read-error"}`);
      return null;
    }
  };
  const safeReaddir = (dir, rel) => {
    if (!existsSync(dir)) return [];
    try {
      return readdirSync(dir);
    } catch (err) {
      readErrors.push(`${rel}: ${err?.code || err?.message || "readdir-error"}`);
      return [];
    }
  };

  const paDir = join(repo, "docs/prior-art");
  for (const f of safeReaddir(paDir, "docs/prior-art").filter((n) => n.endsWith(".md") && !SKIP_PRIOR_ART.has(n)).sort()) {
    const abs = join(paDir, f);
    const rel = `docs/prior-art/${f}`;
    const raw = safeRead(abs, rel);
    if (raw === null) continue;
    const { meta, body } = parseFrontmatter(raw);
    const slug = basename(f, ".md");
    const date = meta.studied || "";
    const stale = computeStaleInfo(meta.domains, date, todayIso);
    docs.push({
      id: `card:${slug}`,
      slug,
      kind: "card",
      title: meta.name || slug,
      domains: meta.domains || "",
      path: rel,
      date,
      stale: stale ? `${stale.date}>${stale.ttlDays}d` : "",
      summary: (meta["use-when"] || body.replace(/\s+/g, " ").trim()).slice(0, 260),
      body: `${meta["use-when"] || ""}\n${body}`,
    });
  }

  for (const [folder, prefix] of [["docs/prior-art/private/notes", "note"], ["docs/prior-art/notes", "public-note"]]) {
    const notesDir = join(repo, folder);
    for (const f of safeReaddir(notesDir, folder).filter((n) => n.endsWith(".md")).sort()) {
      const abs = join(notesDir, f);
      const rel = `${folder}/${f}`;
      const raw = safeRead(abs, rel);
      if (raw === null) continue;
      const { meta, body } = parseFrontmatter(raw);
      const slug = basename(f, ".md");
      const date = meta.read || meta.studied || "";
      const stale = computeStaleInfo(meta.domains, date, todayIso);
      docs.push({
        id: `${prefix}:${slug}`,
        slug,
        kind: "note",
        title: meta.title || slug,
        domains: meta.domains || "",
        path: rel,
        date,
        stale: stale ? `${stale.date}>${stale.ttlDays}d` : "",
        summary: (meta.title || body.replace(/\s+/g, " ").trim()).slice(0, 260),
        body,
      });
    }
  }

  const adrDir = join(repo, "docs/adr");
  for (const f of safeReaddir(adrDir, "docs/adr").filter((n) => /^\d{4}-.*\.md$/.test(n)).sort()) {
    const abs = join(adrDir, f);
    const rel = `docs/adr/${f}`;
    const raw = safeRead(abs, rel);
    if (raw === null) continue;
    const rec = parseAdrRecord(f, raw);
    docs.push({
      id: `ADR-${rec.id}`,
      slug: basename(f, ".md"),
      kind: "adr",
      title: `ADR ${rec.id} [${rec.authority}]: ${rec.title}`,
      domains: rec.position || "governance",
      path: rel,
      date: rec.date || "",
      stale: rec.authority === "superseded" || rec.authority === "archived" ? rec.authority : "",
      summary: (rec.decisionBullets[0] || rec.statusLine).slice(0, 260),
      body: `${rec.statusLine}\n${rec.decisionBullets.join("\n")}\n${raw}`,
    });
  }

  const specsDir = join(repo, "docs/specs");
  for (const f of safeReaddir(specsDir, "docs/specs").filter((n) => n.endsWith(".md")).sort()) {
    const abs = join(specsDir, f);
    const rel = `docs/specs/${f}`;
    const raw = safeRead(abs, rel);
    if (raw === null) continue;
    const slug = basename(f, ".md");
    const heading = (raw.split("\n")[0] ?? "").replace(/^#\s*/, "").trim() || slug;
    docs.push({
      id: `spec:${slug}`,
      slug,
      kind: "spec",
      title: heading,
      domains: slug,
      path: rel,
      date: "",
      stale: "",
      summary: raw.split("\n").slice(1, 6).join(" ").replace(/\s+/g, " ").trim().slice(0, 260),
      body: raw,
    });
  }

  const agendaFile = join(repo, "docs/prior-art/private/agenda.md");
  if (existsSync(agendaFile)) {
    const rawAgenda = safeRead(agendaFile, "docs/prior-art/private/agenda.md");
    const lines = rawAgenda === null ? [] : rawAgenda.split("\n");
    lines.forEach((line, idx) => {
      if (!/^\| *Q\d+ *\|/.test(line)) return;
      const cols = line.split("|").slice(1, -1).map((c) => c.trim());
      const [qid = "", question = "", , surface = "", status = "", tier = "", answer = "", next = "", keywords = ""] = cols;
      if (!qid) return;
      docs.push({
        id: qid,
        slug: qid.toLowerCase(),
        kind: "agenda",
        title: `${qid} [${status}${tier && tier !== "-" ? `/${tier}` : ""}]: ${question.slice(0, 140)}`,
        domains: keywords,
        path: `docs/prior-art/private/agenda.md:${idx + 1}`,
        date: next,
        stale: "",
        summary: answer.slice(0, 280),
        body: `${question}\n${keywords}\n${surface}\n${answer}`,
      });
    });
  }

  if (readErrors.length > 0) {
    hash.update(`__errors__:${readErrors.join("|")}\n`);
  }
  return { docs, fingerprint: `${todayIso}:${readErrors.length > 0 ? "incomplete:" : ""}${hash.digest("hex")}`, readErrors };
}

const KB_STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "what", "when", "where", "which", "have", "been",
  "cua", "cho", "voi", "trong", "nay", "nhe", "nha", "duoc", "cac", "mot", "nhung", "khi", "thi", "lam", "xem", "chung",
]);

export function buildFtsQuery(rawQuery) {
  const rawTokens = foldVietnameseD(rawQuery)
    .replace(/[^\p{L}\p{N}\s_-]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[-_]+|[-_]+$/g, ""))
    .filter((t) => t.length >= 2);
  const filtered = rawTokens.filter((t) => !KB_STOP_WORDS.has(t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()));
  const tokens = [...new Set((filtered.length ? filtered : rawTokens).slice(0, 10))];
  if (!tokens.length) return null;
  return {
    andExpr: tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" AND "),
    orExpr: tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR "),
  };
}

function populateDb(db, docs, fingerprint) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DROP TABLE IF EXISTS kb_meta; DROP TABLE IF EXISTS kb_fts;");
    db.exec("CREATE TABLE kb_meta (k TEXT PRIMARY KEY, v TEXT)");
    db.exec(
      'CREATE VIRTUAL TABLE kb_fts USING fts5(id UNINDEXED, slug UNINDEXED, kind UNINDEXED, path UNINDEXED, date UNINDEXED, stale UNINDEXED, title_raw UNINDEXED, domains_raw UNINDEXED, summary_raw UNINDEXED, title_idx, domains_idx, body_idx, tokenize="porter unicode61 remove_diacritics 2")',
    );
    const ins = db.prepare("INSERT INTO kb_fts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    for (const d of docs) {
      ins.run(
        d.id,
        d.slug,
        d.kind,
        d.path,
        d.date,
        d.stale,
        d.title,
        d.domains,
        d.summary,
        foldVietnameseD(`${d.id} ${d.slug} ${d.title}`),
        foldVietnameseD(d.domains),
        foldVietnameseD(d.body),
      );
    }
    db.prepare("INSERT INTO kb_meta VALUES ('fingerprint', ?)").run(fingerprint);
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
}

function openMemoryDb(docs, fingerprint) {
  const mem = new DatabaseSync(":memory:");
  populateDb(mem, docs, fingerprint);
  return { db: mem, docCount: docs.length, dbPath: ":memory:" };
}

function openSyncedDb(repo, state, todayIso, forceRebuild = false) {
  const { docs, fingerprint, readErrors } = collectDocuments(repo, todayIso);
  const dbPath = join(state, "kb-fts.sqlite");
  try {
    mkdirSync(state, { recursive: true });
    if (forceRebuild && existsSync(dbPath)) rmSync(dbPath, { force: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;");
    const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kb_meta'").get();
    const savedFp = hasMeta ? db.prepare("SELECT v FROM kb_meta WHERE k='fingerprint'").get()?.v : null;
    if (savedFp !== fingerprint) populateDb(db, docs, fingerprint);
    return { db, docCount: docs.length, dbPath, docs, fingerprint, readErrors, degradedToMemory: false };
  } catch (err) {
    return {
      ...openMemoryDb(docs, fingerprint),
      docs,
      fingerprint,
      readErrors: [...readErrors, `db:${err?.code || err?.message || "fallback-memory"}`],
      degradedToMemory: true,
    };
  }
}

function normalizeTierQuery(rawQuery) {
  const plain = String(rawQuery ?? "").trim().replace(/[đĐ]/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const exactLower = plain.toLowerCase();
  const splitCamel = plain.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const cleanTokens = splitCamel
    .replace(/[^\p{L}\p{N}\s_-]+/gu, " ")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^[-_]+|[-_]+$/g, ""))
    .filter((t) => t.length >= 2);
  const meaningful = cleanTokens.filter((t) => !KB_STOP_WORDS.has(t));
  const queryTokens = meaningful.length > 0 ? meaningful : cleanTokens;
  return { exactLower, queryTokens };
}

export function classifyKbTier(row, rawQueryLower, queryTokens, fromFallback) {
  const idLower = String(row.id ?? "").toLowerCase();
  const slugLower = String(row.slug ?? "").toLowerCase();
  const titleFold = foldVietnameseD(String(row.title ?? "")).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const exact = String(rawQueryLower ?? "").trim().toLowerCase();
  const tokens = Array.isArray(queryTokens) ? queryTokens : normalizeTierQuery(rawQueryLower).queryTokens;
  const adrNorm = /^(?:adr[\s:-]*)?(\d{4})$/.exec(exact)?.[1];
  if (exact && (idLower === exact || slugLower === exact || (adrNorm && idLower === `adr-${adrNorm}`))) {
    return 1;
  }
  if ((exact && titleFold.includes(exact)) || (tokens.length > 0 && tokens.every((t) => titleFold.includes(t)))) {
    return 2;
  }
  return fromFallback ? 4 : 3;
}

export function queryKnowledgeBase(
  repo = resolveDefaultKbRepo(),
  rawQuery = "",
  { state = stateDir(), domain = "", kind = "", freshOnly = false, limit = 8, today = new Date().toISOString().slice(0, 10), forceRebuild = false } = {},
) {
  const q = buildFtsQuery(rawQuery);
  const { exactLower: rawQueryLower, queryTokens } = normalizeTierQuery(rawQuery);
  const executeOn = (db) => {
    if (!q) return [];
    const sql = `
      SELECT id, slug, kind, path, date, stale, title_raw AS title, domains_raw AS domains, summary_raw AS summary,
             bm25(kb_fts, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6.0, 3.0, 1.0) AS rank
      FROM kb_fts
      WHERE kb_fts MATCH ?
      ORDER BY rank ASC
      LIMIT 80
    `;
    let rows = db.prepare(sql).all(q.andExpr).map((r) => ({ ...r, _fallback: false }));
    if (rows.length < Math.min(3, limit) && q.andExpr !== q.orExpr) {
      const seen = new Set(rows.map((r) => r.id));
      for (const extra of db.prepare(sql).all(q.orExpr)) {
        if (!seen.has(extra.id)) {
          seen.add(extra.id);
          rows.push({ ...extra, _fallback: true });
        }
      }
    }
    return rows;
  };

  let handle = openSyncedDb(repo, state, today, forceRebuild);
  let rows = [];
  let degraded = handle.degradedToMemory;
  const readErrors = [...(handle.readErrors ?? [])];
  try {
    rows = executeOn(handle.db);
  } catch (err) {
    degraded = true;
    readErrors.push(`query:${err?.message || "fallback-memory"}`);
    try {
      handle.db.close();
    } catch {}
    handle = { ...openMemoryDb(handle.docs, handle.fingerprint), docs: handle.docs, fingerprint: handle.fingerprint };
    rows = executeOn(handle.db);
  } finally {
    try {
      handle.db.close();
    } catch {}
  }

  const domLower = domain.trim().toLowerCase();
  const kindLower = kind.trim().toLowerCase();
  const filtered = rows
    .filter((r) => (!kindLower || r.kind === kindLower) && (!domLower || r.domains.toLowerCase().includes(domLower)) && (!freshOnly || !r.stale))
    .map((r) => ({ ...r, tier: classifyKbTier(r, rawQueryLower, queryTokens, r._fallback) }))
    .sort((a, b) => a.tier - b.tier || a.rank - b.rank)
    .slice(0, limit)
    .map(({ rank, _fallback, ...rest }) => ({ ...rest, score: Number((-rank).toFixed(4)) }));
  let unknownSelector = null;
  if (kindLower && !VALID_KB_KINDS.includes(kindLower)) {
    unknownSelector = { field: "kind", value: kind, available: [...VALID_KB_KINDS] };
  } else if (domLower && filtered.length === 0) {
    const scopeDocs = kindLower ? handle.docs.filter((d) => d.kind === kindLower) : handle.docs;
    const domainExists = scopeDocs.some((d) => d.domains.toLowerCase().includes(domLower));
    if (!domainExists) {
      const knownDomains = new Set();
      for (const d of scopeDocs) {
        for (const token of String(d.domains ?? "").split(",")) {
          const clean = token.trim().toLowerCase();
          if (clean) knownDomains.add(clean);
        }
      }
      unknownSelector = { field: "domain", value: domain, available: [...knownDomains].sort().slice(0, 12) };
    }
  }
  const status = readErrors.length > 0 || degraded ? "INCOMPLETE" : "COMPLETE";
  return {
    query: rawQuery,
    status,
    readErrors,
    totalIndexed: handle.docCount,
    dbPath: handle.dbPath,
    hits: filtered,
    results: filtered,
    ...(unknownSelector ? { unknownSelector } : {}),
  };
}

export function getKnowledgeDoc(
  repo = resolveDefaultKbRepo(),
  ids = [],
  { maxBytes = 65_536, today = new Date().toISOString().slice(0, 10) } = {},
) {
  const { docs, readErrors } = collectDocuments(repo, today);
  const wanted = Array.isArray(ids) ? ids.map((s) => String(s).trim()).filter(Boolean) : [String(ids).trim()].filter(Boolean);
  const out = [];
  let used = 0;
  let estimatedTokens = 0;
  let truncated = false;
  for (const qId of wanted) {
    const lower = qId.toLowerCase();
    const adrNum = /^(?:adr[:\s-]*)?(\d{4})$/.exec(lower)?.[1] ?? "";
    const doc = docs.find((d) => d.id.toLowerCase() === lower || d.slug.toLowerCase() === lower || d.path.toLowerCase() === lower || (adrNum && d.kind === "adr" && d.slug.startsWith(`${adrNum}-`)));
    if (!doc) continue;
    const abs = join(repo, doc.path.replace(/:\d+$/, ""));
    const raw = existsSync(abs) ? readFileSync(abs, "utf8") : doc.body;
    const remaining = Math.max(0, maxBytes - used);
    if (remaining === 0) {
      truncated = true;
      break;
    }
    const rawBuf = Buffer.from(raw, "utf8");
    let content = raw;
    if (rawBuf.length > remaining) {
      const marker = `\n...[truncated at ${maxBytes}B]`;
      const markerBytes = Buffer.byteLength(marker, "utf8");
      const sliceBytes = Math.max(0, remaining - markerBytes);
      const prefix = sliceBytes > 0 ? rawBuf.subarray(0, sliceBytes).toString("utf8").replace(/\uFFFD+$/, "") : "";
      content = sliceBytes > 0 ? `${prefix}${marker}` : rawBuf.subarray(0, remaining).toString("utf8").replace(/\uFFFD+$/, "");
      truncated = true;
    }
    const docTokens = estimateTokensMultilingual(content);
    used += Buffer.byteLength(content, "utf8");
    estimatedTokens += docTokens;
    out.push({ id: doc.id, slug: doc.slug, kind: doc.kind, path: doc.path, title: doc.title, stale: doc.stale, estimatedTokens: docTokens, content });
  }
  return { docs: out, truncated, usedBytes: used, estimatedTokens, status: readErrors.length > 0 ? "INCOMPLETE" : "COMPLETE", readErrors };
}

export function kbStats(repo = resolveDefaultKbRepo(), { state = stateDir(), today = new Date().toISOString().slice(0, 10), forceRebuild = false } = {}) {
  const { db, docCount, dbPath, readErrors, degradedToMemory } = openSyncedDb(repo, state, today, forceRebuild);
  try {
    const byKind = {};
    for (const row of db.prepare("SELECT kind, COUNT(*) AS cnt FROM kb_fts GROUP BY kind").all()) {
      byKind[row.kind] = Number(row.cnt);
    }
    const staleCount = Number(db.prepare("SELECT COUNT(*) AS cnt FROM kb_fts WHERE stale != ''").get()?.cnt ?? 0);
    const status = readErrors.length > 0 || degradedToMemory ? "INCOMPLETE" : "COMPLETE";
    return { totalIndexed: docCount, dbPath, status, readErrors, byKind, staleCount };
  } finally {
    db.close();
  }
}

export function runKbCli(argv = process.argv.slice(2), { repo, state = stateDir(), cwd = process.cwd(), env = process.env } = {}) {
  const resolvedRepo = repo ?? resolveDefaultKbRepo(cwd, env);
  const USAGE = "usage: kb-search.mjs <search <query> | agenda <query> | get <id...> | stats | rebuild> [--domain <d>] [--kind <card|note|adr|spec|agenda>] [--fresh-only] [--limit <n>] [--json] [--help]";
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const parsed = parseKbArgs(argv);
  if (!parsed) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const { sub, domain, kind, freshOnly, limit, json, words } = parsed;
  const nameOtherNotes = () => {
    const notes = notesElsewhere(resolvedRepo, kbCandidates(cwd, env));
    if (notes) process.stderr.write(`kb: the private notes were not searched: this folder has none, and ${notes} has them\n`);
  };
  if (sub === "stats" || sub === "rebuild") {
    const stats = kbStats(resolvedRepo, { state, forceRebuild: sub === "rebuild" });
    if (json) process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
    else {
      const warn = stats.status === "INCOMPLETE" ? ` [INCOMPLETE: ${stats.readErrors.length} read error(s)]` : "";
      process.stdout.write(`kb index (${stats.dbPath}): ${stats.totalIndexed} entries (${Object.entries(stats.byKind).map(([k, v]) => `${k}=${v}`).join(", ")}, stale/historical=${stats.staleCount})${warn}\n`);
    }
    return 0;
  }
  if (sub === "get") {
    if (!words.length) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const res = getKnowledgeDoc(resolvedRepo, words);
    if (res.docs.length < words.length) nameOtherNotes();
    if (json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else if (!res.docs.length) process.stdout.write(`kb get: not found (${words.join(", ")})\n`);
    else for (const d of res.docs) process.stdout.write(`=== ${d.id} (${d.path}) ===\n${d.content}\n`);
    return res.docs.length ? 0 : 1;
  }
  if ((sub !== "search" && sub !== "agenda") || !words.join(" ").trim()) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const res = queryKnowledgeBase(resolvedRepo, words.join(" "), { state, domain, kind, freshOnly, limit });
  nameOtherNotes();
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return res.unknownSelector ? 1 : 0;
  }
  if (!res.hits.length) {
    const warn = res.status === "INCOMPLETE" ? ` [INCOMPLETE: ${res.readErrors.length} read error(s)]` : "";
    if (res.unknownSelector) {
      const avail = res.unknownSelector.available?.length ? `; available: ${res.unknownSelector.available.join(", ")}` : "";
      process.stdout.write(`kb: unknown ${res.unknownSelector.field} "${res.unknownSelector.value}" (0 of ${res.totalIndexed} entries match${avail})${warn}\n`);
      return 1;
    }
    process.stdout.write(`kb: 0 matches for "${res.query}" (indexed ${res.totalIndexed} entries)${warn}\n`);
    return 0;
  }
  if (res.status === "INCOMPLETE") {
    process.stdout.write(`[INCOMPLETE: ${res.readErrors.length} read error(s)]\n`);
  }
  for (const h of res.hits) {
    const flag = h.stale ? ` [${h.stale.includes(">") ? `STALE ${h.stale}` : h.stale.toUpperCase()}]` : "";
    process.stdout.write(`- [${h.kind}] ${h.id}${flag} (${h.path})\n  ${h.title}\n  ${h.summary}\n`);
  }
  return 0;
}

export function run(argv = process.argv.slice(2)) {
  exitAfterOutput(runKbCli(argv));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { releaseDir } from "../gates/profile-guard-gate.mjs";
import { resolveClaudeSource } from "./antigravity-build.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseAdrRecord } from "./kit-graph.mjs";
import { DOMAIN_TTL_DAYS } from "./prior-art-index.mjs";
import { stateDir } from "./state-dir.mjs";

export function resolveDefaultKbRepo(cwd = process.cwd(), env = process.env) {
  const selfRepo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  const claudeSrc = resolveClaudeSource(undefined, env);
  const claudeRepo = claudeSrc ? dirname(claudeSrc) : null;
  const devCheckout = env.TEDY_DEV_DIR || join(homedir(), "Documents", "workspace", "tedy-kit");
  const live = releaseDir(env);
  const candidates = [resolve(cwd), selfRepo, devCheckout, live, claudeRepo].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(join(c, "docs/prior-art/private"))) return c;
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

function collectDocuments(repo, todayIso) {
  const docs = [];
  const hash = createHash("sha256");
  const recordStat = (abs, rel) => {
    const st = statSync(abs);
    hash.update(`${rel}:${st.mtimeMs}:${st.size}\n`);
  };

  const paDir = join(repo, "docs/prior-art");
  if (existsSync(paDir)) {
    for (const f of readdirSync(paDir).filter((n) => n.endsWith(".md") && !SKIP_PRIOR_ART.has(n)).sort()) {
      const abs = join(paDir, f);
      const rel = `docs/prior-art/${f}`;
      recordStat(abs, rel);
      const raw = readFileSync(abs, "utf8");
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
  }

  const notesDir = join(repo, "docs/prior-art/private/notes");
  if (existsSync(notesDir)) {
    for (const f of readdirSync(notesDir).filter((n) => n.endsWith(".md")).sort()) {
      const abs = join(notesDir, f);
      const rel = `docs/prior-art/private/notes/${f}`;
      recordStat(abs, rel);
      const raw = readFileSync(abs, "utf8");
      const { meta, body } = parseFrontmatter(raw);
      const slug = basename(f, ".md");
      const date = meta.read || meta.studied || "";
      const stale = computeStaleInfo(meta.domains, date, todayIso);
      docs.push({
        id: `note:${slug}`,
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
  if (existsSync(adrDir)) {
    for (const f of readdirSync(adrDir).filter((n) => /^\d{4}-.*\.md$/.test(n)).sort()) {
      const abs = join(adrDir, f);
      const rel = `docs/adr/${f}`;
      recordStat(abs, rel);
      const raw = readFileSync(abs, "utf8");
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
  }

  const specsDir = join(repo, "docs/specs");
  if (existsSync(specsDir)) {
    for (const f of readdirSync(specsDir).filter((n) => n.endsWith(".md")).sort()) {
      const abs = join(specsDir, f);
      const rel = `docs/specs/${f}`;
      recordStat(abs, rel);
      const raw = readFileSync(abs, "utf8");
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
  }

  const agendaFile = join(repo, "docs/prior-art/private/agenda.md");
  if (existsSync(agendaFile)) {
    recordStat(agendaFile, "docs/prior-art/private/agenda.md");
    const lines = readFileSync(agendaFile, "utf8").split("\n");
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

  return { docs, fingerprint: `${todayIso}:${hash.digest("hex")}` };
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
  const { docs, fingerprint } = collectDocuments(repo, todayIso);
  const dbPath = join(state, "kb-fts.sqlite");
  try {
    mkdirSync(state, { recursive: true });
    if (forceRebuild && existsSync(dbPath)) rmSync(dbPath, { force: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;");
    const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kb_meta'").get();
    const savedFp = hasMeta ? db.prepare("SELECT v FROM kb_meta WHERE k='fingerprint'").get()?.v : null;
    if (savedFp !== fingerprint) populateDb(db, docs, fingerprint);
    return { db, docCount: docs.length, dbPath, docs, fingerprint };
  } catch {
    return { ...openMemoryDb(docs, fingerprint), docs, fingerprint };
  }
}

export function queryKnowledgeBase(
  repo = resolveDefaultKbRepo(),
  rawQuery = "",
  { state = stateDir(), domain = "", kind = "", freshOnly = false, limit = 8, today = new Date().toISOString().slice(0, 10), forceRebuild = false } = {},
) {
  const q = buildFtsQuery(rawQuery);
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
    let rows = db.prepare(sql).all(q.andExpr);
    if (rows.length < Math.min(3, limit) && q.andExpr !== q.orExpr) {
      const seen = new Set(rows.map((r) => r.id));
      for (const extra of db.prepare(sql).all(q.orExpr)) {
        if (!seen.has(extra.id)) {
          seen.add(extra.id);
          rows.push(extra);
        }
      }
    }
    return rows;
  };

  let handle = openSyncedDb(repo, state, today, forceRebuild);
  let rows = [];
  try {
    rows = executeOn(handle.db);
  } catch {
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
    .slice(0, limit)
    .map(({ rank, ...rest }) => ({ ...rest, score: Number((-rank).toFixed(4)) }));
  return { query: rawQuery, totalIndexed: handle.docCount, dbPath: handle.dbPath, hits: filtered, results: filtered };
}

export function getKnowledgeDoc(
  repo = resolveDefaultKbRepo(),
  ids = [],
  { maxBytes = 65_536, today = new Date().toISOString().slice(0, 10) } = {},
) {
  const { docs } = collectDocuments(repo, today);
  const wanted = Array.isArray(ids) ? ids.map((s) => String(s).trim()).filter(Boolean) : [String(ids).trim()].filter(Boolean);
  const out = [];
  let used = 0;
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
    used += Buffer.byteLength(content, "utf8");
    out.push({ id: doc.id, slug: doc.slug, kind: doc.kind, path: doc.path, title: doc.title, stale: doc.stale, content });
  }
  return { docs: out, truncated, usedBytes: used };
}

export function kbStats(repo = resolveDefaultKbRepo(), { state = stateDir(), today = new Date().toISOString().slice(0, 10), forceRebuild = false } = {}) {
  const { db, docCount, dbPath } = openSyncedDb(repo, state, today, forceRebuild);
  try {
    const byKind = {};
    for (const row of db.prepare("SELECT kind, COUNT(*) AS cnt FROM kb_fts GROUP BY kind").all()) {
      byKind[row.kind] = Number(row.cnt);
    }
    const staleCount = Number(db.prepare("SELECT COUNT(*) AS cnt FROM kb_fts WHERE stale != ''").get()?.cnt ?? 0);
    return { totalIndexed: docCount, dbPath, byKind, staleCount };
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
  const [sub, ...rest] = argv;
  let domain = "";
  let kind = sub === "agenda" ? "agenda" : "";
  let freshOnly = false;
  let limit = 8;
  let json = false;
  const words = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === "--domain" && rest[i + 1]) domain = rest[++i];
    else if (a === "--kind" && rest[i + 1]) kind = rest[++i];
    else if (a === "--fresh-only") freshOnly = true;
    else if (a === "--limit" && rest[i + 1]) limit = Math.max(1, Math.min(50, Number(rest[++i]) || 8));
    else if (a === "--json") json = true;
    else if (a.startsWith("-")) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    } else words.push(a);
  }
  if (sub === "stats" || sub === "rebuild") {
    const stats = kbStats(resolvedRepo, { state, forceRebuild: sub === "rebuild" });
    if (json) process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
    else process.stdout.write(`kb index (${stats.dbPath}): ${stats.totalIndexed} entries (${Object.entries(stats.byKind).map(([k, v]) => `${k}=${v}`).join(", ")}, stale/historical=${stats.staleCount})\n`);
    return 0;
  }
  if (sub === "get") {
    if (!words.length) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const res = getKnowledgeDoc(resolvedRepo, words);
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
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }
  if (!res.hits.length) {
    process.stdout.write(`kb: 0 matches for "${res.query}" (indexed ${res.totalIndexed} entries)\n`);
    return 0;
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

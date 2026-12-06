import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { defaultAgyBrainDirs, listAgyTranscriptFiles } from "./agy-transcripts.mjs";
import { redact } from "./api-request.mjs";
import { buildFtsQuery, foldVietnameseD } from "./kb-search.mjs";
import { stateDir } from "./state-dir.mjs";

const MAX_TAIL_BYTES = 512 * 1024;
const USER_REQ_RE = /<(?:USER_REQUEST|user_request)>([\s\S]*?)<\/(?:USER_REQUEST|user_request)>/i;
const WORKSPACE_LINE_RE = /Active Workspaces:\s*\n-\s*(\S+)/;

export const expandSearchTokens = foldVietnameseD;
export const buildSessionFtsQuery = buildFtsQuery;

function readTailLines(filePath, maxBytes = MAX_TAIL_BYTES) {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n");
    if (len < size) lines.shift();
    return lines.filter(Boolean);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function discoverTranscriptFiles(home, env = process.env) {
  const found = [];
  const resolvedHome = resolve(home);
  const defaultHome = resolve(homedir());
  const walkClaude = (dir, depth = 0) => {
    if (depth > 4 || !existsSync(dir)) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walkClaude(full, depth + 1);
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        const isSub = full.includes("/subagents/") || e.name.startsWith("agent-");
        const projFolder = basename(dirname(isSub ? dirname(full) : full));
        found.push({ path: full, host: "claude", sessionId: basename(e.name, ".jsonl"), project: projFolder, knownSubagent: isSub });
      }
    }
  };
  walkClaude(join(resolvedHome, ".claude", "projects"));

  const useEnvDirs = resolvedHome === defaultHome;
  const brainDirs = defaultAgyBrainDirs({
    gemini: useEnvDirs ? geminiDir(env) : join(resolvedHome, ".gemini"),
    t3Providers: useEnvDirs ? t3ProvidersDir(env) : join(resolvedHome, ".t3", "userdata", "providers", "antigravity"),
  });
  for (const item of listAgyTranscriptFiles(brainDirs, 0)) {
    found.push({
      path: item.file,
      host: "agy",
      sessionId: item.convId,
      project: "antigravity",
      knownSubagent: item.isSubagent,
    });
  }
  return found;
}

function extractAgyUserText(raw) {
  const reqMatch = USER_REQ_RE.exec(raw);
  const wsMatch = WORKSPACE_LINE_RE.exec(raw);
  const text = (reqMatch ? reqMatch[1] : raw).trim();
  return { text, workspace: wsMatch ? wsMatch[1].trim() : "" };
}

function parseSessionSummary(fileInfo) {
  const lines = readTailLines(fileInfo.path);
  const chunks = [];
  let isSub = Boolean(fileInfo.knownSubagent);
  let isCron = false;
  let lastTs = "";
  let firstUserLine = "";
  let detectedProject = fileInfo.project;

  for (const line of lines) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object") continue;
    if ((row.parentConversationId && row.conversationId && row.parentConversationId !== row.conversationId) || (row.rootConversationId && row.conversationId && row.rootConversationId !== row.conversationId) || row.isSidechain === true) {
      isSub = true;
    }
    const ts = row.timestamp ?? row.created_at ?? "";
    if (typeof ts === "string" && ts > lastTs) lastTs = ts;

    if (row.type === "USER_INPUT" && typeof row.content === "string") {
      const { text, workspace } = extractAgyUserText(row.content);
      if (workspace && detectedProject === "antigravity") detectedProject = workspace;
      if (!firstUserLine && text) firstUserLine = text;
      if (text) chunks.push(text.slice(0, 1200));
    } else if (row.source === "MODEL" && row.type === "PLANNER_RESPONSE") {
      if (typeof row.content === "string" && row.content.trim()) chunks.push(row.content.trim().slice(0, 1200));
      for (const tc of Array.isArray(row.tool_calls) ? row.tool_calls : []) {
        chunks.push(`${tc?.name ?? ""} ${JSON.stringify(tc?.args ?? {}).slice(0, 200)}`);
      }
    } else if (row.type === "user" || row.type === "assistant") {
      const msgContent = row.message?.content;
      if (typeof msgContent === "string") {
        if (row.type === "user" && !firstUserLine && msgContent.trim()) firstUserLine = msgContent.trim();
        chunks.push(msgContent.slice(0, 1200));
      } else if (Array.isArray(msgContent)) {
        for (const part of msgContent) {
          if (part?.type === "text" && typeof part.text === "string") {
            if (row.type === "user" && !firstUserLine && part.text.trim()) firstUserLine = part.text.trim();
            chunks.push(part.text.slice(0, 1200));
          } else if (part?.type === "tool_use") {
            chunks.push(`${part.name ?? ""} ${JSON.stringify(part.input ?? {}).slice(0, 200)}`);
          }
        }
      }
    }
  }

  if (/^(?:\[cron|<scheduled_task|\/schedule\b)/i.test(firstUserLine)) isCron = true;
  const fullBody = redact(chunks.join("\n"));
  const snippet = redact((firstUserLine || chunks[0] || "").replace(/\s+/g, " ").trim().slice(0, 220));
  return { isSub, isCron, lastTs, snippet, body: fullBody, project: detectedProject };
}

function ensureSessionSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_meta (
      path TEXT PRIMARY KEY,
      mtime_ms REAL,
      size INTEGER,
      host TEXT,
      session_id TEXT,
      project TEXT,
      is_subagent INTEGER,
      is_cron INTEGER,
      last_ts TEXT,
      snippet TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
      path UNINDEXED,
      body_idx,
      tokenize="porter unicode61 remove_diacritics 2"
    );
  `);
}

export function syncSessionIndex({ home = homedir(), state = stateDir(), env = process.env } = {}) {
  mkdirSync(state, { recursive: true });
  const dbPath = join(state, "session-search.sqlite");
  let db;
  try {
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;");
    ensureSessionSchema(db);
  } catch {
    try {
      db?.close();
    } catch {}
    db = new DatabaseSync(":memory:");
    ensureSessionSchema(db);
  }

  try {
    const files = discoverTranscriptFiles(home, env);
    const existing = new Map(
      db.prepare("SELECT path, mtime_ms, size FROM session_meta").all().map((r) => [r.path, r]),
    );
    const diskSet = new Set(files.map((f) => f.path));

    const delMeta = db.prepare("DELETE FROM session_meta WHERE path = ?");
    const delFts = db.prepare("DELETE FROM session_fts WHERE path = ?");
    const insMeta = db.prepare("INSERT OR REPLACE INTO session_meta VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insFts = db.prepare("INSERT INTO session_fts VALUES (?, ?)");

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const oldPath of existing.keys()) {
        if (!diskSet.has(oldPath)) {
          delMeta.run(oldPath);
          delFts.run(oldPath);
        }
      }
      for (const f of files) {
        let st;
        try {
          st = statSync(f.path);
        } catch {
          continue;
        }
        const prev = existing.get(f.path);
        if (prev && prev.mtime_ms === st.mtimeMs && prev.size === st.size) continue;
        const parsed = parseSessionSummary(f);
        const effectiveTs = parsed.lastTs || new Date(st.mtimeMs).toISOString();
        delFts.run(f.path);
        insMeta.run(
          f.path,
          st.mtimeMs,
          st.size,
          f.host,
          f.sessionId,
          parsed.project,
          parsed.isSub ? 1 : 0,
          parsed.isCron ? 1 : 0,
          effectiveTs,
          parsed.snippet,
        );
        if (parsed.body.trim()) {
          insFts.run(f.path, foldVietnameseD(parsed.body));
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {}
      throw err;
    }
    return { db, dbPath };
  } catch (err) {
    try {
      db?.close();
    } catch {}
    throw err;
  }
}

export function searchPastSessions(
  rawQuery,
  { home = homedir(), state = stateDir(), days = 0, project = "", includeSubagents = false, limit = 8, env = process.env } = {},
) {
  const q = buildFtsQuery(rawQuery);
  const { db, dbPath } = syncSessionIndex({ home, state, env });
  try {
    const total = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta").get()?.cnt ?? 0);
    if (!q) return { query: rawQuery, indexedSessions: total, dbPath, results: [] };
    const cutoffIso = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : "";
    const projLower = String(project ?? "").trim().toLowerCase();
    const projLike = `%${projLower}%`;
    const sql = `
      SELECT m.path, m.host, m.session_id AS sessionId, m.project, m.is_subagent AS isSubagent,
             m.is_cron AS isCron, m.last_ts AS timestamp, m.snippet,
             (bm25(session_fts) + CASE WHEN m.is_cron = 1 THEN 4.0 ELSE 0.0 END) AS adj_rank
      FROM session_fts
      JOIN session_meta m ON m.path = session_fts.path
      WHERE session_fts MATCH ?
        AND (? = 1 OR m.is_subagent = 0)
        AND (? = '' OR m.last_ts >= ?)
        AND (? = '' OR LOWER(m.project) LIKE ? OR LOWER(m.path) LIKE ?)
      ORDER BY adj_rank ASC
      LIMIT ?
    `;
    const runMatch = (expr) =>
      db.prepare(sql).all(expr, includeSubagents ? 1 : 0, cutoffIso, cutoffIso, projLower, projLike, projLike, Math.max(limit, 20));
    const rows = runMatch(q.andExpr);
    if (rows.length < Math.min(3, limit) && q.andExpr !== q.orExpr) {
      const seen = new Set(rows.map((r) => r.path));
      for (const extra of runMatch(q.orExpr)) {
        if (!seen.has(extra.path)) {
          seen.add(extra.path);
          rows.push(extra);
        }
      }
    }
    const results = rows.slice(0, limit).map(({ adj_rank, isSubagent, isCron, ...rest }) => ({
      ...rest,
      isSubagent: Boolean(isSubagent),
      isCron: Boolean(isCron),
      score: Number((-adj_rank).toFixed(4)),
    }));
    return { query: rawQuery, indexedSessions: total, dbPath, results };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

export function runSessionCli(argv = process.argv.slice(2), { env = process.env } = {}) {
  const USAGE =
    'usage: tedy session <search "<query>" [--days <n>] [--project <name>] [--include-subagents] [--limit <n>] [--json] | stats [--json]>';
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const [sub, ...rest] = argv;
  const home = env.HOME || homedir();
  const state = stateDir(env);
  if (sub === "stats") {
    const { db, dbPath } = syncSessionIndex({ home, state, env });
    try {
      const total = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta").get()?.cnt ?? 0);
      const subs = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta WHERE is_subagent = 1").get()?.cnt ?? 0);
      if (rest.includes("--json")) process.stdout.write(`${JSON.stringify({ dbPath, total, mainSessions: total - subs, subagents: subs }, null, 2)}\n`);
      else process.stdout.write(`session index (${dbPath}): ${total - subs} main session(s), ${subs} subagent transcript(s)\n`);
      return 0;
    } finally {
      try {
        db.close();
      } catch {}
    }
  }
  if (sub !== "search") {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let days = 0;
  let project = "";
  let includeSubagents = false;
  let limit = 8;
  let json = false;
  const words = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--days") days = Number(rest[++i] ?? 0);
    else if (arg === "--project") project = String(rest[++i] ?? "");
    else if (arg === "--include-subagents") includeSubagents = true;
    else if (arg === "--limit") limit = Math.max(1, Math.min(50, Number(rest[++i] ?? 8) || 8));
    else if (arg === "--json") json = true;
    else words.push(arg);
  }
  const query = words.join(" ").trim();
  if (!query) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const res = searchPastSessions(query, { home, state, days, project, includeSubagents, limit, env });
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }
  if (!res.results.length) {
    process.stdout.write(`no matching sessions (${res.indexedSessions} indexed)\n`);
    return 0;
  }
  for (const r of res.results) {
    process.stdout.write(`[${r.host}] ${r.timestamp.slice(0, 16)} ${r.sessionId} (${r.project}) -> ${r.snippet}\n  ${r.path}\n`);
  }
  return 0;
}

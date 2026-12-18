import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StringDecoder } from "node:string_decoder";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { defaultAgyBrainDirs, listAgyTranscriptFiles, unwrapAgyArg } from "./agy-transcripts.mjs";
import { redact } from "./secret-redact.mjs";
import { openRegularFileReadOnly } from "./hook-io.mjs";
import { buildFtsQuery, estimateTokensMultilingual, foldVietnameseD } from "./kb-search.mjs";
import { shortenHomePath } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";

const SCHEMA_VERSION = "2";
const STREAM_CHUNK_BYTES = 65_536;
const MAX_LINE_CHARS = 524_288;
const MAX_TURN_CHARS = 3200;
const USER_REQ_RE = /<(?:USER_REQUEST|user_request)>([\s\S]*?)<\/(?:USER_REQUEST|user_request)>/i;
const WORKSPACE_LINE_RE = /Active Workspaces:\s*\n-\s*(\S+)/;
const SEARCH_ECHO_RE = /\b(?:session-search\.mjs|tedy(?:\.mjs|-cli\.mjs)?\s+session\s+search)\b/i;

export { estimateTokensMultilingual, shortenHomePath };
export const expandSearchTokens = foldVietnameseD;
export const buildSessionFtsQuery = buildFtsQuery;

function forEachJsonlLine(filePath, onLine) {
  let fd;
  try {
    ({ fd } = openRegularFileReadOnly(filePath));
    const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8");
    let carry = "";
    let bytes = 0;
    while ((bytes = readSync(fd, buf, 0, STREAM_CHUNK_BYTES, null)) > 0) {
      carry += decoder.write(buf.subarray(0, bytes));
      let nl = carry.indexOf("\n");
      while (nl !== -1) {
        const line = carry.slice(0, nl);
        carry = carry.slice(nl + 1);
        if (line && line.length <= MAX_LINE_CHARS) onLine(line);
        nl = carry.indexOf("\n");
      }
      if (carry.length > MAX_LINE_CHARS) carry = carry.slice(-8192);
    }
    carry += decoder.end();
    if (carry && carry.length <= MAX_LINE_CHARS) onLine(carry);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: `${filePath}: ${err?.code || err?.message || "read-error"}` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function discoverTranscriptFiles(home, env = process.env, readErrors = []) {
  const found = [];
  const resolvedHome = resolve(home);
  const defaultHome = resolve(homedir());
  const walkClaude = (dir, depth = 0) => {
    if (depth > 4 || !existsSync(dir)) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      readErrors.push(`${dir}: ${err?.code || err?.message || "readdir-error"}`);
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

function summarizeToolArgs(name, args) {
  if (!args || typeof args !== "object") return name;
  const cmd = unwrapAgyArg(args.command ?? args.CommandLine ?? "");
  if (cmd && SEARCH_ECHO_RE.test(cmd)) return "";
  const filePath = unwrapAgyArg(args.file_path ?? args.path ?? args.Path ?? args.TargetFile ?? "");
  const summaryParts = [name];
  if (filePath) summaryParts.push(filePath.slice(0, 180));
  else if (cmd) summaryParts.push(cmd.replace(/\s+/g, " ").trim().slice(0, 140));
  return summaryParts.join(" ");
}

function parseSessionTurns(fileInfo) {
  const turns = [];
  let currentParts = [];
  let currentTs = "";
  let isSub = Boolean(fileInfo.knownSubagent);
  let isCron = false;
  let lastTs = "";
  let firstUserLine = "";
  let lineageId = "";
  let detectedProject = fileInfo.project;

  const flushTurn = () => {
    if (!currentParts.length) return;
    const rawJoined = currentParts.join("\n").slice(0, MAX_TURN_CHARS);
    const safeBody = redact(rawJoined).trim();
    if (safeBody) {
      turns.push({ turnIndex: turns.length + 1, ts: currentTs || lastTs, body: safeBody });
    }
    currentParts = [];
  };

  const scanRes = forEachJsonlLine(fileInfo.path, (line) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      return;
    }
    if (!row || typeof row !== "object") return;
    if (
      (row.parentConversationId && row.conversationId && row.parentConversationId !== row.conversationId) ||
      (row.rootConversationId && row.conversationId && row.rootConversationId !== row.conversationId) ||
      row.isSidechain === true
    ) {
      isSub = true;
    }
    const parentCandidate = row.continuedFromSessionId ?? row.parentSessionId ?? (row.type === "summary" && typeof row.leafUuid === "string" ? row.leafUuid : "");
    if (!lineageId && typeof parentCandidate === "string" && parentCandidate && parentCandidate !== fileInfo.sessionId) {
      lineageId = parentCandidate;
    }
    const ts = row.timestamp ?? row.created_at ?? "";
    if (typeof ts === "string" && ts > lastTs) lastTs = ts;

    if (row.type === "USER_INPUT" && typeof row.content === "string") {
      const { text, workspace } = extractAgyUserText(row.content);
      if (workspace && detectedProject === "antigravity") detectedProject = workspace;
      if (!firstUserLine && text && !text.startsWith("<SYSTEM_MESSAGE>")) firstUserLine = text;
      if (text && !text.startsWith("<SYSTEM_MESSAGE>")) {
        if (currentParts.length) flushTurn();
        currentTs = typeof ts === "string" ? ts : lastTs;
        currentParts.push(text.slice(0, 1600));
      }
    } else if (row.source === "MODEL" && row.type === "PLANNER_RESPONSE") {
      if (typeof row.content === "string" && row.content.trim()) currentParts.push(row.content.trim().slice(0, 1600));
      for (const tc of Array.isArray(row.tool_calls) ? row.tool_calls : []) {
        const toolLine = summarizeToolArgs(String(tc?.name ?? ""), tc?.args);
        if (toolLine) currentParts.push(toolLine);
      }
      if (currentParts.join("\n").length >= MAX_TURN_CHARS) flushTurn();
    } else if (row.type === "user" || row.type === "assistant") {
      const msgContent = row.message?.content;
      const isUserText =
        row.type === "user" &&
        (typeof msgContent === "string" || (Array.isArray(msgContent) && msgContent.some((p) => p?.type === "text" && typeof p.text === "string" && p.text.trim())));
      if (isUserText && currentParts.length) flushTurn();
      if (isUserText && typeof ts === "string") currentTs = ts;

      if (typeof msgContent === "string") {
        if (row.type === "user" && !firstUserLine && msgContent.trim()) firstUserLine = msgContent.trim();
        if (!SEARCH_ECHO_RE.test(msgContent)) currentParts.push(msgContent.slice(0, 1600));
      } else if (Array.isArray(msgContent)) {
        for (const part of msgContent) {
          if (part?.type === "text" && typeof part.text === "string") {
            if (row.type === "user" && !firstUserLine && part.text.trim()) firstUserLine = part.text.trim();
            if (!SEARCH_ECHO_RE.test(part.text)) currentParts.push(part.text.slice(0, 1600));
          } else if (part?.type === "tool_use") {
            const toolLine = summarizeToolArgs(String(part.name ?? ""), part.input);
            if (toolLine) currentParts.push(toolLine);
          }
        }
      }
      if (currentParts.join("\n").length >= MAX_TURN_CHARS) flushTurn();
    }
  });
  flushTurn();

  if (/^(?:\[cron|<scheduled_task|\/schedule\b)/i.test(firstUserLine)) isCron = true;
  const fallbackSnippet = redact((firstUserLine || turns[0]?.body || "").replace(/\s+/g, " ").trim()).slice(0, 220);
  return { isSub, isCron, lastTs, lineageId, snippet: fallbackSnippet, turns, project: detectedProject, readError: scanRes.ok ? null : scanRes.error };
}

function ensureSessionSchema(db) {
  const hasInfo = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='session_schema_info'").get();
  const curVer = hasInfo ? db.prepare("SELECT v FROM session_schema_info WHERE k='version'").get()?.v : "";
  if (curVer !== SCHEMA_VERSION) {
    db.exec(`
      DROP TABLE IF EXISTS session_schema_info;
      DROP TABLE IF EXISTS session_meta;
      DROP TABLE IF EXISTS session_fts;
      DROP TABLE IF EXISTS session_turns_fts;
      CREATE TABLE session_schema_info (k TEXT PRIMARY KEY, v TEXT);
    `);
    db.prepare("INSERT INTO session_schema_info VALUES ('version', ?)").run(SCHEMA_VERSION);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_meta (
      path TEXT PRIMARY KEY,
      mtime_ms REAL,
      size INTEGER,
      host TEXT,
      session_id TEXT,
      lineage_id TEXT,
      project TEXT,
      is_subagent INTEGER,
      is_cron INTEGER,
      turn_count INTEGER,
      last_ts TEXT,
      snippet TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS session_turns_fts USING fts5(
      path UNINDEXED,
      turn_idx UNINDEXED,
      turn_ts UNINDEXED,
      body_raw UNINDEXED,
      body_idx,
      tokenize="porter unicode61 remove_diacritics 2"
    );
  `);
}

export function syncSessionIndex({ home = homedir(), state = stateDir(), env = process.env } = {}) {
  const dbPath = join(state, "session-search.sqlite");
  let db;
  let degradedToMemory = false;
  const readErrors = [];
  let skippedFiles = 0;
  try {
    mkdirSync(state, { recursive: true });
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;");
    ensureSessionSchema(db);
  } catch (err) {
    degradedToMemory = true;
    readErrors.push(`db:${err?.code || err?.message || "fallback-memory"}`);
    try {
      db?.close();
    } catch {}
    db = new DatabaseSync(":memory:");
    ensureSessionSchema(db);
  }

  try {
    const files = discoverTranscriptFiles(home, env, readErrors);
    const existing = new Map(
      db.prepare("SELECT path, mtime_ms, size FROM session_meta").all().map((r) => [r.path, r]),
    );
    const diskSet = new Set(files.map((f) => f.path));

    const delMeta = db.prepare("DELETE FROM session_meta WHERE path = ?");
    const delFts = db.prepare("DELETE FROM session_turns_fts WHERE path = ?");
    const insMeta = db.prepare("INSERT OR REPLACE INTO session_meta VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insTurn = db.prepare("INSERT INTO session_turns_fts VALUES (?, ?, ?, ?, ?)");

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
        } catch (err) {
          skippedFiles += 1;
          readErrors.push(`${f.path}: ${err?.code || err?.message || "stat-error"}`);
          continue;
        }
        const prev = existing.get(f.path);
        if (prev && prev.mtime_ms === st.mtimeMs && prev.size === st.size) continue;
        const parsed = parseSessionTurns(f);
        if (parsed.readError) {
          skippedFiles += 1;
          readErrors.push(parsed.readError);
          continue;
        }
        const effectiveTs = parsed.lastTs || new Date(st.mtimeMs).toISOString();
        delFts.run(f.path);
        insMeta.run(
          f.path,
          st.mtimeMs,
          st.size,
          f.host,
          f.sessionId,
          parsed.lineageId,
          parsed.project,
          parsed.isSub ? 1 : 0,
          parsed.isCron ? 1 : 0,
          parsed.turns.length,
          effectiveTs,
          parsed.snippet,
        );
        for (const t of parsed.turns) {
          insTurn.run(f.path, String(t.turnIndex), t.ts || effectiveTs, t.body, foldVietnameseD(t.body));
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {}
      throw err;
    }
    return { db, dbPath, status: readErrors.length > 0 || degradedToMemory ? "INCOMPLETE" : "COMPLETE", readErrors, skippedFiles };
  } catch (err) {
    try {
      db?.close();
    } catch {}
    throw err;
  }
}

function cleanMatchSnippet(rawSnippet, openMark, closeMark, fallback) {
  if (!rawSnippet) return fallback;
  const cleaned = String(rawSnippet)
    .split(openMark)
    .join("[")
    .split(closeMark)
    .join("]")
    .replace(/\s+/g, " ")
    .trim();
  return redact(cleaned).slice(0, 260) || fallback;
}

function expandExcludedSessionIds(db, exclude) {
  const seeds = (Array.isArray(exclude) ? exclude : [exclude])
    .flatMap((entry) => String(entry ?? "").split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  if (!seeds.length) return [];
  const adj = new Map();
  const link = (a, b) => {
    if (!a || !b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const row of db.prepare("SELECT session_id, lineage_id FROM session_meta WHERE lineage_id != ''").all()) {
    link(row.session_id, row.lineage_id);
  }
  const visited = new Set();
  const queue = [...seeds];
  for (const s of seeds) visited.add(s);
  while (queue.length) {
    const cur = queue.shift();
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return [...visited];
}

export function searchPastSessions(
  rawQuery,
  { home = homedir(), state = stateDir(), days = 0, project = "", includeSubagents = false, limit = 8, sort = "relevance", exclude = [], env = process.env } = {},
) {
  const q = buildFtsQuery(rawQuery);
  const { db, dbPath, status, readErrors, skippedFiles } = syncSessionIndex({ home, state, env });
  try {
    const total = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta").get()?.cnt ?? 0);
    if (!q) return { query: rawQuery, status, readErrors, skippedFiles, indexedSessions: total, dbPath, results: [] };
    const cutoffIso = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : "";
    const projLower = String(project ?? "").trim().toLowerCase();
    const projLike = `%${projLower}%`;
    const excludedIds = expandExcludedSessionIds(db, exclude);
    const excludeClause = excludedIds.length ? `AND m.session_id NOT IN (${excludedIds.map(() => "?").join(", ")})` : "";
    const sortMode = ["relevance", "newest", "oldest"].includes(sort) ? sort : "relevance";
    const orderClause =
      sortMode === "newest"
        ? "ORDER BY m.last_ts DESC, adj_rank ASC"
        : sortMode === "oldest"
          ? "ORDER BY m.last_ts ASC, adj_rank ASC"
          : "ORDER BY adj_rank ASC";
    const nonce = randomBytes(6).toString("hex");
    const openMark = `\u0001${nonce}<`;
    const closeMark = `>${nonce}\u0002`;
    const sql = `
      SELECT m.path, m.host, m.session_id AS sessionId, m.lineage_id AS lineageId, m.project,
             m.is_subagent AS isSubagent, m.is_cron AS isCron, m.last_ts AS timestamp,
             m.snippet AS fallbackSnippet, session_turns_fts.turn_idx AS turnIndex,
             snippet(session_turns_fts, 4, ?, ?, ' … ', 22) AS rawMatch,
             body_raw AS turnBody,
             (bm25(session_turns_fts) + CASE WHEN m.is_cron = 1 THEN 6.0 ELSE 0.0 END) AS adj_rank
      FROM session_turns_fts
      JOIN session_meta m ON m.path = session_turns_fts.path
      WHERE session_turns_fts MATCH ?
        AND (? = 1 OR m.is_subagent = 0)
        AND (? = '' OR m.last_ts >= ?)
        AND (? = '' OR LOWER(m.project) LIKE ? OR LOWER(m.path) LIKE ?)
        ${excludeClause}
      ${orderClause}
      LIMIT ?
    `;
    const runMatch = (expr) =>
      db
        .prepare(sql)
        .all(
          openMark,
          closeMark,
          expr,
          includeSubagents ? 1 : 0,
          cutoffIso,
          cutoffIso,
          projLower,
          projLike,
          projLike,
          ...excludedIds,
          Math.max(limit * 20, 200),
        );

    const parentBySession = new Map(
      db.prepare("SELECT session_id, lineage_id FROM session_meta WHERE lineage_id != ''").all().map((r) => [r.session_id, r.lineage_id]),
    );
    const resolveLineageKey = (r) => {
      let cur = r.lineageId || r.sessionId || "";
      if (!cur) return r.path;
      const visited = new Set([r.sessionId, cur]);
      while (parentBySession.has(cur)) {
        const next = parentBySession.get(cur);
        if (!next || visited.has(next)) break;
        visited.add(next);
        cur = next;
      }
      return cur;
    };

    const dedupeSessions = (rawRows) => {
      const bestByKey = new Map();
      for (const r of rawRows) {
        const key = resolveLineageKey(r);
        if (!bestByKey.has(key)) bestByKey.set(key, r);
      }
      return [...bestByKey.values()];
    };

    const rows = dedupeSessions(runMatch(q.andExpr));
    if (rows.length < Math.min(3, limit) && q.andExpr !== q.orExpr) {
      const seen = new Set(rows.map(resolveLineageKey));
      for (const extra of dedupeSessions(runMatch(q.orExpr))) {
        const key = resolveLineageKey(extra);
        if (!seen.has(key)) {
          seen.add(key);
          rows.push(extra);
        }
      }
    }
    if (sortMode === "newest") {
      rows.sort((a, b) => String(b.timestamp ?? "").localeCompare(String(a.timestamp ?? "")) || a.adj_rank - b.adj_rank);
    } else if (sortMode === "oldest") {
      rows.sort((a, b) => String(a.timestamp ?? "").localeCompare(String(b.timestamp ?? "")) || a.adj_rank - b.adj_rank);
    }
    const results = rows.slice(0, limit).map(({ adj_rank, isSubagent, isCron, rawMatch, turnBody, fallbackSnippet, turnIndex, lineageId, ...rest }) => {
      const rawBodyStr = String(turnBody ?? "");
      const bodyPreview = redact(rawBodyStr.replace(/\s+/g, " ").trim()).slice(0, 240);
      const matchedSnippet = cleanMatchSnippet(rawMatch, openMark, closeMark, bodyPreview || fallbackSnippet);
      const estimatedTokens = estimateTokensMultilingual(rawBodyStr || bodyPreview || fallbackSnippet);
      return {
        ...rest,
        displayPath: shortenHomePath(rest.path, home),
        dateGroup: String(rest.timestamp ?? "").slice(0, 10) || "unknown",
        estimatedTokens,
        ...(lineageId ? { lineageId } : {}),
        turnIndex: Number(turnIndex) || 1,
        snippet: bodyPreview || matchedSnippet,
        matchWindow: matchedSnippet,
        isSubagent: Boolean(isSubagent),
        isCron: Boolean(isCron),
        score: Number((-adj_rank).toFixed(4)),
      };
    });
    return { query: rawQuery, sort: sortMode, status, readErrors, skippedFiles, indexedSessions: total, dbPath, results };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

export function listRecentSessions({ limit = 10, project = "", includeSubagents = false, exclude = [], home = homedir(), state = stateDir(), env = process.env } = {}) {
  const { db, dbPath, status, readErrors, skippedFiles } = syncSessionIndex({ home, state, env });
  try {
    const projLower = String(project ?? "").trim().toLowerCase();
    const projLike = `%${projLower}%`;
    const excludedIds = expandExcludedSessionIds(db, exclude);
    const excludeClause = excludedIds.length ? `AND session_id NOT IN (${excludedIds.map(() => "?").join(", ")})` : "";
    const filtered = db
      .prepare(
        `SELECT path, host, session_id AS sessionId, lineage_id AS lineageId, project,
                is_subagent AS isSubagent, is_cron AS isCron, turn_count AS turnCount,
                last_ts AS timestamp, snippet
         FROM session_meta
         WHERE (? = 1 OR is_subagent = 0)
           AND (? = '' OR LOWER(project) LIKE ? OR LOWER(path) LIKE ?)
           ${excludeClause}
         ORDER BY last_ts DESC
         LIMIT ?`,
      )
      .all(includeSubagents ? 1 : 0, projLower, projLike, projLike, ...excludedIds, limit);
    const bodyStmt = db.prepare("SELECT body_raw FROM session_turns_fts WHERE path = ?");
    const sessions = filtered.map((r) => {
      const turnBodies = bodyStmt.all(r.path);
      const estimatedTokens = turnBodies.reduce((sum, tb) => sum + estimateTokensMultilingual(tb.body_raw), 0);
      return {
        sessionId: r.sessionId,
        host: r.host,
        project: r.project,
        path: r.path,
        displayPath: shortenHomePath(r.path, home),
        dateGroup: String(r.timestamp ?? "").slice(0, 10) || "unknown",
        timestamp: r.timestamp,
        turnCount: Number(r.turnCount) || 0,
        estimatedTokens,
        isSubagent: Boolean(r.isSubagent),
        isCron: Boolean(r.isCron),
        snippet: r.snippet,
      };
    });
    return { status, readErrors, skippedFiles, dbPath, sessions };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

function scanTranscriptRecap(filePath, home) {
  const toolCounts = new Map();
  const filesSeen = [];
  const filesSet = new Set();
  let lastAsk = "";
  let lastReply = "";

  const recordTool = (name, args) => {
    const cleanName = String(name ?? "").trim();
    if (!cleanName) return;
    toolCounts.set(cleanName, (toolCounts.get(cleanName) ?? 0) + 1);
    if (!args || typeof args !== "object") return;
    const rawPath = unwrapAgyArg(args.file_path ?? args.path ?? args.Path ?? args.TargetFile ?? "");
    if (rawPath && rawPath.trim()) {
      const shortP = redact(shortenHomePath(rawPath.trim(), home));
      if (filesSet.has(shortP)) {
        const idx = filesSeen.indexOf(shortP);
        if (idx !== -1) filesSeen.splice(idx, 1);
      } else {
        filesSet.add(shortP);
      }
      filesSeen.unshift(shortP);
    }
  };

  const scanRes = forEachJsonlLine(filePath, (line) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      return;
    }
    if (!row || typeof row !== "object") return;
    if (row.type === "USER_INPUT" && typeof row.content === "string") {
      const { text } = extractAgyUserText(row.content);
      if (text && !text.startsWith("<SYSTEM_MESSAGE>")) lastAsk = text;
    } else if (row.source === "MODEL" && row.type === "PLANNER_RESPONSE") {
      if (typeof row.content === "string" && row.content.trim()) lastReply = row.content.trim();
      for (const tc of Array.isArray(row.tool_calls) ? row.tool_calls : []) recordTool(tc?.name, tc?.args);
    } else if (row.type === "user") {
      const mc = row.message?.content;
      if (typeof mc === "string" && mc.trim() && !SEARCH_ECHO_RE.test(mc)) lastAsk = mc.trim();
      else if (Array.isArray(mc)) {
        for (const p of mc) {
          if (p?.type === "text" && typeof p.text === "string" && p.text.trim() && !SEARCH_ECHO_RE.test(p.text)) lastAsk = p.text.trim();
        }
      }
    } else if (row.type === "assistant") {
      const mc = row.message?.content;
      if (typeof mc === "string" && mc.trim()) lastReply = mc.trim();
      else if (Array.isArray(mc)) {
        for (const p of mc) {
          if (p?.type === "text" && typeof p.text === "string" && p.text.trim()) lastReply = p.text.trim();
          else if (p?.type === "tool_use") recordTool(p.name, p.input);
        }
      }
    }
  });

  const topTools = [...toolCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  return {
    topTools,
    filesTouched: filesSeen.slice(0, 12),
    lastAsk: redact(lastAsk.replace(/\s+/g, " ").trim()).slice(0, 220),
    lastReply: redact(lastReply.replace(/\s+/g, " ").trim()).slice(0, 220),
    readError: scanRes.ok ? null : scanRes.error,
  };
}

export function recapSession(sessionId = "", { home = homedir(), state = stateDir(), env = process.env } = {}) {
  const { db, dbPath, status, readErrors, skippedFiles } = syncSessionIndex({ home, state, env });
  try {
    const cleanId = String(sessionId ?? "").trim();
    const meta = cleanId
      ? db
          .prepare(
            "SELECT path, host, session_id AS sessionId, lineage_id AS lineageId, project, turn_count AS turnCount, last_ts AS timestamp, snippet FROM session_meta WHERE session_id = ? LIMIT 1",
          )
          .get(cleanId)
      : db
          .prepare(
            "SELECT path, host, session_id AS sessionId, lineage_id AS lineageId, project, turn_count AS turnCount, last_ts AS timestamp, snippet FROM session_meta WHERE is_subagent = 0 ORDER BY last_ts DESC LIMIT 1",
          )
          .get();
    if (!meta) return null;
    const turnBodies = db.prepare("SELECT body_raw FROM session_turns_fts WHERE path = ?").all(meta.path);
    const estimatedTokens = turnBodies.reduce((sum, tb) => sum + estimateTokensMultilingual(tb.body_raw), 0);
    const allErrors = [...readErrors];
    let totalSkipped = skippedFiles;
    const scanned = existsSync(meta.path)
      ? scanTranscriptRecap(meta.path, home)
      : { topTools: [], filesTouched: [], lastAsk: meta.snippet, lastReply: "", readError: `${meta.path}: ENOENT` };
    if (scanned.readError) {
      allErrors.push(scanned.readError);
      totalSkipped += 1;
    }
    const finalStatus = allErrors.length > 0 || status === "INCOMPLETE" ? "INCOMPLETE" : "COMPLETE";
    return {
      mode: "zero-llm",
      status: finalStatus,
      readErrors: allErrors,
      skippedFiles: totalSkipped,
      dbPath,
      sessionId: meta.sessionId,
      host: meta.host,
      project: meta.project,
      path: meta.path,
      displayPath: shortenHomePath(meta.path, home),
      timestamp: meta.timestamp,
      turnCount: Number(meta.turnCount) || 0,
      estimatedTokens,
      topTools: scanned.topTools,
      filesTouched: scanned.filesTouched,
      lastAsk: scanned.lastAsk || meta.snippet,
      lastReply: scanned.lastReply,
    };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

export function getSessionTurnWindow(sessionId, turnIndex = 1, { radius = 1, home = homedir(), state = stateDir(), env = process.env } = {}) {
  const { db } = syncSessionIndex({ home, state, env });
  try {
    const meta = db.prepare("SELECT path, host, session_id AS sessionId, lineage_id AS lineageId, project, turn_count AS turnCount FROM session_meta WHERE session_id = ? LIMIT 1").get(String(sessionId ?? ""));
    if (!meta) return null;
    const minTurn = Math.max(1, Number(turnIndex) - radius);
    const maxTurn = Number(turnIndex) + radius;
    const rows = db
      .prepare("SELECT CAST(turn_idx AS INTEGER) AS turnIndex, turn_ts AS timestamp, body_raw AS body FROM session_turns_fts WHERE path = ? AND CAST(turn_idx AS INTEGER) BETWEEN ? AND ? ORDER BY CAST(turn_idx AS INTEGER) ASC")
      .all(meta.path, minTurn, maxTurn);
    const turns = rows.map((r) => {
      const body = redact(r.body);
      return { turnIndex: Number(r.turnIndex), timestamp: r.timestamp, estimatedTokens: estimateTokensMultilingual(body), body };
    });
    const estimatedTokens = turns.reduce((sum, t) => sum + t.estimatedTokens, 0);
    const totalTurns = Number(meta.turnCount) || turns.length;
    const turnsBefore = turns.length > 0 ? Math.max(0, turns[0].turnIndex - 1) : minTurn > totalTurns ? totalTurns : 0;
    const turnsAfter = turns.length > 0 ? Math.max(0, totalTurns - turns.at(-1).turnIndex) : minTurn > totalTurns ? 0 : totalTurns;
    return {
      ...meta,
      displayPath: shortenHomePath(meta.path, home),
      turnsBefore,
      turnsAfter,
      estimatedTokens,
      turns,
    };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

function readNextFlagValue(arr, idx) {
  const next = arr[idx + 1];
  if (next === undefined || next.startsWith("-")) return null;
  return next;
}

export function runSessionCli(argv = process.argv.slice(2), { env = process.env } = {}) {
  const USAGE =
    'usage: tedy session <search "<query>" [--days <n>] [--project <name>] [--sort <relevance|newest|oldest>] [--exclude <id>] [--include-subagents] [--limit <n>] [--json] | recap [session-id] [--json] | recent [--limit <n>] [--project <name>] [--exclude <id>] [--include-subagents] [--json] | around <session-id> [--turn <n>] [--json] | stats [--json]>';
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const [sub, ...rest] = argv;
  const home = env.HOME || homedir();
  const state = stateDir(env);
  if (sub === "stats") {
    const { db, dbPath, status, readErrors, skippedFiles } = syncSessionIndex({ home, state, env });
    try {
      const total = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta").get()?.cnt ?? 0);
      const subs = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta WHERE is_subagent = 1").get()?.cnt ?? 0);
      const turns = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_turns_fts").get()?.cnt ?? 0);
      if (rest.includes("--json")) process.stdout.write(`${JSON.stringify({ dbPath, status, readErrors, skippedFiles, total, mainSessions: total - subs, subagents: subs, indexedTurns: turns }, null, 2)}\n`);
      else {
        const warn = status === "INCOMPLETE" ? ` [INCOMPLETE: ${skippedFiles} skipped, ${readErrors.length} read error(s)]` : "";
        process.stdout.write(`session index (${shortenHomePath(dbPath, home)}): ${total - subs} main session(s), ${subs} subagent transcript(s), ${turns} indexed turn(s)${warn}\n`);
      }
      return 0;
    } finally {
      try {
        db.close();
      } catch {}
    }
  }
  if (sub === "recap") {
    let json = false;
    let sid = "";
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (arg === "--json") json = true;
      else if (!arg.startsWith("-") && !sid) sid = arg;
      else {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
    }
    const rec = recapSession(sid, { home, state, env });
    if (!rec) {
      process.stdout.write(sid ? `session not found: ${sid}\n` : "no indexed sessions available for recap\n");
      return 1;
    }
    if (json) {
      process.stdout.write(`${JSON.stringify(rec, null, 2)}\n`);
      return 0;
    }
    const toolsText = rec.topTools.map((t) => `${t.name}×${t.count}`).join(", ") || "none";
    const filesText = rec.filesTouched.join(", ") || "none";
    process.stdout.write(
      [
        `Session recap (0-LLM): [${rec.host}] ${rec.sessionId} (${rec.project}) · ${rec.turnCount} turn(s) · (~${rec.estimatedTokens}t) · ${rec.timestamp.slice(0, 16)}`,
        `Path: ${rec.displayPath}`,
        `Top tools: ${toolsText}`,
        `Files touched: ${filesText}`,
        `Last ask: ${rec.lastAsk || "(none)"}`,
        `Last reply: ${rec.lastReply || "(none)"}`,
      ].join("\n") + "\n",
    );
    return 0;
  }
  if (sub === "recent") {
    let limit = 10;
    let project = "";
    let includeSubagents = false;
    let json = false;
    const exclude = [];
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (arg === "--limit") {
        const val = readNextFlagValue(rest, i);
        if (val === null || !Number.isFinite(Number(val))) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        i += 1;
        limit = Math.max(1, Math.min(50, Number(val) || 10));
      } else if (arg === "--project") {
        const val = readNextFlagValue(rest, i);
        if (val === null) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        i += 1;
        project = val;
      } else if (arg === "--exclude") {
        const val = readNextFlagValue(rest, i);
        if (val === null) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        i += 1;
        exclude.push(val);
      } else if (arg === "--include-subagents") includeSubagents = true;
      else if (arg === "--json") json = true;
      else {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
    }
    const res = listRecentSessions({ limit, project, includeSubagents, exclude, home, state, env });
    if (json) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }
    if (!res.sessions.length) {
      process.stdout.write("no recent sessions indexed\n");
      return 0;
    }
    for (const s of res.sessions) {
      process.stdout.write(`[${s.host}] ${s.timestamp.slice(0, 16)} ${s.sessionId} (${s.project}, ${s.turnCount} turns, ~${s.estimatedTokens}t) -> ${s.snippet}\n  ${s.displayPath}\n`);
    }
    return 0;
  }
  if (sub === "around") {
    const sid = rest.find((a) => !a.startsWith("-")) ?? "";
    let turn = 1;
    const json = rest.includes("--json");
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === "--turn" && rest[i + 1]) turn = Math.max(1, Number(rest[++i]) || 1);
    }
    if (!sid) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const win = getSessionTurnWindow(sid, turn, { home, state, env });
    if (!win) {
      process.stdout.write(`session not found: ${sid}\n`);
      return 1;
    }
    if (json) process.stdout.write(`${JSON.stringify(win, null, 2)}\n`);
    else {
      process.stdout.write(`Session ${win.sessionId} (${win.displayPath}) · (~${win.estimatedTokens}t) · ${win.turnsBefore} turn(s) before, ${win.turnsAfter} turn(s) after\n`);
      for (const t of win.turns) process.stdout.write(`--- [${win.host}] ${win.sessionId} turn #${t.turnIndex} (${t.timestamp.slice(0, 16)}, ~${t.estimatedTokens}t) ---\n${t.body}\n`);
    }
    return 0;
  }
  if (sub !== "search") {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let days = 0;
  let project = "";
  let sort = "relevance";
  let includeSubagents = false;
  let limit = 8;
  let json = false;
  const exclude = [];
  const words = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--days") {
      const val = readNextFlagValue(rest, i);
      if (val === null || !Number.isFinite(Number(val))) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      i += 1;
      days = Number(val);
    } else if (arg === "--project") {
      const val = readNextFlagValue(rest, i);
      if (val === null) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      i += 1;
      project = val;
    } else if (arg === "--sort") {
      const val = readNextFlagValue(rest, i);
      if (val === null) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      i += 1;
      sort = val;
    } else if (arg === "--exclude") {
      const val = readNextFlagValue(rest, i);
      if (val === null) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      i += 1;
      exclude.push(val);
    } else if (arg === "--include-subagents") includeSubagents = true;
    else if (arg === "--limit") {
      const val = readNextFlagValue(rest, i);
      if (val === null || !Number.isFinite(Number(val))) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      i += 1;
      limit = Math.max(1, Math.min(50, Number(val) || 8));
    } else if (arg === "--json") json = true;
    else words.push(arg);
  }
  const query = words.join(" ").trim();
  if (!query || !["relevance", "newest", "oldest"].includes(sort)) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const res = searchPastSessions(query, { home, state, days, project, sort, exclude, includeSubagents, limit, env });
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }
  if (!res.results.length) {
    const warn = res.status === "INCOMPLETE" ? ` [INCOMPLETE: ${res.skippedFiles} skipped, ${res.readErrors.length} read error(s)]` : "";
    process.stdout.write(`no matching sessions (${res.indexedSessions} indexed)${warn}\n`);
    return 0;
  }
  if (res.status === "INCOMPLETE") {
    process.stdout.write(`[INCOMPLETE: ${res.skippedFiles} skipped, ${res.readErrors.length} read error(s)]\n`);
  }
  const dateGroups = new Map();
  for (const r of res.results) {
    const d = r.dateGroup || "unknown";
    if (!dateGroups.has(d)) dateGroups.set(d, []);
    dateGroups.get(d).push(r);
  }
  for (const [dateKey, groupRows] of dateGroups) {
    process.stdout.write(`=== ${dateKey} ===\n`);
    for (const r of groupRows) {
      process.stdout.write(`[${r.host}] ${r.timestamp.slice(0, 16)} ${r.sessionId}#T${r.turnIndex} (${r.project}, ~${r.estimatedTokens}t) -> ${r.matchWindow || r.snippet}\n  ${r.displayPath}\n`);
    }
  }
  return 0;
}

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StringDecoder } from "node:string_decoder";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { defaultAgyBrainDirs, listAgyTranscriptFiles } from "./agy-transcripts.mjs";
import { redact } from "./api-request.mjs";
import { buildFtsQuery, estimateTokensMultilingual, foldVietnameseD } from "./kb-search.mjs";
import { stateDir } from "./state-dir.mjs";

const SCHEMA_VERSION = "2";
const STREAM_CHUNK_BYTES = 65_536;
const MAX_LINE_CHARS = 524_288;
const MAX_TURN_CHARS = 3200;
const USER_REQ_RE = /<(?:USER_REQUEST|user_request)>([\s\S]*?)<\/(?:USER_REQUEST|user_request)>/i;
const WORKSPACE_LINE_RE = /Active Workspaces:\s*\n-\s*(\S+)/;
const SEARCH_ECHO_RE = /\b(?:session-search\.mjs|tedy(?:\.mjs|-cli\.mjs)?\s+session\s+search)\b/i;

export { estimateTokensMultilingual };
export const expandSearchTokens = foldVietnameseD;
export const buildSessionFtsQuery = buildFtsQuery;

function forEachJsonlLine(filePath, onLine) {
  let fd;
  try {
    fd = openSync(filePath, "r");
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
  const cmd = typeof args.command === "string" ? args.command : typeof args.CommandLine === "string" ? args.CommandLine : "";
  if (cmd && SEARCH_ECHO_RE.test(cmd)) return "";
  const filePath = args.file_path ?? args.path ?? args.Path ?? args.TargetFile ?? "";
  const summaryParts = [name];
  if (typeof filePath === "string" && filePath) summaryParts.push(filePath.slice(0, 180));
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
  const fallbackSnippet = redact((firstUserLine || turns[0]?.body || "").replace(/\s+/g, " ").trim().slice(0, 220));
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

export function searchPastSessions(
  rawQuery,
  { home = homedir(), state = stateDir(), days = 0, project = "", includeSubagents = false, limit = 8, env = process.env } = {},
) {
  const q = buildFtsQuery(rawQuery);
  const { db, dbPath, status, readErrors, skippedFiles } = syncSessionIndex({ home, state, env });
  try {
    const total = Number(db.prepare("SELECT COUNT(*) AS cnt FROM session_meta").get()?.cnt ?? 0);
    if (!q) return { query: rawQuery, status, readErrors, skippedFiles, indexedSessions: total, dbPath, results: [] };
    const cutoffIso = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : "";
    const projLower = String(project ?? "").trim().toLowerCase();
    const projLike = `%${projLower}%`;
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
      ORDER BY adj_rank ASC
      LIMIT ?
    `;
    const runMatch = (expr) =>
      db.prepare(sql).all(openMark, closeMark, expr, includeSubagents ? 1 : 0, cutoffIso, cutoffIso, projLower, projLike, projLike, Math.max(limit * 5, 40));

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
    const results = rows.slice(0, limit).map(({ adj_rank, isSubagent, isCron, rawMatch, turnBody, fallbackSnippet, turnIndex, lineageId, ...rest }) => {
      const bodyPreview = redact(String(turnBody ?? "").replace(/\s+/g, " ").trim().slice(0, 240));
      const matchedSnippet = cleanMatchSnippet(rawMatch, openMark, closeMark, bodyPreview || fallbackSnippet);
      return {
        ...rest,
        ...(lineageId ? { lineageId } : {}),
        turnIndex: Number(turnIndex) || 1,
        snippet: bodyPreview || matchedSnippet,
        matchWindow: matchedSnippet,
        isSubagent: Boolean(isSubagent),
        isCron: Boolean(isCron),
        score: Number((-adj_rank).toFixed(4)),
      };
    });
    return { query: rawQuery, status, readErrors, skippedFiles, indexedSessions: total, dbPath, results };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

export function getSessionTurnWindow(sessionId, turnIndex = 1, { radius = 1, home = homedir(), state = stateDir(), env = process.env } = {}) {
  const { db } = syncSessionIndex({ home, state, env });
  try {
    const meta = db.prepare("SELECT path, host, session_id AS sessionId, lineage_id AS lineageId, project FROM session_meta WHERE session_id = ? LIMIT 1").get(String(sessionId ?? ""));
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
    return { ...meta, estimatedTokens, turns };
  } finally {
    try {
      db.close();
    } catch {}
  }
}

export function runSessionCli(argv = process.argv.slice(2), { env = process.env } = {}) {
  const USAGE =
    'usage: tedy session <search "<query>" [--days <n>] [--project <name>] [--include-subagents] [--limit <n>] [--json] | around <session-id> [--turn <n>] [--json] | stats [--json]>';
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
        process.stdout.write(`session index (${dbPath}): ${total - subs} main session(s), ${subs} subagent transcript(s), ${turns} indexed turn(s)${warn}\n`);
      }
      return 0;
    } finally {
      try {
        db.close();
      } catch {}
    }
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
      for (const t of win.turns) process.stdout.write(`--- [${win.host}] ${win.sessionId} turn #${t.turnIndex} (${t.timestamp.slice(0, 16)}) ---\n${t.body}\n`);
    }
    return 0;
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
    const warn = res.status === "INCOMPLETE" ? ` [INCOMPLETE: ${res.skippedFiles} skipped, ${res.readErrors.length} read error(s)]` : "";
    process.stdout.write(`no matching sessions (${res.indexedSessions} indexed)${warn}\n`);
    return 0;
  }
  if (res.status === "INCOMPLETE") {
    process.stdout.write(`[INCOMPLETE: ${res.skippedFiles} skipped, ${res.readErrors.length} read error(s)]\n`);
  }
  for (const r of res.results) {
    process.stdout.write(`[${r.host}] ${r.timestamp.slice(0, 16)} ${r.sessionId}#T${r.turnIndex} (${r.project}) -> ${r.matchWindow || r.snippet}\n  ${r.path}\n`);
  }
  return 0;
}

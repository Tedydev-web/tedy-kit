import { createHash } from "node:crypto";
import { safeSpawnSync } from "./process-safety.mjs";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { isGenericNonSpecificUrl } from "./prior-art-index.mjs";
import { stateDir } from "./state-dir.mjs";
import { findUnsafeUnicode } from "./unicode-safety.mjs";

const RADAR_FILE = fileURLToPath(new URL("../shared/radar-sources.json", import.meta.url));
const USAGE = "usage: prior-art-sweep.mjs --topic <query> [--domain <domain>] [--out <dir>] [--no-http] [--json] | subtitle <url> [--out <file>] | --list-domains | --help";
const MAX_FETCH_BYTES = 2 * 1024 * 1024;

const LOBSTERS_DOMAIN_URLS = {
  "agent-harnesses": ["https://lobste.rs/t/ai.json", "https://lobste.rs/t/programming.json"],
  "llm-evals": ["https://lobste.rs/t/ai.json"],
  "security-web3-fintech": ["https://lobste.rs/t/security.json", "https://lobste.rs/t/cryptography.json"],
  "distributed-systems-infra": ["https://lobste.rs/t/distributed.json", "https://lobste.rs/t/devops.json"],
  "frontend-ux": ["https://lobste.rs/t/web.json", "https://lobste.rs/t/css.json"],
};

export function loadRadarSources(file = RADAR_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function isPrivateIpv4Parts(parts) {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function parseIpv6Words(raw) {
  const zoneless = String(raw).split("%")[0].toLowerCase();
  if (isIP(zoneless) !== 6) return null;
  let normalized = zoneless;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const v4 = normalized.slice(lastColon + 1).split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if ((halves.length === 1 && left.length !== 8) || (halves.length === 2 && missing < 1)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const words = groups.map((g) => Number.parseInt(g, 16));
  return words.some((w) => !Number.isInteger(w) || w < 0 || w > 0xffff) ? null : words;
}

export function isPrivateOrReservedIp(ip) {
  const family = isIP(ip);
  if (family === 4) {
    return isPrivateIpv4Parts(ip.split(".").map(Number));
  }
  if (family === 6) {
    if (String(ip).includes("%")) return true;
    const g = parseIpv6Words(ip);
    if (!g) return true;
    if ((g[0] & 0xe000) !== 0x2000) return true;
    if (g[0] === 0x2001 && (g[1] === 0x0000 || g[1] === 0x0db8 || (g[1] === 0x0002 && g[2] === 0x0000))) return true;
    if (g[0] === 0x2002) {
      const embeddedV4 = [g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff];
      if (isPrivateIpv4Parts(embeddedV4)) return true;
    }
    return false;
  }
  return true;
}

const CTRL_OR_SOFT_HYPHEN_RE = /[\x00-\x1f\x7f-\x9f\u00ad]/;

export async function validatePublicUrl(rawUrl, resolveHost = (host) => lookup(host, { all: true }), { allowIdn = false } = {}) {
  const rawStr = String(rawUrl ?? "");
  if (CTRL_OR_SOFT_HYPHEN_RE.test(rawStr) || findUnsafeUnicode(rawStr).length > 0) {
    throw new Error(`blocked URL containing control or invisible/bidi characters`);
  }
  let parsed;
  try {
    parsed = new URL(rawStr);
  } catch {
    throw new Error(`invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`unsupported URL scheme: ${parsed.protocol}`);
  }
  const rawHost = parsed.hostname.replace(/^\[|\]$/g, "");
  const host = rawHost.replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error(`blocked non-public host: ${host}`);
  }
  if (!allowIdn && host.split(".").some((label) => label.startsWith("xn--"))) {
    throw new Error(`blocked IDNA/punycode hostname (homograph risk): ${host}`);
  }
  const literalFamily = isIP(rawHost);
  if (literalFamily) {
    if (isPrivateOrReservedIp(rawHost)) throw new Error(`blocked private IP literal: ${rawHost}`);
    return { url: parsed.toString(), host: rawHost, address: rawHost, family: literalFamily };
  }
  const records = await resolveHost(host);
  if (!records.length) throw new Error(`DNS lookup returned no addresses for ${host}`);
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`blocked DNS resolution to non-global IP for ${host}`);
    }
  }
  const chosen = records[0];
  return { url: parsed.toString(), host, address: chosen.address, family: chosen.family || isIP(chosen.address) || 4 };
}

function requestPinnedUrl(target, timeoutMs, extraHeaders = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const parsed = new URL(target.url);
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.request(
      parsed,
      {
        method: "GET",
        headers: { "User-Agent": "tedy-kit-radar/1.0", Accept: "*/*", ...extraHeaders },
        timeout: timeoutMs,
        ...(isIP(target.host)
          ? {}
          : {
              servername: target.host,
              lookup: (_hostname, opts, cb) => {
                if (opts && typeof opts === "object" && opts.all) {
                  cb(null, [{ address: target.address, family: target.family }]);
                } else {
                  cb(null, target.address, target.family);
                }
              },
            }),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location ?? null;
        const etag = typeof res.headers.etag === "string" ? res.headers.etag : "";
        const lastModified = typeof res.headers["last-modified"] === "string" ? res.headers["last-modified"] : "";
        if ([301, 302, 303, 307, 308].includes(status) || status === 304) {
          res.resume();
          resolvePromise({ status, ok: false, location, etag, lastModified, text: "" });
          return;
        }
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_FETCH_BYTES) {
            req.destroy(new Error(`response exceeded ${MAX_FETCH_BYTES} bytes from ${target.url}`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolvePromise({
            status,
            ok: status >= 200 && status < 300,
            location: null,
            etag,
            lastModified,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", rejectPromise);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout after ${timeoutMs}ms for ${target.url}`)));
    req.on("error", rejectPromise);
    req.end();
  });
}

function readHttpCache(cacheDir, url, onError) {
  if (!cacheDir) return null;
  const key = createHash("sha256").update(String(url)).digest("hex").slice(0, 24);
  const file = join(cacheDir, `${key}.json`);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return typeof parsed?.body === "string" ? { file, ...parsed } : null;
  } catch (err) {
    if (err?.code !== "ENOENT") {
      onError(`cache read warning (${file}): ${err?.code || err?.message || "parse-error"}`);
    }
    return null;
  }
}

function writeHttpCache(cacheDir, url, { etag, lastModified, body }, onError) {
  if (!cacheDir || (!etag && !lastModified)) return;
  try {
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const key = createHash("sha256").update(String(url)).digest("hex").slice(0, 24);
    writeFileSync(join(cacheDir, `${key}.json`), JSON.stringify({ url, etag: etag || "", lastModified: lastModified || "", body, savedAt: new Date().toISOString() }), { mode: 0o600 });
  } catch (err) {
    onError(`cache write warning (${cacheDir}): ${err?.code || err?.message || "write-error"}`);
  }
}

export async function safeFetchText(
  rawUrl,
  {
    timeoutMs = 8000,
    maxRedirects = 4,
    fetchImpl,
    resolveHost,
    cacheDir = "",
    onCacheError = (msg) => process.stderr.write(`prior-art-sweep: ${msg}\n`),
  } = {},
) {
  const cached = readHttpCache(cacheDir, rawUrl, onCacheError);
  const condHeaders = {};
  if (cached?.etag) condHeaders["If-None-Match"] = cached.etag;
  if (cached?.lastModified) condHeaders["If-Modified-Since"] = cached.lastModified;
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const checked = await validatePublicUrl(current, resolveHost);
    const hopCond = hop === 0 ? condHeaders : {};
    if (fetchImpl) {
      const res = await fetchImpl(checked.url, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "tedy-kit-radar/1.0", ...hopCond },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers?.get?.("location");
        if (!loc) throw new Error(`redirect without Location from ${checked.url}`);
        current = new URL(loc, checked.url).toString();
        continue;
      }
      if (res.status === 304) {
        if (hop === 0 && cached) return cached.body;
        throw new Error(`HTTP 304 from ${checked.url}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${checked.url}`);
      const text = await res.text();
      if (hop === 0) {
        writeHttpCache(
          cacheDir,
          rawUrl,
          { etag: res.headers?.get?.("etag") ?? "", lastModified: res.headers?.get?.("last-modified") ?? "", body: text },
          onCacheError,
        );
      }
      return text;
    }
    const res = await requestPinnedUrl(checked, timeoutMs, hopCond);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (!res.location) throw new Error(`redirect without Location from ${checked.url}`);
      current = new URL(res.location, checked.url).toString();
      continue;
    }
    if (res.status === 304) {
      if (hop === 0 && cached) return cached.body;
      throw new Error(`HTTP 304 from ${checked.url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${checked.url}`);
    if (hop === 0) {
      writeHttpCache(cacheDir, rawUrl, { etag: res.etag, lastModified: res.lastModified, body: res.text }, onCacheError);
    }
    return res.text;
  }
  throw new Error(`exceeded ${maxRedirects} redirects for ${rawUrl}`);
}

const FILLER_WORDS = new Set([
  "and", "or", "not", "the", "for", "with", "from", "into", "over", "about", "using",
  "lessons", "best", "practices", "patterns", "guide", "how", "what", "when", "where", "why",
  "study", "survey", "overview", "approach", "deep", "dive",
]);

export function salientSearchTopic(topic, maxTerms = 4) {
  const raw = String(topic ?? "").trim();
  const words = raw
    .replace(/[^\p{L}\p{N}\s._/-]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(w) && !FILLER_WORDS.has(w.toLowerCase()));
  const fallback = raw.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, maxTerms);
  return (words.length ? words.slice(0, maxTerms) : fallback).join(" ").trim();
}

export function buildArxivQuery(topic, categories = []) {
  const terms = salientSearchTopic(topic, 4)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 4);
  const termExpr = terms.length ? terms.map((w) => `all:${encodeURIComponent(w)}`).join("+AND+") : "all:agent";
  const cats = Array.isArray(categories) ? categories.filter(Boolean) : [];
  if (!cats.length) return termExpr;
  const catExpr = cats.map((c) => encodeURIComponent(`cat:${c}`)).join("+OR+");
  return `(${catExpr})+AND+(${termExpr})`;
}

export function buildLast30DaysPlan(topic) {
  return {
    intent: "deep_dive",
    freshness_mode: "recent",
    cluster_mode: "story",
    omit_sources: [],
    subqueries: [
      {
        label: "primary",
        search_query: topic,
        ranking_query: topic,
        sources: ["github", "hackernews", "reddit", "youtube", "arxiv", "digg", "techmeme", "devto"],
        weight: 1.0,
      },
    ],
  };
}

function stripXmlTags(str) {
  return String(str ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseFeedItems(raw, terms = [], fallbackUrl = "") {
  const text = String(raw ?? "");
  const loweredTerms = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const matchesTerm = (haystack) => !loweredTerms.length || loweredTerms.some((t) => haystack.toLowerCase().includes(t));

  const xmlBlocks = [...text.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  if (xmlBlocks.length) {
    const out = [];
    for (const block of xmlBlocks) {
      const title = stripXmlTags(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
      const hrefAttr =
        block.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1] ??
        block.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1];
      const linkBody = stripXmlTags(block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? "");
      const url = (hrefAttr || linkBody || fallbackUrl).trim();
      const summary = stripXmlTags(
        block.match(/<(?:summary|description|content:encoded|content)\b[^>]*>([\s\S]*?)<\/(?:summary|description|content:encoded|content)>/i)?.[1] ?? "",
      );
      if (url && /^https?:\/\//i.test(url) && matchesTerm(`${title} ${summary} ${url}`)) {
        out.push({ title: title || url, url, snippet: summary.slice(0, 240) });
      }
      if (out.length >= 6) break;
    }
    return out;
  }

  const mdLinks = [...text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)([^\n]*)/g)];
  if (mdLinks.length) {
    const out = [];
    for (const m of mdLinks) {
      const title = m[1].trim();
      const url = m[2].trim();
      const extra = m[3].replace(/^[:\s-]+/, "").trim();
      if (matchesTerm(`${title} ${extra} ${url}`)) {
        out.push({ title, url, snippet: extra.slice(0, 240) });
      }
      if (out.length >= 6) break;
    }
    return out;
  }

  if (fallbackUrl) {
    const matchedLines = text.split("\n").filter((l) => l.trim() && matchesTerm(l)).slice(0, 5);
    if (matchedLines.length) {
      return [{ title: fallbackUrl, url: fallbackUrl, snippet: matchedLines[0].trim().slice(0, 200) }];
    }
  }
  return [];
}

function cueSeconds(value) {
  if (!/^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}$/.test(value)) return NaN;
  return value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
}

export function cleanVttTranscript(vttText) {
  const blocks = String(vttText ?? "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/);
  const kept = [];
  for (const block of blocks) {
    const lines = block.trim().split("\n");
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[0])) continue;
    const index = lines[0].includes("-->") ? 0 : 1;
    const [start, arrow, end] = (lines[index] ?? "").trim().split(/[ \t]+/);
    if (arrow !== "-->" || !(cueSeconds(end) > cueSeconds(start))) continue;
    for (const raw of lines.slice(index + 1)) {
      const cleaned = raw.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (cleaned && kept.at(-1) !== cleaned) kept.push(cleaned);
    }
  }
  return kept.join(" ");
}

export function extractYoutubeSubtitle(url, { probeRunner = runProbe } = {}) {
  const raw = String(url ?? "").trim();
  if (!raw || /[\s\x00-\x1f\x7f]/.test(raw)) {
    throw new Error("subtitle URL must be a valid youtube.com or youtu.be link");
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(raw);
  } catch {
    throw new Error("subtitle URL must be a valid youtube.com or youtu.be link");
  }
  const allowedHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);
  if (
    (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.port ||
    !allowedHosts.has(parsedUrl.hostname.toLowerCase()) ||
    parsedUrl.pathname.toLowerCase().startsWith("/redirect")
  ) {
    throw new Error("subtitle URL must be a direct youtube.com or youtu.be video link");
  }
  const cleanUrl = parsedUrl.toString();
  const scratch = mkdtempSync(join(tmpdir(), "tedy-ytsub-"));
  try {
    const outTpl = join(scratch, "sub.%(ext)s");
    const download = probeRunner(
      "yt-dlp",
      ["--skip-download", "--write-sub", "--write-auto-sub", "--sub-langs", "en.*,en,vi.*,vi", "--sub-format", "vtt", "-o", outTpl, "--", cleanUrl],
      60_000,
    );
    for (const vttFile of readdirSync(scratch).filter((f) => f.endsWith(".vtt"))) {
      const vtt = readFileSync(join(scratch, vttFile), "utf8");
      const text = cleanVttTranscript(vtt);
      if (text) return { ok: true, source: "yt-dlp", text };
    }
    if (/\b429\b|too many requests/i.test(download?.stderr ?? "")) {
      return { ok: false, source: "none", text: "", error: "rate_limited" };
    }
    const ar = probeRunner("agent-reach", ["youtube", "subtitle", cleanUrl, "--lang", "en,en-orig,vi,vi-orig"], 45_000);
    const envelope = parseJsonSafe(ar.stdout);
    if (ar.ok && envelope?.ok === true && envelope.channel === "youtube" && envelope.action === "subtitle" && Array.isArray(envelope.items)) {
      const text = envelope.items.find((item) => typeof item?.text === "string" && item.text.trim())?.text.trim();
      if (text) return { ok: true, source: "agent-reach", text };
    }
    const status = parseAgentReachEnvelope(ar.stdout, ar.ok).status;
    return { ok: false, source: "none", text: "", error: status === "ok" ? "no subtitles available" : status };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function parseAgentReachEnvelope(stdout, okExit = true) {
  const trimmed = String(stdout ?? "").trim();
  if (!trimmed) return { status: okExit ? "ok" : "error", hits: 0, items: [] };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && "ok" in parsed) {
      if (!parsed.ok) {
        const code = String(parsed.error?.code || "error").toLowerCase().replace(/[^a-z0-9_-]/g, "_");
        return { status: code || "error", hits: 0, items: [] };
      }
      const list = Array.isArray(parsed.items)
        ? parsed.items
        : Array.isArray(parsed.result?.items)
          ? parsed.result.items
          : [];
      return { status: "ok", hits: list.length, items: list };
    }
    if (Array.isArray(parsed)) return { status: okExit ? "ok" : "error", hits: parsed.length, items: parsed };
    return { status: okExit ? "ok" : "error", hits: 0, items: [] };
  } catch {
    return { status: okExit ? "parse_error" : "error", hits: 0, items: [] };
  }
}

export function formatSweepReceipt(results) {
  const hash = createHash("sha256");
  let totalHits = 0;
  const channels = [];
  for (const item of results) {
    const status = item.status && item.status !== "ok" ? `:${item.status}` : "";
    channels.push(`${item.channel}${status}`);
    const hits = item.status && item.status !== "ok" ? 0 : Number(item.hits ?? 0);
    totalHits += hits;
    hash.update(`${item.channel}${status}\n${hits}\n${item.raw ?? ""}\n`);
  }
  return `sweep-receipt: sha256:${hash.digest("hex")} (${channels.join(", ")}, ${totalHits} hits)`;
}

function runProbe(bin, args, timeout = 45_000) {
  const res = safeSpawnSync(bin, args, { encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024 });
  if (res.error) return { ok: false, stdout: "", stderr: res.enobufs ? `ENOBUFS: ${res.error.message}` : res.error.message, enobufs: res.enobufs };
  return { ok: res.ok, stdout: res.stdout, stderr: res.stderr, enobufs: false };
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function assignCandidateIds(rawCandidates) {
  const seen = new Set();
  const table = [];
  for (const item of rawCandidates) {
    const url = String(item?.url ?? "").trim();
    if (!url || !/^https?:\/\//.test(url) || isGenericNonSpecificUrl(url) || seen.has(url)) continue;
    seen.add(url);
    table.push({
      id: `S${table.length + 1}`,
      channel: item.channel,
      title: String(item.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
      url,
      ...(item.snippet ? { snippet: String(item.snippet).replace(/\s+/g, " ").trim().slice(0, 280) } : {}),
    });
  }
  return table;
}

export async function executeSweep(
  rawTopic,
  { outDir, domain, includeHttp = true, probeRunner = runProbe, fetcher = safeFetchText, last30BinPath, cacheDir = join(stateDir(), "sweep-http-cache") } = {},
) {
  const fetchWithCache = (url) => fetcher(url, { cacheDir });
  const safeTopic = String(rawTopic ?? "").replace(/^[-\s]+/, "").trim();
  if (!safeTopic) throw new Error("topic must not be empty");
  const results = [];
  const candidates = [];

  const radar = existsSync(RADAR_FILE) ? loadRadarSources(RADAR_FILE) : null;
  const domainSpec = domain && radar?.domains?.[domain] ? radar.domains[domain] : null;
  const ghQuery = salientSearchTopic(safeTopic, 4) || safeTopic;

  const ghRepos = probeRunner("gh", ["search", "repos", "--sort", "stars", "--limit", "12", "--json", "fullName,stargazersCount,updatedAt,description,url", "--", ghQuery]);
  const ghCode = probeRunner("gh", ["search", "code", "--limit", "10", "--json", "path,repository,url", "--", ghQuery]);
  const reposArr = Array.isArray(parseJsonSafe(ghRepos.stdout)) ? parseJsonSafe(ghRepos.stdout) : [];
  const codeArr = Array.isArray(parseJsonSafe(ghCode.stdout)) ? parseJsonSafe(ghCode.stdout) : [];
  for (const r of reposArr) candidates.push({ channel: "github", title: r.fullName, url: r.url || `https://github.com/${r.fullName}`, snippet: r.description });
  for (const c of codeArr) if (c.url) candidates.push({ channel: "github", title: `${c.repository?.nameWithOwner ?? ""}:${c.path ?? ""}`, url: c.url });
  results.push({
    channel: "github",
    status: ghRepos.ok || ghCode.ok ? "ok" : "error",
    hits: reposArr.length + codeArr.length,
    raw: `${ghRepos.stdout}\n${ghCode.stdout}`,
  });

  if (domainSpec?.repos?.length) {
    const repoFlags = domainSpec.repos.slice(0, 6).flatMap((r) => ["--repo", r]);
    const ghIssues = probeRunner("gh", ["search", "issues", ...repoFlags, "--state", "closed", "--sort", "comments", "--limit", "8", "--json", "title,url,commentsCount", "--", ghQuery]);
    const issuesArr = Array.isArray(parseJsonSafe(ghIssues.stdout)) ? parseJsonSafe(ghIssues.stdout) : [];
    for (const iss of issuesArr) {
      candidates.push({ channel: "repo_issues", title: iss.title, url: iss.url, snippet: `${iss.commentsCount ?? 0} comments` });
    }
    results.push({
      channel: "repo_issues",
      status: ghIssues.ok ? "ok" : "error",
      hits: issuesArr.length,
      raw: ghIssues.stdout || ghIssues.stderr,
    });
  }

  for (const [label, arChannel] of [["x", "twitter"], ["reddit", "reddit"], ["web", "web"], ["youtube", "youtube"]]) {
    const probe = probeRunner("agent-reach", [arChannel, "search", safeTopic]);
    const parsed = parseAgentReachEnvelope(probe.stdout, probe.ok);
    for (const item of parsed.items) {
      candidates.push({ channel: label, title: item.title || item.author || label, url: item.url || item.link, snippet: item.text || item.snippet || item.description });
    }
    results.push({ channel: label, status: parsed.status, hits: parsed.hits, raw: probe.stdout || probe.stderr });

    if (label === "x" && (parsed.status !== "ok" || (parsed.hits === 0 && domainSpec?.voices?.length))) {
      const voiceHandles = (domainSpec?.voices ?? []).slice(0, 4).map((v) => v.replace(/^@/, "")).join(" OR ");
      const xQuery = voiceHandles ? `site:x.com (${voiceHandles}) ${safeTopic}` : `site:x.com ${safeTopic}`;
      const fb = probeRunner("agent-reach", ["web", "search", xQuery]);
      const fbParsed = parseAgentReachEnvelope(fb.stdout, fb.ok);
      for (const item of fbParsed.items) {
        candidates.push({ channel: "x_fallback", title: item.title || "x-exa", url: item.url || item.link, snippet: item.text || item.snippet || item.description });
      }
      if (fbParsed.status === "ok") {
        results.push({ channel: "x_fallback", status: "ok", hits: fbParsed.hits, raw: fb.stdout });
      }
    }

    if (label === "reddit" && (parsed.status !== "ok" || (parsed.hits === 0 && domainSpec?.subreddits?.length))) {
      const subs = (domainSpec?.subreddits ?? []).slice(0, 4).map((s) => `r/${s}`).join(" OR ");
      const rQuery = subs ? `site:reddit.com (${subs}) ${safeTopic}` : `site:reddit.com ${safeTopic}`;
      const fb = probeRunner("agent-reach", ["web", "search", rQuery]);
      const fbParsed = parseAgentReachEnvelope(fb.stdout, fb.ok);
      for (const item of fbParsed.items) {
        candidates.push({ channel: "reddit_fallback", title: item.title || "reddit-exa", url: item.url || item.link, snippet: item.text || item.snippet || item.description });
      }
      if (fbParsed.status === "ok") {
        results.push({ channel: "reddit_fallback", status: "ok", hits: fbParsed.hits, raw: fb.stdout });
      }
    }
  }

  const last30Bin = last30BinPath ?? join(homedir(), ".local", "bin", "last30days");
  if (existsSync(last30Bin)) {
    const scratch = outDir ? resolve(outDir) : mkdtempSync(join(tmpdir(), "tedy-l30-"));
    mkdirSync(scratch, { recursive: true });
    const planPath = join(scratch, "sweep-plan.json");
    writeFileSync(planPath, `${JSON.stringify(buildLast30DaysPlan(safeTopic), null, 2)}\n`);
    const l30 = probeRunner(last30Bin, [safeTopic, "--plan", planPath, "--emit=json"], 120_000);
    if (!outDir) rmSync(scratch, { recursive: true, force: true });
    const l30Json = parseJsonSafe(l30.stdout);
    const l30Items = Array.isArray(l30Json?.results) ? l30Json.results : Array.isArray(l30Json?.clusters) ? l30Json.clusters : [];
    for (const item of l30Items) {
      candidates.push({ channel: "last30days", title: item.title || item.headline, url: item.url || item.canonical_url, snippet: item.summary });
    }
    results.push({ channel: "last30days", status: l30.ok && l30Json ? "ok" : "error", hits: l30Items.length, raw: l30.stdout || l30.stderr });
  }

  if (includeHttp) {
    const hnQueries = [safeTopic, ...(domainSpec?.hnQueries ?? []).slice(0, 2)];
    const terms = safeTopic.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
    const httpTasks = [
      (async () => {
        const rawChunks = [];
        let hnCount = 0;
        for (const q of hnQueries) {
          const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=6`;
          const raw = await fetchWithCache(hnUrl);
          rawChunks.push(raw);
          const parsed = parseJsonSafe(raw);
          if (!parsed || typeof parsed !== "object") throw new Error("invalid HN JSON");
          const hits = Array.isArray(parsed.hits) ? parsed.hits : [];
          hnCount += hits.length;
          for (const h of hits) {
            candidates.push({ channel: "hn", title: h.title, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, snippet: `${h.points ?? 0} pts, ${h.num_comments ?? 0} comments` });
          }
        }
        return { channel: "hn", status: "ok", hits: hnCount, raw: rawChunks.join("\n") };
      })().catch((err) => ({ channel: "hn", status: "error", hits: 0, raw: err.message })),
      (async () => {
        const arxivUrl = `https://export.arxiv.org/api/query?search_query=${buildArxivQuery(safeTopic, domainSpec?.arxiv)}&max_results=6`;
        const raw = await fetchWithCache(arxivUrl);
        if (!/<(?:feed|entry)\b/i.test(raw)) throw new Error("non-Atom arXiv response");
        const entries = [...raw.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
        for (const entry of entries) {
          const id = entry.match(/<id>([^<]+)<\/id>/)?.[1]?.trim();
          const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, " ").trim();
          if (id) candidates.push({ channel: "arxiv", title, url: id });
        }
        return { channel: "arxiv", status: "ok", hits: entries.length, raw };
      })().catch((err) => ({ channel: "arxiv", status: "error", hits: 0, raw: err.message })),
      (async () => {
        const oaUrl = `https://api.openalex.org/works?search=${encodeURIComponent(safeTopic)}&per-page=5`;
        const raw = await fetchWithCache(oaUrl);
        const parsed = parseJsonSafe(raw);
        if (!parsed || typeof parsed !== "object") throw new Error("invalid OpenAlex JSON");
        const works = (Array.isArray(parsed.results) ? parsed.results : []).filter((w) => w?.is_retracted !== true);
        for (const w of works) {
          const url = w.primary_location?.landing_page_url || w.doi || w.id;
          if (url) candidates.push({ channel: "openalex", title: w.display_name || w.title, url, snippet: `cited_by=${w.cited_by_count ?? 0}, year=${w.publication_year ?? ""}` });
        }
        return { channel: "openalex", status: "ok", hits: works.length, raw };
      })().catch((err) => ({ channel: "openalex", status: "error", hits: 0, raw: err.message })),
      (async () => {
        const lobUrls = LOBSTERS_DOMAIN_URLS[domain] ?? ["https://lobste.rs/t/ai.json", "https://lobste.rs/newest.json"];
        const raws = await Promise.all(lobUrls.map((u) => fetchWithCache(u)));
        let lobHits = 0;
        for (const raw of raws) {
          const arr = parseJsonSafe(raw);
          if (!Array.isArray(arr)) continue;
          for (const st of arr) {
            const hay = `${st.title ?? ""} ${(st.tags ?? []).join(" ")} ${st.description_plain ?? ""}`.toLowerCase();
            if (!terms.length || terms.some((t) => hay.includes(t))) {
              lobHits += 1;
              candidates.push({
                channel: "lobsters",
                title: st.title,
                url: st.url || st.comments_url || `https://lobste.rs/s/${st.short_id}`,
                snippet: `${st.score ?? 0} pts, ${st.comment_count ?? 0} comments`,
              });
            }
          }
        }
        return { channel: "lobsters", status: "ok", hits: lobHits, raw: raws.join("\n") };
      })().catch((err) => ({ channel: "lobsters", status: "error", hits: 0, raw: err.message })),
    ];

    if (domainSpec?.feeds?.length) {
      httpTasks.push(
        (async () => {
          const feedOutcomes = await Promise.all(
            domainSpec.feeds.map(async (feedUrl) => {
              try {
                const raw = await fetchWithCache(feedUrl);
                const items = parseFeedItems(raw, terms, feedUrl);
                return { ok: true, feedUrl, items };
              } catch (err) {
                return { ok: false, feedUrl, error: err.message };
              }
            }),
          );
          const okFeeds = feedOutcomes.filter((f) => f.ok);
          if (!okFeeds.length) {
            return {
              channel: "feeds",
              status: "error",
              hits: 0,
              raw: feedOutcomes.map((f) => `${f.feedUrl}: ${f.error}`).join("\n"),
            };
          }
          let matched = 0;
          const feedSnippets = [];
          for (const f of okFeeds) {
            for (const item of f.items) {
              matched += 1;
              candidates.push({ channel: "feeds", title: item.title, url: item.url, snippet: item.snippet });
            }
            if (f.items.length) {
              feedSnippets.push(`# ${f.feedUrl}\n${f.items.map((x) => `${x.title} -> ${x.url}`).join("\n")}`);
            }
          }
          return { channel: "feeds", status: "ok", hits: matched, raw: feedSnippets.join("\n\n") };
        })(),
      );
    }

    const settled = await Promise.all(httpTasks);
    results.push(...settled);
  }

  const citationTable = assignCandidateIds(candidates);
  const receipt = formatSweepReceipt(results);
  if (outDir) {
    const abs = resolve(outDir);
    mkdirSync(abs, { recursive: true });
    for (const item of results) {
      writeFileSync(join(abs, `${item.channel}.raw.txt`), item.raw ?? "");
    }
    writeFileSync(join(abs, "candidates.json"), `${JSON.stringify(citationTable, null, 2)}\n`);
    writeFileSync(join(abs, "sweep-receipt.txt"), `${receipt}\n`);
  }
  return { receipt, results, candidates: citationTable };
}

export function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return { help: true };
  if (argv.length === 1 && argv[0] === "--list-domains") return { listDomains: true };
  if (argv[0] === "subtitle") {
    const subUrl = argv[1];
    if (!subUrl || subUrl.trimStart().startsWith("-")) return null;
    let outFile;
    for (let i = 2; i < argv.length; i += 1) {
      if (argv[i] === "--out" && argv[i + 1] && !argv[i + 1].trimStart().startsWith("-")) {
        outFile = argv[++i];
      } else {
        return null;
      }
    }
    return { subtitleUrl: subUrl, ...(outFile ? { outFile } : {}) };
  }
  let topic = "";
  let outDir = "";
  let domain = "";
  let includeHttp = true;
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--topic" && argv[index + 1] && !argv[index + 1].startsWith("-")) {
      topic = argv[++index];
    } else if (arg === "--out" && argv[index + 1] && !argv[index + 1].trimStart().startsWith("-")) {
      outDir = argv[++index];
    } else if (arg === "--domain" && argv[index + 1] && !argv[index + 1].trimStart().startsWith("-")) {
      domain = argv[++index];
    } else if (arg === "--no-http") {
      includeHttp = false;
    } else if (arg === "--json") {
      json = true;
    } else {
      return null;
    }
  }
  const cleaned = topic.replace(/^[-\s]+/, "").trim();
  if (!cleaned) return null;
  return {
    topic: cleaned,
    outDir: outDir || undefined,
    domain: domain || undefined,
    includeHttp,
    ...(json ? { json: true } : {}),
  };
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr }, deps = {}) {
  const parsed = parseArgs(argv);
  if (!parsed) {
    io.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (parsed.help) {
    io.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (parsed.listDomains) {
    const radar = loadRadarSources();
    for (const [id, info] of Object.entries(radar.domains)) {
      io.stdout.write(`${id}: ${info.summary} (${info.repos.length} repos, ${info.feeds.length} feeds, ${info.voices.length} voices)\n`);
    }
    return 0;
  }
  if (parsed.subtitleUrl) {
    const sub = extractYoutubeSubtitle(parsed.subtitleUrl, deps);
    if (!sub.ok) {
      io.stderr.write(`prior-art-sweep subtitle: ${sub.error}\n`);
      return 1;
    }
    if (parsed.outFile) {
      mkdirSync(resolve(parsed.outFile, ".."), { recursive: true });
      writeFileSync(resolve(parsed.outFile), `${sub.text}\n`, "utf8");
    }
    io.stdout.write(`${sub.text}\n`);
    return 0;
  }
  if (parsed.domain) {
    const radar = loadRadarSources();
    if (!radar.domains[parsed.domain]) {
      io.stderr.write(`unknown domain "${parsed.domain}"; use --list-domains\n`);
      return 2;
    }
  }
  const { receipt, results, candidates } = await executeSweep(parsed.topic, {
    outDir: parsed.outDir,
    domain: parsed.domain,
    includeHttp: parsed.includeHttp,
    ...deps,
  });
  if (parsed.json) {
    io.stdout.write(`${JSON.stringify({ receipt, results, topCandidates: candidates.slice(0, 15) }, null, 2)}\n`);
    return 0;
  }
  io.stdout.write(`${receipt}\n`);
  for (const c of candidates.slice(0, 10)) {
    io.stdout.write(`[${c.id}] [${c.channel}] ${c.title} — ${c.url}\n`);
  }
  return 0;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (err) => {
      process.stderr.write(`prior-art-sweep: ${err.message}\n`);
      exitAfterOutput(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

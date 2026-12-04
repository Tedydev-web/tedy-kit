import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";

const RADAR_FILE = fileURLToPath(new URL("../shared/radar-sources.json", import.meta.url));
const USAGE = "usage: prior-art-sweep.mjs --topic <query> [--domain <domain>] [--out <dir>] [--no-http] | --list-domains | --help";
const MAX_FETCH_BYTES = 2 * 1024 * 1024;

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

export async function validatePublicUrl(rawUrl, resolveHost = (host) => lookup(host, { all: true })) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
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

function requestPinnedUrl(target, timeoutMs) {
  return new Promise((resolvePromise, rejectPromise) => {
    const parsed = new URL(target.url);
    const mod = parsed.protocol === "https:" ? https : http;
    const req = mod.request(
      parsed,
      {
        method: "GET",
        headers: { "User-Agent": "tedy-kit-radar/1.0", Accept: "*/*" },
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
        if ([301, 302, 303, 307, 308].includes(status)) {
          res.resume();
          resolvePromise({ status, ok: false, location, text: "" });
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

export async function safeFetchText(rawUrl, { timeoutMs = 8000, maxRedirects = 4, fetchImpl, resolveHost } = {}) {
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const checked = await validatePublicUrl(current, resolveHost);
    if (fetchImpl) {
      const res = await fetchImpl(checked.url, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "tedy-kit-radar/1.0" },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc) throw new Error(`redirect without Location from ${checked.url}`);
        current = new URL(loc, checked.url).toString();
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${checked.url}`);
      return await res.text();
    }
    const res = await requestPinnedUrl(checked, timeoutMs);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (!res.location) throw new Error(`redirect without Location from ${checked.url}`);
      current = new URL(res.location, checked.url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${checked.url}`);
    return res.text;
  }
  throw new Error(`exceeded ${maxRedirects} redirects for ${rawUrl}`);
}

export function buildArxivQuery(topic) {
  const stop = new Set(["and", "or", "not", "the", "for", "with", "from", "into", "over"]);
  const terms = String(topic ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w))
    .slice(0, 6);
  if (!terms.length) return "all:agent";
  return terms.map((w) => `all:${encodeURIComponent(w)}`).join("+AND+");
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
  const res = spawnSync(bin, args, { encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024 });
  if (res.error) return { ok: false, stdout: "", stderr: res.error.message };
  return { ok: res.status === 0, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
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
    if (!url || !/^https?:\/\//.test(url) || seen.has(url)) continue;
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

export async function executeSweep(rawTopic, { outDir, domain, includeHttp = true, probeRunner = runProbe, fetcher = safeFetchText, last30BinPath } = {}) {
  const safeTopic = String(rawTopic ?? "").trim().replace(/^-+/, "").trim();
  if (!safeTopic) throw new Error("topic must not be empty");
  const results = [];
  const candidates = [];

  const ghRepos = probeRunner("gh", ["search", "repos", "--sort", "stars", "--limit", "12", "--json", "fullName,stargazersCount,updatedAt,description,url", "--", safeTopic]);
  const ghCode = probeRunner("gh", ["search", "code", "--limit", "10", "--json", "path,repository,url", "--", safeTopic]);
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

  for (const [label, arChannel] of [["x", "twitter"], ["reddit", "reddit"], ["web", "web"], ["youtube", "youtube"]]) {
    const probe = probeRunner("agent-reach", [arChannel, "search", safeTopic]);
    const parsed = parseAgentReachEnvelope(probe.stdout, probe.ok);
    for (const item of parsed.items) {
      candidates.push({ channel: label, title: item.title || item.author || label, url: item.url || item.link, snippet: item.text || item.snippet || item.description });
    }
    results.push({ channel: label, status: parsed.status, hits: parsed.hits, raw: probe.stdout || probe.stderr });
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
    const httpTasks = [
      (async () => {
        const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(safeTopic)}&tags=story&hitsPerPage=8`;
        const raw = await fetcher(hnUrl);
        const parsed = parseJsonSafe(raw);
        if (!parsed || typeof parsed !== "object") throw new Error("invalid HN JSON");
        const hits = Array.isArray(parsed.hits) ? parsed.hits : [];
        for (const h of hits) {
          candidates.push({ channel: "hn", title: h.title, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, snippet: `${h.points ?? 0} pts, ${h.num_comments ?? 0} comments` });
        }
        return { channel: "hn", status: "ok", hits: hits.length, raw };
      })().catch((err) => ({ channel: "hn", status: "error", hits: 0, raw: err.message })),
      (async () => {
        const arxivUrl = `https://export.arxiv.org/api/query?search_query=${buildArxivQuery(safeTopic)}&max_results=6`;
        const raw = await fetcher(arxivUrl);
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
        const raw = await fetcher(oaUrl);
        const parsed = parseJsonSafe(raw);
        if (!parsed || typeof parsed !== "object") throw new Error("invalid OpenAlex JSON");
        const works = Array.isArray(parsed.results) ? parsed.results : [];
        for (const w of works) {
          const url = w.primary_location?.landing_page_url || w.doi || w.id;
          if (url) candidates.push({ channel: "openalex", title: w.display_name || w.title, url, snippet: `cited_by=${w.cited_by_count ?? 0}, year=${w.publication_year ?? ""}` });
        }
        return { channel: "openalex", status: "ok", hits: works.length, raw };
      })().catch((err) => ({ channel: "openalex", status: "error", hits: 0, raw: err.message })),
    ];

    const radar = existsSync(RADAR_FILE) ? loadRadarSources(RADAR_FILE) : null;
    const domainSpec = domain && radar?.domains?.[domain] ? radar.domains[domain] : null;
    if (domainSpec?.feeds?.length) {
      httpTasks.push(
        (async () => {
          const terms = safeTopic.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
          const feedOutcomes = await Promise.all(
            domainSpec.feeds.map(async (feedUrl) => {
              try {
                const raw = await fetcher(feedUrl);
                const lines = raw.split("\n").filter((l) => terms.some((t) => l.toLowerCase().includes(t))).slice(0, 5);
                return { ok: true, feedUrl, lines };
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
            if (f.lines.length) {
              matched += f.lines.length;
              candidates.push({ channel: "feeds", title: `${domain}:${f.feedUrl}`, url: f.feedUrl, snippet: f.lines[0].slice(0, 200) });
              feedSnippets.push(`# ${f.feedUrl}\n${f.lines.join("\n")}`);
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
  let topic = "";
  let outDir = "";
  let domain = "";
  let includeHttp = true;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--topic" && argv[index + 1] && !argv[index + 1].startsWith("-")) {
      topic = argv[++index];
    } else if (arg === "--out" && argv[index + 1] && !argv[index + 1].startsWith("-")) {
      outDir = argv[++index];
    } else if (arg === "--domain" && argv[index + 1] && !argv[index + 1].startsWith("-")) {
      domain = argv[++index];
    } else if (arg === "--no-http") {
      includeHttp = false;
    } else {
      return null;
    }
  }
  const cleaned = topic.trim().replace(/^-+/, "").trim();
  return cleaned ? { topic: cleaned, outDir: outDir || undefined, domain: domain || undefined, includeHttp } : null;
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
      io.stdout.write(`${id}: ${info.summary} (${info.repos.length} repos, ${info.feeds.length} feeds)\n`);
    }
    return 0;
  }
  if (parsed.domain) {
    const radar = loadRadarSources();
    if (!radar.domains[parsed.domain]) {
      io.stderr.write(`unknown domain "${parsed.domain}"; use --list-domains\n`);
      return 2;
    }
  }
  const { receipt } = await executeSweep(parsed.topic, {
    outDir: parsed.outDir,
    domain: parsed.domain,
    includeHttp: parsed.includeHttp,
    ...deps,
  });
  io.stdout.write(`${receipt}\n`);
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

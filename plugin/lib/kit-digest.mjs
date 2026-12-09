import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultAgyBrainDirs, extractAgyUserPrompt, inferAgyCwdFromEntry, listAgyTranscriptFiles } from "./agy-transcripts.mjs";
import { draftFiles, repoDirs, stub } from "./pending.mjs";
import { loadMaps } from "./project-map-files.mjs";
import { resolveMap } from "./project-map.mjs";
import { transcriptLines, typedPrompts } from "./research-repeat-count.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const WEEK_MS = 7 * 86400000;
const KILL_OPEN = 3;
const LISTED = 15;
const DIGEST = "kit digest ";
const KILL = "kit-digest kill";
const TYPE = /^(\w+)(\([^)]*\))?!?:/;
const SAMPLES = 5;
const NOT_TYPED = /^(Delegated task |Another Claude session sent a message)/;
const EARLIER = /lúc trước|lần trước|hôm trước|hôm qua (tôi |mình |anh |em )?(đã |có )?gửi|(tôi|anh|mình) (đã|có) (nói|gửi|bảo|dặn|chốt)|as I (said|mentioned)|I already (said|told|sent)/i;

export function formatCompactCount(n) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (Math.round(abs) === 0) return "0";
  const sign = v < 0 ? "-" : "";
  if (abs >= 999_950_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  if (abs >= 999_950) return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (Math.round(abs) >= 1_000) return `${sign}${(abs / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${sign}${Math.round(abs)}`;
}

export function formatCompactDuration(ms) {
  const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  return secs > 0 ? `${mins}m${secs}s` : `${mins}m`;
}

const ACTIVE_GAP_CAP_MS = 30 * 60 * 1000;

export function activeSessionMs(entries, since = 0) {
  const bySession = new Map();
  for (const entry of dedupeUsageEntries(entries ?? [], since)) {
    const ts = Date.parse(entry?.at ?? "");
    if (!Number.isFinite(ts)) continue;
    const key = String(entry.sessionKey || `${entry.host ?? "claude"}:${entry.cwd ?? ""}`);
    let list = bySession.get(key);
    if (!list) {
      list = [];
      bySession.set(key, list);
    }
    list.push(ts);
  }
  let totalMs = 0;
  for (const times of bySession.values()) {
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i += 1) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap <= ACTIVE_GAP_CAP_MS) totalMs += gap;
    }
  }
  return totalMs;
}

function formatUsdDisplay(usd) {
  if (usd < 0.0001) return "<$0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function classifyCostMetrics(models = {}) {
  let totalCalls = 0;
  let subagentCalls = 0;
  let unpricedCalls = 0;
  let measuredUsd = 0;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let totalErrors = 0;
  for (const row of Object.values(models ?? {})) {
    totalCalls += Number(row?.calls) || 0;
    subagentCalls += Number(row?.subagentCalls) || 0;
    unpricedCalls += Number(row?.unpricedCalls) || 0;
    measuredUsd += Number(row?.costUsd) || 0;
    totalInput += Number(row?.input) || 0;
    totalCacheRead += Number(row?.cacheRead) || 0;
    totalOutput += Number(row?.output) || 0;
    totalErrors += Number(row?.errors) || 0;
  }
  const mainCalls = Math.max(0, totalCalls - subagentCalls);
  const pricedCalls = Math.max(0, mainCalls - unpricedCalls);
  const pricedPct = mainCalls > 0 ? Math.round((100 * pricedCalls) / mainCalls) : 0;
  const roundedUsd = Number(measuredUsd.toFixed(6));
  let costStatus = "UNAVAILABLE";
  let label = `UNAVAILABLE (0/${mainCalls} main calls carry costUsd; ${subagentCalls} subagent call(s) billed to parent)`;
  if (mainCalls > 0 && pricedCalls === mainCalls && measuredUsd > 0) {
    costStatus = "MEASURED";
    label = `MEASURED (${formatUsdDisplay(measuredUsd)} across ${pricedCalls}/${mainCalls} main calls)`;
  } else if (pricedCalls > 0 && measuredUsd > 0) {
    costStatus = "ESTIMATED";
    label = `ESTIMATED (${formatUsdDisplay(measuredUsd)} partial across ${pricedCalls}/${mainCalls} main calls; ${unpricedCalls} unpriced)`;
  }
  const promptTotal = totalInput + totalCacheRead;
  const cacheHitPct = promptTotal > 0 ? Math.round((100 * totalCacheRead) / promptTotal) : 0;
  const qualityNote =
    costStatus === "MEASURED"
      ? `All ${mainCalls} main calls reported explicit USD cost (${subagentCalls} subagent calls excluded from double-counting).`
      : costStatus === "ESTIMATED"
        ? `Partial USD billing: ${pricedCalls}/${mainCalls} main calls reported costUsd (${pricedPct}%); ${unpricedCalls} unpriced calls omit USD telemetry and are NOT $0.`
        : `USD cost telemetry is unavailable for ${unpricedCalls}/${mainCalls} main calls (subscription/host logs omit costUsd; never treat missing billing rows as $0).`;
  return {
    costStatus,
    label,
    qualityNote,
    totalCalls,
    mainCalls,
    subagentCalls,
    pricedCalls,
    unpricedCalls,
    pricedPct,
    measuredUsd: roundedUsd,
    totalTokens: totalInput + totalCacheRead + totalOutput,
    totalOutput,
    totalErrors,
    cacheHitPct,
  };
}

export function compareDigestWindows(current, previous) {
  const num = (v) => Number(v) || 0;
  const fmtDelta = (cur, prev, suffix = "") => {
    const d = Number((cur - prev).toFixed(1));
    const sign = d > 0 ? "+" : "";
    return `${sign}${d}${suffix}`;
  };
  const fmtCompactDelta = (cur, prev) => {
    const d = cur - prev;
    if (d === 0) return "0";
    return `${d > 0 ? "+" : "-"}${formatCompactCount(Math.abs(d))}`;
  };
  return {
    commitsDelta: num(current?.commits) - num(previous?.commits),
    mergedDelta: num(current?.merged) - num(previous?.merged),
    reworkedDelta: num(current?.reworked) - num(previous?.reworked),
    outputDelta: num(current?.output) - num(previous?.output),
    cacheHitDelta: Number((num(current?.cacheHitPct) - num(previous?.cacheHitPct)).toFixed(1)),
    summaryLine: [
      `commits ${fmtDelta(num(current?.commits), num(previous?.commits))}`,
      `merged ${fmtDelta(num(current?.merged), num(previous?.merged))}`,
      `reworked ${fmtDelta(num(current?.reworked), num(previous?.reworked))}`,
      `output ${formatCompactCount(num(current?.output))} (${fmtCompactDelta(num(current?.output), num(previous?.output))})`,
      `cacheHit ${fmtDelta(num(current?.cacheHitPct), num(previous?.cacheHitPct), "%")}`,
    ].join(" · "),
  };
}

export function commitTypes(subjects) {
  const types = {};
  for (const subject of subjects) {
    const type = subject.match(TYPE)?.[1] ?? "other";
    types[type] = (types[type] ?? 0) + 1;
  }
  return { types, changes: subjects.filter((subject) => ["feat", "fix"].includes(subject.match(TYPE)?.[1])) };
}

export function prOutcomes(prs, since, until = Infinity) {
  const inside = (at) => {
    if (!at) return false;
    const ms = Date.parse(at);
    return Number.isFinite(ms) && ms >= since && ms < until;
  };
  const byOthers = (pr) => (pr.reviews ?? []).filter((review) => review.submittedAt && review.author?.login !== pr.author?.login);
  const firstReview = (pr) => Math.min(...byOthers(pr).map((review) => Date.parse(review.submittedAt)));
  return {
    opened: prs.filter((pr) => inside(pr.createdAt)).length,
    merged: prs.filter((pr) => inside(pr.mergedAt)).length,
    closedUnmerged: prs.filter((pr) => pr.state === "CLOSED" && inside(pr.closedAt)).length,
    open: prs.filter((pr) => {
      if (pr.state !== "OPEN") return false;
      if (pr.updatedAt) return inside(pr.updatedAt);
      if (until === Infinity) return true;
      return !pr.createdAt || Date.parse(pr.createdAt) < until;
    }).length,
    reviewed: prs.filter((pr) => byOthers(pr).some((review) => inside(review.submittedAt))).length,
    changesRequested: prs.filter((pr) => byOthers(pr).some((review) => review.state === "CHANGES_REQUESTED" && inside(review.submittedAt))).length,
    reworked: prs.filter((pr) => (pr.commits ?? []).some((commit) => inside(commit.committedDate) && Date.parse(commit.committedDate) > firstReview(pr))).length,
  };
}

function dedupeUsageEntries(entries, since) {
  const byId = new Map();
  for (const entry of entries) {
    if (!entry?.id || Date.parse(entry.at) < since) continue;
    const prev = byId.get(entry.id);
    const outTokens = Number(entry.usage?.output_tokens) || 0;
    const errCount = Number(entry.errors) || 0;
    const costUsd = entry.isSubagent ? 0 : Number(entry.costUsd) || 0;
    if (!prev) {
      byId.set(entry.id, { ...entry, errors: errCount, costUsd });
      continue;
    }
    const prevOut = Number(prev.usage?.output_tokens) || 0;
    if (outTokens >= prevOut) prev.usage = entry.usage;
    if (errCount > prev.errors) prev.errors = errCount;
    if (costUsd > (prev.costUsd ?? 0)) prev.costUsd = costUsd;
  }
  return [...byId.values()];
}

export function spendBy(entries, since, owner) {
  const totals = {};
  for (const entry of dedupeUsageEntries(entries, since)) {
    const name = owner(entry.cwd) ?? "unmapped";
    const row = (totals[name] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 });
    row.calls += 1;
    row.input += (Number(entry.usage?.input_tokens) || 0) + (Number(entry.usage?.cache_creation_input_tokens) || 0);
    row.cacheRead += Number(entry.usage?.cache_read_input_tokens) || 0;
    row.output += Number(entry.usage?.output_tokens) || 0;
    if (entry.costUsd > 0) row.costUsd = Number(((row.costUsd ?? 0) + entry.costUsd).toFixed(6));
  }
  return totals;
}

export function spendByModel(entries, since) {
  const totals = {};
  for (const entry of dedupeUsageEntries(entries, since)) {
    const model = String(entry.model || "unknown").trim() || "unknown";
    if (model === "<synthetic>") continue;
    const row = (totals[model] ??= {
      calls: 0,
      subagentCalls: 0,
      sawtoothCalls: 0,
      ctxOver250k: 0,
      ctxOver400k: 0,
      unpricedCalls: 0,
      input: 0,
      cacheWrite: 0,
      ephemeral5m: 0,
      ephemeral1h: 0,
      cacheRead: 0,
      output: 0,
      cacheHitPct: 0,
      errors: 0,
    });
    const cw = Number(entry.usage?.cache_creation_input_tokens) || 0;
    const e5m = Number(entry.usage?.cache_creation?.ephemeral_5m_input_tokens) || 0;
    const e1h = Number(entry.usage?.cache_creation?.ephemeral_1h_input_tokens) || 0;
    const inp = (Number(entry.usage?.input_tokens) || 0) + cw;
    const cr = Number(entry.usage?.cache_read_input_tokens) || 0;
    const ctx = inp + cr;
    row.calls += 1;
    if (entry.isSubagent) row.subagentCalls += 1;
    if (ctx > 200_000 && cw > 0) row.sawtoothCalls += 1;
    if (ctx > 250_000) row.ctxOver250k += 1;
    if (ctx > 400_000) row.ctxOver400k += 1;
    row.input += inp;
    row.cacheWrite += cw;
    row.ephemeral5m += e5m;
    row.ephemeral1h += e1h;
    row.cacheRead += cr;
    row.output += Number(entry.usage?.output_tokens) || 0;
    row.errors += Number(entry.errors) || 0;
    if (entry.costUsd > 0) row.costUsd = Number(((row.costUsd ?? 0) + entry.costUsd).toFixed(6));
    else if (!entry.isSubagent) row.unpricedCalls += 1;
  }
  for (const row of Object.values(totals)) {
    const promptTotal = row.input + row.cacheRead;
    row.cacheHitPct = promptTotal > 0 ? Math.round((100 * row.cacheRead) / promptTotal) : 0;
    row.uncachedToOutputRatio = row.output > 0 ? Number((row.input / row.output).toFixed(2)) : 0;
  }
  return totals;
}

const TTL_5M_MS = 300_000;
const TTL_1H_MS = 3_600_000;
const TTL_1H_BREAKEVEN_GW = 0.625;
const DROP_MIN_CACHE_READ = 8_000;
const CLAUDE_WARM_DROP_MIN_CW = 50_000;

function messageIdFamily(id) {
  const s = String(id ?? "").trim();
  if (!s) return null;
  if (s.startsWith("msg_bdrk_")) return "bedrock";
  if (s.startsWith("msg_vrtx_")) return "vertex";
  if (s.startsWith("msg_")) return "anthropic";
  if (s.startsWith("chatcmpl-")) return "openai-compat";
  if (s.startsWith("resp_")) return "openai-responses";
  if (s.startsWith("agy:")) return "agy";
  if (s.startsWith("gen-") || s.startsWith("gemini-")) return "gemini";
  if (s.startsWith("litellm")) return "litellm";
  return null;
}

function emptyTtlBucket() {
  return { calls: 0, ephemeral5m: 0, ephemeral1h: 0, cacheRead: 0, rescued1hReads: 0, gwRatio: 0 };
}

export function cacheForensics(entries, since) {
  const deduped = dedupeUsageEntries(entries, since);
  let syntheticSkipped = 0;
  const sessions = new Map();
  const main = emptyTtlBucket();
  const subagents = emptyTtlBucket();
  const subagentByType = {};
  const ceiling = { over200k: 0, over250k: 0, over400k: 0 };
  const drops = {
    compactions: 0,
    warmDrops: 0,
    coldDrops: 0,
    modelSwitchDrops: 0,
    thinkingSwitchDrops: 0,
    realModelSwitches: 0,
    thinkingSwitches: 0,
    agyWarmCollapse: 0,
    agyRetroHits: 0,
    proxyFamilyShifts: 0,
  };
  let coldExtraTokens = 0;
  let coldExtraUncached = 0;
  let coldExtraWrite5m = 0;
  let coldExtraWrite1h = 0;

  for (let order = 0; order < deduped.length; order += 1) {
    const entry = deduped[order];
    const model = String(entry.model || "unknown").trim() || "unknown";
    if (model === "<synthetic>") {
      syntheticSkipped += 1;
      continue;
    }
    const key = String(entry.sessionKey || `${entry.host ?? "claude"}:${entry.isSubagent ? "sub" : "main"}:${entry.cwd ?? ""}`);
    let list = sessions.get(key);
    if (!list) {
      list = [];
      sessions.set(key, list);
    }
    list.push({ entry, model, order, ts: Date.parse(entry.at) || 0, idFamily: messageIdFamily(entry.id) });
  }

  for (const list of sessions.values()) {
    list.sort((a, b) => a.ts - b.ts || a.order - b.order);
    let prev = null;
    let hadAgyCollapse = false;
    for (const item of list) {
      const { entry, model, ts, idFamily } = item;
      const cw = Number(entry.usage?.cache_creation_input_tokens) || 0;
      const e5m = Number(entry.usage?.cache_creation?.ephemeral_5m_input_tokens) || 0;
      const e1h = Number(entry.usage?.cache_creation?.ephemeral_1h_input_tokens) || 0;
      const rawInp = Number(entry.usage?.input_tokens) || 0;
      const inp = rawInp + cw;
      const cr = Number(entry.usage?.cache_read_input_tokens) || 0;
      const ctx = inp + cr;
      if (ctx > 200_000) ceiling.over200k += 1;
      if (ctx > 250_000) ceiling.over250k += 1;
      if (ctx > 400_000) ceiling.over400k += 1;

      const bucket = entry.isSubagent ? subagents : main;
      bucket.calls += 1;
      bucket.ephemeral5m += e5m;
      bucket.ephemeral1h += e1h;
      bucket.cacheRead += cr;

      let typeBucket = null;
      if (entry.isSubagent) {
        const subType = String(entry.subagentType || (entry.host === "agy" ? "agy-subagent" : "claude-subagent"));
        typeBucket = subagentByType[subType] ??= emptyTtlBucket();
        typeBucket.calls += 1;
        typeBucket.ephemeral5m += e5m;
        typeBucket.ephemeral1h += e1h;
        typeBucket.cacheRead += cr;
      }

      if (prev) {
        const gapMs = ts > prev.ts ? ts - prev.ts : 0;
        const modelChanged = prev.model !== model;
        const thinkingChanged = Boolean(prev.thinkingLevel && entry.thinkingLevel && prev.thinkingLevel !== entry.thinkingLevel);
        if (prev.idFamily && idFamily && prev.idFamily !== idFamily) drops.proxyFamilyShifts += 1;
        if (modelChanged) drops.realModelSwitches += 1;
        if (thinkingChanged) drops.thinkingSwitches += 1;
        if (gapMs > TTL_5M_MS && gapMs <= TTL_1H_MS && cr > 0 && prev.used1h) {
          bucket.rescued1hReads += cr;
          if (typeBucket) typeBucket.rescued1hReads += cr;
        }
        if (entry.host === "agy" && hadAgyCollapse && cr > 0) {
          drops.agyRetroHits += 1;
          hadAgyCollapse = false;
        }
        if (entry.host === "agy") {
          if (prev.cr >= DROP_MIN_CACHE_READ && cr < prev.cr * 0.5) {
            if (entry.afterCompaction) {
              drops.compactions += 1;
            } else if (modelChanged) {
              drops.modelSwitchDrops += 1;
            } else if (thinkingChanged) {
              drops.thinkingSwitchDrops += 1;
            } else if (gapMs >= TTL_5M_MS) {
              drops.coldDrops += 1;
              coldExtraTokens += inp;
              coldExtraUncached += rawInp;
              coldExtraWrite1h += e1h;
              coldExtraWrite5m += Math.max(0, cw - e1h);
            } else {
              drops.warmDrops += 1;
              drops.agyWarmCollapse += 1;
              coldExtraTokens += inp;
              coldExtraUncached += rawInp;
              coldExtraWrite1h += e1h;
              coldExtraWrite5m += Math.max(0, cw - e1h);
              if (cr === 0) hadAgyCollapse = true;
            }
          }
        } else {
          const halfDrop = prev.cr >= DROP_MIN_CACHE_READ && cr < prev.cr * 0.5;
          if (entry.afterCompaction && halfDrop) {
            drops.compactions += 1;
          } else if (modelChanged && halfDrop) {
            drops.modelSwitchDrops += 1;
          } else if (thinkingChanged && halfDrop) {
            drops.thinkingSwitchDrops += 1;
          } else if ((gapMs > TTL_1H_MS || (gapMs > TTL_5M_MS && !prev.used1h)) && halfDrop) {
            drops.coldDrops += 1;
            coldExtraTokens += inp;
            coldExtraUncached += rawInp;
            coldExtraWrite1h += e1h;
            coldExtraWrite5m += Math.max(0, cw - e1h);
          } else if (!entry.afterCompaction && !modelChanged && gapMs < TTL_5M_MS && (cw >= CLAUDE_WARM_DROP_MIN_CW || halfDrop)) {
            drops.warmDrops += 1;
            coldExtraTokens += inp;
            coldExtraUncached += rawInp;
            coldExtraWrite1h += e1h;
            coldExtraWrite5m += Math.max(0, cw - e1h);
          }
        }
      }
      prev = { model, ts, cr, idFamily, used1h: e1h > 0 || (prev?.used1h && e5m === 0), thinkingLevel: entry.thinkingLevel ?? null };
    }
  }

  for (const b of [main, subagents, ...Object.values(subagentByType)]) {
    b.gwRatio = b.ephemeral1h > 0 ? Number((b.rescued1hReads / b.ephemeral1h).toFixed(3)) : 0;
  }

  return {
    syntheticSkipped,
    breakEvenGw: TTL_1H_BREAKEVEN_GW,
    ttlEconomics: { main, subagents, subagentByType },
    drops,
    ceiling,
    coldExtraTokens,
    coldExtraBreakdown: { uncached: coldExtraUncached, write5m: coldExtraWrite5m, write1h: coldExtraWrite1h },
  };
}

export function compareCacheCost(entries, since) {
  const deduped = dedupeUsageEntries(entries, since).filter((e) => String(e.model || "") !== "<synthetic>");
  const forensics = cacheForensics(deduped, since);
  let uncachedInput = 0;
  let cacheWrite = 0;
  let cacheWrite1h = 0;
  let cacheRead = 0;
  let output = 0;
  for (const e of deduped) {
    uncachedInput += Number(e.usage?.input_tokens) || 0;
    const cw = Number(e.usage?.cache_creation_input_tokens) || 0;
    const e1h = Number(e.usage?.cache_creation?.ephemeral_1h_input_tokens) || 0;
    cacheWrite += cw;
    cacheWrite1h += Math.min(cw, e1h);
    cacheRead += Number(e.usage?.cache_read_input_tokens) || 0;
    output += Number(e.usage?.output_tokens) || 0;
  }
  const cacheWrite5m = Math.max(0, cacheWrite - cacheWrite1h);
  const totalPrompt = uncachedInput + cacheWrite + cacheRead;
  const effectiveCachedUnits = uncachedInput + cacheWrite5m * 1.25 + cacheWrite1h * 2.0 + cacheRead * 0.1;
  const savingsPct = totalPrompt > 0 ? Number((((totalPrompt - effectiveCachedUnits) / totalPrompt) * 100).toFixed(1)) : 0;
  const uncachedToOutputRatio = output > 0 ? Number(((uncachedInput + cacheWrite) / output).toFixed(2)) : 0;
  const b = forensics.coldExtraBreakdown;
  const coldExtraSpendUnits = Math.round(b.uncached * 0.9 + b.write5m * 1.15 + b.write1h * 1.9);
  return {
    calls: deduped.length,
    uncachedInput,
    cacheWrite,
    cacheWrite5m,
    cacheWrite1h,
    cacheRead,
    output,
    uncachedToOutputRatio,
    savingsPct,
    coldExtraTokens: forensics.coldExtraTokens,
    coldExtraSpendUnits,
    warmDrops: forensics.drops.warmDrops,
    coldDrops: forensics.drops.coldDrops,
    proxyFamilyShifts: forensics.drops.proxyFamilyShifts,
  };
}

export function transcriptForensics(entries, since) {
  const deduped = dedupeUsageEntries(entries, since).filter((e) => String(e.model || "") !== "<synthetic>");
  const fx = cacheForensics(deduped, since);
  const cost = compareCacheCost(deduped, since);
  const totalCalls = deduped.length;
  const subagentCalls = deduped.filter((e) => e.isSubagent).length;
  const errorCalls = deduped.filter((e) => (Number(e.errors) || 0) > 0).length;
  const errorRate = totalCalls > 0 ? Number((errorCalls / totalCalls).toFixed(3)) : 0;
  const subagentShare = totalCalls > 0 ? Number((subagentCalls / totalCalls).toFixed(3)) : 0;
  const warmDropRate = totalCalls > 0 ? Number((fx.drops.warmDrops / totalCalls).toFixed(3)) : 0;
  return {
    totalCalls,
    dimensions: {
      cacheStability: {
        status: fx.drops.warmDrops >= 5 || warmDropRate > 0.15 ? "critical" : fx.drops.warmDrops > 0 ? "warn" : "ok",
        warmDrops: fx.drops.warmDrops,
        coldDrops: fx.drops.coldDrops,
        savingsPct: cost.savingsPct,
      },
      contextPressure: {
        status: fx.ceiling.over400k > 0 ? "critical" : fx.ceiling.over250k > 0 ? "warn" : "ok",
        ...fx.ceiling,
      },
      errorBurst: {
        status: errorRate >= 0.25 ? "critical" : errorRate >= 0.1 ? "warn" : "ok",
        errorCalls,
        errorRate,
      },
      compactionChurn: {
        status: fx.drops.compactions >= 4 ? "warn" : "ok",
        compactions: fx.drops.compactions,
      },
      subagentFanout: {
        status: subagentShare > 0.65 && subagentCalls >= 20 ? "warn" : "ok",
        subagentCalls,
        subagentShare,
      },
      modelThinkingDrift: {
        status: fx.drops.modelSwitchDrops + fx.drops.thinkingSwitchDrops > 0 ? "warn" : "ok",
        modelSwitchDrops: fx.drops.modelSwitchDrops,
        thinkingSwitchDrops: fx.drops.thinkingSwitchDrops,
      },
      proxyShift: {
        status: fx.drops.proxyFamilyShifts > 0 ? "warn" : "ok",
        proxyFamilyShifts: fx.drops.proxyFamilyShifts,
      },
    },
  };
}

const listing = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listing(join(dir, entry.name)) : entry.name.endsWith(".jsonl") ? [join(dir, entry.name)] : []));

export function earlierWork(prompts, since, owner) {
  const counts = {};
  const samples = [];
  const seen = new Set();
  for (const prompt of prompts) {
    const key = `${prompt.at}|${prompt.text}`;
    if (seen.has(key) || Date.parse(prompt.at) < since || NOT_TYPED.test(prompt.text) || !EARLIER.test(prompt.text)) continue;
    seen.add(key);
    const name = owner(prompt.cwd) ?? "unmapped";
    counts[name] = (counts[name] ?? 0) + 1;
    samples.push(`${name} ${prompt.at.slice(0, 10)}: ${prompt.text.replace(/\s+/g, " ").slice(0, 160)}`);
  }
  return { counts, total: samples.length, samples };
}

export async function transcriptEntries(since, root, agyBrains) {
  const defaultClaudeRoot = join(homedir(), ".claude", "projects");
  const claudeRoot = root ?? defaultClaudeRoot;
  const effectiveAgyBrains = agyBrains ?? (root === undefined ? defaultAgyBrainDirs() : []);
  const items = [];
  const prompts = [];
  let skipped = 0;
  for (const file of existsSync(claudeRoot) ? listing(claudeRoot) : []) {
    if (statSync(file).mtimeMs < since) continue;
    const fileIsSubagent = file.includes("/subagents/") || file.split("/").pop().startsWith("agent-");
    let subagentType = fileIsSubagent ? "claude-subagent" : null;
    if (fileIsSubagent) {
      const metaFile = file.replace(/\.jsonl$/, ".meta.json");
      if (existsSync(metaFile)) {
        try {
          const meta = JSON.parse(readFileSync(metaFile, "utf8"));
          const rawType = meta?.agentType ?? meta?.subagentType ?? meta?.type ?? "";
          if (typeof rawType === "string" && rawType.trim()) subagentType = rawType.trim();
        } catch {}
      }
    }
    let lastItem = null;
    let pendingCompaction = false;
    for await (const line of transcriptLines(file)) {
      if (line.length > 524_288 && !line.includes('"usage"') && !line.includes("compact_boundary") && !line.includes("isCompactSummary")) continue;
      const usage = line.includes('"usage"');
      const userLine = line.includes('"type":"user"');
      const compactMark = line.includes("compact_boundary") || line.includes("isCompactSummary");
      if (!usage && !userLine && !compactMark) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        if (usage) skipped += 1;
        continue;
      }
      if ((entry.type === "system" && entry.subtype === "compact_boundary") || entry.isCompactSummary === true) {
        pendingCompaction = true;
      }
      if (entry.type === "assistant" && entry.message?.id && entry.message.usage) {
        const subFlag = Boolean(fileIsSubagent || entry.isSidechain === true);
        if (lastItem && lastItem.id === entry.message.id) {
          lastItem.usage = entry.message.usage;
          if (subFlag) lastItem.isSubagent = true;
        } else {
          const isSynthetic = (entry.message.model ?? "unknown") === "<synthetic>";
          lastItem = {
            id: entry.message.id,
            at: entry.timestamp,
            cwd: entry.cwd ?? "",
            host: "claude",
            sessionKey: `claude:${file}:${subFlag ? "sub" : "main"}`,
            model: entry.message.model ?? "unknown",
            isSubagent: subFlag,
            ...(subFlag ? { subagentType: subagentType ?? "sidechain" } : {}),
            ...(pendingCompaction && !isSynthetic ? { afterCompaction: true } : {}),
            errors: 0,
            usage: entry.message.usage,
          };
          if (!isSynthetic) pendingCompaction = false;
          items.push(lastItem);
        }
      }
      if (entry.type === "user") {
        const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
        const errBlocks = blocks.filter((b) => b?.type === "tool_result" && b?.is_error === true).length;
        if (errBlocks > 0 && lastItem) lastItem.errors += errBlocks;
        for (const prompt of typedPrompts(line)) prompts.push({ at: prompt.at, cwd: entry.cwd ?? "", text: prompt.text });
      }
    }
  }
  for (const { file, convId, compact, isSubagent } of listAgyTranscriptFiles(effectiveAgyBrains, since)) {
    let sessionCwd = "";
    let pendingCheckpoint = false;
    for await (const line of transcriptLines(file)) {
      if (!line.includes('"created_at"') && !line.includes('"CHECKPOINT"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const inferred = inferAgyCwdFromEntry(entry, compact);
      if (inferred) sessionCwd = inferred;
      if (entry.type === "CHECKPOINT") {
        pendingCheckpoint = true;
        continue;
      }
      if (!isSubagent && entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT") {
        const text = extractAgyUserPrompt(entry.content);
        if (text && typeof entry.created_at === "string") prompts.push({ at: entry.created_at, cwd: sessionCwd, text });
      } else if (entry.type === "PLANNER_RESPONSE" && typeof entry.created_at === "string" && (typeof entry.input_tokens === "number" || typeof entry.output_tokens === "number")) {
        items.push({
          id: `agy:${convId}:${entry.step_index ?? entry.created_at}`,
          at: entry.created_at,
          cwd: sessionCwd,
          host: "agy",
          sessionKey: `agy:${convId}`,
          model: entry.model ?? "agy-unknown",
          isSubagent: Boolean(isSubagent),
          ...(isSubagent ? { subagentType: "agy-subagent" } : {}),
          ...(pendingCheckpoint ? { afterCompaction: true } : {}),
          ...(entry.thinking_level || entry.thinkingLevel ? { thinkingLevel: String(entry.thinking_level ?? entry.thinkingLevel) } : {}),
          costUsd: isSubagent ? 0 : Number(entry.cost_usd ?? entry.total_cost_usd ?? 0),
          errors: entry.status === "ERROR" ? 1 : 0,
          usage: {
            input_tokens: entry.input_tokens ?? 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: entry.cache_read_tokens ?? 0,
            output_tokens: entry.output_tokens ?? 0,
          },
        });
        pendingCheckpoint = false;
      }
    }
  }
  return { items, prompts, skipped };
}

const git = (repo, args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).split("\n").filter(Boolean);

function pullRequests(dir, since) {
  try {
    const gh = (args) => JSON.parse(execFileSync("gh", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 }));
    const items = gh(["pr", "list", "--author", "@me", "--state", "all", "--search", `updated:>=${new Date(since).toISOString().slice(0, 10)}`, "--limit", "100", "--json", "number,state,createdAt,updatedAt,mergedAt,closedAt,author,reviews"]);
    return { items: items.map((pr) => (pr.reviews.some((review) => review.author?.login !== pr.author?.login) ? { ...pr, commits: gh(["pr", "view", String(pr.number), "--json", "commits"]).commits } : pr)) };
  } catch (error) {
    const reason = String(error.stderr ?? "").split("\n").find((line) => line.trim()) ?? error.message;
    return /not a git repository|no git remotes|none of the git remotes/i.test(reason) ? { items: [] } : { items: [], error: reason.trim() };
  }
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const yymmdd = (ms) => day(ms).slice(2).replaceAll("-", "");
const firstLine = (file) => readFileSync(file, "utf8").split("\n")[0];

export async function check(argv = process.argv.slice(2), deps = {}) {
  const at = argv.indexOf("--repo");
  const repo = at === -1 ? null : argv[at + 1];
  const compare = argv.includes("--compare");
  if (!repo) {
    console.error("usage: kit-digest.mjs --repo <tedy-kit checkout> [--compare]");
    return 2;
  }
  const d = {
    now: () => Date.now(),
    commits: (since) => git(repo, ["log", "main", `--since=${new Date(since).toISOString()}`, "--format=%s"]),
    tags: (since) => git(repo, ["tag", "--sort=-creatordate", "--format=%(refname:short) %(creatordate:unix)"]).map((line) => line.split(" ")).filter(([, unix]) => Number(unix) * 1000 >= since).map(([tag]) => tag),
    prs: pullRequests,
    entries: transcriptEntries,
    researchLog: () => {
      const file = join(STATE_DIR, "research-repeat.jsonl");
      return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").at(-1) : null;
    },
    ...deps,
  };
  const resolved = resolveMap(repo);
  if (!resolved) throw new Error(`no project map covers ${repo}, so the digest has nowhere to go; run /tedy:setup`);
  const kit = resolved.map;
  const now = d.now();
  const since = now - WEEK_MS;
  const open = draftFiles([kit.paths[0]]).map(firstLine);
  if (open.filter((line) => line.startsWith(DIGEST)).length >= KILL_OPEN) {
    if (!open.some((line) => line.startsWith(KILL))) console.log(stub(kit, `${KILL}: ${KILL_OPEN} digests wait unread; remove tedy-kit-digest.timer per ADR 0039, or archive them to keep it`));
    return 0;
  }
  const commits = commitTypes(d.commits(since));
  const tags = d.tags(since);
  const prevSince = since - WEEK_MS;
  const prFetchSince = compare ? prevSince : since;
  const clients = loadMaps().map((entry) => entry.map).filter((map) => map?.name && Array.isArray(map.paths) && map.name !== kit.name);
  const clientPrSets = clients.map((map) => {
    const dirs = repoDirs(map);
    const results = dirs.map((dir) => d.prs(dir, prFetchSince));
    const failed = results.find((result) => result.error);
    return { map, dirs, failed, allItems: failed ? [] : results.flatMap((result) => result.items) };
  });
  const outcomes = clientPrSets.map(({ map, dirs, failed, allItems }) =>
    failed ? { name: map.name, error: failed.error } : { name: map.name, ...prOutcomes(allItems, since), waiting: draftFiles(dirs).length },
  );
  const prevOutcomes = compare
    ? clientPrSets.map(({ map, failed, allItems }) =>
        failed ? { name: map.name, error: failed.error } : { name: map.name, ...prOutcomes(allItems, prevSince, since) },
      )
    : [];
  const rows = outcomes.map((o) => (o.error ? `| ${o.name} | gh failed: ${o.error} |` : `| ${o.name} | ${o.opened} | ${o.merged} | ${o.closedUnmerged} | ${o.open} | ${o.reviewed} | ${o.changesRequested} | ${o.reworked} | ${o.waiting} |`));
  const merged = outcomes.reduce((sum, o) => sum + (o.merged ?? 0), 0);
  const reworked = outcomes.reduce((sum, o) => sum + (o.reworked ?? 0), 0);
  const owners = new Map();
  const owner = (cwd) => {
    if (!owners.has(cwd)) owners.set(cwd, cwd ? resolveMap(cwd)?.map.name ?? null : null);
    return owners.get(cwd);
  };
  const transcripts = await d.entries(since);
  const spend = spendBy(transcripts.items, since, owner);
  const models = spendByModel(transcripts.items, since);
  const forensics = cacheForensics(transcripts.items, since);
  const cacheCost = compareCacheCost(transcripts.items, since);
  const txForensics = transcriptForensics(transcripts.items, since);
  const txDimSummary = Object.entries(txForensics.dimensions)
    .map(([k, v]) => `${k}=${v.status}`)
    .join(", ");
  const earlier = earlierWork(transcripts.prompts ?? [], since, owner);
  const earlierCounts = Object.entries(earlier.counts).sort(([, a], [, b]) => b - a).map(([name, count]) => `${name} ${count}`).join(", ");
  const output = Object.values(spend).reduce((sum, row) => sum + row.output, 0);
  const share = (name) => (output ? Math.round((100 * (spend[name]?.output ?? 0)) / output) : 0);
  const shares = `kit ${share(kit.name)}%, unmapped ${share("unmapped")}%`;
  const counts = Object.entries(commits.types).map(([type, count]) => `${type} ${count}`).join(", ");
  const total = Object.values(commits.types).reduce((sum, count) => sum + count, 0);
  const costQuality = classifyCostMetrics(models);
  const activeMs = activeSessionMs(transcripts.items, since);
  const activePart = activeMs > 0 ? ` · active ${formatCompactDuration(activeMs)}` : "";
  const attentionItems = [];
  if (reworked > 0) attentionItems.push(`Rework: ${reworked} PR(s) received commits after review.`);
  if (forensics.drops.warmDrops > 0) attentionItems.push(`Cache stability: ${forensics.drops.warmDrops} warm drop(s), ${formatCompactCount(cacheCost.coldExtraTokens)} extra cold tokens.`);
  if (costQuality.totalErrors > 0) attentionItems.push(`Tool/model errors: ${costQuality.totalErrors} error(s) in window.`);
  if (earlier.total > 0) attentionItems.push(`Earlier-work recalls: ${earlier.total} prompt(s) referenced past sessions.`);
  let compareLine = "";
  if (compare) {
    const prevTranscripts = await d.entries(prevSince);
    const prevItems = (prevTranscripts.items ?? []).filter((e) => {
      const t = Date.parse(e?.at ?? "");
      return Number.isFinite(t) && t >= prevSince && t < since;
    });
    const prevModels = spendByModel(prevItems, prevSince);
    const prevCost = classifyCostMetrics(prevModels);
    const prevCommits = d.commits(prevSince);
    const prevCommitCount = Math.max(0, prevCommits.length - total);
    const prevMerged = prevOutcomes.reduce((sum, o) => sum + (o.merged ?? 0), 0);
    const prevReworked = prevOutcomes.reduce((sum, o) => sum + (o.reworked ?? 0), 0);
    const cmp = compareDigestWindows(
      { commits: total, merged, reworked, output, cacheHitPct: costQuality.cacheHitPct },
      { commits: prevCommitCount, merged: prevMerged, reworked: prevReworked, output: prevCost.totalOutput, cacheHitPct: prevCost.cacheHitPct },
    );
    compareLine = `Week-over-week (--compare, prior 7d from ${day(prevSince)}): ${cmp.summaryLine}.`;
  }
  const report = [
    `# Kit digest ${day(now)}, 7 days from ${day(since)}`,
    "",
    `Hero: ${total} kit commits · ${merged} merged PR(s) · ${reworked} reworked · ${formatCompactCount(costQuality.totalTokens)} tokens (${costQuality.cacheHitPct}% cache hit)${activePart} · Cost: ${costQuality.label}.`,
    ...(compareLine ? [compareLine] : []),
    "",
    "## Worth Your Attention",
    "",
    ...(attentionItems.length ? attentionItems.slice(0, 3).map((item) => `- ${item}`) : ["- Clean 7-day window: 0 rework, 0 warm cache drops, 0 tool errors."]),
    "",
    "## Kit",
    "",
    `${total} commits on main: ${counts || "none"}. Releases: ${tags.join(", ") || "none"}.`,
    ...commits.changes.slice(0, LISTED).map((subject) => `- ${subject}`),
    ...(commits.changes.length > LISTED ? [`- and ${commits.changes.length - LISTED} more`] : []),
    "",
    "## Client outcomes (PRs by @me)",
    "",
    "| project | opened | merged | closed unmerged | open, updated in the window | reviewed | changes requested | commits after review | waiting drafts |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Spend (tokens, one count per message id)",
    "",
    "| where | calls | input and cache write | cache read | output |",
    "|---|---|---|---|---|",
    ...Object.entries(spend).sort(([, a], [, b]) => b.output - a.output).map(([name, row]) => `| ${name} | ${row.calls} | ${row.input} | ${row.cacheRead} | ${row.output} |`),
    "",
    `Output tokens: ${shares}. Unmapped is a session whose cwd no map covers, such as the workspace root.`,
    ...(transcripts.skipped ? ["", `${transcripts.skipped} transcript lines with usage did not parse and are not counted.`] : []),
    "",
    "## Model telemetry (tokens, cache hit %, and errors by model)",
    "",
    "| model | calls (sub) | unpriced | input and cache write | cache write (>200K) | cache read | cache hit % | output | errors |",
    "|---|---|---|---|---|---|---|---|---|",
    ...Object.entries(models).sort(([, a], [, b]) => b.output - a.output).map(([mName, row]) => `| ${mName} | ${row.calls} (${row.subagentCalls ?? 0}) | ${row.unpricedCalls ?? 0} | ${row.input} | ${row.cacheWrite ?? 0} (${row.sawtoothCalls ?? 0}) | ${row.cacheRead} | ${row.cacheHitPct}% | ${row.output} | ${row.errors} |`),
    "",
    "## Cost Data Quality",
    "",
    `Status: ${costQuality.costStatus} — ${costQuality.qualityNote}`,
    "",
    "## Cache forensics (TTL G/W, drops, and context ceiling)",
    "",
    `TTL 1h G/W (break-even ${forensics.breakEvenGw}): main=${forensics.ttlEconomics.main.gwRatio} (1hW=${forensics.ttlEconomics.main.ephemeral1h}, rescued=${forensics.ttlEconomics.main.rescued1hReads}), subagents=${forensics.ttlEconomics.subagents.gwRatio} (1hW=${forensics.ttlEconomics.subagents.ephemeral1h}, rescued=${forensics.ttlEconomics.subagents.rescued1hReads}).`,
    `Drops: compactions=${forensics.drops.compactions}, warmDrops=${forensics.drops.warmDrops}, coldDrops=${forensics.drops.coldDrops}, modelSwitches=${forensics.drops.realModelSwitches} (drops=${forensics.drops.modelSwitchDrops}), thinkingSwitches=${forensics.drops.thinkingSwitches}, proxyShifts=${forensics.drops.proxyFamilyShifts}, agyCollapse=${forensics.drops.agyWarmCollapse} (retroHits=${forensics.drops.agyRetroHits}).`,
    `Counterfactual cache cost: savings=${cacheCost.savingsPct}%, (uncached+cacheWrite)/output=${cacheCost.uncachedToOutputRatio}, coldExtraTokens=${cacheCost.coldExtraTokens}, coldExtraSpendUnits=${cacheCost.coldExtraSpendUnits}.`,
    `Transcript forensics (7 dimensions): ${txDimSummary}.`,
    `Context ceiling: >200K=${forensics.ceiling.over200k}, >250K=${forensics.ceiling.over250k}, >400K=${forensics.ceiling.over400k}, syntheticSkipped=${forensics.syntheticSkipped}.`,
    "",
    "## Earlier-work references (typed prompts)",
    "",
    earlier.total ? `${earlier.total} prompts pointed at earlier work: ${earlierCounts}.` : "No prompt pointed at earlier work.",
    ...earlier.samples.slice(0, SAMPLES).map((sample) => `- ${sample}`),
    "",
    "## Research prompts that skipped the agenda (last research-repeat line)",
    "",
    d.researchLog() ?? "no log yet",
    "",
  ].join("\n");
  const file = join(kit.paths[0], "plans", "reports", `digest-${yymmdd(now)}.md`);
  mkdirSync(join(kit.paths[0], "plans", "reports"), { recursive: true });
  writeFileSync(file, report);
  const action = `${DIGEST}${yymmdd(now)}: ${total} kit commits, ${merged} client PRs merged, ${reworked} changed after review, output tokens ${shares.replace(",", "")}`;
  const named = draftFiles([kit.paths[0]]).find((draft) => readFileSync(draft, "utf8").split("\n").includes(file));
  if (named) writeFileSync(named, `${action}\n\n${file}\n`);
  else appendFileSync(stub(kit, action), `\n${file}\n`);
  console.log(file);
  return 0;
}

export async function run() {
  process.exitCode = await check();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { renderReply } from "./studio-reply.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { buildDiffContextPack, scanRepoRange } from "./domain-check.mjs";
import { checkClaudePluginCache, resolveExpectedClaudePluginDir, verifyTargetSync } from "./host-sync.mjs";
import { resolveDefaultKbRepo } from "./kb-search.mjs";
import { collectGitFreshness, inspectKit } from "./kit-ctl.mjs";
import { activeSessionMs, classifyCostMetrics, spendByModel, transcriptEntries } from "./kit-digest.mjs";
import { collectPendingSummary, formatPendingSummary } from "./pending.mjs";
import { profileDir } from "./profile-config.mjs";
import { resolveMap } from "./project-map.mjs";
import { stateDir } from "./state-dir.mjs";
import { compactCleanLeafNodes, compactCleanTree, computePlanDiffBlocks, computeTableRowDiffHtml, formatHonestMetric, parseMarkdownBlocks, partitionProgressSegments, renderCockpitHtml, renderDecisionCanvasHtml, renderPrRiskMapHtml } from "./studio-render.mjs";

export { compactCleanLeafNodes, compactCleanTree, computePlanDiffBlocks, computeTableRowDiffHtml, formatHonestMetric, parseMarkdownBlocks, partitionProgressSegments, renderCockpitHtml, renderDecisionCanvasHtml, renderPrRiskMapHtml };

const USAGE = "usage: studio.mjs reply <input.json> (--text | --out <new.html> [--t3-inline]) | cockpit [--repo <dir>] [--out <file.html>] [--no-transcripts] [--t3-inline] [--json] | canvas <file.md> [--prev <old.md>] [--out <file.html>] [--title <t>] [--t3-inline] [--json] | risk-map [--repo <dir>] [--base <ref>] [--head <ref>] [--repo-url <url>] [--pr-url <url>] [--domain <d>] [--topology <t>] [--title <t>] [--out <file.html>] [--t3-inline] [--json] | --help";

function inferGithubRepoUrl(repoDir) {
  try {
    const raw = execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "protocol.file.allow=never", "-C", repoDir, "remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
    const ssh = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i.exec(raw);
    if (ssh) return `https://github.com/${ssh[1]}/${ssh[2]}`;
    const https = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(raw);
    if (https) return `https://github.com/${https[1]}/${https[2]}`;
    return "";
  } catch {
    return "";
  }
}

export async function generateCockpit({ repo, outFile, includeTranscripts = true, t3Inline = false, env = process.env, cwd = process.cwd() } = {}) {
  const kitRepo = repo ? resolve(repo) : resolveDefaultKbRepo(cwd, env);
  const inspect = inspectKit(kitRepo, { state: stateDir(env), profile: profileDir(env) });
  const graphPath = join(kitRepo, "docs/kit-graph.json");
  const graph = existsSync(graphPath) ? JSON.parse(readFileSync(graphPath, "utf8")) : null;
  const claudeCache = checkClaudePluginCache({ env, expectedPluginDir: resolveExpectedClaudePluginDir(env) });
  const sourceProblems = claudeCache.ok ? [] : [`source-drift:claude-plugin-cache ${claudeCache.detail}`];
  const sync = verifyTargetSync({ gemini: geminiDir(env), t3Providers: t3ProvidersDir(env), state: stateDir(env), sourceProblems });
  const resolvedMap = resolveMap(cwd, join(profileDir(env), "projects"));
  const pendingSummary = resolvedMap ? collectPendingSummary(resolvedMap.map, { offline: true }) : null;
  const pendingText = pendingSummary ? formatPendingSummary(pendingSummary) || "Nothing waits on the user." : "No project map resolved for cwd.";
  let models = {};
  let activeMs = 0;
  if (includeTranscripts) {
    const since = Date.now() - 7 * 86400000;
    const entries = await transcriptEntries(since);
    models = spendByModel(entries.items, since);
    activeMs = activeSessionMs(entries.items, since);
  }
  const telemetryRecorded = includeTranscripts && Object.keys(models).length > 0;
  const costQuality = { ...classifyCostMetrics(models), telemetryRecorded };
  const target = outFile ? resolve(cwd, outFile) : repo ? join(kitRepo, "plans/reports/kit-cockpit.html") : resolve(cwd, "plans/reports/kit-cockpit.html");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, renderCockpitHtml({ inspect, graph, sync, models, pendingText, pendingSummary, costQuality, activeMs, t3Inline }), "utf8");
  return { ok: true, file: target, version: inspect.version, modelCount: Object.keys(models).length, costStatus: costQuality.costStatus, activeMs, t3Inline };
}

export function runStudioCanvas(args, { cwd = process.cwd() } = {}) {
  let mdArg = "";
  let prevArg = "";
  let outFile = "";
  let title = "";
  let t3Inline = false;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--out" && args[i + 1]) outFile = args[++i];
    else if (a === "--prev" && args[i + 1]) prevArg = args[++i];
    else if (a === "--title" && args[i + 1]) title = args[++i];
    else if (a === "--t3-inline") t3Inline = true;
    else if (a === "--json") json = true;
    else if (!a.startsWith("-") && !mdArg) mdArg = a;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  if (!mdArg) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const absMd = resolve(cwd, mdArg);
  if (!existsSync(absMd)) {
    process.stderr.write(`studio canvas: file not found: ${absMd}\n`);
    return 1;
  }
  let prevMarkdown = "";
  if (prevArg) {
    const absPrev = resolve(cwd, prevArg);
    if (!existsSync(absPrev)) {
      process.stderr.write(`studio canvas: --prev file not found: ${absPrev}\n`);
      return 1;
    }
    prevMarkdown = readFileSync(absPrev, "utf8");
  }
  const markdown = readFileSync(absMd, "utf8");
  const target = outFile ? resolve(cwd, outFile) : absMd.replace(/\.(?:md|markdown)$/i, "") + ".canvas.html";
  if (target === absMd) {
    process.stderr.write("studio canvas: --out must not equal source markdown file\n");
    return 2;
  }
  const inferredTitle = title || markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || basename(absMd);
  const html = renderDecisionCanvasHtml({ title: inferredTitle, sourcePath: mdArg, markdown, prevMarkdown, t3Inline });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html, "utf8");
  if (json) process.stdout.write(`${JSON.stringify({ ok: true, file: target, source: absMd, t3Inline }, null, 2)}\n`);
  else process.stdout.write(`wrote ${target}\n`);
  return 0;
}

export function runStudioRiskMap(args, { cwd = process.cwd() } = {}) {
  let repo = cwd;
  let base = "HEAD~1";
  let head = "HEAD";
  let domainProfile;
  let topology;
  let outFile = "";
  let title = "";
  let repoUrl = "";
  let t3Inline = false;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const next = args[i + 1];
    const hasVal = Boolean(next) && !next.startsWith("-");
    if (a === "--repo" && hasVal) repo = resolve(cwd, args[++i]);
    else if (a === "--base" && hasVal) base = args[++i];
    else if (a === "--head" && hasVal) head = args[++i];
    else if ((a === "--repo-url" || a === "--pr-url") && hasVal) repoUrl = args[++i];
    else if (a === "--domain" && hasVal) domainProfile = args[++i];
    else if (a === "--topology" && hasVal) topology = args[++i];
    else if (a === "--out" && hasVal) outFile = args[++i];
    else if (a === "--title" && hasVal) title = args[++i];
    else if (a === "--t3-inline") t3Inline = true;
    else if (a === "--json") json = true;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  try {
    const scanResult = scanRepoRange(repo, { base, head, domainProfile, topology });
    const contextPack = buildDiffContextPack(repo, { base, head, maxTokens: 1500 });
    const freshness = collectGitFreshness(repo, { expectedHead: head });
    const effectiveRepoUrl = repoUrl || inferGithubRepoUrl(repo);
    const target = outFile ? resolve(cwd, outFile) : join(repo, "plans/reports/pr-risk-map.html");
    const html = renderPrRiskMapHtml({ title: title || `PR Risk Map (${base}...${head})`, base, head, repoUrl: effectiveRepoUrl, scanResult, contextPack, freshness, t3Inline });
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html, "utf8");
    if (json) process.stdout.write(`${JSON.stringify({ ok: true, file: target, findings: scanResult.findings.length, t3Inline }, null, 2)}\n`);
    else process.stdout.write(`wrote ${target}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`studio risk-map: ${err?.message || err}\n`);
    return 2;
  }
}

export function runStudioCli(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env } = {}) {
  const [sub = "--help", ...rest] = argv;
  if (sub === "--help" || sub === "-h" || sub === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (sub === "reply") {
    const [input, ...flags] = rest;
    const text = flags.length === 1 && flags[0] === "--text";
    const t3Inline = flags.includes("--t3-inline");
    const options = flags.filter(a => a !== "--t3-inline");
    if (!input || input.startsWith("-") || (!text && (options.length !== 2 || flags.length !== 2 + Number(t3Inline) ||
        options[0] !== "--out" || options[1].startsWith("-") || !options[1].endsWith(".html")))) {
      process.stderr.write(USAGE + "\n");
      return 2;
    }
    const raw = readFileSync(resolve(cwd, input), "utf8");
    let doc;
    try { doc = JSON.parse(raw); } catch { throw new Error("Invalid reply JSON"); }
    const output = renderReply(doc, { t3Inline, text });
    if (text) process.stdout.write(output + "\n");
    else {
      const target = resolve(cwd, options[1]);
      writeFileSync(target, output, { flag: "wx", mode: 0o600 });
      process.stdout.write("wrote " + target + "\n");
    }
    return 0;
  }
  if (sub === "canvas") {
    return runStudioCanvas(rest, { cwd });
  }
  if (sub === "risk-map") {
    return runStudioRiskMap(rest, { cwd });
  }
  if (sub !== "cockpit") {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  return null;
}

export async function main(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env } = {}) {
  const syncCode = runStudioCli(argv, { cwd, env });
  if (syncCode !== null) return syncCode;
  const rest = argv.slice(1);
  let repo = "";
  let outFile = "";
  let includeTranscripts = true;
  let t3Inline = false;
  let json = false;
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === "--repo" && rest[i + 1]) repo = rest[++i];
    else if (a === "--out" && rest[i + 1]) outFile = rest[++i];
    else if (a === "--no-transcripts") includeTranscripts = false;
    else if (a === "--t3-inline") t3Inline = true;
    else if (a === "--json") json = true;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  const res = await generateCockpit({ repo: repo || undefined, outFile: outFile || undefined, includeTranscripts, t3Inline, env, cwd });
  if (json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  else process.stdout.write(`wrote ${res.file}\n`);
  return 0;
}

export function run(argv = process.argv.slice(2)) {
  main(argv).then(
    (code) => exitAfterOutput(code),
    (err) => {
      process.stderr.write(`studio: ${err.message}\n`);
      exitAfterOutput(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

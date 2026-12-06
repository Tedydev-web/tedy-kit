import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { verifyTargetSync } from "./host-sync.mjs";
import { resolveDefaultKbRepo } from "./kb-search.mjs";
import { inspectKit } from "./kit-ctl.mjs";
import { spendByModel, transcriptEntries } from "./kit-digest.mjs";
import { waitingText } from "./pending.mjs";
import { profileDir } from "./profile-config.mjs";
import { resolveMap } from "./project-map.mjs";
import { stateDir } from "./state-dir.mjs";
import { computePlanDiffBlocks, parseMarkdownBlocks, renderCockpitHtml, renderDecisionCanvasHtml } from "./studio-render.mjs";

export { computePlanDiffBlocks, parseMarkdownBlocks, renderCockpitHtml, renderDecisionCanvasHtml };

const USAGE = "usage: studio.mjs cockpit [--repo <dir>] [--out <file.html>] [--no-transcripts] [--json] | canvas <file.md> [--prev <old.md>] [--out <file.html>] [--title <t>] [--json] | --help";

export async function generateCockpit({ repo, outFile, includeTranscripts = true, env = process.env, cwd = process.cwd() } = {}) {
  const kitRepo = repo ? resolve(repo) : resolveDefaultKbRepo(cwd, env);
  const inspect = inspectKit(kitRepo, { state: stateDir(env), profile: profileDir(env) });
  const graphPath = join(kitRepo, "docs/kit-graph.json");
  const graph = existsSync(graphPath) ? JSON.parse(readFileSync(graphPath, "utf8")) : { adrs: [], surfaceOverlaps: {}, moduleEdges: [] };
  const sync = verifyTargetSync({ gemini: geminiDir(env), t3Providers: t3ProvidersDir(env), state: stateDir(env) });
  const resolvedMap = resolveMap(cwd, join(profileDir(env), "projects"));
  const pendingText = resolvedMap ? waitingText(resolvedMap.map, { offline: true }) || "Nothing waits on the user." : "No project map resolved for cwd.";
  let models = {};
  if (includeTranscripts) {
    const since = Date.now() - 7 * 86400000;
    const entries = await transcriptEntries(since);
    models = spendByModel(entries.items, since);
  }
  const target = outFile ? resolve(cwd, outFile) : repo ? join(kitRepo, "plans/reports/kit-cockpit.html") : resolve(cwd, "plans/reports/kit-cockpit.html");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, renderCockpitHtml({ inspect, graph, sync, models, pendingText }), "utf8");
  return { ok: true, file: target, version: inspect.version, modelCount: Object.keys(models).length };
}

export function runStudioCanvas(args, { cwd = process.cwd() } = {}) {
  let mdArg = "";
  let prevArg = "";
  let outFile = "";
  let title = "";
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--out" && args[i + 1]) outFile = args[++i];
    else if (a === "--prev" && args[i + 1]) prevArg = args[++i];
    else if (a === "--title" && args[i + 1]) title = args[++i];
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
  const html = renderDecisionCanvasHtml({ title: inferredTitle, sourcePath: mdArg, markdown, prevMarkdown });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html, "utf8");
  if (json) process.stdout.write(`${JSON.stringify({ ok: true, file: target, source: absMd }, null, 2)}\n`);
  else process.stdout.write(`wrote ${target}\n`);
  return 0;
}

export function runStudioCli(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env } = {}) {
  const [sub = "--help", ...rest] = argv;
  if (sub === "--help" || sub === "-h" || sub === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (sub === "canvas") {
    return runStudioCanvas(rest, { cwd });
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
  let json = false;
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === "--repo" && rest[i + 1]) repo = rest[++i];
    else if (a === "--out" && rest[i + 1]) outFile = rest[++i];
    else if (a === "--no-transcripts") includeTranscripts = false;
    else if (a === "--json") json = true;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  const res = await generateCockpit({ repo: repo || undefined, outFile: outFile || undefined, includeTranscripts, env, cwd });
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

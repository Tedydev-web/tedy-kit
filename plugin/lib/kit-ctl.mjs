import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { approvalLoad } from "./approval-load.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { GATES_IN_DISPATCH } from "./gate-dispatch.mjs";
import { buildKitGraph, checkAdrSymmetry, queryAdrGraph, queryImpact } from "./kit-graph.mjs";
import { renderKitMapHtml } from "./kit-graph-html.mjs";
import { kitEntries, volatileStaleEntries } from "./prior-art-index.mjs";
import { profileDir } from "./profile-config.mjs";
import { stateDir } from "./state-dir.mjs";

const BUNDLED_REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const GUARD = "if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)";
const KEBAB = /^[a-z][a-z0-9-]{1,48}$/;
const SKIP_SCAN_DIRS = new Set(["results", "node_modules", ".git"]);
const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "only", "when", "never", "every", "before", "after", "through"]);
const ROOT_SCAN_DOCS = ["README.md", "AGENTS.md", "CLAUDE.md", "GLOSSARY.md", "SECURITY.md", ".claude-plugin/marketplace.json"];

function defaultRepo() {
  const cwd = process.cwd();
  if (existsSync(join(cwd, "kit.manifest.json"))) return resolve(cwd);
  return BUNDLED_REPO;
}

function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

export function resolveInsideRepo(repoRoot, relPath) {
  if (typeof relPath !== "string" || !relPath.trim()) return null;
  const base = real(repoRoot);
  const candidate = resolve(base, relPath);
  let probe = candidate;
  while (!existsSync(probe) && probe !== dirname(probe)) {
    probe = dirname(probe);
  }
  const resolved = existsSync(candidate) ? real(candidate) : resolve(real(probe), relative(probe, candidate));
  if (resolved !== base && !resolved.startsWith(base + sep)) return null;
  return candidate;
}

export function loadManifest(repo = defaultRepo()) {
  const file = resolveInsideRepo(repo, "kit.manifest.json");
  if (!file || !existsSync(file)) throw new Error(`missing kit.manifest.json in ${repo}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

export function saveManifest(repo, manifest) {
  const file = resolveInsideRepo(repo, "kit.manifest.json");
  if (!file) throw new Error("invalid repository path");
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function loadOrBuildGraph(repo = defaultRepo()) {
  const rel = existsSync(join(repo, "kit.manifest.json")) ? loadManifest(repo).graph || "docs/kit-graph.json" : "docs/kit-graph.json";
  const abs = resolveInsideRepo(repo, rel);
  const existing = abs && existsSync(abs) ? JSON.parse(readFileSync(abs, "utf8")) : null;
  return buildKitGraph(repo, { existingGraph: existing });
}

export function writeKitGraph(repo = defaultRepo()) {
  const rel = loadManifest(repo).graph || "docs/kit-graph.json";
  const abs = resolveInsideRepo(repo, rel);
  if (!abs) throw new Error(`invalid graph path: ${rel}`);
  const existing = existsSync(abs) ? JSON.parse(readFileSync(abs, "utf8")) : null;
  const built = buildKitGraph(repo, { existingGraph: existing });
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, `${JSON.stringify(built, null, 2)}\n`);
  return { path: rel, adrs: built.adrs.length, edges: built.moduleEdges.length };
}

function listFiles(dir, predicate = () => true, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP_SCAN_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, predicate, out);
    else if (entry.isFile() && predicate(full, entry.name)) out.push(full);
  }
  return out;
}

function repoReferenceTargets(repo) {
  return [
    ...listFiles(join(repo, "plugin"), (f) => /\.(?:mjs|md|json)$/.test(f)),
    ...listFiles(join(repo, "scripts"), (f) => /\.(?:mjs|md|json)$/.test(f)),
    ...listFiles(join(repo, "docs/specs"), (f) => f.endsWith(".md")),
    ...ROOT_SCAN_DOCS.map((f) => resolveInsideRepo(repo, f)).filter((f) => f && existsSync(f)),
  ];
}

function guardedModules(repo) {
  const trackersRoot = join(repo, "plugin/trackers");
  const trackerDirs = existsSync(trackersRoot)
    ? readdirSync(trackersRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `plugin/trackers/${e.name}`)
    : [];
  const dirs = ["plugin/gates", "plugin/lib", ...trackerDirs];
  const found = [];
  for (const relDir of dirs) {
    const absDir = join(repo, relDir);
    if (!existsSync(absDir) || !statSync(absDir).isDirectory()) continue;
    for (const name of readdirSync(absDir).filter((f) => f.endsWith(".mjs")).sort()) {
      const rel = `${relDir}/${name}`;
      if (readFileSync(join(repo, rel), "utf8").includes(GUARD)) found.push(rel);
    }
  }
  return found.sort();
}

function retiredRegexForToken(token) {
  const skillMatch = /^\/tedy:([a-z][a-z0-9-]*)$/.exec(token);
  if (skillMatch) {
    const id = skillMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:/tedy:|/tedy-|\\btedy:|skills/)${id}(?![\\w-])`);
  }
  const stem = token.endsWith(".mjs") ? token.slice(0, -4) : null;
  if (stem) {
    const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\w.-])${esc}\\.mjs(?![\\w.-])`);
  }
  return new RegExp(`(?<![\\w.-])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`);
}

export function ruleOverlapWarnings(repo = defaultRepo(), threshold = 0.55) {
  const m = loadManifest(repo);
  const laws = [];
  for (const s of m.skills) {
    const abs = resolveInsideRepo(repo, s.path);
    if (!abs || !existsSync(abs)) continue;
    const body = readFileSync(abs, "utf8");
    const block = body.split(/^## Iron laws\n/m)[1]?.split(/^## /m)[0] ?? "";
    for (const line of block.split("\n")) {
      const mLine = /^\d+\.\s+(.+)$/.exec(line.trim());
      if (!mLine) continue;
      const tokens = new Set((mLine[1].toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []).filter((w) => !STOP_WORDS.has(w)));
      if (tokens.size >= 4) laws.push({ skill: s.id, text: mLine[1].slice(0, 90), tokens });
    }
  }
  const overlaps = [];
  for (let i = 0; i < laws.length; i += 1) {
    for (let j = i + 1; j < laws.length; j += 1) {
      if (laws[i].skill === laws[j].skill) continue;
      const shared = [...laws[i].tokens].filter((t) => laws[j].tokens.has(t)).length;
      const union = laws[i].tokens.size + laws[j].tokens.size - shared;
      const score = union ? shared / union : 0;
      if (score >= threshold) {
        overlaps.push(`${laws[i].skill} <-> ${laws[j].skill} (${Math.round(score * 100)}%): "${laws[i].text}"`);
      }
    }
  }
  return overlaps;
}

export function checkKit(repo = defaultRepo(), { expectedDispatch = GATES_IN_DISPATCH } = {}) {
  const errors = [];
  const manifestPath = resolveInsideRepo(repo, "kit.manifest.json");
  if (!manifestPath || !existsSync(manifestPath)) return ["missing kit.manifest.json"];
  const m = loadManifest(repo);

  for (const hostPath of [m.hosts?.claude?.manifest, m.hosts?.claude?.hooks, m.hosts?.antigravity?.builder, m.hosts?.antigravity?.dispatcher]) {
    const abs = resolveInsideRepo(repo, hostPath);
    if (!abs || !existsSync(abs)) errors.push(`missing host contract file: ${hostPath}`);
  }
  if (m.radar) {
    const radarAbs = resolveInsideRepo(repo, m.radar);
    if (!radarAbs || !existsSync(radarAbs)) errors.push(`missing radar sources file: ${m.radar}`);
  }
  const adrDir = resolveInsideRepo(repo, "docs/adr");
  if (adrDir && existsSync(adrDir)) {
    errors.push(...checkAdrSymmetry(adrDir));
  }
  if (m.graph) {
    const graphAbs = resolveInsideRepo(repo, m.graph);
    if (!graphAbs || !existsSync(graphAbs)) {
      errors.push(`missing kit graph file: ${m.graph} (run kit-ctl.mjs graph-write)`);
    } else {
      const committed = readFileSync(graphAbs, "utf8");
      const parsedCommitted = JSON.parse(committed);
      const expected = `${JSON.stringify(buildKitGraph(repo, { existingGraph: parsedCommitted }), null, 2)}\n`;
      if (committed !== expected) {
        errors.push(`${m.graph} is out of sync with disk/ADRs (run kit-ctl.mjs graph-write)`);
      }
    }
  }

  const diskSkills = readdirSync(join(repo, "plugin/skills"))
    .filter((name) => existsSync(join(repo, "plugin/skills", name, "SKILL.md")))
    .sort();
  const manifestSkills = m.skills.map((s) => s.id).sort();
  if (JSON.stringify(diskSkills) !== JSON.stringify(manifestSkills)) {
    errors.push(`skills mismatch: manifest=[${manifestSkills.join(",")}] disk=[${diskSkills.join(",")}]`);
  }
  for (const skill of m.skills) {
    const full = resolveInsideRepo(repo, skill.path);
    if (!full || !existsSync(full)) errors.push(`missing skill file: ${skill.path}`);
    else {
      const len = readFileSync(full, "utf8").length;
      if (len > skill.capChars) errors.push(`skill ${skill.id} exceeds cap (${len} > ${skill.capChars})`);
    }
  }

  const diskAgents = readdirSync(join(repo, "plugin/agents"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3))
    .sort();
  const manifestAgents = m.agents.map((a) => a.id).sort();
  if (JSON.stringify(diskAgents) !== JSON.stringify(manifestAgents)) {
    errors.push(`agents mismatch: manifest=[${manifestAgents.join(",")}] disk=[${diskAgents.join(",")}]`);
  }
  for (const agent of m.agents) {
    const full = resolveInsideRepo(repo, agent.path);
    if (!full || !existsSync(full)) errors.push(`missing agent file: ${agent.path}`);
  }

  const diskGates = readdirSync(join(repo, "plugin/gates"))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => f.slice(0, -4))
    .sort();
  const manifestGates = m.gates.map((g) => g.id).sort();
  if (JSON.stringify(diskGates) !== JSON.stringify(manifestGates)) {
    errors.push(`gates mismatch: manifest=[${manifestGates.join(",")}] disk=[${diskGates.join(",")}]`);
  }
  for (const gate of m.gates) {
    const full = resolveInsideRepo(repo, gate.module);
    if (!full || !existsSync(full)) errors.push(`missing gate module: ${gate.module}`);
  }
  const manifestDispatched = m.gates.filter((g) => g.dispatched).map((g) => g.id);
  if (JSON.stringify(manifestDispatched) !== JSON.stringify([...expectedDispatch])) {
    errors.push("dispatched gate order mismatch against gate-dispatch.mjs");
  }

  const expectedShims = [
    ...m.gates.filter((g) => g.shimmed).map((g) => g.id),
    ...m.hooks.map((h) => h.id),
    ...m.clis.map((c) => c.id),
  ].sort();
  const diskShims = readdirSync(join(repo, "plugin/scripts"))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => f.slice(0, -4))
    .sort();
  if (JSON.stringify(diskShims) !== JSON.stringify(expectedShims)) {
    errors.push(`plugin/scripts shims mismatch: manifest=${expectedShims.length} disk=${diskShims.length}`);
  }

  const expectedGuarded = [
    ...m.gates.filter((g) => g.shimmed).map((g) => g.module),
    ...m.hooks.map((h) => h.module),
    ...m.clis.map((c) => c.module),
  ].sort();
  const actualGuarded = guardedModules(repo);
  if (JSON.stringify(actualGuarded) !== JSON.stringify(expectedGuarded)) {
    errors.push(`guarded modules mismatch: manifest=[${expectedGuarded.length}] disk=[${actualGuarded.length}]`);
  }

  const diskTrackers = readdirSync(join(repo, "plugin/trackers"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  if (JSON.stringify(diskTrackers) !== JSON.stringify([...m.trackers].sort())) {
    errors.push(`trackers mismatch: manifest=[${m.trackers.join(",")}] disk=[${diskTrackers.join(",")}]`);
  }

  const diskDeployers = readdirSync(join(repo, "plugin/deployers"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  if (JSON.stringify(diskDeployers) !== JSON.stringify([...m.deployers].sort())) {
    errors.push(`deployers mismatch: manifest=[${m.deployers.join(",")}] disk=[${diskDeployers.join(",")}]`);
  }

  const specTexts = [];
  for (const specRel of m.specs ?? []) {
    const specAbs = resolveInsideRepo(repo, specRel);
    if (!specAbs || !existsSync(specAbs)) errors.push(`missing living spec: ${specRel}`);
    else {
      const txt = readFileSync(specAbs, "utf8");
      specTexts.push(txt);
      if (!txt.startsWith("# ")) errors.push(`living spec ${specRel} must start with an H1 heading`);
    }
  }
  const combinedSpecs = specTexts.join("\n");
  for (const skill of m.skills) {
    if (!combinedSpecs.includes(`plugin/skills/${skill.id}/SKILL.md`)) {
      errors.push(`living specs do not document skill "${skill.id}" (${skill.path})`);
    }
  }
  for (const gate of m.gates) {
    if (!combinedSpecs.includes(gate.module)) {
      errors.push(`living specs do not document gate "${gate.id}" (${gate.module})`);
    }
  }

  for (const docRel of m.maintainer?.instructions ?? []) {
    const abs = resolveInsideRepo(repo, docRel);
    if (!abs || !existsSync(abs)) errors.push(`missing root instruction file: ${docRel}`);
  }
  for (const key of ["advisorSkill", "cli"]) {
    if (m.maintainer?.[key]) {
      const abs = resolveInsideRepo(repo, m.maintainer[key]);
      if (!abs || !existsSync(abs)) errors.push(`missing maintainer ${key}: ${m.maintainer[key]}`);
    }
  }

  if (Array.isArray(m.retired) && m.retired.length > 0) {
    const scanTargets = repoReferenceTargets(repo);
    for (const token of m.retired) {
      const re = retiredRegexForToken(token);
      for (const file of scanTargets) {
        if (re.test(readFileSync(file, "utf8"))) {
          errors.push(`${relative(repo, file)} still references retired component "${token}"`);
        }
      }
    }
  }

  return errors;
}

function matchLinesInFile(file, terms, label) {
  if (!file || !existsSync(file) || !terms.length) return [];
  const hits = [];
  readFileSync(file, "utf8").split("\n").forEach((line, idx) => {
    const lower = line.toLowerCase();
    if (terms.some((t) => lower.includes(t))) hits.push(`${label}:${idx + 1}: ${line.slice(0, 180)}`);
  });
  return hits;
}

export function traceSlice(state = stateDir(), { days = 7, limit = 25, includeApprovalTotals = true, projects, agyBrains } = {}) {
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const sinceDate = cutoffIso.slice(0, 10);
  const logFiles = ["gate-log.1.jsonl", "gate-log.jsonl"].map((n) => join(state, n)).filter((f) => existsSync(f));
  const parsedRows = [];
  for (const file of logFiles) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (typeof row?.at !== "string" || row.at < cutoffIso) continue;
        if (!["deny", "held-one-way", "ask", "ask-on-error"].includes(row.decision)) continue;
        parsedRows.push(row);
      } catch {}
    }
  }
  const countsByHook = {};
  const recentFailures = [];
  for (let i = 0; i < parsedRows.length; i += 1) {
    const row = parsedRows[i];
    const next = parsedRows[i + 1];
    if (
      row.decision === "ask" &&
      next &&
      next.hook === "gate-dispatch" &&
      next.decision === "held-one-way" &&
      (next.tool ?? "") === (row.tool ?? "") &&
      Math.abs(Date.parse(next.at) - Date.parse(row.at)) <= 250
    ) {
      continue;
    }
    const key = `${row.hook}:${row.decision}`;
    countsByHook[key] = (countsByHook[key] ?? 0) + 1;
    recentFailures.push({
      at: row.at,
      hook: row.hook,
      decision: row.decision,
      tool: row.tool ?? "",
      reason: String(row.reason ?? row.error ?? "").slice(0, 200),
    });
  }
  let loadSummary = null;
  if (includeApprovalTotals) {
    try {
      const load = approvalLoad({
        state,
        since: sinceDate,
        ...(projects !== undefined ? { projects } : {}),
        ...(agyBrains !== undefined ? { agyBrains } : {}),
      });
      const totals = { hookAsks: 0, questions: 0, asked: 0, prompts: 0 };
      for (const dayRow of Object.values(load.days ?? {})) {
        totals.hookAsks += dayRow.hookAsks ?? 0;
        totals.questions += dayRow.questions ?? 0;
        totals.asked += dayRow.asked ?? 0;
        totals.prompts += dayRow.prompts ?? 0;
      }
      loadSummary = totals;
    } catch {}
  }
  return {
    windowDays: days,
    since: sinceDate,
    countsByHook,
    approvalTotals: loadSummary,
    rawFailureEvents: recentFailures.slice(-limit),
  };
}

export function inspectKit(repo = defaultRepo(), { topic = "", state = stateDir(), profile = profileDir(), today = new Date().toISOString().slice(0, 10) } = {}) {
  const m = loadManifest(repo);
  const claudeManifestAbs = resolveInsideRepo(repo, m.hosts.claude.manifest);
  const pluginManifest = JSON.parse(readFileSync(claudeManifestAbs, "utf8"));
  const skillBudgets = m.skills
    .map((s) => {
      const abs = resolveInsideRepo(repo, s.path);
      const chars = abs && existsSync(abs) ? readFileSync(abs, "utf8").length : 0;
      return { id: s.id, kind: s.kind, chars, capChars: s.capChars, headroom: s.capChars - chars };
    })
    .sort((a, b) => a.headroom - b.headroom);

  const cardsDir = resolveInsideRepo(repo, "docs/prior-art");
  const publicCards = cardsDir && existsSync(cardsDir)
    ? readdirSync(cardsDir).filter((f) => f.endsWith(".md") && !["index.md", "procedure.md", "templates.md", "weekly-run.md", "claude-code-surfaces.md", "problems-quota.md", "quality-criteria-v4.md"].includes(f)).length
    : 0;

  const privateDir = resolveInsideRepo(repo, "docs/prior-art/private");
  const denylistPath = join(profile, "public-denylist.txt");
  const overlays = {
    privatePriorArt: Boolean(privateDir && existsSync(privateDir)),
    personalDenylist: existsSync(denylistPath),
  };

  let staleKnowledge = [];
  let staleKnowledgeError = null;
  if (existsSync(join(repo, ".git")) && cardsDir && existsSync(cardsDir)) {
    try {
      const allEntries = kitEntries(repo, { withPrivate: overlays.privatePriorArt, privateDir: privateDir ?? undefined });
      staleKnowledge = volatileStaleEntries(repo, allEntries, today);
    } catch (err) {
      staleKnowledgeError = err.message;
    }
  }
  const staleBySlug = new Map(staleKnowledge.map((item) => [item.slug, item]));

  const terms = String(topic ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const annotateStale = (lines) =>
    lines.map((line) => {
      const slugMatch = /\(([a-z0-9-]+)\.md\)|notes\/([a-z0-9-]+)\.md/.exec(line);
      const slug = slugMatch?.[1] ?? slugMatch?.[2];
      const st = slug ? staleBySlug.get(slug) : null;
      return st ? `[STALE ${st.date} > TTL ${st.ttlDays}d] ${line}` : line;
    });

  const topicMatches = terms.length
    ? {
        rejectedAdr0007: matchLinesInFile(resolveInsideRepo(repo, "docs/adr/0007-considered-and-rejected.md"), terms, "ADR-0007").slice(0, 10),
        livingSpecs: (m.specs ?? []).flatMap((s) => matchLinesInFile(resolveInsideRepo(repo, s), terms, s)).slice(0, 15),
        publicPriorArt: annotateStale(matchLinesInFile(resolveInsideRepo(repo, "docs/prior-art/index.md"), terms, "docs/prior-art/index.md").slice(0, 15)),
        privateAgenda: overlays.privatePriorArt ? matchLinesInFile(join(privateDir, "agenda.md"), terms, "private/agenda.md").slice(0, 10) : [],
        privateIndex: overlays.privatePriorArt ? annotateStale(matchLinesInFile(join(privateDir, "index.md"), terms, "private/index.md").slice(0, 15)) : [],
      }
    : null;

  const slice = traceSlice(state, { days: 7, limit: 5, includeApprovalTotals: false });
  const ruleOverlaps = ruleOverlapWarnings(repo);

  return {
    name: m.name,
    version: pluginManifest.version,
    hosts: m.hosts,
    counts: {
      skills: m.skills.length,
      agents: m.agents.length,
      gates: m.gates.length,
      hooks: m.hooks.length,
      clis: m.clis.length,
      trackers: m.trackers.length,
      deployers: m.deployers.length,
      specs: m.specs.length,
      publicCards,
    },
    overlays,
    skillBudgets,
    staleKnowledgeCount: staleKnowledge.length,
    staleSamples: staleKnowledge.slice(0, 5),
    ...(staleKnowledgeError ? { staleKnowledgeError } : {}),
    ruleOverlaps,
    recentGateFriction: slice.countsByHook,
    ...(topicMatches ? { topicMatches } : {}),
  };
}

export function scaffoldComponent(repo, kind, id) {
  if (!KEBAB.test(id ?? "")) throw new Error(`invalid component id "${id}": expected kebab-case`);
  const m = loadManifest(repo);
  m.retired = (m.retired ?? []).filter((item) => item !== `${id}.mjs` && item !== `/tedy:${id}`);

  if (kind === "cli") {
    if (m.clis.some((c) => c.id === id)) throw new Error(`CLI "${id}" already exists in kit.manifest.json`);
    const modRel = `plugin/lib/${id}.mjs`;
    const shimRel = `plugin/scripts/${id}.mjs`;
    const testRel = `plugin/tests/${id}.test.mjs`;
    const modAbs = resolveInsideRepo(repo, modRel);
    const shimAbs = resolveInsideRepo(repo, shimRel);
    const testAbs = resolveInsideRepo(repo, testRel);
    if (!modAbs || !shimAbs || !testAbs) throw new Error(`scaffold path escapes repository: ${id}`);
    if (existsSync(modAbs)) throw new Error(`target module already exists: ${modRel}`);
    if (existsSync(shimAbs)) throw new Error(`target shim already exists: ${shimRel}`);
    writeFileSync(
      modAbs,
      [
        'import { pathToFileURL } from "node:url";',
        'import { exitAfterOutput } from "./cli-exit.mjs";',
        "",
        "export function run(argv = process.argv.slice(2)) {",
        '  if (argv.length === 1 && argv[0] === "--help") {',
        `    process.stdout.write("usage: ${id}.mjs [--help]\\n");`,
        "    return exitAfterOutput(0);",
        "  }",
        `  console.error("usage: ${id}.mjs [--help]");`,
        "  return exitAfterOutput(2);",
        "}",
        "",
        "if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();",
        "",
      ].join("\n"),
    );
    writeFileSync(shimAbs, `#!/usr/bin/env node\nimport { run } from "../lib/${id}.mjs";\nrun();\n`, { mode: 0o755 });
    chmodSync(shimAbs, 0o755);
    const created = [modRel, shimRel];
    if (!existsSync(testAbs)) {
      writeFileSync(
        testAbs,
        [
          'import "./test-isolation.mjs";',
          'import assert from "node:assert/strict";',
          'import { spawnSync } from "node:child_process";',
          'import { test } from "node:test";',
          "",
          `const CLI = new URL("../scripts/${id}.mjs", import.meta.url).pathname;`,
          "",
          `test("${id} prints usage on --help and exits 2 on invalid args", () => {`,
          '  assert.equal(spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" }).status, 0);',
          '  assert.equal(spawnSync(process.execPath, [CLI, "invalid"], { encoding: "utf8" }).status, 2);',
          "});",
          "",
        ].join("\n"),
      );
      created.push(testRel);
    }
    m.clis.push({ id, module: modRel });
    m.clis.sort((a, b) => a.id.localeCompare(b.id));
    saveManifest(repo, m);
    if (m.graph && existsSync(join(repo, m.graph))) writeKitGraph(repo);
    return { created, manifest: "kit.manifest.json" };
  }

  if (kind === "skill") {
    if (m.skills.some((s) => s.id === id)) throw new Error(`skill "${id}" already exists in kit.manifest.json`);
    const skillRel = `plugin/skills/${id}/SKILL.md`;
    const skillAbs = resolveInsideRepo(repo, skillRel);
    if (!skillAbs) throw new Error(`target skill escapes repository: ${skillRel}`);
    if (existsSync(skillAbs)) throw new Error(`target skill already exists: ${skillRel}`);
    mkdirSync(dirname(skillAbs), { recursive: true });
    writeFileSync(
      skillAbs,
      [
        "---",
        `name: ${id}`,
        `description: Run the ${id} workflow. Use when explicitly requested for ${id} tasks. Not for code implementation, PR review, PM tasks, QA runs, or infrastructure operations.`,
        "---",
        "",
        "Plugin root: `${CLAUDE_PLUGIN_ROOT}`. Use this absolute path wherever shared files say `<plugin>`; the variable is not set in Bash.",
        "",
        `You own the ${id} workflow for this session.`,
        "",
        "## Iron laws",
        "",
        "1. Verify claims with repository evidence before acting.",
        "",
        "## Not this skill",
        "",
        "Code implementation belongs to `/tedy:dev`.",
        "",
      ].join("\n"),
    );
    m.skills.push({ id, kind: "utility", path: skillRel, capChars: 9000 });
    m.skills.sort((a, b) => a.id.localeCompare(b.id));
    saveManifest(repo, m);
    if (m.graph && existsSync(join(repo, m.graph))) writeKitGraph(repo);
    return { created: [skillRel], manifest: "kit.manifest.json" };
  }

  throw new Error(`unsupported scaffold kind "${kind}": expected cli or skill`);
}

export function deleteComponent(repo, kind, id, { dryRun = false } = {}) {
  if (!KEBAB.test(id ?? "")) throw new Error(`invalid component id "${id}": expected kebab-case`);
  const m = loadManifest(repo);
  let ownedPaths = [];
  let retiredToken = "";

  if (kind === "cli") {
    const entry = m.clis.find((c) => c.id === id);
    if (!entry) throw new Error(`CLI "${id}" not found in kit.manifest.json`);
    ownedPaths = [entry.module, `plugin/scripts/${id}.mjs`, `plugin/tests/${id}.test.mjs`];
    retiredToken = `${id}.mjs`;
  } else if (kind === "skill") {
    const entry = m.skills.find((s) => s.id === id);
    if (!entry) throw new Error(`skill "${id}" not found in kit.manifest.json`);
    ownedPaths = [`plugin/skills/${id}`];
    retiredToken = `/tedy:${id}`;
  } else {
    throw new Error(`unsupported delete kind "${kind}": expected cli or skill`);
  }

  const baseReal = real(repo);
  const ownedAbs = ownedPaths.map((p) => {
    const abs = resolveInsideRepo(repo, p);
    if (!abs || real(abs) === baseReal) throw new Error(`owned path escapes repository: ${p}`);
    return abs;
  });
  const isOwned = (abs) => ownedAbs.some((own) => abs === own || abs.startsWith(`${own}${sep}`));
  const scanFiles = repoReferenceTargets(repo).filter((f) => !isOwned(f));

  const re = retiredRegexForToken(retiredToken);
  const dependents = [];
  for (const file of scanFiles) {
    readFileSync(file, "utf8").split("\n").forEach((line, idx) => {
      if (re.test(line)) dependents.push(`${relative(repo, file)}:${idx + 1}`);
    });
  }

  if (dryRun) return { ownedPaths, retiredToken, dependents };
  if (dependents.length) {
    throw new Error(`cannot delete ${kind} "${id}": referenced at ${dependents.slice(0, 10).join(", ")}`);
  }

  for (const abs of ownedAbs) {
    rmSync(abs, { recursive: true, force: true });
  }
  if (kind === "cli") m.clis = m.clis.filter((c) => c.id !== id);
  if (kind === "skill") m.skills = m.skills.filter((s) => s.id !== id);
  m.retired = [...new Set([...(m.retired ?? []), retiredToken])].sort();
  saveManifest(repo, m);
  if (m.graph && existsSync(join(repo, m.graph))) writeKitGraph(repo);
  return { removed: ownedPaths, retiredToken, dependents: [] };
}

function parseCliArgs(argv) {
  let repo = defaultRepo();
  let hasRepo = false;
  let topic = "";
  let json = false;
  let dryRun = false;
  let days = 7;
  let limit = 25;
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) return null;
      repo = resolve(next);
      hasRepo = true;
    } else if (arg === "--topic") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) return null;
      topic = next;
    } else if (arg === "--days") {
      const next = Number(argv[++i]);
      if (!Number.isFinite(next) || next < 1) return null;
      days = Math.floor(next);
    } else if (arg === "--limit") {
      const next = Number(argv[++i]);
      if (!Number.isFinite(next) || next < 1) return null;
      limit = Math.floor(next);
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("-")) {
      return null;
    } else {
      positional.push(arg);
    }
  }
  return { repo, hasRepo, topic, json, dryRun, days, limit, positional };
}

const USAGE =
  "usage: kit-ctl.mjs check [--repo <dir>] | inspect [--topic <words>] [--json] [--repo <dir>] | adr <id|path|topic> [--json] [--repo <dir>] | impact <path|id> [--json] [--repo <dir>] | graph-write [--repo <dir>] | map-html <out.html> [--repo <dir>] | trace-slice [--days <n>] [--limit <n>] [--json] | scaffold <cli|skill> <id> [--repo <dir>] | delete <cli|skill> <id> [--dry-run] [--repo <dir>]\n";

function formatAdrResult(res) {
  if (res.mode === "adr") {
    const a = res.adr;
    const lines = [
      `ADR ${a.id} [${a.authority.toUpperCase()}]: ${a.title} (${a.date ?? "n/a"})`,
      `file: ${a.file}`,
      `governing head(s): ${a.governingHeads.join(", ") || "none"}`,
      `predecessors modified: ${a.predecessors.map((p) => `${p.id} (${p.kind})`).join(", ") || "none"}`,
      `downstream successors: ${a.successors.map((s) => `${s.id} (${s.kind})`).join(", ") || "none"}`,
      `status: ${a.statusLine}`,
      ...(a.decisionBullets.length ? ["decisions:", ...a.decisionBullets.map((b) => `  - ${b}`)] : []),
      ...(a.livePaths.length ? [`live surfaces (${a.livePaths.length}): ${a.livePaths.join(", ")}`] : []),
      ...(a.historicalPaths.length
        ? [`historical/moved paths: ${a.historicalPaths.map((p) => `${p.from} -> ${p.to || p.tag || p.status}`).join(", ")}`]
        : []),
      ...Object.entries(res.overlappingSurfaces).map(
        ([surf, info]) => `  overlap on ${surf} (head ${info.headAdr}): co-owned with ${info.activeCoOwners.join(", ")}`,
      ),
    ];
    return `${lines.join("\n")}\n`;
  }
  if (res.mode === "surface") {
    const lines = [
      `surface: ${res.target}${res.movedFrom ? ` (moved from ${res.movedFrom.from} by ADR ${res.movedFrom.byAdr})` : ""}`,
      `owning living spec(s): ${res.livingSpecs.join(", ") || "none"}`,
      `governing head: ${res.headAdr ? `ADR ${res.headAdr.id} (${res.headAdr.title})` : "none"}`,
      `governing ADRs (${res.governingAdrs.length}):`,
      ...res.governingAdrs.map((a) => `  - ADR ${a.id}: ${a.title}`),
      `partially-amended ADRs (${res.partiallyAmendedAdrs.length}):`,
      ...res.partiallyAmendedAdrs.map((a) => `  - ADR ${a.id}: ${a.title} [modified by: ${a.overriddenOrAmendedBy.join(", ")}]`),
      `superseded/archived ADRs (${res.historicalAdrs.length}): ${res.historicalAdrs.map((a) => a.id).join(", ") || "none"}`,
      `covering tests (${res.coveringTests.length}): ${res.coveringTests.join(", ") || "none"}`,
    ];
    return `${lines.join("\n")}\n`;
  }
  const lines = [
    `topic query: "${res.query}"`,
    `active governing/amended matches (${res.activeMatches.length}):`,
    ...res.activeMatches.map(
      (m) => `  - ADR ${m.id} [${m.authority}, score=${m.score}, heads=${m.governingHeads.join(",")}]: ${m.title}`,
    ),
    ...(res.historicalMatches.length
      ? [
          `historical superseded/archived matches (do NOT apply as current rules):`,
          ...res.historicalMatches.map((h) => `  - ADR ${h.id} [${h.authority} -> heads=${h.replacedOrGovernedBy.join(",")}]: ${h.title}`),
        ]
      : []),
  ];
  return `${lines.join("\n")}\n`;
}

function formatImpactResult(res) {
  const lines = [
    `impact target: ${res.target}${res.movedFrom ? ` (moved from ${res.movedFrom.from} by ADR ${res.movedFrom.byAdr})` : ""}`,
    `living spec(s): ${res.livingSpecs.join(", ") || "none"}`,
    `governing ADR head: ${res.adrOverlap.headAdr ?? "none"} (governing: ${res.adrOverlap.governingAdrs.join(", ") || "none"}; amended: ${res.adrOverlap.partiallyAmendedAdrs.map((x) => x.id).join(", ") || "none"})`,
    `direct ESM importers (${res.directImporters.length}): ${res.directImporters.join(", ") || "none"}`,
    `transitive code dependents (${res.transitiveDependents.length}): ${res.transitiveDependents.join(", ") || "none"}`,
    `skill/agent/doc callers (${res.skillAndDocCallers.length}): ${res.skillAndDocCallers.join(", ") || "none"}`,
    `outbound callees/refs (${res.callees.length}): ${res.callees.join(", ") || "none"}`,
    `cross-host hook/compiler surfaces (${res.hostSurfaces.length}): ${res.hostSurfaces.join(", ") || "none"}`,
    `covering tests to run (${res.coveringTests.length}): ${res.coveringTests.join(", ") || "none"}`,
  ];
  return `${lines.join("\n")}\n`;
}

export function run(argv = process.argv.slice(2)) {
  if (argv.length === 0 || (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"))) {
    process.stdout.write(USAGE);
    return exitAfterOutput(argv.length === 0 ? 2 : 0);
  }
  const parsed = parseCliArgs(argv);
  if (!parsed || !parsed.positional.length) {
    console.error(USAGE.trim());
    return exitAfterOutput(2);
  }
  const [verb, ...rest] = parsed.positional;

  try {
    if (verb === "check") {
      if (rest.length || parsed.dryRun || parsed.topic) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const errors = checkKit(parsed.repo);
      if (errors.length) {
        for (const err of errors) console.error(`kit-ctl check: ${err}`);
        return exitAfterOutput(1);
      }
      process.stdout.write(`ok: kit.manifest.json matches ${parsed.repo}\n`);
      return exitAfterOutput(0);
    }
    if (verb === "inspect") {
      if (rest.length || parsed.dryRun) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const info = inspectKit(parsed.repo, { topic: parsed.topic });
      if (parsed.json) {
        process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
      } else {
        process.stdout.write(
          [
            `tedy-kit v${info.version} (claude >= ${info.hosts.claude.minVersion}, agy >= ${info.hosts.antigravity.minVersion})`,
            `components: ${info.counts.skills} skills, ${info.counts.agents} agents, ${info.counts.gates} gates, ${info.counts.hooks} hooks, ${info.counts.clis} CLIs, ${info.counts.trackers} trackers, ${info.counts.deployers} deployers, ${info.counts.specs} specs, ${info.counts.publicCards} public cards`,
            `overlays: privatePriorArt=${info.overlays.privatePriorArt}, personalDenylist=${info.overlays.personalDenylist} | stale TTL entries: ${info.staleKnowledgeCount}`,
            ...(info.staleKnowledgeError ? [`stale TTL error: ${info.staleKnowledgeError}`] : []),
            `tightest skills: ${info.skillBudgets.slice(0, 4).map((s) => `${s.id} (${s.chars}/${s.capChars}, ${s.headroom} left)`).join(", ")}`,
            `7d gate friction: ${Object.entries(info.recentGateFriction).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`,
            ...(info.ruleOverlaps.length ? [`rule overlaps: ${info.ruleOverlaps.join(" | ")}`] : []),
            ...(info.topicMatches
              ? [
                  `ADR-0007 matches: ${info.topicMatches.rejectedAdr0007.length}`,
                  ...info.topicMatches.rejectedAdr0007.map((l) => `  ${l}`),
                  `living spec matches: ${info.topicMatches.livingSpecs.length}`,
                  ...info.topicMatches.livingSpecs.slice(0, 5).map((l) => `  ${l}`),
                  `public prior-art matches: ${info.topicMatches.publicPriorArt.length}`,
                  ...info.topicMatches.publicPriorArt.slice(0, 5).map((l) => `  ${l}`),
                  ...(info.overlays.privatePriorArt
                    ? [
                        `private agenda/index matches: ${info.topicMatches.privateAgenda.length} agenda, ${info.topicMatches.privateIndex.length} notes`,
                        ...info.topicMatches.privateAgenda.slice(0, 4).map((l) => `  ${l}`),
                      ]
                    : []),
                ]
              : []),
          ].join("\n") + "\n",
        );
      }
      return exitAfterOutput(0);
    }
    if (verb === "adr") {
      if (!rest.length || parsed.dryRun || parsed.topic) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const graph = loadOrBuildGraph(parsed.repo);
      const res = queryAdrGraph(graph, rest.join(" "));
      process.stdout.write(parsed.json ? `${JSON.stringify(res, null, 2)}\n` : formatAdrResult(res));
      return exitAfterOutput(0);
    }
    if (verb === "impact") {
      if (rest.length !== 1 || parsed.dryRun || parsed.topic) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const graph = loadOrBuildGraph(parsed.repo);
      const res = queryImpact(graph, rest[0]);
      process.stdout.write(parsed.json ? `${JSON.stringify(res, null, 2)}\n` : formatImpactResult(res));
      return exitAfterOutput(0);
    }
    if (verb === "graph-write") {
      if (rest.length || parsed.dryRun || parsed.topic || parsed.json) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const out = writeKitGraph(parsed.repo);
      process.stdout.write(`wrote ${out.path} (${out.adrs} ADRs, ${out.edges} edges)\n`);
      return exitAfterOutput(0);
    }
    if (verb === "map-html") {
      if (rest.length !== 1 || parsed.dryRun || parsed.topic || parsed.json) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const outFile = resolve(rest[0]);
      const graph = loadOrBuildGraph(parsed.repo);
      const manifest = loadManifest(parsed.repo);
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, renderKitMapHtml(graph, manifest));
      process.stdout.write(`wrote ${outFile}\n`);
      return exitAfterOutput(0);
    }
    if (verb === "trace-slice") {
      if (rest.length || parsed.dryRun || parsed.topic || parsed.hasRepo) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const slice = traceSlice(stateDir(), { days: parsed.days, limit: parsed.limit });
      if (parsed.json) {
        process.stdout.write(`${JSON.stringify(slice, null, 2)}\n`);
      } else {
        process.stdout.write(
          [
            `window: ${slice.windowDays}d (since ${slice.since})`,
            `counts: ${Object.entries(slice.countsByHook).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`,
            ...slice.rawFailureEvents.map((e) => `  [${e.at}] ${e.hook} (${e.decision}) ${e.tool}: ${e.reason}`),
          ].join("\n") + "\n",
        );
      }
      return exitAfterOutput(0);
    }
    if (verb === "scaffold") {
      if (rest.length !== 2 || parsed.dryRun || parsed.topic || parsed.json) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const [kind, id] = rest;
      const out = scaffoldComponent(parsed.repo, kind, id);
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      return exitAfterOutput(0);
    }
    if (verb === "delete") {
      if (rest.length !== 2 || parsed.topic || parsed.json) {
        console.error(USAGE.trim());
        return exitAfterOutput(2);
      }
      const [kind, id] = rest;
      const out = deleteComponent(parsed.repo, kind, id, { dryRun: parsed.dryRun });
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      return exitAfterOutput(0);
    }
    console.error(`unknown subcommand "${verb}"`);
    return exitAfterOutput(2);
  } catch (error) {
    console.error(`kit-ctl: ${error.message}`);
    return exitAfterOutput(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

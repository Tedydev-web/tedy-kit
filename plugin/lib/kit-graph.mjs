import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";
import {
  analyzeImportCycles,
  compareArchitectureDrift,
  findPartialInitCandidates,
  indexPathEdges,
  partitionSccEdges,
  shortestDirectedCycle,
} from "./cycle-witness.mjs";

export {
  analyzeImportCycles,
  compareArchitectureDrift,
  findPartialInitCandidates,
  indexPathEdges,
  partitionSccEdges,
  shortestDirectedCycle,
};

export const MOVED_ADR_PATHS = {
  "plugin/skills/dev/references/running-the-app.md": { status: "moved", to: "plugin/shared/running-the-app.md", byAdr: "0061" },
  "plugin/skills/dev/references/browser-driver.md": { status: "moved", to: "plugin/shared/browser-driver.md", byAdr: "0061" },
};

const SKIP_DIRS = new Set([".git", "node_modules", "results"]);
const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "only", "when", "what", "where", "which", "does", "how"]);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function normalizeAdrId(raw) {
  const s = String(raw ?? "").trim();
  const m = /^(?:ADR[-\s]*)?(\d{1,4})$/i.exec(s);
  return m ? m[1].padStart(4, "0") : null;
}

function extractAdrIdsFromText(text, selfId) {
  const out = new Set();
  for (const m of text.matchAll(/\b(?:ADR[-\s]*(\d{4})|(\d{4})-[a-z0-9][a-z0-9-]*\.md)\b/gi)) {
    const id = (m[1] || m[2]).padStart(4, "0");
    if (id !== selfId) out.add(id);
  }
  for (const m of text.matchAll(/\b(?:by|of|behind)\s+(00\d{2})\b/gi)) {
    const id = m[1];
    if (id !== selfId) out.add(id);
  }
  return [...out].sort();
}

function splitStatusClauses(statusLine) {
  return statusLine.replace(/^Status:\s*/i, "").split(/(?:;|\.(?=\s|$))\s*/);
}

function parseOutboundStatusRelations(statusLine, selfId) {
  const edges = [];
  const seen = new Set();
  for (const rawClause of splitStatusClauses(statusLine)) {
    const subClauses = rawClause.split(/,?\s*\band\s+(?=(?:supersedes|amends|reverses|refines|extends|archives|moves|changes|keeps)\b)/i);
    for (const clause of subClauses) {
      if (/^\s*keeps\b/i.test(clause)) continue;
      let kind = null;
      if (/\bsupersedes\b(?!\s+by\b)/i.test(clause)) kind = "supersedes";
      else if (/\breverses\b(?!\s+no\s+earlier\b)(?!\s+by\b)/i.test(clause)) kind = "reverses";
      else if (/\barchives\b(?!\s+by\b)/i.test(clause)) kind = "archives";
      else if (/\brefines\b(?!\s+by\b)/i.test(clause)) kind = "refines";
      else if (/\b(?:amends|changes\s+one\s+point\s+of|moves\s+the\s+(?:app\s+run|page))\b(?!\s+by\b)/i.test(clause)) kind = "amends";
      else if (/\b(?:extends|adds\s+a\s+fifth\s+role\s+skill)\b(?!\s+by\b)/i.test(clause)) kind = "extends";
      if (!kind) continue;
      const cleaned = clause.replace(/\([^)]*\bremoved\s+by\b[^)]*\)/gi, "");
      for (const target of extractAdrIdsFromText(cleaned, selfId)) {
        const key = `${kind}:${target}`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push({ source: selfId, target, kind, clause: clause.trim().slice(0, 180) });
        }
      }
    }
  }
  return edges;
}

function parseInboundStatusRelations(statusLine, selfId) {
  const edges = [];
  const seen = new Set();
  const passivePattern = /\b(superseded(?:\s+in\s+[^,;()]+)?|amended(?:\s+in\s+[^,;()]+)?(?:\s+and\s+extended)?|refined(?:\s+and\s+amended)?|extended|reversed(?:\s+in\s+[^,;()]+)?|archived(?:\s+\d{4}-\d{2}-\d{2})?)\s+by\b([^;]*)/gi;
  for (const rawClause of splitStatusClauses(statusLine)) {
    const cleanedClause = rawClause.replace(/\([^)]*\bremoved\s+by\b[^)]*\)/gi, "");
    for (const m of cleanedClause.matchAll(passivePattern)) {
      const verb = m[1].toLowerCase();
      const tail = m[2] ?? "";
      let kind = "amends";
      if (verb.startsWith("superseded")) kind = "supersedes";
      else if (verb.startsWith("reversed")) kind = "reverses";
      else if (verb.startsWith("archived")) kind = "archives";
      else if (verb === "refined") kind = "refines";
      else if (verb === "extended") kind = "extends";
      for (const actor of extractAdrIdsFromText(`by ${tail}`, selfId)) {
        const key = `${actor}:${kind}`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push({ source: actor, target: selfId, kind, clause: `${m[1]} by ${tail.trim()}`.slice(0, 180) });
        }
      }
    }
  }
  return edges;
}

function classifyAuthority(id, statusLine, inboundEdges) {
  const rest = statusLine.replace(/^Status:\s*/i, "").trim();
  if (/^superseded\s+by\b/i.test(rest) || id === "0021") return "superseded";
  if (/^archived\b/i.test(rest)) return "archived";
  if (/;\s*archived\s+\d{4}-\d{2}-\d{2}:/i.test(rest) && !/\bstay\s+in\b/i.test(rest)) return "archived";
  const hasOverridingInbound = inboundEdges.some((e) => ["supersedes", "amends", "reverses", "archives"].includes(e.kind));
  if (hasOverridingInbound || /\bstay\s+in\b/i.test(rest)) return "partially-amended";
  return "governing";
}

function extractDecisionBullets(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^##\s+(?:Decision|Decisions)\b/i.test(l.trim()));
  const slice = start === -1 ? lines.slice(4, 45) : lines.slice(start + 1);
  const bullets = [];
  let inFence = false;
  for (const line of slice) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (start !== -1 && /^##\s+/.test(line)) break;
    const m = /^\s*(?:\d+\.|-)\s+(.+)$/.exec(line);
    if (m) {
      const clean = m[1].replace(/\s+/g, " ").trim();
      if (clean.length >= 12) bullets.push(clean.slice(0, 180));
    }
    if (bullets.length >= 6) break;
  }
  return bullets;
}

export function parseAdrRecord(file, text) {
  const id = file.slice(0, 4);
  const lines = text.split("\n");
  const title = (lines[0] ?? "").replace(/^#\s*(?:ADR[-\s]*)?\d{4}:\s*/i, "").replace(/^#\s*/, "").trim();
  const statusLine = lines.find((l) => /^Status:/i.test(l.trim())) ?? "";
  const date = statusLine.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? null;
  const posRaw = lines.find((l) => /^position:\s*/.test(l.trim())) ?? "";
  const position = posRaw ? posRaw.replace(/^position:\s*/, "").split(/\s+/)[0] : null;
  const outboundEdges = parseOutboundStatusRelations(statusLine, id);
  const inboundEdges = parseInboundStatusRelations(statusLine, id);
  const authority = classifyAuthority(id, statusLine, inboundEdges);
  const statusReferencedIds = extractAdrIdsFromText(statusLine, id);
  const bodyReferencedIds = extractAdrIdsFromText(text, id);
  const decisionBullets = extractDecisionBullets(text);

  const rawPaths = new Set();
  const decisionIdx = lines.findIndex((l) => /^##\s+(?:Decision|Decisions)\b/i.test(l.trim()));
  const priorArtIdx = lines.findIndex((l) => /^##\s+Prior art\b/i.test(l.trim()));
  const governingText =
    decisionIdx === -1
      ? lines.slice(0, priorArtIdx === -1 ? undefined : priorArtIdx).join("\n")
      : lines.slice(decisionIdx, priorArtIdx === -1 ? undefined : priorArtIdx).join("\n");

  for (const m of governingText.matchAll(/`((?:plugin\/|scripts\/|docs\/specs\/|kit\.manifest\.json|AGENTS\.md|CLAUDE\.md)[A-Za-z0-9_./-]*)`/g)) {
    const p = m[1].replace(/:\d+(?:-\d+)?$/, "");
    if (p && !p.endsWith("...")) rawPaths.add(p);
  }
  for (const m of governingText.matchAll(/`((?:gates|lib|skills|agents|hooks|shared|trackers|deployers)\/[A-Za-z0-9_./-]+)`/g)) {
    rawPaths.add(`plugin/${m[1].replace(/:\d+(?:-\d+)?$/, "")}`);
  }

  const mentionedPaths = [...rawPaths].sort();
  return {
    id,
    file: `docs/adr/${file}`,
    title,
    date,
    authority,
    position,
    statusLine,
    decisionBullets,
    outboundEdges,
    inboundEdges,
    statusReferencedIds,
    bodyReferencedIds,
    mentionedPaths,
  };
}

export function checkAdrSymmetry(adrDir) {
  if (!existsSync(adrDir)) return [];
  const files = readdirSync(adrDir).filter((f) => /^\d{4}-[a-z0-9-]+\.md$/.test(f)).sort();
  const records = files.map((f) => parseAdrRecord(f, readFileSync(join(adrDir, f), "utf8")));
  const byId = new Map(records.map((r) => [r.id, r]));
  const errors = [];
  for (const rec of records) {
    for (const edge of rec.outboundEdges) {
      const target = byId.get(edge.target);
      if (!target) {
        errors.push(`ADR ${rec.id} (${edge.kind}) references missing ADR ${edge.target}`);
        continue;
      }
      if (!target.statusReferencedIds.includes(rec.id)) {
        errors.push(
          `ADR ${rec.id} declares "${edge.kind} ADR ${edge.target}" (${edge.clause}), but docs/adr/${basename(target.file)} Status line does not reference ADR ${rec.id}`,
        );
      }
    }
    for (const edge of rec.inboundEdges) {
      const actor = byId.get(edge.source);
      if (!actor) {
        errors.push(`ADR ${rec.id} Status references missing successor ADR ${edge.source}`);
        continue;
      }
      if (!actor.statusReferencedIds.includes(rec.id)) {
        errors.push(
          `ADR ${rec.id} Status declares "${edge.clause}" (ADR ${edge.source}), but docs/adr/${basename(actor.file)} Status line does not reference ADR ${rec.id}`,
        );
      }
    }
  }
  return errors;
}

function walkRepoFiles(dir, predicate = () => true, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkRepoFiles(full, predicate, out);
    else if (entry.isFile() && predicate(full)) out.push(full);
  }
  return out;
}

function collectGitAdrHistory(repo, fallback = {}) {
  const map = new Map();
  const addIds = (rel, ids) => {
    if (!rel.startsWith("plugin/") && !rel.startsWith("scripts/") && !rel.startsWith("docs/specs/") && rel !== "kit.manifest.json") return;
    if (!existsSync(join(repo, rel))) return;
    if (!map.has(rel)) map.set(rel, new Set());
    for (const id of ids) {
      if (/^\d{4}$/.test(id)) map.get(rel).add(id);
    }
  };

  for (const [rel, ids] of Object.entries(fallback ?? {})) {
    if (Array.isArray(ids)) addIds(rel, ids);
  }

  if (existsSync(join(repo, ".git"))) {
    try {
      const raw = execFileSync(
        "git",
        ["-C", repo, "log", "v0.44.0", "--format=COMMIT %H %(trailers:key=ADR,valueonly,separator=%x2c)", "--name-only"],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
      );
      let activeAdrs = [];
      for (const line of raw.split("\n")) {
        if (line.startsWith("COMMIT ")) {
          const trailerPart = line.slice(48);
          activeAdrs = trailerPart.split(",").map((x) => x.trim()).filter((x) => /^\d{4}$/.test(x));
        } else if (line.trim() && activeAdrs.length) {
          addIds(line.trim(), activeAdrs);
        }
      }
    } catch {}
  }

  const out = {};
  for (const [rel, set] of [...map.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    if (set.size) out[rel] = [...set].sort();
  }
  return out;
}

export function scanModuleAndContractEdges(repo) {
  const edges = [];
  const addEdge = (from, to, kind) => {
    if (from && to && from !== to) edges.push({ from, to, kind });
  };

  const codeFiles = [
    ...walkRepoFiles(join(repo, "plugin"), (f) => f.endsWith(".mjs")),
    ...walkRepoFiles(join(repo, "scripts"), (f) => f.endsWith(".mjs")),
    ...walkRepoFiles(join(repo, "bin"), (f) => f.endsWith(".mjs")),
  ];
  for (const abs of codeFiles) {
    const fromRel = relative(repo, abs);
    const text = readFileSync(abs, "utf8");
    for (const m of text.matchAll(/(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+\.mjs)["']/g)) {
      const resolved = relative(repo, resolve(dirname(abs), m[1]));
      if (existsSync(join(repo, resolved))) {
        addEdge(fromRel, resolved, fromRel.startsWith("plugin/tests/") ? "tests" : "imports");
      }
    }
    for (const m of text.matchAll(/\bimport\(\s*["'](\.[^"']+\.mjs)["']\s*\)/g)) {
      const resolved = relative(repo, resolve(dirname(abs), m[1]));
      if (existsSync(join(repo, resolved))) {
        addEdge(fromRel, resolved, fromRel.startsWith("plugin/tests/") ? "tests" : "dynamic-imports");
      }
    }
    if (fromRel.startsWith("plugin/lib/")) {
      for (const m of text.matchAll(/["']([a-z][a-z0-9-]*\.mjs)["']/g)) {
        const candidate = `plugin/scripts/${m[1]}`;
        if (existsSync(join(repo, candidate))) addEdge(fromRel, candidate, "cli-call");
      }
    }
    if (fromRel.startsWith("plugin/tests/")) {
      for (const m of text.matchAll(/new URL\(["'](\.[^"']+\.(?:mjs|md|json))["']/g)) {
        const resolved = relative(repo, resolve(dirname(abs), m[1]));
        if (existsSync(join(repo, resolved))) addEdge(fromRel, resolved, "tests");
      }
      for (const m of text.matchAll(/["']((?:plugin|scripts|docs\/specs)\/[A-Za-z0-9_./-]+\.(?:mjs|md|json|sh|yml))["']/g)) {
        if (existsSync(join(repo, m[1]))) addEdge(fromRel, m[1], "tests");
      }
    }
  }

  const mdAndJsonFiles = [
    ...walkRepoFiles(join(repo, "plugin/skills"), (f) => f.endsWith(".md")),
    ...walkRepoFiles(join(repo, "plugin/agents"), (f) => f.endsWith(".md")),
    ...walkRepoFiles(join(repo, "plugin/shared"), (f) => f.endsWith(".md")),
    ...walkRepoFiles(join(repo, "docs/specs"), (f) => f.endsWith(".md")),
    ...[join(repo, "plugin/hooks/hooks.json"), join(repo, "AGENTS.md")].filter((f) => existsSync(f)),
  ];
  for (const abs of mdAndJsonFiles) {
    const fromRel = relative(repo, abs);
    const text = readFileSync(abs, "utf8");
    for (const m of text.matchAll(/(?:\$\{CLAUDE_PLUGIN_ROOT\}|<plugin>)\/([A-Za-z0-9_./-]+\.(?:mjs|md|json|sh|yml))/g)) {
      const target = `plugin/${m[1]}`;
      if (existsSync(join(repo, target))) {
        addEdge(fromRel, target, target.endsWith(".mjs") ? "cli-call" : "markdown-ref");
      }
    }
    for (const m of text.matchAll(/\b((?:plugin|scripts|docs\/specs)\/[A-Za-z0-9_./-]+\.(?:mjs|md|json|sh|yml))\b/g)) {
      if (existsSync(join(repo, m[1]))) {
        const kind = fromRel.startsWith("docs/specs/") ? "specifies" : m[1].endsWith(".mjs") ? "cli-call" : "markdown-ref";
        addEdge(fromRel, m[1], kind);
      }
    }
    if (fromRel.startsWith("plugin/skills/")) {
      const skillDir = dirname(abs);
      for (const m of text.matchAll(/\b(references\/[A-Za-z0-9_.-]+\.md)\b/g)) {
        const target = relative(repo, join(skillDir, m[1]));
        if (existsSync(join(repo, target))) addEdge(fromRel, target, "markdown-ref");
      }
    }
  }

  const unique = new Map();
  for (const e of edges) unique.set(`${e.from}|${e.to}|${e.kind}`, e);
  return [...unique.values()].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind));
}

export function buildKitGraph(repo, { existingGraph = null } = {}) {
  const adrDir = join(repo, "docs/adr");
  const adrFiles = existsSync(adrDir) ? readdirSync(adrDir).filter((f) => /^\d{4}-[a-z0-9-]+\.md$/.test(f)).sort() : [];
  const rawAdrs = adrFiles.map((f) => parseAdrRecord(f, readFileSync(join(adrDir, f), "utf8")));
  const byId = new Map(rawAdrs.map((r) => [r.id, r]));

  const edgeMap = new Map();
  for (const r of rawAdrs) {
    for (const e of [...r.outboundEdges, ...r.inboundEdges]) {
      const key = `${e.source}|${e.target}|${e.kind}`;
      if (!edgeMap.has(key)) edgeMap.set(key, { source: e.source, target: e.target, kind: e.kind, clause: e.clause });
    }
  }
  const adrEdges = [...edgeMap.values()].sort((a, b) => cmp(a.source, b.source) || cmp(a.target, b.target) || cmp(a.kind, b.kind));

  const successorsOf = new Map(rawAdrs.map((r) => [r.id, []]));
  const predecessorsOf = new Map(rawAdrs.map((r) => [r.id, []]));
  for (const e of adrEdges) {
    if (predecessorsOf.has(e.source)) predecessorsOf.get(e.source).push({ id: e.target, kind: e.kind });
    if (successorsOf.has(e.target)) successorsOf.get(e.target).push({ id: e.source, kind: e.kind });
  }

  function resolveGoverningHeads(startId) {
    const heads = new Set();
    const visited = new Set();
    const stack = [startId];
    while (stack.length) {
      const cur = stack.pop();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const rec = byId.get(cur);
      if (!rec) continue;
      if (rec.authority === "governing") heads.add(cur);
      const overridingSuccs = (successorsOf.get(cur) ?? []).filter((s) => ["supersedes", "amends", "reverses", "refines", "archives"].includes(s.kind));
      for (const s of overridingSuccs) stack.push(s.id);
    }
    if (!heads.size) {
      const startRec = byId.get(startId);
      if (startRec && startRec.authority === "partially-amended") heads.add(startId);
    }
    return [...heads].sort((a, b) => cmp(b, a));
  }

  const gitHistoryAdrs = collectGitAdrHistory(repo, existingGraph?.gitHistoryAdrs ?? {});
  const surfaceAdrSets = new Map();
  const addSurfaceAdr = (surface, id) => {
    if (!existsSync(join(repo, surface))) return;
    if (!surfaceAdrSets.has(surface)) surfaceAdrSets.set(surface, new Set());
    surfaceAdrSets.get(surface).add(id);
  };

  for (const [surface, list] of Object.entries(gitHistoryAdrs)) {
    for (const id of list) if (byId.has(id)) addSurfaceAdr(surface, id);
  }

  const adrs = rawAdrs.map((r) => {
    const resolvedPaths = [];
    const historicalPaths = [];
    for (const p of r.mentionedPaths) {
      if (existsSync(join(repo, p))) {
        resolvedPaths.push(p);
        addSurfaceAdr(p, r.id);
      } else if (MOVED_ADR_PATHS[p]) {
        const mv = MOVED_ADR_PATHS[p];
        historicalPaths.push({ from: p, ...mv });
        if (mv.to && existsSync(join(repo, mv.to))) {
          resolvedPaths.push(mv.to);
          addSurfaceAdr(mv.to, r.id);
        }
      } else {
        const archiveTag = r.statusLine.match(/`(archive\/[A-Za-z0-9._-]+)`/)?.[1];
        historicalPaths.push(archiveTag ? { from: p, status: "archived", tag: archiveTag } : { from: p, status: "retired" });
      }
    }
    return {
      id: r.id,
      file: r.file,
      title: r.title,
      date: r.date,
      authority: r.authority,
      position: r.position,
      statusLine: r.statusLine,
      decisionBullets: r.decisionBullets,
      predecessors: predecessorsOf.get(r.id) ?? [],
      successors: successorsOf.get(r.id) ?? [],
      governingHeads: resolveGoverningHeads(r.id),
      livePaths: [...new Set(resolvedPaths)].sort(),
      historicalPaths,
    };
  });

  const adrById = new Map(adrs.map((a) => [a.id, a]));
  const moduleEdges = scanModuleAndContractEdges(repo);

  const surfaceOverlaps = {};
  for (const [surface, set] of [...surfaceAdrSets.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const allIds = [...set].sort((a, b) => cmp(b, a));
    const governingAdrs = allIds.filter((id) => adrById.get(id)?.authority === "governing");
    const partiallyAmendedAdrs = allIds
      .filter((id) => adrById.get(id)?.authority === "partially-amended")
      .map((id) => ({
        id,
        overriddenOrAmendedBy: (adrById.get(id)?.successors ?? []).map((s) => `${s.id} (${s.kind})`),
      }));
    const historicalAdrs = allIds.filter((id) => ["superseded", "archived"].includes(adrById.get(id)?.authority));
    surfaceOverlaps[surface] = {
      totalAdrs: allIds.length,
      headAdr: governingAdrs[0] ?? partiallyAmendedAdrs[0]?.id ?? allIds[0] ?? null,
      governingAdrs,
      partiallyAmendedAdrs,
      historicalAdrs,
    };
  }

  const cycleReport = analyzeImportCycles(moduleEdges);
  const cycles = cycleReport.eagerCycles.map((c) => c.nodes);
  const cycleWitnesses = cycleReport.eagerCycles.map((c) => c.witness).filter(Boolean);
  const boundaries = moduleBoundaryErrors(moduleEdges);
  const concentrationFull = moduleConcentrationMetrics(moduleEdges);
  const health = {
    cycles,
    cycleWitnesses,
    boundaries,
    concentration: {
      totalModules: concentrationFull.totalModules,
      sharedKernelExemptCount: concentrationFull.rows.filter((r) => r.sharedKernelExempt).length,
      hotspots: concentrationFull.hotspots,
    },
  };

  return {
    schemaVersion: 1,
    adrs,
    adrEdges,
    movedPaths: MOVED_ADR_PATHS,
    gitHistoryAdrs,
    surfaceOverlaps,
    moduleEdges,
    health,
  };
}

export function collectGitFreshness(repo, { expectedHead = "", scopePath = "." } = {}) {
  const root = resolve(String(repo ?? "."));
  const env = scrubGitEnv(process.env, { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" });
  const runGit = (args) =>
    execFileSync("git", [...SAFE_GIT_FLAGS, "-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env,
      timeout: 5000,
    }).trim();

  let headSha = "";
  try {
    headSha = runGit(["rev-parse", "HEAD"]);
  } catch {
    return {
      status: "unknown",
      reason: "git-head-unavailable",
      headSha: "",
      headShort: "",
      expectedHead: String(expectedHead ?? ""),
      expectedSha: "",
      relation: "unknown",
      behindCount: 0,
      aheadCount: 0,
      dirtyCount: 0,
      dirtyFiles: [],
    };
  }
  const headShort = headSha.slice(0, 8);
  const rawScope = String(scopePath || ".");
  const resolvedScope = resolve(root, rawScope);
  if (resolvedScope !== root && !resolvedScope.startsWith(`${root}/`) && !resolvedScope.startsWith(`${root}\\`)) {
    return {
      status: "unknown",
      reason: "invalid-scope-path",
      headSha,
      headShort,
      expectedHead: String(expectedHead ?? ""),
      expectedSha: "",
      relation: "unknown",
      behindCount: 0,
      aheadCount: 0,
      dirtyCount: 0,
      dirtyFiles: [],
    };
  }
  const safeScope = relative(root, resolvedScope) || ".";
  let dirtyFiles = [];
  let dirtyCount = 0;
  try {
    const statusRaw = execFileSync("git", [...SAFE_GIT_FLAGS, "-C", root, "status", "--porcelain", "--", safeScope], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env,
      timeout: 5000,
    });
    const lines = statusRaw
      .split("\n")
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => l.length >= 4);
    dirtyCount = lines.length;
    dirtyFiles = lines.slice(0, 20).map((l) => l.slice(3).trim());
  } catch {
    return {
      status: "unknown",
      reason: "git-status-failed",
      headSha,
      headShort,
      expectedHead: String(expectedHead ?? ""),
      expectedSha: "",
      relation: "unknown",
      behindCount: 0,
      aheadCount: 0,
      dirtyCount: 0,
      dirtyFiles: [],
    };
  }

  let expectedSha = headSha;
  const cleanExpected = String(expectedHead ?? "").trim();
  if (cleanExpected) {
    if (cleanExpected.startsWith("-")) {
      return {
        status: "unknown",
        reason: "expected-commit-unavailable",
        headSha,
        headShort,
        expectedHead: cleanExpected,
        expectedSha: "",
        relation: "unknown",
        behindCount: 0,
        aheadCount: 0,
        dirtyCount,
        dirtyFiles,
      };
    }
    try {
      expectedSha = runGit(["rev-parse", "--verify", `${cleanExpected}^{commit}`]);
    } catch {
      return {
        status: "unknown",
        reason: "expected-commit-unavailable",
        headSha,
        headShort,
        expectedHead: cleanExpected,
        expectedSha: "",
        relation: "unknown",
        behindCount: 0,
        aheadCount: 0,
        dirtyCount,
        dirtyFiles,
      };
    }
  }

  if (expectedSha && expectedSha !== headSha) {
    let aheadCount = 0;
    let behindCount = 0;
    try {
      const counts = runGit(["rev-list", "--left-right", "--count", `${expectedSha}...${headSha}`]).split(/\s+/);
      aheadCount = Number(counts[0] ?? 0) || 0;
      behindCount = Number(counts[1] ?? 0) || 0;
    } catch {
      return {
        status: "unknown",
        reason: "git-rev-list-failed",
        headSha,
        headShort,
        expectedHead: cleanExpected,
        expectedSha,
        relation: "unknown",
        behindCount: 0,
        aheadCount: 0,
        dirtyCount,
        dirtyFiles,
      };
    }
    const relation = behindCount > 0 && aheadCount > 0 ? "diverged" : behindCount > 0 ? "behind" : "ahead";
    return {
      status: "stale",
      reason: `snapshot-${relation}`,
      headSha,
      headShort,
      expectedHead: cleanExpected,
      expectedSha,
      relation,
      behindCount,
      aheadCount,
      dirtyCount,
      dirtyFiles,
    };
  }

  if (dirtyCount > 0) {
    return {
      status: "dirty",
      reason: "working-tree-dirty",
      headSha,
      headShort,
      expectedHead: cleanExpected,
      expectedSha,
      relation: "dirty",
      behindCount: 0,
      aheadCount: 0,
      dirtyCount,
      dirtyFiles,
    };
  }

  return {
    status: "fresh",
    reason: "current",
    headSha,
    headShort,
    expectedHead: cleanExpected,
    expectedSha,
    relation: "current",
    behindCount: 0,
    aheadCount: 0,
    dirtyCount: 0,
    dirtyFiles: [],
  };
}

export function queryImpact(graph, rawTarget) {
  const target = String(rawTarget ?? "").trim().replace(/^\.\//, "");
  const moved = graph.movedPaths[target];
  const resolvedTarget = moved?.to ?? target;

  const matchingPaths = new Set();
  for (const s of Object.keys(graph.surfaceOverlaps)) {
    if (s === resolvedTarget || basename(s) === resolvedTarget || basename(s, ".mjs") === resolvedTarget || s === `plugin/skills/${resolvedTarget}/SKILL.md`) {
      matchingPaths.add(s);
    }
  }
  for (const e of graph.moduleEdges) {
    for (const node of [e.from, e.to]) {
      if (node === resolvedTarget || basename(node) === resolvedTarget || basename(node, ".mjs") === resolvedTarget || node === `plugin/skills/${resolvedTarget}/SKILL.md`) {
        matchingPaths.add(node);
      }
    }
  }

  const primary = matchingPaths.has(resolvedTarget) ? resolvedTarget : [...matchingPaths][0] ?? resolvedTarget;
  const isCodeImport = (kind) => kind === "imports" || kind === "dynamic-imports";
  const directImporters = graph.moduleEdges.filter((e) => e.to === primary && isCodeImport(e.kind)).map((e) => e.from);
  const callees = graph.moduleEdges.filter((e) => e.from === primary && (isCodeImport(e.kind) || e.kind === "markdown-ref" || e.kind === "cli-call")).map((e) => `${e.to} (${e.kind})`);
  const skillAndDocCallers = graph.moduleEdges.filter((e) => e.to === primary && (e.kind === "markdown-ref" || e.kind === "cli-call")).map((e) => `${e.from} (${e.kind})`);
  const livingSpecs = graph.moduleEdges.filter((e) => e.to === primary && e.kind === "specifies").map((e) => e.from);

  const transitive = new Set(directImporters.filter((p) => p !== primary));
  const queue = [...transitive];
  while (queue.length) {
    const cur = queue.shift();
    for (const e of graph.moduleEdges) {
      if (e.to === cur && e.from !== primary && (isCodeImport(e.kind) || e.kind === "cli-call") && !e.from.startsWith("plugin/tests/") && !transitive.has(e.from)) {
        transitive.add(e.from);
        queue.push(e.from);
      }
    }
  }

  const coveringTests = new Set(
    graph.moduleEdges
      .filter((e) => (e.to === primary || transitive.has(e.to)) && e.kind === "tests")
      .map((e) => e.from),
  );
  const hostSurfaces = [...transitive, ...skillAndDocCallers.map((x) => x.split(" ")[0])].filter((p) =>
    p.includes("antigravity-") || p.includes("hooks.json") || p.includes("gate-dispatch") || p.includes("session-hooks") || p.includes("script-contracts"),
  );

  return {
    requested: rawTarget,
    ...(moved ? { movedFrom: { from: target, ...moved } } : {}),
    target: primary,
    livingSpecs: [...new Set(livingSpecs)].sort(),
    directImporters: [...new Set(directImporters)].sort(),
    transitiveDependents: [...transitive].sort(),
    skillAndDocCallers: [...new Set(skillAndDocCallers)].sort(),
    callees: [...new Set(callees)].sort(),
    hostSurfaces: [...new Set(hostSurfaces)].sort(),
    coveringTests: [...coveringTests].sort(),
    adrOverlap: graph.surfaceOverlaps[primary] ?? { totalAdrs: 0, headAdr: null, governingAdrs: [], partiallyAmendedAdrs: [], historicalAdrs: [] },
  };
}

export function queryAdrGraph(graph, rawQuery) {
  const q = String(rawQuery ?? "").trim();
  const adrId = normalizeAdrId(q);
  const adrById = new Map(graph.adrs.map((a) => [a.id, a]));

  if (adrId && adrById.has(adrId)) {
    const adr = adrById.get(adrId);
    const coTouched = new Map();
    for (const p of adr.livePaths) {
      const ov = graph.surfaceOverlaps[p];
      if (!ov) continue;
      const others = [...ov.governingAdrs, ...ov.partiallyAmendedAdrs.map((x) => x.id)].filter((id) => id !== adrId);
      if (others.length) coTouched.set(p, { headAdr: ov.headAdr, activeCoOwners: others.slice(0, 10) });
    }
    return {
      mode: "adr",
      adr,
      overlappingSurfaces: Object.fromEntries(coTouched),
    };
  }

  const cleanPath = q.replace(/^\.\//, "");
  if (graph.movedPaths[cleanPath] || graph.surfaceOverlaps[cleanPath] || Object.keys(graph.surfaceOverlaps).some((k) => basename(k) === cleanPath)) {
    const impact = queryImpact(graph, cleanPath);
    const enrich = (id) => {
      const a = adrById.get(id);
      return a ? { id: a.id, authority: a.authority, title: a.title, governingHeads: a.governingHeads } : { id };
    };
    return {
      mode: "surface",
      target: impact.target,
      ...(impact.movedFrom ? { movedFrom: impact.movedFrom } : {}),
      livingSpecs: impact.livingSpecs,
      headAdr: impact.adrOverlap.headAdr ? enrich(impact.adrOverlap.headAdr) : null,
      governingAdrs: impact.adrOverlap.governingAdrs.map(enrich),
      partiallyAmendedAdrs: impact.adrOverlap.partiallyAmendedAdrs.map((x) => ({
        ...enrich(x.id),
        overriddenOrAmendedBy: x.overriddenOrAmendedBy,
      })),
      historicalAdrs: impact.adrOverlap.historicalAdrs.map(enrich),
      coveringTests: impact.coveringTests,
    };
  }

  const terms = q
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const scored = graph.adrs
    .map((a) => {
      let score = 0;
      const pathText = a.livePaths.join(" ").toLowerCase();
      const titleText = a.title.toLowerCase();
      const decisionText = a.decisionBullets.join(" ").toLowerCase();
      const statusText = a.statusLine.toLowerCase();
      const posText = (a.position ?? "").toLowerCase();
      for (const t of terms) {
        if (pathText.includes(t)) score += 3.0;
        if (posText.includes(t)) score += 2.0;
        if (titleText.includes(t)) score += 2.5;
        if (decisionText.includes(t)) score += 1.5;
        if (statusText.includes(t)) score += 0.8;
      }
      if (score > 0 && a.authority === "governing") score += 1.2 + Number(a.id) * 0.005;
      else if (score > 0 && a.authority === "partially-amended") score += 0.4 + Number(a.id) * 0.003;
      return { adr: a, score: Number(score.toFixed(3)) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || cmp(b.adr.id, a.adr.id));

  const activeMatches = scored
    .filter((x) => x.adr.authority === "governing" || x.adr.authority === "partially-amended")
    .slice(0, 8)
    .map((x) => ({
      id: x.adr.id,
      score: x.score,
      authority: x.adr.authority,
      title: x.adr.title,
      governingHeads: x.adr.governingHeads,
      successors: x.adr.successors,
      livePaths: x.adr.livePaths.slice(0, 6),
      decisionBullets: x.adr.decisionBullets.slice(0, 3),
    }));

  const historicalMatches = scored
    .filter((x) => x.adr.authority === "superseded" || x.adr.authority === "archived")
    .slice(0, 6)
    .map((x) => ({
      id: x.adr.id,
      score: x.score,
      authority: x.adr.authority,
      title: x.adr.title,
      replacedOrGovernedBy: x.adr.governingHeads,
      statusLine: x.adr.statusLine.slice(0, 180),
    }));

  return {
    mode: "topic",
    query: q,
    activeMatches,
    historicalMatches,
  };
}

export function formatAdrResult(res) {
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
          "historical superseded/archived matches (do NOT apply as current rules):",
          ...res.historicalMatches.map((h) => `  - ADR ${h.id} [${h.authority} -> heads=${h.replacedOrGovernedBy.join(",")}]: ${h.title}`),
        ]
      : []),
  ];
  return `${lines.join("\n")}\n`;
}

export function findStronglyConnectedComponents(nodeCount, edges) {
  if (nodeCount <= 0) return [];
  const deg = new Uint32Array(nodeCount);
  for (let i = 0; i < edges.length; i += 1) {
    const u = edges[i][0];
    if (u >= 0 && u < nodeCount) deg[u] += 1;
  }
  const head = new Uint32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i += 1) head[i + 1] = head[i] + deg[i];
  const adj = new Uint32Array(head[nodeCount]);
  const cursor = new Uint32Array(head);
  for (let i = 0; i < edges.length; i += 1) {
    const [u, v] = edges[i];
    if (u >= 0 && u < nodeCount && v >= 0 && v < nodeCount) {
      adj[cursor[u]] = v;
      cursor[u] += 1;
    }
  }

  const disc = new Uint32Array(nodeCount);
  const low = new Uint32Array(nodeCount);
  const onStack = new Uint8Array(nodeCount);
  const tarjanStack = new Uint32Array(nodeCount);
  const callNode = new Uint32Array(nodeCount);
  const callIter = new Uint32Array(nodeCount);
  let tarjanTop = 0;
  let timer = 0;
  const components = [];

  for (let root = 0; root < nodeCount; root += 1) {
    if (disc[root] !== 0) continue;
    let callTop = 0;
    callNode[0] = root;
    callIter[0] = head[root];
    timer += 1;
    disc[root] = timer;
    low[root] = timer;
    tarjanStack[tarjanTop++] = root;
    onStack[root] = 1;

    while (callTop >= 0) {
      const u = callNode[callTop];
      const it = callIter[callTop];
      if (it < head[u + 1]) {
        callIter[callTop] = it + 1;
        const w = adj[it];
        if (disc[w] === 0) {
          callTop += 1;
          callNode[callTop] = w;
          callIter[callTop] = head[w];
          timer += 1;
          disc[w] = timer;
          low[w] = timer;
          tarjanStack[tarjanTop++] = w;
          onStack[w] = 1;
        } else if (onStack[w]) {
          if (disc[w] < low[u]) low[u] = disc[w];
        }
      } else {
        if (low[u] === disc[u]) {
          const scc = [];
          while (tarjanTop > 0) {
            const w = tarjanStack[--tarjanTop];
            onStack[w] = 0;
            scc.push(w);
            if (w === u) break;
          }
          components.push(scc);
        }
        callTop -= 1;
        if (callTop >= 0) {
          const parent = callNode[callTop];
          if (low[u] < low[parent]) low[parent] = low[u];
        }
      }
    }
  }
  return components;
}

export function cyclicModuleComponents(moduleEdges = [], { includeDeferred = false } = {}) {
  const list = Array.isArray(moduleEdges) ? moduleEdges : (moduleEdges?.moduleEdges ?? []);
  const report = analyzeImportCycles(list);
  if (!includeDeferred) {
    return report.eagerCycles.map((c) => [...c.nodes].sort(cmp)).sort((a, b) => cmp(a[0], b[0]));
  }
  const deferredSets = report.deferredCycles.map((c) => new Set(c.nodes));
  const maximalEager = report.eagerCycles.filter(
    (ec) => !deferredSets.some((dSet) => ec.nodes.every((n) => dSet.has(n))),
  );
  return [...maximalEager, ...report.deferredCycles].map((c) => [...c.nodes].sort(cmp)).sort((a, b) => cmp(a[0], b[0]));
}

const LEAF_MODULES = new Set([
  "plugin/lib/source-tokens.mjs",
  "plugin/lib/safe-git-env.mjs",
  "plugin/lib/unicode-safety.mjs",
  "plugin/lib/canonical-json.mjs",
]);

const SHARED_KERNEL_MODULES = new Set([
  "plugin/lib/hook-io.mjs",
  "plugin/lib/state-dir.mjs",
  "plugin/lib/profile-config.mjs",
  "plugin/lib/safe-git-env.mjs",
  "plugin/lib/cli-exit.mjs",
  "plugin/lib/shell-segments.mjs",
  "plugin/lib/unicode-safety.mjs",
]);

export function moduleBoundaryErrors(moduleEdges = []) {
  const list = Array.isArray(moduleEdges) ? moduleEdges : (moduleEdges?.moduleEdges ?? []);
  const errors = [];
  for (const e of list) {
    if (e.kind !== "imports" && e.kind !== "dynamic-imports") continue;
    const from = String(e.from ?? "");
    const to = String(e.to ?? "");
    if (!from || !to) continue;
    if (
      (from.startsWith("plugin/lib/") ||
        from.startsWith("plugin/gates/") ||
        from.startsWith("plugin/scripts/") ||
        from.startsWith("plugin/trackers/") ||
        from.startsWith("plugin/deployers/") ||
        from.startsWith("scripts/") ||
        from.startsWith("bin/")) &&
      to.startsWith("plugin/tests/")
    ) {
      errors.push(`module boundary violation: runtime module "${from}" imports test file "${to}"`);
    }
    if (LEAF_MODULES.has(from) && to.startsWith("plugin/")) {
      errors.push(`module boundary violation: leaf module "${from}" must have 0 local plugin imports (imports "${to}")`);
    }
    const trackerTarget = /^plugin\/trackers\/([^/]+)\//.exec(to);
    if (trackerTarget) {
      const pack = trackerTarget[1];
      const allowed =
        from === "plugin/lib/tracker.mjs" ||
        from.startsWith(`plugin/trackers/${pack}/`) ||
        from.startsWith("plugin/scripts/") ||
        from.startsWith("plugin/tests/");
      if (!allowed) {
        errors.push(`module boundary violation: "${from}" imports tracker pack "${to}" directly instead of plugin/lib/tracker.mjs`);
      }
    }
    const deployerTarget = /^plugin\/deployers\/([^/]+)\//.exec(to);
    if (deployerTarget) {
      const pack = deployerTarget[1];
      const allowed =
        from === "plugin/lib/deployers.mjs" ||
        from === "plugin/lib/deployer-meta.mjs" ||
        from.startsWith(`plugin/deployers/${pack}/`) ||
        from.startsWith("plugin/tests/");
      if (!allowed) {
        errors.push(`module boundary violation: "${from}" imports deployer pack "${to}" directly instead of plugin/lib/deployers.mjs`);
      }
    }
  }
  return errors.sort(cmp);
}

export function moduleConcentrationMetrics(moduleEdges = []) {
  const list = Array.isArray(moduleEdges) ? moduleEdges : (moduleEdges?.moduleEdges ?? []);
  const fanIn = new Map();
  const fanOut = new Map();
  for (const e of list) {
    if (e.kind !== "imports" && e.kind !== "dynamic-imports") continue;
    if (!String(e.from ?? "").startsWith("plugin/") || !String(e.to ?? "").startsWith("plugin/")) continue;
    if (String(e.from).startsWith("plugin/tests/")) continue;
    fanOut.set(e.from, (fanOut.get(e.from) ?? 0) + 1);
    fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
  }
  const nodes = [...new Set([...fanIn.keys(), ...fanOut.keys()])].sort(cmp);
  const rows = nodes.map((file) => ({
    file,
    fanIn: fanIn.get(file) ?? 0,
    fanOut: fanOut.get(file) ?? 0,
    sharedKernelExempt: SHARED_KERNEL_MODULES.has(file),
  }));
  const hotspots = rows
    .filter((r) => !r.sharedKernelExempt && (r.fanIn >= 12 || r.fanOut >= 14))
    .sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut) || cmp(a.file, b.file));
  return { totalModules: rows.length, hotspots, rows };
}

export function formatImpactResult(res) {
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

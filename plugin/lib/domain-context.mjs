import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { stripCommentsKeepStrings } from "./comment-scan.mjs";

const CODE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs"];
const ANY_IMPORT_RE = /(?:from\s+['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\))/g;
const NAMED_IMPORT_RE = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
const EXPORT_SYM_RE = /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false"];

export function normalizeCodeSnippet(snippet) {
  const lines = stripCommentsKeepStrings(String(snippet ?? ""))
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim().length > 0);
  if (!lines.length) return "";
  const minIndent = Math.min(...lines.map((l) => (l.match(/^\s*/)?.[0] ?? "").length));
  return lines
    .map((l) => l.slice(minIndent).trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function fingerprintFinding({ rule, path }, snippet) {
  const norm = normalizeCodeSnippet(snippet);
  return createHash("sha256")
    .update(`${String(rule ?? "")}:${String(path ?? "")}:${norm}`)
    .digest("hex")
    .slice(0, 16);
}

function safeRepoRelPath(repoDir, relPath) {
  const root = resolve(repoDir);
  const full = resolve(root, normalize(String(relPath ?? "")));
  if (full === root || !full.startsWith(`${root}${sep}`)) return null;
  return { full, rel: relative(root, full).split(sep).join("/") };
}

function readRepoText(repoDir, relPath, ref = "") {
  const safe = safeRepoRelPath(repoDir, relPath);
  if (!safe) return null;
  if (ref && !String(ref).startsWith("-")) {
    try {
      return execFileSync("git", [...SAFE_GIT, "-C", resolve(repoDir), "--no-replace-objects", "show", `${ref}:${safe.rel}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      });
    } catch {}
  }
  try {
    return existsSync(safe.full) && statSync(safe.full).isFile() ? readFileSync(safe.full, "utf8") : null;
  } catch {
    return null;
  }
}

function readRepoBlobsBatch(repoDir, ref, relPaths) {
  const out = new Map();
  const valid = relPaths.map((p) => safeRepoRelPath(repoDir, p)).filter(Boolean);
  if (!valid.length) return out;
  if (!ref || String(ref).startsWith("-")) {
    for (const item of valid) {
      const t = readRepoText(repoDir, item.rel, "");
      if (t !== null) out.set(item.rel, t);
    }
    return out;
  }
  try {
    const input = `${valid.map((v) => `${ref}:${v.rel}`).join("\n")}\n`;
    const buf = execFileSync("git", [...SAFE_GIT, "-C", resolve(repoDir), "--no-replace-objects", "cat-file", "--batch"], {
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    let pos = 0;
    for (const item of valid) {
      const nl = buf.indexOf(10, pos);
      if (nl === -1) break;
      const header = buf.subarray(pos, nl).toString("utf8");
      pos = nl + 1;
      if (header.endsWith(" missing")) continue;
      const parts = header.split(" ");
      const size = Number(parts[2] ?? 0);
      if (parts[1] === "blob" && Number.isFinite(size) && pos + size <= buf.length) {
        out.set(item.rel, buf.subarray(pos, pos + size).toString("utf8"));
      }
      pos += size + 1;
    }
    return out;
  } catch {
    for (const item of valid) {
      const t = readRepoText(repoDir, item.rel, ref);
      if (t !== null) out.set(item.rel, t);
    }
    return out;
  }
}

function parseJsoncSafe(raw) {
  try {
    const cleaned = stripCommentsKeepStrings(String(raw ?? ""), "ts").replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function loadAliasRules(repoDir, ref, trackedSet = null) {
  const root = resolve(repoDir);
  const rules = [];
  const loadTsConfig = (relFile, depth = 0) => {
    if (depth > 4) return null;
    const raw = readRepoText(root, relFile, ref);
    if (!raw) return null;
    const parsed = parseJsoncSafe(raw);
    if (!parsed || typeof parsed !== "object") return null;
    let baseOpts = {};
    if (typeof parsed.extends === "string" && parsed.extends.startsWith(".")) {
      const extRel = relative(root, resolve(dirname(join(root, relFile)), parsed.extends.endsWith(".json") ? parsed.extends : `${parsed.extends}.json`)).split(sep).join("/");
      baseOpts = loadTsConfig(extRel, depth + 1) ?? {};
    }
    const ownOpts = parsed.compilerOptions ?? {};
    const cfgDir = dirname(join(root, relFile));
    const baseDir = ownOpts.baseUrl ? resolve(cfgDir, ownOpts.baseUrl) : baseOpts.baseDir ?? cfgDir;
    return { baseDir, paths: { ...(baseOpts.paths ?? {}), ...(ownOpts.paths ?? {}) } };
  };

  for (const cfgName of ["tsconfig.json", "tsconfig.base.json", "jsconfig.json"]) {
    const cfg = loadTsConfig(cfgName);
    if (!cfg?.paths) continue;
    for (const [pattern, targets] of Object.entries(cfg.paths)) {
      if (!Array.isArray(targets)) continue;
      const starIdx = pattern.indexOf("*");
      for (const target of targets) {
        if (typeof target !== "string") continue;
        rules.push({ pattern, starIdx, baseDir: cfg.baseDir, target });
      }
    }
  }

  const pkgRels = trackedSet?.size
    ? [...trackedSet].filter((p) => /^(?:packages|apps)\/[^/]+\/package\.json$/.test(p))
    : ["packages", "apps"].flatMap((wsRoot) => {
        const fullWs = join(root, wsRoot);
        if (!existsSync(fullWs)) return [];
        try {
          return readdirSync(fullWs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `${wsRoot}/${e.name}/package.json`);
        } catch {
          return [];
        }
      });
  for (const pkgRel of pkgRels) {
    const pkg = parseJsoncSafe(readRepoText(root, pkgRel, ref));
    if (!pkg?.name) continue;
    const pkgDir = join(root, dirname(pkgRel));
    const expRoot = typeof pkg.exports === "string" ? pkg.exports : pkg.exports?.["."]?.import ?? pkg.exports?.["."]?.default ?? pkg.source ?? pkg.main ?? "src/index";
    const srcMapped = String(expRoot).replace(/^\.\/dist\//, "./src/").replace(/\.(?:[cm]?js|d\.ts)$/, "");
    rules.push({ pattern: pkg.name, starIdx: -1, baseDir: pkgDir, target: srcMapped });
    rules.push({ pattern: `${pkg.name}/*`, starIdx: pkg.name.length + 1, baseDir: pkgDir, target: "src/*" });
  }
  return rules;
}

function matchCandidateFile(root, rawTarget, trackedSet) {
  if (!rawTarget.startsWith(`${root}${sep}`)) return null;
  const stem = rawTarget.replace(/\.(?:[cm]?js|jsx)$/, "");
  const bases = stem !== rawTarget ? [rawTarget, stem] : [rawTarget];
  const candidates = bases.flatMap((b) => [b, ...CODE_EXTS.map((ext) => `${b}${ext}`), ...CODE_EXTS.map((ext) => join(b, `index${ext}`))]);
  for (const c of candidates) {
    const rel = relative(root, c).split(sep).join("/");
    if (trackedSet?.has(rel)) return rel;
    try {
      if (existsSync(c) && statSync(c).isFile()) return rel;
    } catch {}
  }
  return null;
}

function resolveModuleSpecifier(repoDir, importerRel, spec, trackedSet, aliasRules) {
  const root = resolve(repoDir);
  if (spec.startsWith(".")) {
    const baseDir = dirname(join(root, importerRel));
    return matchCandidateFile(root, resolve(baseDir, spec), trackedSet);
  }
  for (const rule of aliasRules) {
    if (rule.starIdx === -1) {
      if (spec !== rule.pattern) continue;
      const hit = matchCandidateFile(root, resolve(rule.baseDir, rule.target), trackedSet);
      if (hit) return hit;
    } else {
      const prefix = rule.pattern.slice(0, rule.starIdx);
      const suffix = rule.pattern.slice(rule.starIdx + 1);
      if (spec.length < prefix.length + suffix.length || !spec.startsWith(prefix) || !spec.endsWith(suffix)) continue;
      const mid = spec.slice(prefix.length, spec.length - suffix.length);
      const mapped = rule.target.replace("*", mid);
      const hit = matchCandidateFile(root, resolve(rule.baseDir, mapped), trackedSet);
      if (hit) return hit;
    }
  }
  return null;
}

function compactSignaturePreview(text, symbols = []) {
  const lines = String(text ?? "").split("\n");
  const picked = [];
  for (let i = 0; i < lines.length && picked.length < 8; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^export\s+/.test(line) || /^(?:async\s+)?function\s+/.test(line) || symbols.some((s) => line.includes(s))) {
      picked.push(line.slice(0, 140));
    }
  }
  return (picked.length ? picked : lines.slice(0, 5).map((l) => l.trim())).join("\n");
}

export function buildDiffContextPack(repoDir, { base = "HEAD~1", head = "HEAD", maxTokens = 1500 } = {}) {
  if (!base || !head || String(base).startsWith("-") || String(head).startsWith("-")) {
    throw new Error("base and head git refs must be non-empty and must not start with '-'");
  }
  const root = resolve(repoDir);
  const changedRaw = execFileSync("git", [...SAFE_GIT, "-C", root, "diff", "--no-ext-diff", "--name-only", `${base}...${head}`, "--"], {
    encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  let trackedSet = null;
  try {
    const treeFiles = execFileSync("git", [...SAFE_GIT, "-C", root, "ls-tree", "-r", "--name-only", head], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    trackedSet = new Set(treeFiles.split("\n").map((s) => s.trim()).filter(Boolean));
  } catch {}

  const changedFiles = changedRaw
    .split("\n")
    .map((s) => s.trim())
    .filter((p) => p && CODE_EXTS.some((ext) => p.endsWith(ext)));
  const changedSet = new Set(changedFiles);
  const neighborMap = new Map();

  const addNeighbor = (relPath, relation, sym) => {
    if (!relPath || changedSet.has(relPath)) return;
    if (!safeRepoRelPath(root, relPath)) return;
    let entry = neighborMap.get(`${relation}:${relPath}`);
    if (!entry) {
      entry = { path: relPath, relation, symbols: [] };
      neighborMap.set(`${relation}:${relPath}`, entry);
    }
    if (sym && !entry.symbols.includes(sym)) entry.symbols.push(sym);
  };

  const aliasRules = loadAliasRules(root, head, trackedSet);
  const headBlobs = readRepoBlobsBatch(root, head, changedFiles);
  const baseBlobs = readRepoBlobsBatch(root, base, changedFiles);
  const exportedByChanged = [];
  for (const rel of changedFiles) {
    const baseSrc = baseBlobs.get(rel);
    if (baseSrc) {
      for (const m of baseSrc.matchAll(EXPORT_SYM_RE)) {
        if (m[1] && m[1].length >= 3) exportedByChanged.push(m[1]);
      }
    }
    const src = headBlobs.get(rel) ?? readRepoText(root, rel, head);
    if (src === null) continue;
    const namedBySpec = new Map();
    for (const m of src.matchAll(NAMED_IMPORT_RE)) {
      const syms = m[1]
        .split(",")
        .map((s) => s.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, "").trim())
        .filter(Boolean);
      namedBySpec.set(m[2], syms);
    }
    for (const m of src.matchAll(ANY_IMPORT_RE)) {
      const spec = m[1] || m[2];
      const targetRel = resolveModuleSpecifier(root, rel, spec, trackedSet, aliasRules);
      if (!targetRel) continue;
      const syms = namedBySpec.get(spec) ?? [];
      if (syms.length) syms.forEach((s) => addNeighbor(targetRel, "feeder", s));
      else addNeighbor(targetRel, "feeder", "");
    }
    for (const m of src.matchAll(EXPORT_SYM_RE)) {
      if (m[1] && m[1].length >= 3) exportedByChanged.push(m[1]);
    }
  }

  for (const sym of [...new Set(exportedByChanged)].slice(0, 20)) {
    try {
      const hits = execFileSync("git", [...SAFE_GIT, "-C", root, "grep", "-l", "-w", "-F", sym, head, "--"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      })
        .split("\n")
        .map((s) => s.trim().replace(/^[^:]+:/, ""))
        .filter((p) => p && !changedSet.has(p) && CODE_EXTS.some((ext) => p.endsWith(ext)));
      for (const callerRel of hits.slice(0, 8)) addNeighbor(callerRel, "caller", sym);
    } catch {}
  }

  const charBudget = Math.max(120, Math.floor(maxTokens * 4));
  let usedChars = 0;
  const neighborPaths = [...new Set([...neighborMap.values()].map((item) => item.path))];
  const neighborBlobs = readRepoBlobsBatch(root, head, neighborPaths);
  const neighbors = [];
  for (const item of neighborMap.values()) {
    const text = neighborBlobs.get(item.path) ?? readRepoText(root, item.path, head);
    if (text === null) continue;
    const rawPreview = compactSignaturePreview(text, item.symbols);
    const headerChars = item.path.length + item.relation.length + 16;
    if (usedChars + headerChars >= charBudget) break;
    const remaining = charBudget - usedChars - headerChars;
    const preview = rawPreview.slice(0, remaining);
    usedChars += headerChars + preview.length;
    neighbors.push({ path: item.path, relation: item.relation, symbols: item.symbols, preview });
  }

  return {
    changedFiles,
    neighbors,
    tokenEstimate: Math.ceil(usedChars / 4),
  };
}

export function verifyFindingQuotes(repoDir, findings = [], { ref = "" } = {}) {
  const root = resolve(repoDir);
  return findings.map((f) => {
    const quote = String(f?.quote ?? "").replace(/\s+/g, " ").trim();
    const lineNum = Number(f?.line ?? 0);
    const text = quote && Number.isInteger(lineNum) && lineNum >= 1 ? readRepoText(root, f?.path, ref) : null;
    if (text === null) return { ...f, quoteVerified: false };
    const lines = text.split("\n");
    if (lineNum < 1 || lineNum > lines.length) return { ...f, quoteVerified: false };
    const start = Math.max(0, lineNum - 3);
    const end = Math.min(lines.length, lineNum + 2);
    const windowNorm = lines
      .slice(start, end)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return { ...f, quoteVerified: windowNorm.includes(quote) };
  });
}

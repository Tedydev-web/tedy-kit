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
const EXTERNAL_EVIDENCE_RE = /(?:\bPRD\b|\bEPIC\s+\d+|\bUC_[A-Z0-9_]+\b|\bFigma\b|node-id=)/i;
const EXPORT_CONDITIONS = ["source", "types", "import", "module", "default", "require", "node", "browser"];

const gitEnv = () => ({
  ...process.env,
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "",
});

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
        env: gitEnv(),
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
      env: gitEnv(),
    });
    let pos = 0;
    let desynced = false;
    for (const item of valid) {
      const nl = buf.indexOf(10, pos);
      if (nl === -1) {
        desynced = true;
        break;
      }
      const header = buf.subarray(pos, nl).toString("utf8");
      pos = nl + 1;
      if (header.endsWith(" missing")) continue;
      const parts = header.split(" ");
      const size = Number(parts[2] ?? 0);
      if (!Number.isFinite(size) || size < 0 || pos + size > buf.length || (pos + size < buf.length && buf[pos + size] !== 10)) {
        desynced = true;
        break;
      }
      if (parts[1] === "blob") {
        out.set(item.rel, buf.subarray(pos, pos + size).toString("utf8"));
      }
      pos += size + 1;
    }
    if (desynced) {
      for (const item of valid) {
        if (out.has(item.rel)) continue;
        const t = readRepoText(repoDir, item.rel, ref);
        if (t !== null) out.set(item.rel, t);
      }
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

function resolveExportTargetValue(value, depth = 0) {
  if (depth > 6) return undefined;
  if (value === null) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = resolveExportTargetValue(item, depth + 1);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    for (const cond of EXPORT_CONDITIONS) {
      if (cond in value) {
        const hit = resolveExportTargetValue(value[cond], depth + 1);
        if (hit !== undefined) return hit;
      }
    }
    for (const v of Object.values(value)) {
      const hit = resolveExportTargetValue(v, depth + 1);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

function mapDistToSourceTargets(rawTarget) {
  const clean = String(rawTarget).replace(/\.(?:d\.[cm]?ts|[cm]?js|jsx)$/, "");
  const srcMapped = clean.replace(/^\.\/(?:dist|build|lib)\//, "./src/");
  return srcMapped !== clean ? [srcMapped, clean] : [clean];
}

function createModuleResolver(repoDir, ref, trackedSet = null) {
  const root = resolve(repoDir);
  const cfgFileCache = new Map();
  const dirConfigCache = new Map();

  const loadTsConfig = (relFile, depth = 0) => {
    if (depth > 5) return null;
    if (cfgFileCache.has(relFile)) return cfgFileCache.get(relFile);
    const raw = readRepoText(root, relFile, ref);
    if (!raw) {
      cfgFileCache.set(relFile, null);
      return null;
    }
    const parsed = parseJsoncSafe(raw);
    if (!parsed || typeof parsed !== "object") {
      cfgFileCache.set(relFile, null);
      return null;
    }
    let inherited = { baseUrlDir: null, rules: [] };
    if (typeof parsed.extends === "string" && parsed.extends.startsWith(".")) {
      const extPath = resolve(dirname(join(root, relFile)), parsed.extends.endsWith(".json") ? parsed.extends : `${parsed.extends}.json`);
      if (extPath.startsWith(`${root}${sep}`)) {
        const extRel = relative(root, extPath).split(sep).join("/");
        inherited = loadTsConfig(extRel, depth + 1) ?? inherited;
      }
    }
    const ownOpts = parsed.compilerOptions ?? {};
    const cfgDir = dirname(join(root, relFile));
    const baseUrlDir = typeof ownOpts.baseUrl === "string" ? resolve(cfgDir, ownOpts.baseUrl) : inherited.baseUrlDir;
    const ownPathsBaseDir = baseUrlDir ?? cfgDir;
    const ownPatterns = new Set();
    const ownRules = [];
    if (ownOpts.paths && typeof ownOpts.paths === "object") {
      for (const [pattern, targets] of Object.entries(ownOpts.paths)) {
        if (!Array.isArray(targets)) continue;
        ownPatterns.add(pattern);
        const starIdx = pattern.indexOf("*");
        for (const target of targets) {
          if (typeof target !== "string") continue;
          ownRules.push({ pattern, starIdx, baseDir: ownPathsBaseDir, target });
        }
      }
    }
    const mergedRules = [...ownRules, ...inherited.rules.filter((r) => !ownPatterns.has(r.pattern))];
    const out = { baseUrlDir, rules: mergedRules };
    cfgFileCache.set(relFile, out);
    return out;
  };

  const configForImporter = (importerRel) => {
    let cur = dirname(importerRel).replace(/\\/g, "/");
    if (!cur || cur === ".") cur = "";
    const visited = [];
    for (;;) {
      if (dirConfigCache.has(cur)) {
        const cached = dirConfigCache.get(cur);
        for (const v of visited) dirConfigCache.set(v, cached);
        return cached;
      }
      visited.push(cur);
      const names = cur === "" ? ["tsconfig.json", "tsconfig.base.json", "jsconfig.json"] : ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"];
      for (const name of names) {
        const relCfg = cur ? `${cur}/${name}` : name;
        const loaded = loadTsConfig(relCfg);
        if (loaded && (loaded.rules.length > 0 || loaded.baseUrlDir)) {
          for (const v of visited) dirConfigCache.set(v, loaded);
          return loaded;
        }
      }
      if (cur === "") break;
      const slash = cur.lastIndexOf("/");
      cur = slash === -1 ? "" : cur.slice(0, slash);
    }
    const empty = { baseUrlDir: null, rules: [] };
    for (const v of visited) dirConfigCache.set(v, empty);
    return empty;
  };

  const wsRules = [];
  const rootPkg = parseJsoncSafe(readRepoText(root, "package.json", ref));
  const rawWorkspaces = Array.isArray(rootPkg?.workspaces)
    ? rootPkg.workspaces
    : Array.isArray(rootPkg?.workspaces?.packages)
      ? rootPkg.workspaces.packages
      : [];
  const wsRoots = [...new Set(["packages", "apps", "libs", "services", ...rawWorkspaces.map((w) => String(w).replace(/\/\*+$/, "").replace(/^\.\//, "")).filter((w) => w && !w.includes("*"))])];
  const pkgRels = trackedSet?.size
    ? [...trackedSet].filter((p) => wsRoots.some((r) => p.startsWith(`${r}/`) && p.endsWith("/package.json") && p.split("/").length === r.split("/").length + 2))
    : wsRoots.flatMap((wsRoot) => {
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
    if (!pkg?.name || typeof pkg.name !== "string") continue;
    const pkgDir = join(root, dirname(pkgRel));
    const exportsField = pkg.exports;
    if (exportsField && typeof exportsField === "object" && !Array.isArray(exportsField)) {
      const keys = Object.keys(exportsField);
      const isSubpathMap = keys.some((k) => k === "." || k.startsWith("./"));
      if (isSubpathMap) {
        const orderedKeys = [...keys].sort((a, b) => b.length - a.length);
        for (const subKey of orderedKeys) {
          if (subKey !== "." && !subKey.startsWith("./")) continue;
          const pattern = subKey === "." ? pkg.name : `${pkg.name}/${subKey.slice(2)}`;
          const starIdx = pattern.indexOf("*");
          const resolvedTarget = resolveExportTargetValue(exportsField[subKey]);
          if (resolvedTarget === null) {
            wsRules.push({ pattern, starIdx, baseDir: pkgDir, target: "", blocked: true });
            continue;
          }
          if (typeof resolvedTarget === "string") {
            for (const candidateTarget of mapDistToSourceTargets(resolvedTarget)) {
              wsRules.push({ pattern, starIdx, baseDir: pkgDir, target: candidateTarget });
            }
          }
        }
        continue;
      }
      const rootCond = resolveExportTargetValue(exportsField);
      if (typeof rootCond === "string") {
        for (const candidateTarget of mapDistToSourceTargets(rootCond)) {
          wsRules.push({ pattern: pkg.name, starIdx: -1, baseDir: pkgDir, target: candidateTarget });
        }
      }
      continue;
    }
    const fallbackRoot = typeof exportsField === "string" ? exportsField : pkg.source ?? pkg.module ?? pkg.main ?? "src/index";
    for (const candidateTarget of mapDistToSourceTargets(fallbackRoot)) {
      wsRules.push({ pattern: pkg.name, starIdx: -1, baseDir: pkgDir, target: candidateTarget });
    }
    if (exportsField === undefined) {
      wsRules.push({ pattern: `${pkg.name}/*`, starIdx: pkg.name.length + 1, baseDir: pkgDir, target: "src/*" });
      wsRules.push({ pattern: `${pkg.name}/*`, starIdx: pkg.name.length + 1, baseDir: pkgDir, target: "*" });
    }
  }

  return (importerRel, spec) => {
    if (spec.startsWith(".")) {
      const baseDir = dirname(join(root, importerRel));
      return matchCandidateFile(root, resolve(baseDir, spec), trackedSet);
    }
    const { baseUrlDir, rules: tsRules } = configForImporter(importerRel);
    for (const rule of [...tsRules, ...wsRules]) {
      if (rule.starIdx === -1) {
        if (spec !== rule.pattern) continue;
        if (rule.blocked) return null;
        const hit = matchCandidateFile(root, resolve(rule.baseDir, rule.target), trackedSet);
        if (hit) return hit;
      } else {
        const prefix = rule.pattern.slice(0, rule.starIdx);
        const suffix = rule.pattern.slice(rule.starIdx + 1);
        if (spec.length < prefix.length + suffix.length || !spec.startsWith(prefix) || !spec.endsWith(suffix)) continue;
        if (rule.blocked) return null;
        const mid = spec.slice(prefix.length, spec.length - suffix.length);
        const mapped = rule.target.replace("*", mid);
        const hit = matchCandidateFile(root, resolve(rule.baseDir, mapped), trackedSet);
        if (hit) return hit;
      }
    }
    if (baseUrlDir && !spec.startsWith("@") && !spec.startsWith("node:")) {
      const hit = matchCandidateFile(root, resolve(baseUrlDir, spec), trackedSet);
      if (hit) return hit;
    }
    return null;
  };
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

function detectStaticUncertainties(relPath, codeText) {
  const cleaned = stripCommentsKeepStrings(String(codeText ?? ""));
  const out = [];
  if (/\b(?:import|require)\s*\(\s*(?!['"`][^'"`$]*['"`]\s*\))[^)]+\)/.test(cleaned)) {
    out.push(`${relPath}: dynamic import/require expression; runtime target not statically resolved`.slice(0, 140));
  }
  const ev = /\.(?:emit|on|once|publish|subscribe)\s*\(\s*['"`]([^'"`]{1,36})['"`]/.exec(cleaned);
  if (ev) {
    out.push(`${relPath}: event-bus dispatch ("${ev[1]}"); trace subscribers and publishers`.slice(0, 140));
  }
  if (/@(?:Injectable|Inject|Controller|EventPattern|MessagePattern)\b|\bReflect\.(?:getMetadata|defineMetadata|apply)\b|\bcontainer\.(?:resolve|get)\s*\(/.test(cleaned)) {
    out.push(`${relPath}: DI/reflection metadata wiring; verify container bindings`.slice(0, 140));
  }
  return out;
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
    env: gitEnv(),
  });
  let trackedSet = null;
  try {
    const treeFiles = execFileSync("git", [...SAFE_GIT, "-C", root, "ls-tree", "-r", "--name-only", head], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(),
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

  const resolveSpec = createModuleResolver(root, head, trackedSet);
  const headBlobs = readRepoBlobsBatch(root, head, changedFiles);
  const baseBlobs = readRepoBlobsBatch(root, base, changedFiles);
  const exportedByChanged = [];
  const uncertaintySet = new Set();
  for (const rel of changedFiles) {
    const baseSrc = baseBlobs.get(rel);
    if (baseSrc) {
      for (const m of baseSrc.matchAll(EXPORT_SYM_RE)) {
        if (m[1] && m[1].length >= 3) exportedByChanged.push(m[1]);
      }
    }
    const src = headBlobs.get(rel) ?? readRepoText(root, rel, head);
    if (src === null) continue;
    for (const note of detectStaticUncertainties(rel, src)) {
      if (uncertaintySet.size < 8) uncertaintySet.add(note);
    }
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
      const targetRel = resolveSpec(rel, spec);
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
        env: gitEnv(),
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
    uncertainties: [...uncertaintySet],
    tokenEstimate: Math.ceil(usedChars / 4),
  };
}

function matchesWindowQuote(text, lineNum, quote, radiusBefore = 3, radiusAfter = 2) {
  if (text === null || !quote || !Number.isInteger(lineNum) || lineNum < 1) return false;
  const lines = text.split("\n");
  if (lineNum > lines.length) return false;
  const start = Math.max(0, lineNum - radiusBefore);
  const end = Math.min(lines.length, lineNum + radiusAfter);
  const windowNorm = lines
    .slice(start, end)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return windowNorm.includes(quote);
}

export function verifyFindingQuotes(repoDir, findings = [], { ref = "", baseRef = "" } = {}) {
  const root = resolve(repoDir);
  return findings.map((f) => {
    const quote = String(f?.quote ?? "").replace(/\s+/g, " ").trim();
    const lineNum = Number(f?.line ?? 0);
    const evidenceText = String(f?.evidence ?? "").trim();
    if (!quote && (f?.evidenceSource === "external" || EXTERNAL_EVIDENCE_RE.test(evidenceText))) {
      return { ...f, quoteVerified: "external" };
    }
    if (!quote || !Number.isInteger(lineNum) || lineNum < 1) {
      return { ...f, quoteVerified: false };
    }
    const headText = readRepoText(root, f?.path, ref);
    if (matchesWindowQuote(headText, lineNum, quote, 3, 2)) {
      return { ...f, quoteVerified: true };
    }
    if (baseRef) {
      const baseText = readRepoText(root, f?.path, baseRef);
      if (matchesWindowQuote(baseText, lineNum, quote, 5, 5)) {
        return { ...f, quoteVerified: "base" };
      }
    }
    return { ...f, quoteVerified: false };
  });
}

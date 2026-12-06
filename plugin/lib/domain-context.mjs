import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { stripCommentsKeepStrings } from "./comment-scan.mjs";

const CODE_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs"];
const REL_IMPORT_RE = /(?:from\s+['"](\.[^'"]+)['"]|require\s*\(\s*['"](\.[^'"]+)['"]\s*\))/g;
const NAMED_IMPORT_RE = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g;
const EXPORT_SYM_RE = /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;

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
      return execFileSync("git", ["-C", resolve(repoDir), "show", `${ref}:${safe.rel}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {}
  }
  try {
    return existsSync(safe.full) && statSync(safe.full).isFile() ? readFileSync(safe.full, "utf8") : null;
  } catch {
    return null;
  }
}

function resolveLocalModule(repoDir, importerRel, spec, trackedSet) {
  const root = resolve(repoDir);
  const baseDir = dirname(join(root, importerRel));
  const rawTarget = resolve(baseDir, spec);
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
  const changedRaw = execFileSync("git", ["-C", root, "diff", "--no-ext-diff", "--name-only", `${base}...${head}`, "--"], {
    encoding: "utf8",
  });
  let trackedSet = null;
  try {
    const treeFiles = execFileSync("git", ["-C", root, "ls-tree", "-r", "--name-only", head], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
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

  const exportedByChanged = [];
  for (const rel of changedFiles) {
    const src = readRepoText(root, rel, head);
    if (src === null) continue;
    const namedBySpec = new Map();
    for (const m of src.matchAll(NAMED_IMPORT_RE)) {
      const syms = m[1]
        .split(",")
        .map((s) => s.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, "").trim())
        .filter(Boolean);
      namedBySpec.set(m[2], syms);
    }
    for (const m of src.matchAll(REL_IMPORT_RE)) {
      const spec = m[1] || m[2];
      const targetRel = resolveLocalModule(root, rel, spec, trackedSet);
      if (!targetRel) continue;
      const syms = namedBySpec.get(spec) ?? [];
      if (syms.length) syms.forEach((s) => addNeighbor(targetRel, "feeder", s));
      else addNeighbor(targetRel, "feeder", "");
    }
    for (const m of src.matchAll(EXPORT_SYM_RE)) {
      if (m[1] && m[1].length >= 3) exportedByChanged.push(m[1]);
    }
  }

  for (const sym of [...new Set(exportedByChanged)].slice(0, 16)) {
    try {
      const hits = execFileSync("git", ["-C", root, "grep", "-l", "-w", "-F", sym, head, "--"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .split("\n")
        .map((s) => s.trim().replace(/^[^:]+:/, ""))
        .filter((p) => p && !changedSet.has(p) && CODE_EXTS.some((ext) => p.endsWith(ext)));
      for (const callerRel of hits.slice(0, 8)) addNeighbor(callerRel, "caller", sym);
    } catch {}
  }

  const charBudget = Math.max(120, Math.floor(maxTokens * 4));
  let usedChars = 0;
  const neighbors = [];
  for (const item of neighborMap.values()) {
    const text = readRepoText(root, item.path, head);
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

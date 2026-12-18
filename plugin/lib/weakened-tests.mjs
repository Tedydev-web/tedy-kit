import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { findComments, maskStringsAndComments, stripCommentsKeepStrings } from "./comment-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$)/;
const TEST_HELPER_FILE = /(?:^|\/)(?:__mocks__|__fixtures__|fixtures?|mocks?|stubs?|fakes?|test-?utils?|test-?helpers?)(?:\/|\.)|(?:^|[-_.])(?:mock|stub|fake|fixture|test-?util|test-?helper)\.[a-z0-9]+$/i;
const NON_TEST_CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rs|go|sol)$/;
const MAX_FREEZE_BYTES = 256 * 1024;
const MAX_FROZEN_HELPERS = 64;
const FREEZE_FILENAME = "tedy-red-test-freeze.json";
const LOCAL_RESOLVE_EXTS = ["", ".mjs", ".js", ".ts", ".mts", ".cts", ".cjs", ".tsx", ".jsx", ".json", ".py", "/index.mjs", "/index.js", "/index.ts", "/__init__.py"];
const TS_NODENEXT_MAP = { ".js": [".ts", ".tsx"], ".jsx": [".tsx", ".ts"], ".mjs": [".mts", ".ts"], ".cjs": [".cts", ".ts"] };
const ASSERT_METHODS = "strictEqual|notStrictEqual|deepStrictEqual|notDeepStrictEqual|equal|notEqual|deepEqual|notDeepEqual|ok|match|doesNotMatch|throws|doesNotThrow|rejects|doesNotReject|fail|ifError|soft|poll|extend|raises";
const SHADOW_FUNCTION_RE = /\b(?:async\s+)?function\s+(?:expect|assert)\s*\(|^\s*def\s+(?:expect|assert)\s*\(/gm;
const SHADOW_DECL_RE = /\b(?:const|let|var)\s+(?:expect|assert)\s*(?::[^=;\n]+)?=(?!=)([^\n;]*)/g;
const SHADOW_DESTRUCTURE_RE = /\b(?:const|let|var)\s+(?:\{[^}\n]*\b(?:expect|assert)\b[^}\n]*\}|\[[^\]\n]*\b(?:expect|assert)\b[^\]\n]*\])\s*(?::[^=;\n]+)?=(?!=)([^\n;]*)/g;
const SHADOW_STMT_ASSIGN_RE = /(?:^|[;\n{}])[ \t]*(?:expect|assert)\s*(?:&&|\|\||\?\?)?=(?!=)([^\n;]*)/gm;
const BARE_IMPORT_RHS_RE = /^\s*(?:(?:await\s+)?import\s*\([^;\n&|,]*\)|require\s*\([^;\n&|,]*\))\s*$/;
const SHADOW_METHOD_DOT_RE = new RegExp(`\\b(?:expect|assert|pytest)\\s*\\.\\s*(?:${ASSERT_METHODS})\\s*(?:&&|\\|\\||\\?\\?)?=(?!=)|\\bself\\s*\\.\\s*assert[A-Z]\\w*\\s*=(?!=)`, "g");
const SHADOW_METHOD_BRACKET_RE = new RegExp(`\\b(?:expect|assert|pytest)\\s*\\[\\s*["'](?:${ASSERT_METHODS})["']\\s*\\]\\s*(?:&&|\\|\\||\\?\\?)?=(?!=)`, "g");
const SHADOW_GLOBAL_DOT_RE = /\b(?:globalThis|global|window)\s*\.\s*(?:expect|assert)\s*(?:&&|\|\||\?\?)?=(?!=)/g;
const SHADOW_GLOBAL_BRACKET_RE = /\b(?:globalThis|global|window)\s*\[\s*["'](?:expect|assert)["']\s*\]\s*(?:&&|\|\||\?\?)?=(?!=)/g;
const SHADOW_REFLECT_PATCH_RE = /\b(?:Object\s*\.\s*(?:assign|defineProperty)|Reflect\s*\.\s*set)\s*\(\s*(?:globalThis|global|window|expect|assert)\b/g;
const JS_IMPORT_STMT_RE = /(?:^|[;\n])[ \t]*import\s+(?:type\s+)?(?:[^;"'`]*?\bfrom\s+)?["'`][^"'`\n]+["'`]/g;
const PY_IMPORT_STMT_RE = /(?:^|[;\n])[ \t]*(?:from\s+\S+\s+import\s+[^;\n]+|import\s+[^;\n]+)/g;
const JS_SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])[ \t]*import\s+["'`](\.\.?(?:\/[^"'`\n]*)?)["'`]/g;
const JS_FROM_IMPORT_RE = /(?:^|[;\n])[ \t]*(?:import|export)\s+(?:type\s+)?[^;"'`]*?\bfrom\s+["'`](\.\.?(?:\/[^"'`\n]*)?)["'`]/g;
const JS_DYNAMIC_IMPORT_RE = /\b(?:require|import)\s*\(\s*["'`](\.\.?(?:\/[^"'`\n]*)?)["'`]\s*\)/g;
const PY_REL_IMPORT_RE = /(?:^|[;\n])[ \t]*from\s+(\.+)([A-Za-z_][\w.]*)?\s+import\s+([^;\n]+)/g;
const SUPPRESSION_RULES = [
  ["ts-suppression", /@ts-(?:ignore|expect-error|nocheck)\b/],
  ["eslint-suppression", /\beslint-disable(?:-next-line|-line)?\b/],
  ["biome-suppression", /\bbiome-ignore\b/],
  ["python-suppression", /#\s*(?:type:\s*ignore|noqa\b|pragma:\s*no\s*cover)/i],
  ["rust-go-suppression", /#\[allow\(|\/\/\s*nolint\b/],
  ["coverage-suppression", /\b(?:istanbul|c8|v8)\s+ignore\b/i],
  ["mutation-suppression", /\bStryker\s+disable\b/i],
  ["security-scan-suppression", /\b(?:nosemgrep|gitleaks:allow|nosec\b|snyk:ignore|checkov:skip|trivy:ignore)\b/i],
];
const SKIPS = /\.(skip|only|todo)\(|\b(xit|xdescribe|xtest)\(|@pytest\.mark\.(?:skip|xfail)\b|#\[ignore\b/;
const ASSERTS = /\bexpect(?:\.soft|\.poll)?\s*\(|\bassert(?:\s*\(|\.[A-Za-z_]\w*\s*\()|(?:^\s*|;\s*)assert\s+(?!from\b|\s*$)|\bself\.assert[A-Z]\w*\s*\(|\bpytest\.raises\s*\(|\b(?:debug_)?assert(?:_eq|_ne|_matches)?!\s*\(/gm;
const TAUTOLOGY = /\bexpect\(\s*(?:true|false|null|undefined)\s*\)\.(?:toBe|toEqual|toStrictEqual|toBeTruthy|toBeFalsy|toBeDefined)\s*\(|(?:^\s*|;\s*)assert\s+True\b|\b(?:debug_)?assert!\s*\(\s*true\s*\)/gm;
const LOOP_DRIVERS = /\bfor\s*\(|(?:^\s*|;\s*)(?:async\s+)?for\s+[A-Za-z_(][\w\s,()[\]]*\bin\b|\.forEach\s*\(|\.(?:each)\s*\(|@pytest\.mark\.parametrize\b/gm;

function scrubTestCode(text) {
  return String(text ?? "")
    .split("\n")
    .map((line) => {
      if (/^\s*(?:\/\/|#)/.test(line) || /^\s*(?:import\s|from\s+\S+\s+import\b)/.test(line)) return "";
      return line.replace(/(["'])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
    })
    .join("\n");
}

const asserts = (text) => (scrubTestCode(text).match(ASSERTS) ?? []).length;
const tautologies = (text) => (scrubTestCode(text).match(TAUTOLOGY) ?? []).length;
const loopDrivers = (text) => (scrubTestCode(text).match(LOOP_DRIVERS) ?? []).length;

function extOfPath(path = "a.ts") {
  const dot = String(path ?? "").lastIndexOf(".");
  return dot === -1 ? "ts" : String(path).slice(dot + 1).toLowerCase();
}

function scanPythonMasked(source, { maskStrings }) {
  const chars = [...String(source ?? "")];
  const out = [...chars];
  const blank = (i) => {
    if (out[i] !== "\n") out[i] = " ";
  };
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c === "#") {
      while (i < chars.length && chars[i] !== "\n") {
        blank(i);
        i += 1;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = chars[i + 1] === c && chars[i + 2] === c;
      const step = triple ? 3 : 1;
      for (let k = 0; k < step && i < chars.length; k += 1) {
        if (maskStrings) blank(i);
        i += 1;
      }
      while (i < chars.length) {
        if (chars[i] === "\\") {
          if (maskStrings) blank(i);
          i += 1;
          if (i < chars.length) {
            if (maskStrings) blank(i);
            i += 1;
          }
          continue;
        }
        if (triple && chars[i] === c && chars[i + 1] === c && chars[i + 2] === c) {
          for (let k = 0; k < 3; k += 1) {
            if (maskStrings) blank(i);
            i += 1;
          }
          break;
        }
        if (!triple && (chars[i] === c || chars[i] === "\n")) {
          if (chars[i] === c) {
            if (maskStrings) blank(i);
            i += 1;
          }
          break;
        }
        if (maskStrings) blank(i);
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return out.join("");
}

function stripCommentsPreserveStrings(source, path = "a.ts") {
  const text = String(source ?? "");
  const ext = extOfPath(path);
  if (ext === "py") return scanPythonMasked(text, { maskStrings: false });
  return stripCommentsKeepStrings(text, ext);
}

function maskStringsAndCommentsExact(source, path = "a.ts") {
  const text = String(source ?? "");
  const ext = extOfPath(path);
  if (ext === "py") return scanPythonMasked(text, { maskStrings: true });
  return maskStringsAndComments(text, ext);
}

function blankImportClauses(noComments, codeOnly, isPy) {
  const re = isPy ? PY_IMPORT_STMT_RE : JS_IMPORT_STMT_RE;
  const nc = [...noComments];
  const co = [...codeOnly];
  for (const m of noComments.matchAll(re)) {
    const start = m.index;
    const prefixLen = /^[;\n]/.test(m[0]) ? 1 : 0;
    const tokenStart = start + prefixLen;
    if (!/^[ \t]*(?:import|from)\b/.test(codeOnly.slice(tokenStart))) continue;
    for (let i = tokenStart; i < start + m[0].length; i += 1) {
      if (nc[i] !== "\n") nc[i] = " ";
      if (co[i] !== "\n") co[i] = " ";
    }
  }
  return { noComments: nc.join(""), codeOnly: co.join("") };
}

function countCodeGatedMatches(noComments, codeOnly, re) {
  let count = 0;
  for (const m of noComments.matchAll(re)) {
    if (/^[A-Za-z_]/.test(codeOnly.slice(m.index))) count += 1;
  }
  return count;
}

function countRebindMatches(noComments, codeOnly, re) {
  let count = 0;
  for (const m of noComments.matchAll(re)) {
    const offset = /^[;\n{}]/.test(m[0]) ? 1 : 0;
    const codeSlice = codeOnly.slice(m.index + offset);
    if (!/^[ \t]*(?:const|let|var|expect|assert)\b/.test(codeSlice)) continue;
    const rhs = m[1] ?? "";
    if (BARE_IMPORT_RHS_RE.test(rhs)) continue;
    count += 1;
  }
  return count;
}

export function countShadowedAssertionPrimitives(source, path = "a.ts") {
  const text = String(source ?? "");
  const isPy = extOfPath(path) === "py";
  const rawNoComments = stripCommentsPreserveStrings(text, path);
  const rawCodeOnly = maskStringsAndCommentsExact(text, path);
  const { noComments, codeOnly } = blankImportClauses(rawNoComments, rawCodeOnly, isPy);
  return (
    (codeOnly.match(SHADOW_FUNCTION_RE) ?? []).length +
    countRebindMatches(noComments, codeOnly, SHADOW_DECL_RE) +
    countRebindMatches(noComments, codeOnly, SHADOW_DESTRUCTURE_RE) +
    countRebindMatches(noComments, codeOnly, SHADOW_STMT_ASSIGN_RE) +
    (codeOnly.match(SHADOW_METHOD_DOT_RE) ?? []).length +
    countCodeGatedMatches(noComments, codeOnly, SHADOW_METHOD_BRACKET_RE) +
    (codeOnly.match(SHADOW_GLOBAL_DOT_RE) ?? []).length +
    countCodeGatedMatches(noComments, codeOnly, SHADOW_GLOBAL_BRACKET_RE) +
    (codeOnly.match(SHADOW_REFLECT_PATCH_RE) ?? []).length
  );
}

function countSuppressions(source, path = "a.ts") {
  const text = String(source ?? "");
  const comments = findComments(text, path, { includeDirectives: true }).map((c) => c.text);
  const counts = Object.fromEntries(SUPPRESSION_RULES.map(([kind]) => [kind, 0]));
  for (const comment of comments) {
    for (const [kind, re] of SUPPRESSION_RULES) {
      if (re.test(comment)) counts[kind] += 1;
    }
  }
  const rustAttrMatches = maskStringsAndComments(text, "rs").match(/#\[allow\(/g);
  if (rustAttrMatches) counts["rust-go-suppression"] += rustAttrMatches.length;
  return counts;
}

export function newSuppressionPragmas(before, now, path = "a.ts") {
  const prevCounts = countSuppressions(before, path);
  const nextCounts = countSuppressions(now, path);
  return SUPPRESSION_RULES.map(([kind]) => kind).filter((kind) => nextCounts[kind] > prevCounts[kind]);
}

export function weakening(before, now, path = "a.ts") {
  const old = new Set(before.split("\n"));
  const beforeCount = asserts(before);
  const nowCount = asserts(now);
  const beforeTaut = tautologies(before);
  const nowTaut = tautologies(now);
  const beforeShadow = countShadowedAssertionPrimitives(before, path);
  const nowShadow = countShadowedAssertionPrimitives(now, path);
  const parameterized = nowCount >= 1 && loopDrivers(now) > loopDrivers(before);
  const downgradedToTautology = before !== "" && nowTaut > beforeTaut && nowCount - nowTaut < beforeCount - beforeTaut;
  return [
    ...(nowCount < beforeCount && !parameterized ? ["fewer assertions"] : []),
    ...(downgradedToTautology ? ["tautological assertion"] : []),
    ...(nowShadow > beforeShadow ? ["shadowed test assertion primitive"] : []),
    ...(now.split("\n").some((line) => !old.has(line) && SKIPS.test(line)) ? ["new skip, only or todo"] : []),
  ];
}

function changes(git, from) {
  const tokens = git(["diff", "--no-ext-diff", "--no-textconv", "-M", "--name-status", "-z", from, "HEAD"]).split("\0").filter(Boolean);
  const list = [];
  for (let index = 0; index < tokens.length; ) {
    const status = tokens[index];
    const paths = /^[RC]/.test(status) ? 2 : 1;
    list.push({ status: status[0], was: tokens[index + 1], path: tokens[index + paths] });
    index += paths + 1;
  }
  return list;
}

function runGit(repo, args) {
  return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
    env: scrubGitEnv(process.env),
  });
}

function sha256Text(text) {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

function repoTopLevel(repo) {
  return realpathSync(runGit(repo, ["rev-parse", "--show-toplevel"]).trim());
}

function resolveContainedFile(cwdDir, topReal, filePath) {
  const candidate = resolve(cwdDir, filePath);
  if (!existsSync(candidate)) throw new Error(`red-test file does not exist: ${filePath}`);
  const real = realpathSync(candidate);
  if (real === topReal || !real.startsWith(`${topReal}${sep}`)) {
    throw new Error(`red-test file escapes repository root: ${filePath}`);
  }
  const st = statSync(real);
  if (!st.isFile()) throw new Error(`red-test path is not a regular file: ${filePath}`);
  if (st.size > MAX_FREEZE_BYTES) {
    throw new Error(`red-test file exceeds ${MAX_FREEZE_BYTES} bytes: ${filePath}`);
  }
  return { real, rel: relative(topReal, real).replaceAll(sep, "/") };
}

export function freezeFilePath(repo) {
  const gitDir = runGit(repo, ["rev-parse", "--git-dir"]).trim();
  return join(resolve(repo, gitDir), FREEZE_FILENAME);
}

function loadFreezeStore(storePath) {
  if (!existsSync(storePath)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(storePath, "utf8"));
  } catch (error) {
    throw new Error(`corrupt red-test freeze file ${storePath}: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object" || Array.isArray(parsed.files)) {
    throw new Error(`invalid red-test freeze schema in ${storePath}`);
  }
  return parsed;
}

function isGitIgnored(topReal, relPath) {
  try {
    runGit(topReal, ["check-ignore", "--quiet", "--", relPath]);
    return true;
  } catch (error) {
    if (error?.status === 1) return false;
    throw error;
  }
}

export function extractLocalImportSpecifiers(source, filePath = "a.mjs") {
  const noComments = stripCommentsPreserveStrings(source, filePath);
  const codeOnly = maskStringsAndCommentsExact(source, filePath);
  const specs = new Set();
  const inCode = (idx, lead) => {
    const offset = /^[;\n]/.test(lead) ? 1 : 0;
    return /^[ \t]*[A-Za-z_]/.test(codeOnly.slice(idx + offset));
  };
  if (extOfPath(filePath) === "py") {
    for (const m of noComments.matchAll(PY_REL_IMPORT_RE)) {
      if (!inCode(m.index, m[0])) continue;
      const dots = m[1].length;
      const prefix = dots === 1 ? "./" : "../".repeat(dots - 1);
      if (m[2]) {
        specs.add(`${prefix}${m[2].replaceAll(".", "/")}`);
      } else {
        for (const part of String(m[3] ?? "").replace(/[()]/g, "").split(",")) {
          const name = part.trim().split(/\s+as\s+/)[0]?.trim();
          if (name && /^[A-Za-z_]\w*$/.test(name)) specs.add(`${prefix}${name}`);
        }
      }
    }
    return [...specs];
  }
  for (const re of [JS_SIDE_EFFECT_IMPORT_RE, JS_FROM_IMPORT_RE, JS_DYNAMIC_IMPORT_RE]) {
    for (const m of noComments.matchAll(re)) {
      if (inCode(m.index, m[0])) specs.add(m[1]);
    }
  }
  return [...specs];
}

function resolveLocalImportFile(fromReal, topReal, spec) {
  const cleaned = String(spec ?? "").replace(/[?#].*$/, "");
  if (!cleaned) return null;
  const baseDir = dirname(fromReal);
  const candidates = LOCAL_RESOLVE_EXTS.map((ext) => `${cleaned}${ext}`);
  for (const [jsExt, tsExts] of Object.entries(TS_NODENEXT_MAP)) {
    if (cleaned.endsWith(jsExt)) {
      const stem = cleaned.slice(0, -jsExt.length);
      for (const tsExt of tsExts) candidates.push(`${stem}${tsExt}`);
    }
  }
  for (const relCandidate of candidates) {
    const candidate = resolve(baseDir, relCandidate);
    if (!existsSync(candidate)) continue;
    let real;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    if (real === topReal || !real.startsWith(`${topReal}${sep}`)) continue;
    const rel = relative(topReal, real).replaceAll(sep, "/");
    if (rel.split("/").includes("node_modules")) continue;
    const st = statSync(real);
    if (!st.isFile() || st.size > MAX_FREEZE_BYTES) continue;
    return { real, rel };
  }
  return null;
}

function collectTransitiveLocalHelpers(entryReal, entryRel, entryContent, topReal) {
  const helpers = {};
  const visited = new Set([entryRel]);
  const queue = [{ real: entryReal, rel: entryRel, src: entryContent }];
  while (queue.length && Object.keys(helpers).length < MAX_FROZEN_HELPERS) {
    const cur = queue.shift();
    for (const spec of extractLocalImportSpecifiers(cur.src, cur.rel)) {
      const resolved = resolveLocalImportFile(cur.real, topReal, spec);
      if (!resolved || visited.has(resolved.rel)) continue;
      if (!TEST_FILE.test(resolved.rel) && !TEST_HELPER_FILE.test(resolved.rel)) continue;
      if (isGitIgnored(topReal, resolved.rel)) {
        throw new Error(`refusing to freeze gitignored helper file: ${resolved.rel}`);
      }
      visited.add(resolved.rel);
      const helperContent = readFileSync(resolved.real, "utf8");
      helpers[resolved.rel] = { sha256: sha256Text(helperContent) };
      if (Object.keys(helpers).length >= MAX_FROZEN_HELPERS) break;
      queue.push({ real: resolved.real, rel: resolved.rel, src: helperContent });
    }
  }
  return helpers;
}

export function freezeRedTests(repo, files) {
  if (!Array.isArray(files) || !files.length) {
    throw new Error("freezeRedTests requires at least one file path");
  }
  const cwdReal = realpathSync(repo);
  const topReal = repoTopLevel(cwdReal);
  const storePath = freezeFilePath(topReal);
  const existing = loadFreezeStore(storePath) ?? { version: 1, files: {} };
  const recorded = [];
  for (const filePath of files) {
    const { real, rel } = resolveContainedFile(cwdReal, topReal, filePath);
    if (isGitIgnored(topReal, rel)) {
      throw new Error(`refusing to freeze gitignored red-test file: ${rel}`);
    }
    const content = readFileSync(real, "utf8");
    const sha256 = sha256Text(content);
    const helpers = collectTransitiveLocalHelpers(real, rel, content, topReal);
    const prev = existing.files[rel];
    const reFrozenCount = prev ? Number(prev.reFrozenCount ?? 0) + 1 : 0;
    existing.files[rel] = { sha256, content, helpers, frozenAt: new Date().toISOString(), reFrozenCount };
    recorded.push({ path: rel, sha256, helperCount: Object.keys(helpers).length, reFrozenCount });
  }
  mkdirSync(dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(existing, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, storePath);
  return { storePath, recorded };
}

export function clearFrozenRedTests(repo) {
  const storePath = freezeFilePath(repo);
  const existed = existsSync(storePath);
  if (existed) rmSync(storePath, { force: true });
  return { cleared: existed, storePath };
}

export function checkFrozenRedTests(repo) {
  const topReal = repoTopLevel(repo);
  const storePath = freezeFilePath(topReal);
  const store = loadFreezeStore(storePath);
  if (!store) return [];
  const findings = [];
  for (const rel of Object.keys(store.files).sort()) {
    const entry = store.files[rel];
    if (!entry || typeof entry.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new Error(`invalid freeze entry for "${rel}" in ${storePath}`);
    }
    const candidate = resolve(topReal, rel);
    if (candidate === topReal || !candidate.startsWith(`${topReal}${sep}`)) {
      throw new Error(`freeze entry escapes repository root: ${rel}`);
    }
    if (!existsSync(candidate)) {
      findings.push({ path: rel, reasons: ["frozen red-test deleted"] });
      continue;
    }
    const real = realpathSync(candidate);
    if (real === topReal || !real.startsWith(`${topReal}${sep}`)) {
      findings.push({ path: rel, reasons: ["frozen red-test replaced with external symlink"] });
      continue;
    }
    const nowText = readFileSync(real, "utf8");
    const nowHash = sha256Text(nowText);
    const reasons = [];
    if (isGitIgnored(topReal, rel)) {
      reasons.push("frozen red-test is hidden by .gitignore");
    }
    if (nowHash !== entry.sha256) {
      const beforeText = typeof entry.content === "string" ? entry.content : "";
      reasons.push(
        `frozen red-test modified since red run (${entry.sha256.slice(0, 8)} -> ${nowHash.slice(0, 8)})`,
        ...weakening(beforeText, nowText, rel),
        ...(NON_TEST_CODE_FILE.test(rel) ? newSuppressionPragmas(beforeText, nowText, rel).map((k) => `new ${k}`) : []),
      );
    }
    if (entry.helpers !== undefined) {
      if (!entry.helpers || typeof entry.helpers !== "object" || Array.isArray(entry.helpers)) {
        throw new Error(`invalid freeze helpers schema for "${rel}" in ${storePath}`);
      }
      for (const helperRel of Object.keys(entry.helpers).sort()) {
        const helperEntry = entry.helpers[helperRel];
        if (!helperEntry || typeof helperEntry.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(helperEntry.sha256)) {
          throw new Error(`invalid freeze helper entry "${helperRel}" for "${rel}" in ${storePath}`);
        }
        const hCandidate = resolve(topReal, helperRel);
        if (hCandidate === topReal || !hCandidate.startsWith(`${topReal}${sep}`)) {
          throw new Error(`freeze helper entry escapes repository root: ${helperRel}`);
        }
        if (isGitIgnored(topReal, helperRel)) {
          reasons.push(`frozen helper "${helperRel}" is hidden by .gitignore`);
        }
        if (!existsSync(hCandidate)) {
          reasons.push(`frozen helper "${helperRel}" deleted since red run`);
          continue;
        }
        const hReal = realpathSync(hCandidate);
        if (hReal === topReal || !hReal.startsWith(`${topReal}${sep}`)) {
          reasons.push(`frozen helper "${helperRel}" replaced with external symlink`);
          continue;
        }
        const hHash = sha256Text(readFileSync(hReal, "utf8"));
        if (hHash !== helperEntry.sha256) {
          reasons.push(`frozen helper "${helperRel}" modified since red run (${helperEntry.sha256.slice(0, 8)} -> ${hHash.slice(0, 8)})`);
        }
      }
    }
    if (reasons.length) findings.push({ path: rel, reasons });
  }
  return findings;
}

function mergeFindings(...lists) {
  const byPath = new Map();
  for (const list of lists) {
    for (const item of list) {
      if (!byPath.has(item.path)) byPath.set(item.path, new Set());
      for (const reason of item.reasons) byPath.get(item.path).add(reason);
    }
  }
  return [...byPath.entries()].map(([path, reasons]) => ({ path, reasons: [...reasons] }));
}

export function weakenedTests(repo, base, { requireDiff = false } = {}) {
  const git = (args) => runGit(repo, args);
  const from = git(["merge-base", base, "HEAD"]).trim();
  const diffEntries = changes(git, from);
  if (requireDiff && diffEntries.length === 0) {
    return mergeFindings([{ path: "<diff>", reasons: [`empty diff range ${from.slice(0, 8)}..HEAD`] }], checkFrozenRedTests(repo));
  }
  const committed = diffEntries.flatMap(({ status, was, path }) => {
    if (status === "D") return TEST_FILE.test(path) ? [{ path, reasons: ["deleted"] }] : [];
    if (!TEST_FILE.test(path)) {
      if (TEST_FILE.test(was)) return [{ path: was, reasons: ["moved out of the test paths"] }];
      if (NON_TEST_CODE_FILE.test(path)) {
        const sup = newSuppressionPragmas(status === "A" ? "" : git(["show", `${from}:${was}`]), git(["show", `HEAD:${path}`]), path);
        if (sup.length) return [{ path, reasons: sup.map((k) => `new ${k}`) }];
      }
      return [];
    }
    const beforeText = status === "A" ? "" : git(["show", `${from}:${was}`]);
    const nowText = git(["show", `HEAD:${path}`]);
    const reasons = [
      ...weakening(beforeText, nowText, path),
      ...(NON_TEST_CODE_FILE.test(path) ? newSuppressionPragmas(beforeText, nowText, path).map((k) => `new ${k}`) : []),
    ];
    return reasons.length ? [{ path, reasons }] : [];
  });
  return mergeFindings(committed, checkFrozenRedTests(repo));
}

const USAGE = "usage: weakened-tests.mjs --base <integration branch> [--require-diff] | --freeze <file...> | --check-freeze | --clear-freeze";

export function run() {
  const { positional, flags, unknownFlags } = parseFlags(process.argv.slice(2), {
    boolean: ["freeze", "check-freeze", "clear-freeze", "require-diff"],
    value: ["base"],
  });
  const modes = [Boolean(flags.base), Boolean(flags.freeze), Boolean(flags["check-freeze"]), Boolean(flags["clear-freeze"])].filter(Boolean).length;
  if (unknownFlags.length || modes !== 1 || (flags["require-diff"] && !flags.base)) {
    console.error(USAGE);
    return exitAfterOutput(2);
  }
  try {
    if (flags.freeze) {
      if (!positional.length) {
        console.error(USAGE);
        return exitAfterOutput(2);
      }
      const { recorded } = freezeRedTests(process.cwd(), positional);
      for (const item of recorded) {
        const helpersNote = item.helperCount ? `, ${item.helperCount} helper(s)` : "";
        console.log(`${item.path}: frozen ${item.sha256.slice(0, 12)}${helpersNote}${item.reFrozenCount ? ` (re-frozen #${item.reFrozenCount})` : ""}`);
      }
      return exitAfterOutput(0);
    }
    if (flags["clear-freeze"]) {
      if (positional.length) {
        console.error(USAGE);
        return exitAfterOutput(2);
      }
      const { cleared } = clearFrozenRedTests(process.cwd());
      console.log(cleared ? "Cleared red-test freeze." : "No red-test freeze present.");
      return exitAfterOutput(0);
    }
    if (flags["check-freeze"]) {
      if (positional.length) {
        console.error(USAGE);
        return exitAfterOutput(2);
      }
      const found = checkFrozenRedTests(process.cwd());
      for (const { path, reasons } of found) console.log(`${path}: ${reasons.join(", ")}`);
      if (!found.length) console.log("Frozen red-tests match their baseline.");
      return exitAfterOutput(found.length ? 1 : 0);
    }
    if (positional.length) {
      console.error(USAGE);
      return exitAfterOutput(2);
    }
    const found = weakenedTests(process.cwd(), flags.base, { requireDiff: Boolean(flags["require-diff"]) });
    for (const { path, reasons } of found) console.log(`${path}: ${reasons.join(", ")}`);
    if (!found.length) console.log("No weakened tests since the integration base.");
    exitAfterOutput(found.length ? 1 : 0);
  } catch (error) {
    console.error(`weakened-tests: ${String(error.stderr ?? "").trim() || error.message}`);
    return exitAfterOutput(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

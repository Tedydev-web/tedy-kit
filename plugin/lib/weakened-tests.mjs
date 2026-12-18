import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { findComments, maskStringsAndComments } from "./comment-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$)/;
const NON_TEST_CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rs|go|sol)$/;
const MAX_FREEZE_BYTES = 256 * 1024;
const FREEZE_FILENAME = "tedy-red-test-freeze.json";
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

export function weakening(before, now) {
  const old = new Set(before.split("\n"));
  const beforeCount = asserts(before);
  const nowCount = asserts(now);
  const beforeTaut = tautologies(before);
  const nowTaut = tautologies(now);
  const parameterized = nowCount >= 1 && loopDrivers(now) > loopDrivers(before);
  const downgradedToTautology = before !== "" && nowTaut > beforeTaut && nowCount - nowTaut < beforeCount - beforeTaut;
  return [
    ...(nowCount < beforeCount && !parameterized ? ["fewer assertions"] : []),
    ...(downgradedToTautology ? ["tautological assertion"] : []),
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
    const content = readFileSync(real, "utf8");
    const sha256 = sha256Text(content);
    const prev = existing.files[rel];
    const reFrozenCount = prev ? Number(prev.reFrozenCount ?? 0) + 1 : 0;
    existing.files[rel] = { sha256, content, frozenAt: new Date().toISOString(), reFrozenCount };
    recorded.push({ path: rel, sha256, reFrozenCount });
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
    if (nowHash === entry.sha256) continue;
    const beforeText = typeof entry.content === "string" ? entry.content : "";
    const reasons = [
      `frozen red-test modified since red run (${entry.sha256.slice(0, 8)} -> ${nowHash.slice(0, 8)})`,
      ...weakening(beforeText, nowText),
      ...(NON_TEST_CODE_FILE.test(rel) ? newSuppressionPragmas(beforeText, nowText, rel).map((k) => `new ${k}`) : []),
    ];
    findings.push({ path: rel, reasons });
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

export function weakenedTests(repo, base) {
  const git = (args) => runGit(repo, args);
  const from = git(["merge-base", base, "HEAD"]).trim();
  const committed = changes(git, from).flatMap(({ status, was, path }) => {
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
      ...weakening(beforeText, nowText),
      ...(NON_TEST_CODE_FILE.test(path) ? newSuppressionPragmas(beforeText, nowText, path).map((k) => `new ${k}`) : []),
    ];
    return reasons.length ? [{ path, reasons }] : [];
  });
  return mergeFindings(committed, checkFrozenRedTests(repo));
}

const USAGE = "usage: weakened-tests.mjs --base <integration branch> | --freeze <file...> | --check-freeze | --clear-freeze";

export function run() {
  const { positional, flags, unknownFlags } = parseFlags(process.argv.slice(2), {
    boolean: ["freeze", "check-freeze", "clear-freeze"],
    value: ["base"],
  });
  const modes = [Boolean(flags.base), Boolean(flags.freeze), Boolean(flags["check-freeze"]), Boolean(flags["clear-freeze"])].filter(Boolean).length;
  if (unknownFlags.length || modes !== 1) {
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
        console.log(`${item.path}: frozen ${item.sha256.slice(0, 12)}${item.reFrozenCount ? ` (re-frozen #${item.reFrozenCount})` : ""}`);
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
    const found = weakenedTests(process.cwd(), flags.base);
    for (const { path, reasons } of found) console.log(`${path}: ${reasons.join(", ")}`);
    if (!found.length) console.log("No weakened tests since the integration base.");
    exitAfterOutput(found.length ? 1 : 0);
  } catch (error) {
    console.error(`weakened-tests: ${String(error.stderr ?? "").trim() || error.message}`);
    return exitAfterOutput(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

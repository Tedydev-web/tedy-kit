import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { findComments, maskStringsAndComments } from "./comment-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$)/;
const NON_TEST_CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rs|go|sol)$/;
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

export function weakenedTests(repo, base) {
  const git = (args) =>
    execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repo, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      env: scrubGitEnv(process.env),
    });
  const from = git(["merge-base", base, "HEAD"]).trim();
  return changes(git, from).flatMap(({ status, was, path }) => {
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
}

export function run() {
  const { flags, unknownFlags } = parseFlags(process.argv.slice(2), { boolean: [], value: ["base"] });
  if (unknownFlags.length || !flags.base) {
    console.error("usage: weakened-tests.mjs --base <integration branch>");
    return exitAfterOutput(2);
  }
  let found;
  try {
    found = weakenedTests(process.cwd(), flags.base);
  } catch (error) {
    console.error(`weakened-tests: ${String(error.stderr ?? "").trim() || error.message}`);
    return exitAfterOutput(2);
  }
  for (const { path, reasons } of found) console.log(`${path}: ${reasons.join(", ")}`);
  if (!found.length) console.log("No weakened tests since the integration base.");
  exitAfterOutput(found.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

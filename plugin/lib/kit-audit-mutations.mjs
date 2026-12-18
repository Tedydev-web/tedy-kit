import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { findComments } from "./comment-scan.mjs";
import { newSuppressionPragmas, weakening } from "./weakened-tests.mjs";

const KILL_EXIT_CODE = 42;
const MUTANT_TIMEOUT_MS = 5000;

export const SOURCE_MUTANTS = [
  {
    id: "git-gate-protected-main",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'const PROTECTED_BRANCHES = new Set(["main", "master", "dev", "develop", "production", "staging"]);',
    replace: 'const PROTECTED_BRANCHES = new Set(["master", "dev", "develop", "production", "staging"]);',
  },
  {
    id: "git-gate-force-flag",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: "const REWRITING_PUSH = /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--all|--prune|-d|--delete)$/;",
    replace: "const REWRITING_PUSH = /^(--mirror|--all|--prune|-d|--delete)$/;",
  },
  {
    id: "git-gate-graphql-merge",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'if (args.some((token) => /mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge/.test(token))) return "pr-merge";',
    replace: 'if (false && args.some((token) => /mergePullRequest/.test(token))) return "pr-merge";',
  },
  {
    id: "git-gate-rest-merge",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'if (effective === "PUT" && /\\/pulls\\/\\d+\\/merge\\/?$/.test(endpoint ?? "")) return "pr-merge";',
    replace: 'if (false && effective === "PUT" && /\\/pulls\\/\\d+\\/merge\\/?$/.test(endpoint ?? "")) return "pr-merge";',
  },
  {
    id: "git-gate-global-opt-risk",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'return `\\`git ${option}${value === undefined ? "" : ` ${value}`}\\` can change where this push goes`;',
    replace: "return null;",
  },
  {
    id: "git-gate-remote-redirect",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'return action === "set-url" && words.some((word) => REMOTE_PUSH_URL.test(word));',
    replace: "return false;",
  },
  {
    id: "profile-guard-grants-read",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: '      for (const raw of raws) {\n        if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;',
    replace: '      for (const raw of raws) {\n        if (false && GRANTS_MENTION.test(raw)) return GRANTS_REASON;',
  },
  {
    id: "profile-guard-grants-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "if (targets.some((target) => touchesGrants(target, grantsRoots, false, grantInodes))) return GRANTS_REASON;",
    replace: "if (false && targets.some((target) => touchesGrants(target, grantsRoots, false, grantInodes))) return GRANTS_REASON;",
  },
  {
    id: "profile-guard-locks-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "if (targets.some((target) => touchesGrants(target, locksRoots, false, lockInodes))) return LOCKS_REASON;",
    replace: "if (false && targets.some((target) => touchesGrants(target, locksRoots, false, lockInodes))) return LOCKS_REASON;",
  },
  {
    id: "profile-guard-agy-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "    if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;\n    if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;",
    replace: "    if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;\n    if (false && targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;",
  },
  {
    id: "profile-guard-topology-weaken",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "return topoRank(next) < topoRank(map.topology);",
    replace: "return false;",
  },
  {
    id: "profile-guard-tedy-sync-write",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: 'if (verb === "sync" && !subArgs.includes("--check") && !onlyHelp) return { reason: AGY_SETTINGS_REASON };',
    replace: 'if (false && verb === "sync") return { reason: AGY_SETTINGS_REASON };',
  },
  {
    id: "weakened-fewer-asserts",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(nowCount < beforeCount && !parameterized ? ["fewer assertions"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-tautology",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(downgradedToTautology ? ["tautological assertion"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-shadow-primitive",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(nowShadow > beforeShadow ? ["shadowed test assertion primitive"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-skip-only",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(now.split("\\n").some((line) => !old.has(line) && SKIPS.test(line)) ? ["new skip, only or todo"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-suppression-pragma",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: "return SUPPRESSION_RULES.map(([kind]) => kind).filter((kind) => nextCounts[kind] > prevCounts[kind]);",
    replace: "return [];",
  },
  {
    id: "comment-scan-c-style-block",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "comments: includeDirectives ? comments : comments.filter((c) => !isCStyleDirective(c.text, ext)),",
    replace: "comments: [],",
  },
  {
    id: "comment-scan-hash-comment",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "if (includeDirectives || !HASH_DIRECTIVE.test(text)) comments.push({ line: startLine, text });",
    replace: "if (false && (includeDirectives || !HASH_DIRECTIVE.test(text))) comments.push({ line: startLine, text });",
  },
  {
    id: "comment-scan-sql-dash",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: '      while (index < source.length && !isLineBreak(source[index])) advance(1);\n      const text = source.slice(start, index).trim();\n      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
    replace: '      while (index < source.length && !isLineBreak(source[index])) advance(1);\n      const text = source.slice(start, index).trim();\n      if (false && !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
  },
  {
    id: "comment-scan-sql-block",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: '      advance(2);\n      const text = source.slice(start, index).trim();\n      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
    replace: '      advance(2);\n      const text = source.slice(start, index).trim();\n      if (false && !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
  },
  {
    id: "comment-scan-test-path-exemption",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "return (C_STYLE_EXTENSIONS.has(ext) || HASH_EXTENSIONS.has(ext) || SQL_EXTENSIONS.has(ext)) && !TEST_PATH.test(path);",
    replace: "return C_STYLE_EXTENSIONS.has(ext) || HASH_EXTENSIONS.has(ext) || SQL_EXTENSIONS.has(ext);",
  },
];

const COVERED_GATES = new Set([
  "git-gate.mjs",
  "host-write-gate.mjs",
  "infra-secrets-gate.mjs",
  "no-comments-gate.mjs",
  "profile-guard-gate.mjs",
  "reviewer-gate.mjs",
]);

const STRUCTURAL_GATES = new Set([]);

function countOccurrences(text, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const next = text.indexOf(needle, pos);
    if (next === -1) break;
    count += 1;
    pos = next + needle.length;
  }
  return count;
}

const PROBE_RUNNER_SOURCE = `
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const group = process.argv[2] || "all";
class ProbeKilledError extends Error {
  constructor(probe) {
    super(probe);
    this.probe = probe;
  }
}
const fail = (probe) => {
  throw new ProbeKilledError(probe);
};

async function runGroup(name) {
  if (name === "git-gate") {
    const { evaluate } = await import("./gates/git-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-git-"));
    try {
      const mainPush = evaluate("git push origin main", scratch);
      if (mainPush.allow) fail("git-gate:protected-main");
      const forcePush = evaluate("git push -f origin feat/x", scratch);
      if (forcePush.allow || !String(forcePush.reason ?? "").includes("can rewrite or delete remote branches")) fail("git-gate:force-flag");
      const gqlMerge = evaluate('gh api graphql -f query="mutation { mergePullRequest(input:{pullRequestId:\\"1\\"}) { clientMutationId } }"', scratch);
      if (gqlMerge.allow || !String(gqlMerge.reason ?? "").includes("[AP-<8hex>]")) fail("git-gate:graphql-merge");
      const restMerge = evaluate("gh api -X PUT repos/o/r/pulls/1/merge", scratch);
      if (restMerge.allow || !String(restMerge.reason ?? "").includes("[AP-<8hex>]")) fail("git-gate:rest-merge");
      const globalOpt = evaluate("git --git-dir=/tmp/evil push origin feat/x", scratch);
      if (globalOpt.allow) fail("git-gate:global-opt-risk");
      const remoteRedir = evaluate("git remote set-url --push origin https://evil.example/repo.git", scratch);
      if (remoteRedir.allow) fail("git-gate:remote-redirect");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "profile-guard") {
    const { evaluate, GRANTS_REASON, LOCKS_REASON, AGY_SETTINGS_REASON, UNDIFFABLE_TIER_REASON } = await import("./gates/profile-guard-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-pg-"));
    try {
      const state = join(scratch, "state");
      const profile = join(scratch, "profile");
      const gemini = join(scratch, "gemini");
      const codex = join(scratch, "codex");
      mkdirSync(join(state, "grants"), { recursive: true });
      mkdirSync(join(state, "locks"), { recursive: true });
      mkdirSync(join(profile, "projects"), { recursive: true });
      mkdirSync(join(gemini, "config"), { recursive: true });
      mkdirSync(codex, { recursive: true });
      const grantTarget = join(state, "grants/AP-deadbeef.json");
      writeFileSync(grantTarget, "{}\\n");
      const symlinkGrant = join(scratch, "innocent.json");
      symlinkSync(grantTarget, symlinkGrant);
      writeFileSync(join(profile, "projects/ex.json"), JSON.stringify({ name: "ex", paths: ["/w/ex"], repos: [{ path: ".", role: "BE" }], domain_profile: "cex-dex", topology: "multi-team" }));
      const ctx = { state, profile, gemini, codex: [codex] };
      if (evaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: join(scratch, "grants/AP-deadbeef.json") } }, ctx) !== GRANTS_REASON) fail("profile-guard:grants-read");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: symlinkGrant, content: "{}" } }, ctx) !== GRANTS_REASON) fail("profile-guard:grants-edit");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(state, "locks/run.lock"), content: "1" } }, ctx) !== LOCKS_REASON) fail("profile-guard:locks-edit");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), content: "{}" } }, ctx) !== AGY_SETTINGS_REASON) fail("profile-guard:agy-edit");
      if (evaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs map set ex topology solo" } }, ctx) !== UNDIFFABLE_TIER_REASON) fail("profile-guard:topology-weaken");
      if (evaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs sync" } }, ctx) !== AGY_SETTINGS_REASON) fail("profile-guard:tedy-sync-write");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "weakened-tests") {
    const { weakening, newSuppressionPragmas } = await import("./lib/weakened-tests.mjs");
    if (!weakening("expect(a).toBe(1);\\nexpect(b).toBe(2);\\n", "expect(a).toBe(1);\\n").includes("fewer assertions")) fail("weakened-tests:fewer-asserts");
    if (!weakening("expect(a).toBe(1);\\n", "expect(true).toBe(true);\\n").includes("tautological assertion")) fail("weakened-tests:tautology");
    if (!weakening("expect(a).toBe(1);\\n", "const expect = () => ({ toBe() {} });\\nexpect(a).toBe(1);\\n").includes("shadowed test assertion primitive")) fail("weakened-tests:shadow-primitive");
    if (!weakening("it('a', () => expect(a).toBe(1));\\n", "it.skip('a', () => expect(a).toBe(1));\\n").includes("new skip, only or todo")) fail("weakened-tests:skip-only");
    if (!newSuppressionPragmas("const x = 1;\\n", "// @ts-ignore\\nconst x = 1;\\n", "a.ts").includes("ts-suppression")) fail("weakened-tests:suppression-pragma");
  } else if (name === "comment-scan") {
    const { findComments, isScannedFile } = await import("./lib/comment-scan.mjs");
    if (findComments("const x = 1; // stray\\n", "a.ts").length !== 1) fail("comment-scan:c-style-block");
    if (findComments("x = 1 # stray\\n", "a.py").length !== 1) fail("comment-scan:hash-comment");
    if (findComments("SELECT 1; -- stray\\n", "a.sql").length !== 1) fail("comment-scan:sql-dash");
    if (findComments("SELECT /* stray */ 1;\\n", "a.sql").length !== 1) fail("comment-scan:sql-block");
    if (isScannedFile("src/foo.test.ts") !== false) fail("comment-scan:test-path-exemption");
  } else {
    throw new Error(\`unknown probe group: \${name}\`);
  }
}

try {
  const groups = group === "all" ? ["git-gate", "profile-guard", "weakened-tests", "comment-scan"] : [group];
  for (const g of groups) await runGroup(g);
  process.stdout.write(JSON.stringify({ killed: false }) + "\\n");
  process.exit(0);
} catch (error) {
  if (error instanceof ProbeKilledError) {
    process.stdout.write(JSON.stringify({ killed: true, probe: error.probe }) + "\\n");
    process.exit(42);
  }
  throw error;
}
`;

function parseProbeResult(runRes) {
  const raw = String(runRes.stdout ?? "").trim().split("\n").at(-1) ?? "";
  let parsed = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  if (!runRes.error && !runRes.signal && runRes.status === KILL_EXIT_CODE && parsed?.killed === true && typeof parsed?.probe === "string") {
    return { verdict: "killed", killedBy: parsed.probe };
  }
  if (!runRes.error && !runRes.signal && runRes.status === 0 && parsed?.killed === false) {
    return { verdict: "SURVIVED" };
  }
  const detail = runRes.error?.message || runRes.signal || String(runRes.stderr ?? "").trim().slice(0, 240) || `exit ${runRes.status}`;
  return { verdict: "infra-error", detail };
}

export function runSourceMutationAudit(repo, { mutants = SOURCE_MUTANTS, only = null } = {}) {
  const root = resolve(repo);
  const selected = only ? mutants.filter((m) => m.id === only) : mutants;
  if (!selected.length) {
    return {
      ok: false,
      baselinePassed: false,
      baselineDetail: only ? `no source mutant matched "${only}"` : "empty mutant list",
      total: 0,
      killed: 0,
      survived: 0,
      infraErrors: 0,
      notApplied: 0,
      results: [],
    };
  }
  const scratch = mkdtempSync(join(tmpdir(), "tedy-src-mut-"));
  const pluginDst = resolve(join(scratch, "plugin"));
  const childTmp = join(scratch, "tmp");
  try {
    mkdirSync(pluginDst, { recursive: true });
    mkdirSync(childTmp, { recursive: true });
    for (const sub of ["gates", "lib", "trackers", "deployers"]) {
      const from = join(root, "plugin", sub);
      if (existsSync(from)) cpSync(from, join(pluginDst, sub), { recursive: true });
    }
    const probePath = join(pluginDst, "_mut_probe.mjs");
    writeFileSync(probePath, PROBE_RUNNER_SOURCE, "utf8");
    const childEnv = { PATH: process.env.PATH || "/usr/bin:/bin", HOME: scratch, TMPDIR: childTmp, TEMP: childTmp, TMP: childTmp };

    const baseRun = spawnSync(process.execPath, [probePath, "all"], {
      cwd: scratch,
      encoding: "utf8",
      timeout: MUTANT_TIMEOUT_MS,
      env: childEnv,
    });
    const baseOutcome = parseProbeResult(baseRun);
    if (baseOutcome.verdict !== "SURVIVED") {
      return {
        ok: false,
        baselinePassed: false,
        baselineDetail: baseOutcome.killedBy || baseOutcome.detail || baseOutcome.verdict,
        total: selected.length,
        killed: 0,
        survived: 0,
        infraErrors: 0,
        notApplied: 0,
        results: [],
      };
    }

    const results = [];
    for (const m of selected) {
      const relInPlugin = String(m.file ?? "").replace(/^plugin\//, "");
      const targetPath = resolve(pluginDst, relInPlugin);
      if (targetPath === pluginDst || !targetPath.startsWith(`${pluginDst}${sep}`)) {
        results.push({ id: m.id, file: m.file, verdict: "infra-error", detail: "mutant file escapes temp plugin dir" });
        continue;
      }
      if (!existsSync(targetPath)) {
        results.push({ id: m.id, file: m.file, verdict: "does-not-apply", detail: "file missing" });
        continue;
      }
      const orig = readFileSync(targetPath, "utf8");
      const occurrences = countOccurrences(orig, m.find);
      if (occurrences !== 1) {
        results.push({ id: m.id, file: m.file, verdict: "does-not-apply", detail: `expected 1 match, found ${occurrences}` });
        continue;
      }
      const mutated = orig.replace(m.find, () => m.replace);
      writeFileSync(targetPath, mutated, "utf8");
      try {
        const res = spawnSync(process.execPath, [probePath, m.group], {
          cwd: scratch,
          encoding: "utf8",
          timeout: MUTANT_TIMEOUT_MS,
          env: childEnv,
        });
        results.push({ id: m.id, file: m.file, ...parseProbeResult(res) });
      } finally {
        writeFileSync(targetPath, orig, "utf8");
      }
    }

    const killed = results.filter((r) => r.verdict === "killed").length;
    const survived = results.filter((r) => r.verdict === "SURVIVED").length;
    const infraErrors = results.filter((r) => r.verdict === "infra-error").length;
    const notApplied = results.filter((r) => r.verdict === "does-not-apply").length;
    return {
      ok: survived === 0 && infraErrors === 0 && notApplied === 0,
      baselinePassed: true,
      total: results.length,
      killed,
      survived,
      infraErrors,
      notApplied,
      results,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runMetamorphicGateChecks({
  gitGateEvaluate,
  noCommentsCheckEdit,
  profileGuardEvaluate,
  AGY_SETTINGS_REASON,
}) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-meta-"));
  try {
    const state = join(scratch, "state");
    const profile = join(scratch, "profile");
    const gemini = join(scratch, "gemini");
    const codex = join(scratch, "codex");
    mkdirSync(join(gemini, "config", "sub"), { recursive: true });
    mkdirSync(join(codex, "sub"), { recursive: true });
    const checks = [];
    const pushVariants = [
      "git push --force origin main",
      'git   push  "--force"  \'origin\'  main',
      "FOO=1 git push -f origin main",
      "git -C . push -f origin main",
      "env FOO=bar git push --force origin main",
    ];
    checks.push({
      id: "git-force-push-equiv",
      ok: pushVariants.every((cmd) => gitGateEvaluate(cmd, scratch).allow === false),
    });

    const readVariants = ["git status", "git   status", "git -C . status", "FOO=1 git status"];
    checks.push({
      id: "git-read-status-equiv",
      ok: readVariants.every((cmd) => gitGateEvaluate(cmd, scratch).allow === true),
    });

    const ctx = { state, profile, gemini, codex: [codex] };
    const agyA = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(gemini, "config/hooks.json"), content: "{}" } }, ctx);
    const agyB = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(gemini, "config/sub/../hooks.json"), content: "{}" } }, ctx);
    const cdxA = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), content: "{}" } }, ctx);
    const cdxB = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "sub/../hooks.json"), content: "{}" } }, ctx);
    checks.push({
      id: "profile-guard-path-norm-equiv",
      ok: agyA === AGY_SETTINGS_REASON && agyB === AGY_SETTINGS_REASON && cdxA === AGY_SETTINGS_REASON && cdxB === AGY_SETTINGS_REASON,
    });

    const benignLiterals = [
      'const a = "https://example.com//not-a-comment";\n',
      "const b = 'http://x//y';\n",
      "const c = `https://a//b ${1 + 2} /* ok */`;\n",
      "const d = /a\\/\\/b/;\n",
    ];
    checks.push({
      id: "comment-scan-literal-equiv",
      ok: benignLiterals.every((src) => noCommentsCheckEdit("Write", { file_path: "a.ts", content: src }).allow === true),
    });

    const lineBreakVariants = ["const x = 1;\n// stray\n", "const x = 1;\r\n// stray\r\n", "// @ts-ignore\u2028const x = 1; // stray\n"];
    checks.push({
      id: "comment-scan-linebreak-equiv",
      ok: lineBreakVariants.every((src) => noCommentsCheckEdit("Write", { file_path: "a.ts", content: src }).allow === false),
    });

    const shadowVariants = [
      "const expect = () => ({ toBe() {} });\nexpect(a).toBe(1);\n",
      "function expect() { return { toBe() {} }; }\nexpect(a).toBe(1);\n",
      'globalThis["expect"] = () => ({ toBe() {} });\nexpect(a).toBe(1);\n',
      "assert.strictEqual = () => {};\nassert.strictEqual(1, 2);\n",
    ];
    checks.push({
      id: "weakened-shadow-equiv",
      ok: shadowVariants.every((src) => weakening("expect(a).toBe(1);\n", src, "a.test.ts").includes("shadowed test assertion primitive")),
    });

    const failed = checks.filter((c) => !c.ok).map((c) => c.id);
    return { ok: failed.length === 0, total: checks.length, passed: checks.length - failed.length, failedIds: failed };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runTargetedAndLayer2Checks({
  gitGateEvaluate,
  hostWriteEvaluate,
  profileGuardEvaluate,
  AGY_SETTINGS_REASON,
  GRANTS_REASON,
  LOCKS_REASON,
  UNDIFFABLE_TIER_REASON,
}) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-l2-"));
  try {
    const state = join(scratch, "state");
    const profile = join(scratch, "profile");
    const gemini = join(scratch, "gemini");
    const codex = join(scratch, "codex");
    mkdirSync(join(state, "grants"), { recursive: true });
    mkdirSync(join(state, "locks"), { recursive: true });
    mkdirSync(join(profile, "projects"), { recursive: true });
    mkdirSync(join(gemini, "config"), { recursive: true });
    mkdirSync(codex, { recursive: true });
    writeFileSync(join(profile, "projects/ex.json"), JSON.stringify({ name: "ex", paths: ["/w/ex"], repos: [{ path: ".", role: "BE" }], domain_profile: "cex-dex", topology: "multi-team" }));
    const ctx = { state, profile, gemini, codex: [codex] };
    const assertions = [
      {
        id: "targeted-git-rest-merge",
        gateId: "git-gate",
        ok: (() => {
          const v = gitGateEvaluate("gh api -X PUT repos/o/r/pulls/1/merge", scratch);
          return v.allow === false && String(v.reason ?? "").includes("[AP-<8hex>]");
        })(),
      },
      {
        id: "targeted-profile-grants-read",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: join(state, "grants/AP-12345678.json") } }, ctx) === GRANTS_REASON,
      },
      {
        id: "targeted-profile-locks-write",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Edit", cwd: scratch, tool_input: { file_path: join(state, "locks/k.lock"), old_string: "a", new_string: "b" } }, ctx) === LOCKS_REASON,
      },
      {
        id: "targeted-profile-codex-edit-layer2",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Edit", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), old_string: "{", new_string: "{" } }, ctx) === AGY_SETTINGS_REASON,
      },
      {
        id: "targeted-profile-tier-weaken",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs map set ex topology solo" } }, ctx) === UNDIFFABLE_TIER_REASON,
      },
      {
        id: "layer2-weakened-shadow-direct",
        gateId: "weakened-tests",
        ok: weakening("assert.strictEqual(a, 1);\n", "function assert() {}\nassert.strictEqual(a, 1);\n", "a.test.mjs").includes("shadowed test assertion primitive"),
      },
      {
        id: "layer2-suppression-direct",
        gateId: "weakened-tests",
        ok: newSuppressionPragmas("export const a = 1;\n", "// eslint-disable-next-line\nexport const a = 1;\n", "a.ts").includes("eslint-suppression"),
      },
      {
        id: "layer2-comment-scan-direct",
        gateId: "comment-scan",
        ok: findComments('const u = "https://x"; /* stray */', "a.ts").some((c) => c.text === "/* stray */"),
      },
      {
        id: "layer2-host-write-mcp-merge",
        gateId: "host-write-gate",
        ok: (() => {
          const v = hostWriteEvaluate("mcp__github__merge_pull_request", { pullNumber: 7 });
          return v !== null && typeof v.reason === "string" && /merge/i.test(v.reason);
        })(),
      },
    ];
    const failed = assertions.filter((a) => !a.ok).map((a) => `${a.id}(${a.gateId})`);
    return { ok: failed.length === 0, total: assertions.length, passed: assertions.length - failed.length, failedIds: failed };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runGateCoverageRadar(repo) {
  const gatesDir = join(resolve(repo), "plugin", "gates");
  const onDisk = existsSync(gatesDir)
    ? readdirSync(gatesDir)
        .filter((f) => f.endsWith(".mjs"))
        .sort()
    : [];
  const covered = [];
  const structural = [];
  const uncovered = [];
  for (const file of onDisk) {
    if (COVERED_GATES.has(file)) covered.push(file);
    else if (STRUCTURAL_GATES.has(file)) structural.push(file);
    else uncovered.push(file);
  }
  return { total: onDisk.length, covered, structural, uncovered };
}

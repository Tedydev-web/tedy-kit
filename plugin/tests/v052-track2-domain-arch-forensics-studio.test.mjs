import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { scanDiffText, scanRepoRange } from "../lib/domain-check.mjs";
import { evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { classifyKbTier, estimateTokensMultilingual, getKnowledgeDoc, kbStats, queryKnowledgeBase } from "../lib/kb-search.mjs";
import { formatKitAudit, runKitAudit } from "../lib/kit-audit.mjs";
import { assessDocFreshness } from "../lib/kit-checks.mjs";
import { compareCacheCost, spendByModel, transcriptForensics } from "../lib/kit-digest.mjs";
import {
  compareFileBaselines,
  crossHostSkillCompatErrors,
  specNumericSymmetryErrors,
  staticRedosPatternErrors,
} from "../lib/kit-governance-checks.mjs";
import { moduleBoundaryErrors, moduleConcentrationMetrics } from "../lib/kit-graph.mjs";
import { skillStocktake } from "../lib/kit-telemetry.mjs";
import { executeSweep, safeFetchText, validatePublicUrl } from "../lib/prior-art-sweep.mjs";
import { getSessionTurnWindow, searchPastSessions } from "../lib/session-search.mjs";
import { computePlanDiffBlocks, runStudioRiskMap } from "../lib/studio.mjs";
import { computeInlineWordDiffHtml, computeTableRowDiffHtml, renderPrRiskMapHtml } from "../lib/studio-render.mjs";
import { auditHtmlFile, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

function mkPatch(file, lines) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
  ].join("\n");
}

test("Track 2 Part 1: multi-domain static scanning covers Next.js, JWT, TMA, SQL/NoSQL, SSRF, CORS, XFF, Keccak/SHA3, IDOR, optional-fact fallback, GitHub Actions, and config protection", () => {
  const megaPatch = [
    mkPatch("apps/web/middleware.ts", ['const bypass = req.headers.get("x-middleware-subrequest");']),
    mkPatch("apps/api/auth.ts", ["const payload = jwt.decode(token);", 'const opts = { algorithms: ["none"] };']),
    mkPatch("apps/tma/bridge.ts", ['window.parent.postMessage(payload, "*");', "const user = window.Telegram.WebApp.initDataUnsafe.user;"]),
    mkPatch("apps/api/repo.ts", ["await prisma.$queryRawUnsafe(`SELECT * FROM users WHERE id = ${id}`);", "await prisma.order.findUnique({ where: { id } });"]),
    mkPatch("apps/api/proxy.ts", ['const meta = await fetch("http://169.254.169.254/latest/meta-data/");', 'const meta6 = "http://[fd00:ec2::254]/latest/";', "await fetch(req.query.target);"]),
    mkPatch("apps/api/cors.ts", ['app.enableCors({ origin: "*", credentials: true });']),
    mkPatch("apps/api/rate-limit.ts", ['const ip = req.headers["x-forwarded-for"];']),
    mkPatch("apps/web3/sign.ts", ['const digest = createHash("sha3-256").update(tx).digest();']),
    mkPatch("apps/ledger/settle.ts", ["const fee = quote?.fee ?? 0;"]),
    mkPatch(".github/workflows/pr.yml", [
      "on: pull_request_target",
      "steps:",
      "  - uses: thirdparty/action@v2",
      "  - run: echo ${{ github.event.pull_request.title }}",
    ]),
    mkPatch("tsconfig.json", ['{ "compilerOptions": { "strict": false } }']),
  ].join("\n");

  const findings = scanDiffText(megaPatch, { domainProfile: "fintech-ledger", topology: "multi-team" });
  const rules = new Set(findings.map((f) => f.rule));
  for (const expected of [
    "nextjs-middleware-bypass-header",
    "jwt-unverified-auth",
    "tma-postmessage-or-initdata-unsafe",
    "raw-sql-or-nosql-injection",
    "idor-missing-owner-scope",
    "ssrf-metadata-or-unvalidated-fetch",
    "cors-wildcard-credentials",
    "untrusted-forwarded-for",
    "keccak-sha3-confusion",
    "optional-fact-default-guard",
    "gh-actions-untrusted-workflow",
    "gh-actions-unpinned-action",
    "config-protection-weakening",
  ]) {
    assert.ok(rules.has(expected), `missing expected rule ${expected}; got ${[...rules].join(", ")}`);
  }

  const cleanPatch = [
    mkPatch("apps/api/safe.ts", [
      "const payload = jwt.verify(token, secret);",
      "await prisma.order.findUnique({ where: { id, userId } });",
      "await prisma.$queryRaw`SELECT 1`;",
    ]),
    mkPatch(".github/workflows/ci.yml", [
      "on: pull_request",
      "steps:",
      "  - uses: actions/checkout@v4",
      `  - uses: thirdparty/action@${"01234567".repeat(5)}`,
    ]),
  ].join("\n");
  assert.deepEqual(scanDiffText(cleanPatch, { domainProfile: "web2" }), []);

  const astYaml = readFileSync(join(REPO, "plugin/shared/ast-rules/domain-hazards.yml"), "utf8");
  assert.match(astYaml, /id: raw-sql-or-nosql-injection/);
  assert.match(astYaml, /id: jwt-unverified-auth/);
  assert.match(astYaml, /id: keccak-sha3-confusion/);
  assert.match(astYaml, /id: tma-postmessage-or-initdata-unsafe/);
});

test("Track 2 Part 2: static architecture boundaries, concentration metrics, per-file baselines, cross-host compat, spec numeric symmetry, static ReDoS, and shallow-safe doc freshness", () => {
  const realGraph = JSON.parse(readFileSync(join(REPO, "docs/kit-graph.json"), "utf8"));
  assert.deepEqual(moduleBoundaryErrors(realGraph), []);
  const conc = moduleConcentrationMetrics(realGraph);
  assert.ok(conc.totalModules > 50);
  const hookRow = conc.rows.find((r) => r.file === "plugin/lib/hook-io.mjs");
  assert.equal(hookRow?.sharedKernelExempt, true);

  const badEdges = [
    { from: "plugin/gates/git-gate.mjs", to: "plugin/trackers/github/adapter.mjs", kind: "imports" },
    { from: "plugin/lib/foo.mjs", to: "plugin/deployers/amplify-pointer/pack.mjs", kind: "imports" },
    { from: "plugin/lib/bar.mjs", to: "plugin/tests/foo.test.mjs", kind: "imports" },
    { from: "plugin/lib/source-tokens.mjs", to: "plugin/lib/hook-io.mjs", kind: "imports" },
  ];
  assert.equal(moduleBoundaryErrors(badEdges).length, 4);

  const fileDiffs = compareFileBaselines({ "a.mjs": 3, "b.mjs": 1, "c.mjs": 2 }, { "a.mjs": 2, "b.mjs": 2 }, "warnings");
  assert.equal(fileDiffs.length, 3);
  assert.ok(fileDiffs.some((m) => m.includes("[a.mjs] grew")));
  assert.ok(fileDiffs.some((m) => m.includes("[b.mjs] shrank")));
  assert.ok(fileDiffs.some((m) => m.includes("[c.mjs] grew")));

  assert.deepEqual(crossHostSkillCompatErrors(REPO), []);
  const fakeSkillRepo = tempDir("tedy-compat-skill-");
  mkdirSync(join(fakeSkillRepo, "plugin/skills/demo"), { recursive: true });
  writeFileSync(
    join(fakeSkillRepo, "plugin/skills/demo/SKILL.md"),
    "---\nname: demo\ndescription: Demo.\n---\nUse ask_question and ${CLAUDE_SESSION_ID} and $1.\n",
  );
  const compatErrs = crossHostSkillCompatErrors(fakeSkillRepo);
  assert.equal(compatErrs.length, 3, JSON.stringify(compatErrs));

  assert.deepEqual(specNumericSymmetryErrors(REPO), []);

  assert.equal(staticRedosPatternErrors([{ name: "ok-email", source: "(?:[A-Za-z0-9-]+\\.)+[A-Za-z]{2,}" }]).length, 0);
  assert.equal(staticRedosPatternErrors([{ name: "bad-nested", source: "([a-z]+)+" }]).length, 1);
  assert.equal(staticRedosPatternErrors([{ name: "bad-overlap-dot", source: "(?:[a-z.]+\\.)+" }]).length, 1);

  const gitDir = tempDir("tedy-doc-fresh-");
  const git = (...args) => execFileSync("git", ["-C", gitDir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(gitDir, "doc.md"), "# Doc\n");
  writeFileSync(join(gitDir, "code.mjs"), "export const x = 1;\n");
  git("add", ".");
  execFileSync("git", ["-C", gitDir, ...IDENTITY, "commit", "-q", "-m", "init"], {
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-12-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-01T00:00:00Z" },
  });
  writeFileSync(join(gitDir, "code.mjs"), "export const x = 2;\n");
  execFileSync("git", ["-C", gitDir, ...IDENTITY, "commit", "-q", "-am", "code update"], {
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-12-05T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-05T00:00:00Z" },
  });
  assert.equal(assessDocFreshness(gitDir, "doc.md", "code.mjs").status, "stale");
  writeFileSync(join(gitDir, "doc.md"), "# Doc v2\n");
  execFileSync("git", ["-C", gitDir, ...IDENTITY, "commit", "-q", "-am", "doc update"], {
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-12-06T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-06T00:00:00Z" },
  });
  assert.equal(assessDocFreshness(gitDir, "doc.md", "code.mjs").status, "current");
  const shallowClone = tempDir("tedy-shallow-");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${gitDir}`, shallowClone]);
  assert.equal(assessDocFreshness(shallowClone, "doc.md", "code.mjs").status, "cant-tell");
});

test("Track 2 Part 3: compareCacheCost, proxy family shifts, 7-dimension transcriptForensics, skillStocktake + loopStatus, multilingual token estimator, tiered KB + INCOMPLETE status, and ETag/IDNA2008 sweep", async () => {
  const t0 = Date.parse("2026-12-07T01:00:00Z");
  const entries = [
    {
      id: "msg_01aaa",
      at: new Date(t0).toISOString(),
      host: "claude",
      sessionKey: "s1",
      model: "claude-opus-5-5",
      usage: { input_tokens: 1000, cache_creation_input_tokens: 20000, cache_read_input_tokens: 80000, output_tokens: 2000 },
      errors: 0,
    },
    {
      id: "msg_bdrk_02bbb",
      at: new Date(t0 + 60_000).toISOString(),
      host: "claude",
      sessionKey: "s1",
      model: "claude-opus-5-5",
      usage: { input_tokens: 5000, cache_creation_input_tokens: 60000, cache_read_input_tokens: 10000, output_tokens: 1500 },
      errors: 1,
    },
  ];
  const byModel = spendByModel(entries, t0 - 1000);
  assert.ok(byModel["claude-opus-5-5"].uncachedToOutputRatio > 10);
  const cost = compareCacheCost(entries, t0 - 1000);
  assert.equal(cost.proxyFamilyShifts, 1);
  assert.equal(cost.warmDrops, 1);
  assert.ok(cost.coldExtraTokens >= 60000);
  assert.ok(cost.savingsPct > 0);
  const tf = transcriptForensics(entries, t0 - 1000);
  assert.equal(tf.dimensions.proxyShift.status, "warn");
  assert.equal(tf.dimensions.errorBurst.status, "critical");
  assert.equal(Object.keys(tf.dimensions).length, 7);

  const stState = tempDir("tedy-stocktake-");
  mkdirSync(join(stState, "locks"), { recursive: true });
  writeFileSync(
    join(stState, "gate-log.jsonl"),
    [
      JSON.stringify({ at: "2026-12-06T10:00:00Z", hook: "role-reminder", role: "tedy:dev" }),
      JSON.stringify({ at: "2026-11-20T10:00:00Z", hook: "role-reminder", role: "tedy:pm" }),
    ].join("\n") + "\n",
  );
  const staleLock = join(stState, "locks/old.lock");
  writeFileSync(staleLock, "123\n");
  const oldTime = new Date(Date.now() - 120_000);
  utimesSync(staleLock, oldTime, oldTime);
  const stock = skillStocktake(REPO, { state: stState, today: "2026-12-07" });
  assert.ok(stock.active7d.includes("dev"));
  assert.ok(stock.quiet30d.includes("pm"));
  assert.ok(stock.dormant.includes("devops"));
  assert.equal(stock.loopStatus.healthy, false);
  assert.equal(stock.loopStatus.staleLocks[0].name, "old.lock");

  const viSample = "Kiểm tra phân quyền xác thực giao dịch tài chính và nhật ký đối soát hệ thống";
  const naiveVi = Math.ceil(viSample.length / 4);
  const estVi = estimateTokensMultilingual(viSample);
  assert.ok(estVi > naiveVi * 1.4, `expected multilingual Vietnamese estimate (${estVi}) > 1.4x naive (${naiveVi})`);
  assert.ok(estimateTokensMultilingual("你好世界测试") >= 9);

  const kbState = tempDir("tedy-kb-tier-");
  const kbRes = queryKnowledgeBase(REPO, "ADR-0078", { state: kbState, limit: 5 });
  assert.equal(kbRes.status, "COMPLETE");
  assert.equal(kbRes.hits[0]?.id, "ADR-0078");
  assert.equal(kbRes.hits[0]?.tier, 1);

  const badKbRepo = tempDir("tedy-kb-inc-");
  mkdirSync(join(badKbRepo, "docs/prior-art"), { recursive: true });
  const badCard = join(badKbRepo, "docs/prior-art/broken.md");
  writeFileSync(badCard, "---\nname: Broken\n---\nsecretless\n");
  chmodSync(badCard, 0o000);
  try {
    const incRes = queryKnowledgeBase(badKbRepo, "anything", { state: tempDir("tedy-kb-inc-st-") });
    assert.equal(incRes.status, "INCOMPLETE");
    assert.ok(incRes.readErrors.length >= 1);
  } finally {
    chmodSync(badCard, 0o600);
  }

  const badHome = tempDir("tedy-sess-inc-");
  const claudeProj = join(badHome, ".claude/projects/demo");
  mkdirSync(claudeProj, { recursive: true });
  symlinkSync(join(claudeProj, "does-not-exist.jsonl"), join(claudeProj, "dangling.jsonl"));
  const badFile = join(claudeProj, "unreadable.jsonl");
  writeFileSync(badFile, '{"type":"user","message":{"content":"hello"}}\n');
  chmodSync(badFile, 0o000);
  try {
    const sessInc = searchPastSessions("hello", { home: badHome, state: tempDir("tedy-sess-inc-st-") });
    assert.equal(sessInc.status, "INCOMPLETE");
    assert.ok(sessInc.skippedFiles >= 1);
  } finally {
    chmodSync(badFile, 0o600);
  }

  await assert.rejects(() => validatePublicUrl("https://xn--pple-43d.com/"), /IDNA\/punycode/i);
  await assert.rejects(() => validatePublicUrl("https://example.com/\u202Eevil"), /control or invisible/i);
  await assert.rejects(() => validatePublicUrl("http://[fd00:ec2::254]/latest/"), /private IP/i);

  const cacheDir = tempDir("tedy-http-etag-");
  let callCount = 0;
  let sawIfNoneMatch = "";
  const mockFetch = async (_url, opts) => {
    callCount += 1;
    sawIfNoneMatch = opts.headers["If-None-Match"] ?? "";
    if (callCount === 1) {
      return new Response("fresh-body-v1", { status: 200, headers: { etag: '"etag-v1"' } });
    }
    return new Response(null, { status: 304 });
  };
  const fakeDns = async () => [{ address: "93.184.216.34", family: 4 }];
  const body1 = await safeFetchText("https://example.com/feed.xml", { fetchImpl: mockFetch, resolveHost: fakeDns, cacheDir });
  const body2 = await safeFetchText("https://example.com/feed.xml", { fetchImpl: mockFetch, resolveHost: fakeDns, cacheDir });
  assert.equal(body1, "fresh-body-v1");
  assert.equal(body2, "fresh-body-v1");
  assert.equal(sawIfNoneMatch, '"etag-v1"');
});

test("Track 2 Part 4: Studio adversarial word-diff (balanced backticks, nested-paren links, NFC Vietnamese, table row diffs) and WCAG-clean PR Risk Map HTML", async () => {
  const nfc = "Phát hành phiên bản tiếng Việt chuẩn";
  const nfd = nfc.normalize("NFD");
  const normDiff = computeInlineWordDiffHtml(nfd, nfc);
  assert.equal(normDiff.includes("<del"), false, normDiff);
  assert.equal(normDiff.includes("<ins"), false, normDiff);

  const tickDiff = computeInlineWordDiffHtml("Run ``echo `old` `` here", "Run ``echo `new` `` here");
  assert.match(tickDiff, /<del class="diff-del">``echo `old` ``<\/del>/);
  assert.match(tickDiff, /<ins class="diff-ins">``echo `new` ``<\/ins>/);

  const linkDiff = computeInlineWordDiffHtml(
    "See [fn](https://example.com/foo(1)) now",
    "See [fn](https://example.com/foo(2)) now",
  );
  assert.match(linkDiff, /<del class="diff-del">\[fn\]\(https:\/\/example\.com\/foo\(1\)\)<\/del>/);
  assert.match(linkDiff, /<ins class="diff-ins">\[fn\]\(https:\/\/example\.com\/foo\(2\)\)<\/ins>/);

  const prevMd = "| Rule | Status |\n|---|---|\n| A | old |\n";
  const nextMd = "| Rule | Status |\n|---|---|\n| A | new |\n";
  const diffBlocks = computePlanDiffBlocks(prevMd, nextMd);
  assert.equal(diffBlocks[0].kind, "table");
  assert.match(diffBlocks[0].inlineDiffHtml, /<del class="diff-del">old<\/del>/);
  assert.match(diffBlocks[0].inlineDiffHtml, /<ins class="diff-ins">new<\/ins>/);
  assert.match(computeTableRowDiffHtml("| x |\n", "| y |\n"), /table-diff/);

  const riskHtml = renderPrRiskMapHtml({
    title: "PR #99 Risk",
    base: "main",
    head: "feat/risk",
    scanResult: {
      domainProfile: "fintech-ledger",
      topology: "multi-team",
      changedFiles: 2,
      findings: [
        { rule: "jwt-unverified-auth", severity: "CONFIRMED", path: "src/auth.ts", line: 12, detail: "jwt.decode\u2028used" },
      ],
    },
    contextPack: { callers: [{ file: "src/app.ts" }], uncertainties: [] },
  });
  assert.equal(riskHtml.includes("\u2028"), false);
  assert.match(riskHtml, /jwt-unverified-auth/);

  const riskRepo = tempDir("tedy-risk-cli-");
  const rGit = (...args) => execFileSync("git", ["-C", riskRepo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  rGit("init", "-q", "-b", "main");
  writeFileSync(join(riskRepo, "auth.ts"), "export function verifySession(tok: string) { return tok; }\n");
  writeFileSync(join(riskRepo, "app.ts"), 'import { verifySession } from "./auth";\nexport const run = (t: string) => verifySession(t);\n');
  rGit("add", ".");
  rGit("commit", "-q", "-m", "init");
  writeFileSync(join(riskRepo, "auth.ts"), "export function verifySession(tok: string) { return jwt.decode(tok); }\n");
  rGit("commit", "-q", "-am", "feat: decode");
  const outHtml = join(riskRepo, "risk.html");
  assert.equal(runStudioRiskMap(["--repo", riskRepo, "--base", "HEAD~1", "--head", "HEAD", "--out", outHtml], { cwd: riskRepo }), 0);
  assert.ok(existsSync(outHtml));
  const writtenRisk = readFileSync(outHtml, "utf8");
  assert.match(writtenRisk, /jwt-unverified-auth/);
  assert.match(writtenRisk, /"path":"app\.ts"/);

  const chromeBin = findChromeBinary();
  if (chromeBin) {
    const audit = await auditHtmlFile(outHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800 });
    assert.equal(audit.ok, true, JSON.stringify(audit.issues));
  }
});

test("Track 2 regressions: domain-check edge cases, comments/defensive filters, multi-line IDOR, and single-line workflow/CORS edits", () => {
  const bypassPatch = [
    mkPatch("src/orders/service.ts", [
      'await prisma.order.update({ where: { id: req.params.id }, data: { status: "PAID" } });',
      "await prisma.order.delete({",
      "  where: { id },",
      "});",
    ]),
    mkPatch("src/auth/jwt-alg.ts", ['jwt.verify(token, secret, { algorithms: ["HS256", "none"] });']),
    mkPatch("src/auth/jwt-decode.ts", ["// TODO: jwt.verify() later", "const p = jwt.decode(token);"]),
    mkPatch("src/tma/bridge.ts", [
      'window.parent.postMessage({ type: "AUTH", token }, "*");',
      'frame.postMessage(msg, "*", [port2]);',
      'window.parent.postMessage(msg, { targetOrigin: "*" });',
    ]),
    mkPatch("src/eth/hash.ts", ['const h = createHash("SHA3-256").update(msg).digest();']),
    mkPatch("src/ledger/settle.ts", ["const amount = row?.amount ?? 0n;"]),
    mkPatch(".eslintrc.json", ['{ "rules": { "@typescript-eslint/no-explicit-any": ["off"], "no-eval": [0] } }']),
    mkPatch(".github/workflows/deploy.yml", [
      '  - uses: "thirdparty/action@v2"',
      "  - uses: org/repo/.github/workflows/deploy.yml@main",
    ]),
  ].join("\n");
  const found = scanDiffText(bypassPatch, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(found.filter((f) => f.rule === "idor-missing-owner-scope").length, 2);
  assert.equal(found.filter((f) => f.rule === "jwt-unverified-auth").length, 2);
  assert.equal(found.filter((f) => f.rule === "tma-postmessage-or-initdata-unsafe").length, 3);
  assert.equal(found.filter((f) => f.rule === "keccak-sha3-confusion").length, 1);
  assert.equal(found.filter((f) => f.rule === "optional-fact-default-guard").length, 1);
  assert.equal(found.filter((f) => f.rule === "config-protection-weakening").length, 1);
  assert.equal(found.filter((f) => f.rule === "gh-actions-unpinned-action").length, 2);

  const imds = ["169", "254", "169", "254"].join(".");
  const fpPatch = [
    mkPatch("src/components/Greeting.tsx", ["const name = tg.initDataUnsafe?.user?.first_name;"]),
    mkPatch("src/compression.ts", ['const compression = { algorithm: "none" };']),
    mkPatch("src/repo.ts", ["await userRepo.fetch(req.params.id);", "await cache.fetch(req.query.key);"]),
    mkPatch("src/proxy.ts", ['headers.delete("x-middleware-subrequest");', `const BLOCKED_IPS = new Set(["${imds}"]);`]),
    mkPatch("src/comments.ts", [
      "// never use $queryRawUnsafe()",
      "/*",
      " * jwt.decode(token)",
      " */",
    ]),
    mkPatch("src/auth.py", ["# jwt.decode(token)"]),
    mkPatch("tsconfig.json", ['// "strict": false']),
    mkPatch(".npmrc", ["# strict-ssl=false"]),
    mkPatch("src/payment-methods/hash.ts", ['createHash("sha3-256");']),
    mkPatch("src/resolver/hash.ts", ['createHash("sha3-256");']),
    mkPatch("src/ledger/args.ts", ["function settle(amount: bigint, dryRun = opts.dryRun ?? false) { return dryRun; }"]),
  ].join("\n");
  assert.deepEqual(scanDiffText(fpPatch, { domainProfile: "fintech-ledger", topology: "multi-team" }), []);

  const editRepo = tempDir("tedy-dom-ctx-");
  const eGit = (...args) => execFileSync("git", ["-C", editRepo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  eGit("init", "-q", "-b", "main");
  mkdirSync(join(editRepo, ".github/workflows"), { recursive: true });
  mkdirSync(join(editRepo, "src"), { recursive: true });
  writeFileSync(join(editRepo, ".github/workflows/pr.yml"), "on: pull_request_target\njobs:\n  t:\n    steps:\n      - run: echo ok\n");
  writeFileSync(join(editRepo, "src/cors.ts"), 'const cfg = {\n  "origin": "https://app.example.com",\n  "credentials": true,\n};\n');
  eGit("add", ".");
  eGit("commit", "-q", "-m", "base");
  writeFileSync(
    join(editRepo, ".github/workflows/pr.yml"),
    "on: pull_request_target\njobs:\n  t:\n    steps:\n      - run: echo ${{ github.event.pull_request.title }}\n",
  );
  writeFileSync(join(editRepo, "src/cors.ts"), 'const cfg = {\n  "origin": "*",\n  "credentials": true,\n};\n');
  eGit("commit", "-q", "-am", "edit");
  const rangeRes = scanRepoRange(editRepo, { base: "HEAD~1", head: "HEAD", domainProfile: "web2" });
  const rangeRules = new Set(rangeRes.findings.map((f) => f.rule));
  assert.ok(rangeRules.has("gh-actions-untrusted-workflow"));
  assert.ok(rangeRules.has("cors-wildcard-credentials"));
});

test("Track 2 regressions: governance boundaries/compat/ReDoS/doc-freshness, forensics/stocktake/audit, KB/session recovery, sweep 304/redirects, and Studio/guard hardening", async () => {
  const crossPack = [
    { from: "plugin/deployers/amplify-pointer/a.mjs", to: "plugin/deployers/jenkins-promote/b.mjs", kind: "imports" },
    { from: "plugin/trackers/github/cli.mjs", to: "plugin/tests/foo.test.mjs", kind: "imports" },
  ];
  assert.equal(moduleBoundaryErrors(crossPack).length, 2);

  const compatDir = tempDir("tedy-compat-ref-");
  mkdirSync(join(compatDir, "plugin/skills/demo/references"), { recursive: true });
  writeFileSync(join(compatDir, "plugin/skills/demo/SKILL.md"), "---\nname: demo\ndescription: Demo.\n---\nA VPS costs $5 per run and about $5-10 a month.\n");
  writeFileSync(join(compatDir, "plugin/skills/demo/references/guide.md"), "Read $CLAUDE_SESSION_ID and `${1}` and `$2`.\n");
  const refErrs = crossHostSkillCompatErrors(compatDir);
  assert.equal(refErrs.length, 2, JSON.stringify(refErrs));

  const missingSpecDir = tempDir("tedy-missing-spec-");
  assert.ok(specNumericSymmetryErrors(missingSpecDir).length > 0);

  assert.equal(staticRedosPatternErrors([{ name: "deep", source: "((a)+)+" }]).length, 1);
  assert.equal(staticRedosPatternErrors([{ name: "range-overlap", source: "(?:[ -~]+\\.)+" }]).length, 1);
  assert.equal(staticRedosPatternErrors([{ name: "safe-hyphen", source: "(?:[a-z]+\\-)+" }]).length, 0);
  assert.equal(staticRedosPatternErrors([{ name: "safe-colon", source: "(?:[a-z]+:)+" }]).length, 0);

  const sameSecRepo = tempDir("tedy-same-sec-");
  const sGit = (...args) => execFileSync("git", ["-C", sameSecRepo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  sGit("init", "-q", "-b", "main");
  writeFileSync(join(sameSecRepo, "doc.md"), "# D\n");
  writeFileSync(join(sameSecRepo, "code.mjs"), "export const v = 1;\n");
  sGit("add", ".");
  const sameTsEnv = { ...process.env, GIT_AUTHOR_DATE: "2026-12-07T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-07T00:00:00Z" };
  execFileSync("git", ["-C", sameSecRepo, ...IDENTITY, "commit", "-q", "-m", "c1"], { env: sameTsEnv });
  writeFileSync(join(sameSecRepo, "code.mjs"), "export const v = 2;\n");
  execFileSync("git", ["-C", sameSecRepo, ...IDENTITY, "commit", "-q", "-am", "c2"], { env: sameTsEnv });
  assert.equal(assessDocFreshness(sameSecRepo, "doc.md", "code.mjs").status, "stale");
  assert.equal(assessDocFreshness(sameSecRepo, "", "code.mjs").status, "cant-tell");

  const t0 = Date.parse("2026-12-07T01:00:00Z");
  const uuidEntries = [
    { id: "550e8400-e29b-41d4-a716-446655440000", at: new Date(t0).toISOString(), host: "claude", sessionKey: "u1", model: "claude-opus-5-5", usage: { input_tokens: 100, cache_creation_input_tokens: 10000, cache_creation: { ephemeral_1h_input_tokens: 10000 }, cache_read_input_tokens: 0, output_tokens: 500 } },
    { id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8", at: new Date(t0 + 10_000).toISOString(), host: "claude", sessionKey: "u1", model: "claude-opus-5-5", usage: { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 10000, output_tokens: 500 } },
  ];
  const uuidCost = compareCacheCost(uuidEntries, t0 - 1000);
  assert.equal(uuidCost.proxyFamilyShifts, 0);
  assert.equal(uuidCost.cacheWrite1h, 10000);

  const stState = tempDir("tedy-st-reg-");
  mkdirSync(join(stState, "locks"), { recursive: true });
  writeFileSync(
    join(stState, "gate-log.jsonl"),
    [
      JSON.stringify({ at: "2026-12-06T10:00:00Z", hook: "no-comments", file: "/repo/plugin/skills/tedy-dev/SKILL.md" }),
      JSON.stringify({ at: "2026-12-20T10:00:00Z", hook: "role-reminder", role: "tedy:pm" }),
    ].join("\n") + "\n",
  );
  const liveLock = join(stState, "locks/live.lock");
  let ownNs = null;
  try {
    ownNs = readlinkSync("/proc/self/ns/pid");
  } catch {}
  writeFileSync(liveLock, JSON.stringify({ pid: process.pid, host: hostname(), ns: ownNs }));
  const oldMtime = new Date(Date.now() - 120_000);
  utimesSync(liveLock, oldMtime, oldMtime);
  writeFileSync(join(stState, "locks/readme.txt"), "not a lock\n");
  utimesSync(join(stState, "locks/readme.txt"), oldMtime, oldMtime);
  const stock2 = skillStocktake(REPO, { state: stState, today: "2026-12-07" });
  assert.ok(stock2.active7d.includes("dev"));
  assert.equal(stock2.bySkill.pm.hits30d, 0);
  assert.equal(stock2.loopStatus.healthy, true);
  assert.throws(() => skillStocktake(REPO, { state: stState, today: "not-a-date" }), /invalid today date/);

  const auditOut = runKitAudit(REPO, { seed: 20261207, runs: 20, today: "2026-12-07", state: stState });
  assert.ok(auditOut.stocktake);
  assert.match(formatKitAudit(auditOut), /skill stocktake \(7d\/30d\)/);

  const recoverRepo = tempDir("tedy-kb-rec-");
  const recoverState = tempDir("tedy-kb-rec-st-");
  mkdirSync(join(recoverRepo, "docs/prior-art"), { recursive: true });
  const recCard = join(recoverRepo, "docs/prior-art/gate-dispatch.md");
  writeFileSync(recCard, "---\nname: Gate Dispatch Architecture\n---\nuniqueRecoveryToken\n");
  chmodSync(recCard, 0o000);
  try {
    const r1 = queryKnowledgeBase(recoverRepo, "uniqueRecoveryToken", { state: recoverState });
    assert.equal(r1.status, "INCOMPLETE");
    assert.equal(r1.hits.length, 0);
  } finally {
    chmodSync(recCard, 0o644);
  }
  const r2 = queryKnowledgeBase(recoverRepo, "uniqueRecoveryToken", { state: recoverState });
  assert.equal(r2.status, "COMPLETE");
  assert.equal(r2.hits.length, 1);
  assert.equal(classifyKbTier({ id: "card:gate-dispatch", slug: "gate-dispatch", title: "Gate Dispatch Architecture" }, "gateDispatch", undefined, false), 2);
  assert.equal(classifyKbTier({ id: "card:cache", slug: "cache", title: "Cache TTL" }, "the cache, ttl", undefined, false), 2);
  assert.ok(getKnowledgeDoc(recoverRepo, ["gate-dispatch"]).estimatedTokens > 0);
  assert.equal(kbStats(recoverRepo, { state: recoverState }).status, "COMPLETE");

  const sessHome = tempDir("tedy-sess-deg-");
  const okProj = join(sessHome, ".claude/projects/okproj");
  mkdirSync(okProj, { recursive: true });
  writeFileSync(
    join(okProj, "sess-tok.jsonl"),
    JSON.stringify({ type: "user", timestamp: "2026-12-07T01:00:00Z", message: { content: "Kiểm tra đối soát giao dịch hệ thống" } }) + "\n",
  );
  const okSessState = tempDir("tedy-sess-tok-st-");
  const winTok = getSessionTurnWindow("sess-tok", 1, { home: sessHome, state: okSessState });
  assert.ok(winTok && winTok.estimatedTokens > 0);
  const projDir = join(sessHome, ".claude/projects/locked");
  mkdirSync(projDir, { recursive: true });
  chmodSync(projDir, 0o000);
  try {
    const resLocked = searchPastSessions("anything", { home: sessHome, state: tempDir("tedy-sess-st-ok-") });
    assert.equal(resLocked.status, "INCOMPLETE");
  } finally {
    chmodSync(projDir, 0o755);
  }
  const blockerFile = join(tempDir("tedy-sess-blk-"), "file-not-dir");
  writeFileSync(blockerFile, "x");
  const resDeg = searchPastSessions("anything", { home: sessHome, state: join(blockerFile, "child") });
  assert.equal(resDeg.status, "INCOMPLETE");

  await assert.rejects(() => validatePublicUrl("https://ex\u00adample.com/"), /control or invisible/i);
  await assert.rejects(() => validatePublicUrl("https://example.com/\u061cevil"), /control or invisible/i);
  await assert.rejects(() => validatePublicUrl("https://example.com/\u{E0001}x"), /control or invisible/i);

  const fakeDns = async () => [{ address: "93.184.216.34", family: 4 }];
  const bareMockRes = await safeFetchText("https://example.com/bare", {
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "bare-ok" }),
    resolveHost: fakeDns,
  });
  assert.equal(bareMockRes, "bare-ok");
  await assert.rejects(
    () =>
      safeFetchText("https://example.com/cold304", {
        fetchImpl: async () => new Response(null, { status: 304 }),
        resolveHost: fakeDns,
        cacheDir: tempDir("tedy-cold304-"),
      }),
    /HTTP 304/,
  );

  const redirCache = tempDir("tedy-redir-cache-");
  let sawRedirCacheDir = false;
  await executeSweep("caching", {
    includeHttp: true,
    probeRunner: () => ({ ok: false, stdout: "", stderr: "disabled" }),
    fetcher: async (_url, opts) => {
      if (opts?.cacheDir) sawRedirCacheDir = true;
      return JSON.stringify({ hits: [], results: [] });
    },
    last30BinPath: "/nonexistent/last30",
    cacheDir: redirCache,
  });
  assert.equal(sawRedirCacheDir, true);

  const unclosedTick = computeInlineWordDiffHtml("a ``unclosed `old` end", "a ``unclosed `new` end");
  assert.match(unclosedTick, /<del class="diff-del">`old`<\/del>/);
  assert.match(unclosedTick, /<ins class="diff-ins">`new`<\/ins>/);
  const badgeDiff = computeInlineWordDiffHtml(
    "[![CI](https://img.example/a.svg)](https://example.com/1)",
    "[![CI](https://img.example/a.svg)](https://example.com/2)",
  );
  assert.match(badgeDiff, /<del class="diff-del">\[!\[CI\]\(https:\/\/img\.example\/a\.svg\)\]\(https:\/\/example\.com\/1\)<\/del>/);
  const puaText = "keep \uE0000\uE001 intact";
  assert.equal(computeInlineWordDiffHtml(puaText, puaText), puaText);

  const tblInserted = computeTableRowDiffHtml("| K | V |\n|---|---|\n| A | 1 |\n| B | 2 |", "| K | V |\n|---|---|\n| X | 9 |\n| A | 1 |\n| B | 2 |");
  assert.match(tblInserted, /<ins class="diff-ins">\| X \| 9 \|<\/ins>\n\| A \| 1 \|\n\| B \| 2 \|/);

  const protoHtml = renderPrRiskMapHtml({
    title: "Proto Safe",
    scanResult: { findings: [{ rule: "r1", severity: "CONFIRMED", path: "toString", line: 1, detail: "ok" }] },
    contextPack: { neighbors: [{ path: "src/caller.ts", relation: "caller", symbols: ["fn"] }], uncertainties: ["dynamic require"] },
  });
  assert.match(protoHtml, /src\/caller\.ts/);
  assert.match(protoHtml, /dynamic require/);

  const fakeSecret = ["ghp", "_", "A".repeat(36)].join("");
  assert.throws(() => renderPrRiskMapHtml({ title: `Leak ${fakeSecret}`, scanResult: { findings: [] } }));
  assert.throws(() => renderPrRiskMapHtml({ title: "OK", scanResult: { findings: [] }, contextPack: { uncertainties: [fakeSecret] } }));

  assert.equal(runStudioRiskMap(["--out", "--json"], { cwd: REPO }), 2);
  assert.equal(runStudioRiskMap(["--domain", "invalid-domain"], { cwd: REPO }), 2);

  const guardScratch = tempDir("tedy-guard-rm-");
  const gState = join(guardScratch, "state");
  const gProfile = join(guardScratch, "profile");
  const gGemini = join(guardScratch, "gemini");
  const gRelease = join(guardScratch, "release");
  mkdirSync(join(gRelease, "plugin/scripts"), { recursive: true });
  writeFileSync(join(gRelease, "plugin/scripts/studio.mjs"), "export {};\n");
  const guardHit = profileGuardEvaluate(
    { tool_name: "Bash", cwd: gRelease, tool_input: { command: `node ${join(gRelease, "plugin/scripts/studio.mjs")} risk-map` } },
    { state: gState, profile: gProfile, gemini: gGemini, release: gRelease },
  );
  assert.ok(guardHit !== null, "profile-guard-gate must guard default studio risk-map write inside release worktree");
});

import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { scanRepoRange } from "../lib/domain-check.mjs";
import { buildDiffContextPack } from "../lib/domain-context.mjs";
import { checkKit, loadManifest } from "../lib/kit-ctl.mjs";
import { buildKitGraph, collectGitFreshness } from "../lib/kit-graph.mjs";
import { renderKitMapHtml } from "../lib/kit-graph-html.mjs";
import { formatRetractedAppendix, parseReviewerDeclined, parseReviewerMarkdown, parseReviewerRetracted, verifyReviewerFindings } from "../lib/review-precision.mjs";
import { runStudioRiskMap } from "../lib/studio.mjs";
import { computePlanDiffBlocks, parseMarkdownBlocks, renderDecisionCanvasHtml, renderPrRiskMapHtml } from "../lib/studio-render.mjs";
import { auditHtmlFile, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

function extractJsonScript(html, id) {
  const re = new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`);
  const m = re.exec(html);
  assert.ok(m, `missing JSON script #${id}`);
  return JSON.parse(m[1].replace(/\\u003c/g, "<").replace(/\\u003e/g, ">"));
}

test("v0.61.0 BE->FE zero-drop DTO parity: kit-graph health + 4-state collectGitFreshness -> kit-graph-html", () => {
  const graph = buildKitGraph(REPO);
  const manifest = loadManifest(REPO);
  assert.ok(graph.health && typeof graph.health === "object");
  assert.deepEqual(graph.health.cycles, []);
  assert.deepEqual(graph.health.boundaries, []);
  assert.ok(graph.health.concentration.totalModules > 50);
  assert.ok(graph.health.concentration.sharedKernelExemptCount >= 5);
  assert.ok(Array.isArray(graph.health.concentration.hotspots));
  assert.ok(graph.health.concentration.hotspots.length >= 1);

  const nonGitDir = tempDir("tedy-v061-nogit-");
  const unknownFresh = collectGitFreshness(nonGitDir);
  assert.equal(unknownFresh.status, "unknown");
  assert.equal(unknownFresh.reason, "git-head-unavailable");

  const freshRepo = tempDir("tedy-v061-fresh-");
  const git = (...args) => execFileSync("git", ["-C", freshRepo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(freshRepo, "a.js"), "export const v = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "c1");
  const c1 = git("rev-parse", "HEAD");
  assert.equal(collectGitFreshness(freshRepo).status, "fresh");

  writeFileSync(join(freshRepo, "a.js"), "export const v = 2;\n");
  const dirtyState = collectGitFreshness(freshRepo);
  assert.equal(dirtyState.status, "dirty");
  assert.equal(dirtyState.dirtyCount, 1);
  assert.ok(dirtyState.dirtyFiles.includes("a.js"));

  git("commit", "-q", "-am", "c2");
  const staleBehind = collectGitFreshness(freshRepo, { expectedHead: c1 });
  assert.equal(staleBehind.status, "stale");
  assert.equal(staleBehind.relation, "behind");
  assert.equal(staleBehind.behindCount, 1);

  const badScope = collectGitFreshness(freshRepo, { scopePath: "../outside" });
  assert.equal(badScope.status, "unknown");
  assert.equal(badScope.reason, "invalid-scope-path");

  const html = renderKitMapHtml(graph, manifest, { freshness: dirtyState });
  const payload = extractJsonScript(html, "payload");
  assert.deepEqual(payload.graph.health.cycles, graph.health.cycles);
  assert.deepEqual(payload.graph.health.boundaries, graph.health.boundaries);
  assert.equal(payload.graph.health.concentration.totalModules, graph.health.concentration.totalModules);
  assert.equal(payload.graph.health.concentration.sharedKernelExemptCount, graph.health.concentration.sharedKernelExemptCount);
  assert.equal(payload.graph.health.concentration.hotspots.length, graph.health.concentration.hotspots.length);
  for (const h of graph.health.concentration.hotspots) {
    assert.ok(
      payload.graph.health.concentration.hotspots.some((x) => x.file === h.file && x.fanIn === h.fanIn && x.fanOut === h.fanOut),
      `dropped hotspot ${h.file}`,
    );
  }
  assert.equal(payload.freshness.status, "dirty");
  assert.match(html, /Health &amp; Hotspots/);
  assert.match(html, /id="health-scorecard"/);
  assert.match(html, /id="freshness-banner"/);
  assert.match(html, /id="theme-btn"/);
});

test("v0.61.0 BE->FE zero-drop DTO parity: domain-context readingOrder/removedStillReferenced/killList/truncation/caller+feeder+preview -> Guided PR Review Chapters", () => {
  const repo = tempDir("tedy-v061-pr-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "src/auth"), { recursive: true });
  mkdirSync(join(repo, "src/utils"), { recursive: true });
  mkdirSync(join(repo, "src/app"), { recursive: true });

  writeFileSync(join(repo, "src/utils/token.ts"), "export function parseClaims(raw: string) { return raw.trim(); }\n");
  writeFileSync(
    join(repo, "src/auth/guard.ts"),
    'import { parseClaims } from "../utils/token";\nexport function verifySession(tok: string) { return parseClaims(tok); }\nexport function legacyVerify(tok: string) { return Boolean(tok); }\n',
  );
  writeFileSync(
    join(repo, "src/app/caller.ts"),
    'import { verifySession, legacyVerify } from "../auth/guard";\nexport function handleReq(tok: string) { return verifySession(tok) && legacyVerify(tok); }\n',
  );
  writeFileSync(join(repo, "package-lock.json"), '{"name":"demo","lockfileVersion":3}\n');
  writeFileSync(join(repo, "README.md"), "# Demo\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");

  writeFileSync(
    join(repo, "src/auth/guard.ts"),
    [
      'import { parseClaims } from "../utils/token";',
      "export async function verifySession(tok: string, loader: string) {",
      "  const mod = await import(loader);",
      "  return Boolean(mod) && Boolean(jwt.decode(parseClaims(tok)));",
      "}",
      "",
    ].join("\n"),
  );
  writeFileSync(join(repo, "package-lock.json"), '{"name":"demo","lockfileVersion":3,"packages":{}}\n');
  writeFileSync(join(repo, "README.md"), "# Demo updated\n");
  git("add", ".");
  git("commit", "-q", "-m", "feat: drop legacyVerify and update auth");

  const pack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 1500 });
  assert.equal(pack.allChangedFiles.length, 3);
  assert.equal(pack.readingOrder.length, 3);
  assert.deepEqual([...pack.readingOrder.map((r) => r.path)].sort(), [...pack.allChangedFiles].sort());
  assert.equal(pack.readingOrder[0].path, "src/auth/guard.ts");
  assert.equal(pack.readingOrder[0].chapter, "Core Logic & Security / Domain");

  assert.ok(pack.neighbors.some((n) => n.relation === "caller" && n.path === "src/app/caller.ts" && n.preview.includes("handleReq")));
  assert.ok(pack.neighbors.some((n) => n.relation === "feeder" && n.path === "src/utils/token.ts" && n.preview.includes("parseClaims")));
  assert.ok(pack.removedStillReferenced.some((r) => r.symbol === "legacyVerify" && r.fromPath === "src/auth/guard.ts" && r.callers.includes("src/app/caller.ts")));
  assert.ok(pack.killList.some((k) => k.kind === "non-logic-skipped" && k.path === "package-lock.json"));
  assert.ok(pack.killList.some((k) => k.kind === "removed-symbol-still-referenced" && k.symbol === "legacyVerify"));
  assert.ok(pack.uncertainties.length >= 1);
  for (const u of pack.uncertainties) assert.ok(u.length <= 140, `uncertainty > 140 chars: ${u}`);
  assert.equal(pack.truncation.totalChangedFiles, 3);
  assert.equal(pack.truncation.truncated, false);

  const tinyPack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 30 });
  assert.equal(tinyPack.truncation.truncated, true);
  assert.ok(tinyPack.truncation.cappedNeighbors >= 1);

  const scanResult = scanRepoRange(repo, { base: "HEAD~1", head: "HEAD", domainProfile: "web2" });
  const freshness = collectGitFreshness(repo, { expectedHead: "HEAD" });
  const html = renderPrRiskMapHtml({
    title: "PR #88 Guided Review",
    base: "HEAD~1",
    head: "HEAD",
    repoUrl: "https://github.com/org/repo/pull/88",
    scanResult,
    contextPack: pack,
    freshness,
  });

  const payload = extractJsonScript(html, "risk-map-data");
  assert.equal(payload.readingOrder.length, pack.allChangedFiles.length);
  assert.ok(payload.neighbors.some((n) => n.relation === "feeder" && n.path === "src/utils/token.ts" && n.preview.includes("parseClaims")));
  assert.ok(payload.neighbors.some((n) => n.relation === "caller" && n.path === "src/app/caller.ts" && n.preview.includes("handleReq")));
  assert.equal(payload.removedStillReferenced.length, pack.removedStillReferenced.length);
  assert.equal(payload.killList.length, pack.killList.length);
  assert.deepEqual(payload.uncertainties, pack.uncertainties);
  assert.equal(payload.truncation.totalChangedFiles, 3);
  assert.equal(payload.freshness.status, "fresh");
  assert.equal(payload.repoUrl, "https://github.com/org/repo/pull/88/files");
  assert.ok(payload.diffKey && payload.diffKey.length === 12);
  const expectedAnchor = `diff-${createHash("sha256").update("src/auth/guard.ts").digest("hex")}`;
  assert.equal(payload.readingOrder[0].diffAnchor, expectedAnchor);
  assert.equal(payload.reviewStatus, "Human Review Required");
  assert.doesNotMatch(html, /\b(?:SAFE|LOW RISK|MERGEABLE)\b/);
  assert.match(html, /id="three-questions"/);
  assert.match(html, /id="chapters"/);
  assert.match(html, /id="removed-body"/);
  assert.match(html, /id="kill-list-body"/);
  assert.match(html, /id="neighbors-body"/);
  assert.match(html, /dirty-list/);
  assert.match(html, /Object\.create\(null\)/);
  assert.match(html, /id="reset-reviewed-btn"/);

  const tinyHtml = renderPrRiskMapHtml({
    title: "PR #88 Truncated",
    base: "HEAD~1",
    head: "HEAD",
    repoUrl: "https://github.com/org/repo",
    scanResult,
    contextPack: tinyPack,
    freshness,
  });
  const tinyPayload = extractJsonScript(tinyHtml, "risk-map-data");
  assert.equal(tinyPayload.truncation.truncated, true);
  assert.ok(tinyPayload.truncation.cappedNeighbors >= 1);
  assert.equal(tinyPayload.repoUrl, "https://github.com/org/repo/compare/HEAD~1...HEAD");

  const dupFilesPrHtml = renderPrRiskMapHtml({
    title: "PR #88 Query",
    base: "main",
    head: "HEAD",
    repoUrl: "https://github.com/org/repo/pull/88/files?w=1#top",
    scanResult: { findings: [{ rule: "r1", severity: "CONFIRMED", path: "src/auth.ts", line: 3, detail: "d" }] },
    contextPack: { changedFiles: ["README.md", "src/auth.ts"] },
  });
  const dupPayload = extractJsonScript(dupFilesPrHtml, "risk-map-data");
  assert.equal(dupPayload.repoUrl, "https://github.com/org/repo/pull/88/files");
  assert.equal(dupPayload.readingOrder[0].path, "src/auth.ts");

  const cliRiskOut = join(repo, "cli-risk.html");
  assert.equal(
    runStudioRiskMap(["--repo", repo, "--base", "HEAD~1", "--head", "HEAD", "--pr-url", "https://github.com/org/repo/pull/88", "--out", cliRiskOut], { cwd: repo }),
    0,
  );
  const cliPayload = extractJsonScript(readFileSync(cliRiskOut, "utf8"), "risk-map-data");
  assert.equal(cliPayload.repoUrl, "https://github.com/org/repo/pull/88/files");
});

test("v0.61.0 regressions: non-logic dist/*.js exclusion, --no-renames numstat, deleted file on non-checked-out head, :::question: non-loop, bold Retracted cards, and active prose boundaries", () => {
  const repo = tempDir("tedy-v061-reg-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "dist"), { recursive: true });
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "dist/bundle.js"), "export function bundleNoise() { return 1; }\n");
  writeFileSync(join(repo, "src/old-name.ts"), "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\n");
  writeFileSync(join(repo, "src/doomed.ts"), "export function doomedFn() { return 42; }\n");
  writeFileSync(join(repo, "src/keep.ts"), 'import { doomedFn } from "./doomed";\nexport const run = () => doomedFn();\n');
  git("add", ".");
  git("commit", "-q", "-m", "base");

  git("checkout", "-q", "-b", "pr-head");
  writeFileSync(join(repo, "dist/bundle.js"), "export function bundleNoise() { return 2; }\n");
  git("mv", "src/old-name.ts", "src/new-name.ts");
  git("rm", "-q", "src/doomed.ts");
  git("add", ".");
  git("commit", "-q", "-m", "pr changes");
  git("checkout", "-q", "main");

  const pack = buildDiffContextPack(repo, { base: "main", head: "pr-head", maxTokens: 1500 });
  assert.equal(pack.changedFiles.includes("dist/bundle.js"), false);
  assert.ok(pack.killList.some((k) => k.kind === "non-logic-skipped" && k.path === "dist/bundle.js"));
  const renamedRow = pack.readingOrder.find((r) => r.path === "src/new-name.ts");
  assert.ok(renamedRow && renamedRow.loc >= 4, `expected renamed LOC >= 4, got ${JSON.stringify(renamedRow)}`);
  assert.ok(
    pack.removedStillReferenced.some((r) => r.symbol === "doomedFn" && r.fromPath === "src/doomed.ts" && r.callers.includes("src/keep.ts")),
    `expected doomedFn detected on non-checked-out head; got ${JSON.stringify(pack.removedStillReferenced)}`,
  );

  const nonLoop = parseMarkdownBlocks("Intro\n\n:::question: Not a valid fence\n:::question?\nTrailing.\n");
  assert.ok(nonLoop.length >= 2);

  const boldReviewMd = [
    "### 1. CONFIRMED · src/a.ts:2",
    "State: Pre-existing guard was dropped here.",
    "Precondition: Retracted tokens still bypass auth.",
    "Evidence: `src/a.ts:2` `return true;`",
    "",
    "### 2. CONFIRMED · src/a.ts:5",
    "State: Second finding after prose starting with Pre-existing/Retracted.",
    "Precondition: Always reached.",
    "Evidence: `src/a.ts:5` `run();`",
    "",
    "Declined to judge:",
    "- Runtime browser checks.",
    "Status of external API could not be observed.",
    "",
    "## Retracted / Disproved Leads",
    "",
    "### 1. src/a.ts:10 bold card",
    "- **Original signal:** Suspected race in cache.",
    "- **Disproving evidence:** Protected by mutex at `src/a.ts:8`.",
    "- **Why it looked real:** Async call sat outside try block.",
  ].join("\n");
  assert.equal(parseReviewerMarkdown(boldReviewMd).length, 2);
  const declined = parseReviewerDeclined(boldReviewMd);
  assert.equal(declined.length, 2);
  const retracted = parseReviewerRetracted(boldReviewMd);
  assert.equal(retracted.length, 1);
  assert.equal(retracted[0].originalSignal, "Suspected race in cache.");
  assert.equal(retracted[0].disprovingEvidence, "Protected by mutex at `src/a.ts:8`.");
  assert.equal(retracted[0].whyItLookedReal, "Async call sat outside try block.");
});

test("v0.61.0 Decision Canvas parses :::question cards, diffs them, renders sticky TOC + Alt+1..9 + Rendered/Stacked/Clean + J/K/Esc + Light/Dark", () => {
  const prevMd = [
    "# Release Plan",
    "",
    "## Architecture",
    "",
    "Keep zero runtime dependencies.",
    "",
    ":::question Choose rollout mode",
    "Stakes: affects staging rollback speed.",
    "- Canary 10%",
    "- Blue-green switch",
    ":::",
  ].join("\n");
  const nextMd = [
    "# Release Plan",
    "",
    "## Architecture",
    "",
    "Keep zero runtime dependencies and static HTML outputs.",
    "",
    ":::question Choose rollout mode",
    "Stakes: affects staging and production rollback speed.",
    "- Canary 10%",
    "- Blue-green switch",
    "- Shadow traffic first",
    ":::",
    "",
    "### Verification",
    "",
    "Run headless Chrome WCAG checks.",
  ].join("\n");

  const blocks = parseMarkdownBlocks(nextMd);
  const qBlock = blocks.find((b) => b.kind === "question");
  assert.ok(qBlock, "must parse :::question block");
  assert.equal(qBlock.title, "Choose rollout mode");
  assert.equal(qBlock.options.length, 3);
  assert.equal(qBlock.options[2].label, "Shadow traffic first");

  const diffBlocks = computePlanDiffBlocks(prevMd, nextMd);
  assert.ok(diffBlocks.some((b) => b.kind === "question" && b.diffStatus === "modified"));

  const html = renderDecisionCanvasHtml({
    title: "Release Plan Canvas",
    sourcePath: "plans/release.md",
    markdown: nextMd,
    prevMarkdown: prevMd,
  });
  const payload = extractJsonScript(html, "canvas-data");
  assert.equal(payload.toc.length, 3);
  assert.equal(payload.toc[0].shortcut, "Alt+1");
  assert.equal(payload.toc[2].shortcut, "Alt+3");
  assert.ok(payload.diffStats.added >= 2);
  assert.ok(payload.diffStats.modified >= 2);
  assert.match(html, /data-mode="rendered"/);
  assert.match(html, /data-mode="stacked"/);
  assert.match(html, /data-mode="clean"/);
  assert.match(html, /class="toc-rail"/);
  assert.match(html, /question-card/);
  assert.match(html, /q-diff/);
  assert.match(html, /behavior: "auto"/);
  assert.match(html, /e\.key === "Escape"/);
  assert.match(html, /e\.key === "j"/);
});

test("v0.61.0 live headless Chrome ui-layout-check WCAG 2.2 AA passes on all 3 upgraded HTML views in Dark & Light modes, Health tab, and truncated state at 1280x800 and 390x844", async () => {
  const chromeBin = findChromeBinary();
  if (!chromeBin) return;

  const outDir = tempDir("tedy-v061-wcag-");
  const graph = buildKitGraph(REPO);
  const manifest = loadManifest(REPO);
  const freshness = collectGitFreshness(REPO);

  const mapHtml = renderKitMapHtml(graph, manifest, { freshness });
  const mapPath = join(outDir, "kit-map.html");
  const mapLightHealthPath = join(outDir, "kit-map-light-health.html");
  writeFileSync(mapPath, mapHtml, "utf8");
  writeFileSync(
    mapLightHealthPath,
    mapHtml.replace('<html lang="en">', '<html lang="en" data-theme="light">').replace('let activeTab = "adrs";', 'let activeTab = "health";'),
    "utf8",
  );

  const canvasHtml = renderDecisionCanvasHtml({
    title: "WCAG Decision Canvas",
    sourcePath: "plans/wcag.md",
    prevMarkdown: "# Plan\n\n## Scope\n\nOld body.\n\n:::question Ship?\n- Yes\n:::\n",
    markdown: "# Plan\n\n## Scope\n\nNew body.\n\n:::question Ship now?\n- Yes\n- Hold\n:::\n",
  });
  const canvasPath = join(outDir, "canvas.html");
  const canvasLightPath = join(outDir, "canvas-light.html");
  writeFileSync(canvasPath, canvasHtml, "utf8");
  writeFileSync(canvasLightPath, canvasHtml.replace('<html lang="en">', '<html lang="en" data-theme="light">'), "utf8");

  const riskHtml = renderPrRiskMapHtml({
    title: "WCAG PR Risk Map",
    base: "main",
    head: "feat/demo",
    repoUrl: "https://github.com/org/repo/pull/12",
    freshness: { status: "dirty", headShort: "a1b2c3d4", dirtyCount: 1, dirtyFiles: ["src/auth.ts"], reason: "working-tree-dirty" },
    scanResult: {
      domainProfile: "web2",
      topology: "feature-owner",
      changedFiles: 2,
      findings: [{ rule: "jwt-unverified-auth", severity: "CONFIRMED", path: "src/auth.ts", line: 12, detail: "jwt.decode called without signature check" }],
    },
    contextPack: {
      allChangedFiles: ["src/auth.ts", "package-lock.json"],
      changedFiles: ["src/auth.ts"],
      readingOrder: [
        { path: "src/auth.ts", loc: 24, fanIn: 2, chapter: "Core Logic & Security / Domain", score: 57.06, reasons: ["core/critical path", "2 caller(s)"] },
        { path: "package-lock.json", loc: 500, fanIn: 0, chapter: "Config, Docs & Wiring (Everything Else)", score: 150, reasons: ["non-logic skipped"] },
      ],
      neighbors: [
        { path: "src/app.ts", relation: "caller", symbols: ["verifySession"], preview: "export const run = () => verifySession(tok);" },
        { path: "src/token.ts", relation: "feeder", symbols: ["parseClaims"], preview: "export function parseClaims(raw: string) { return raw; }" },
      ],
      removedStillReferenced: [{ symbol: "legacyVerify", fromPath: "src/auth.ts", callers: ["src/app.ts"] }],
      killList: [{ kind: "non-logic-skipped", path: "package-lock.json", symbol: "", detail: "lockfile skipped" }],
      truncation: { totalChangedFiles: 2, totalCodeFiles: 1, totalSymbols: 25, scannedSymbols: 20, cappedSymbols: 5, totalNeighborsFound: 4, includedNeighbors: 2, cappedNeighbors: 2, cappedUncertainties: 0, truncated: true },
      uncertainties: ["src/auth.ts: dynamic import/require expression; runtime target not statically resolved"],
    },
  });
  const riskPath = join(outDir, "risk-map.html");
  const riskLightPath = join(outDir, "risk-map-light.html");
  writeFileSync(riskPath, riskHtml, "utf8");
  writeFileSync(riskLightPath, riskHtml.replace('<html lang="en">', '<html lang="en" data-theme="light">'), "utf8");

  for (const [label, filePath] of [
    ["kit-map-dark", mapPath],
    ["kit-map-light-health", mapLightHealthPath],
    ["decision-canvas-dark", canvasPath],
    ["decision-canvas-light", canvasLightPath],
    ["pr-risk-map-dark-truncated", riskPath],
    ["pr-risk-map-light-truncated", riskLightPath],
  ]) {
    const desktop = await auditHtmlFile(filePath, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
    assert.equal(desktop.ok, true, `${label} desktop WCAG issues: ${JSON.stringify(desktop.issues)}`);
    const mobile = await auditHtmlFile(filePath, { chromeBin, viewportWidth: 390, viewportHeight: 844, timeoutMs: 45000 });
    assert.equal(mobile.ok, true, `${label} mobile WCAG issues: ${JSON.stringify(mobile.issues)}`);
  }
});

test("v0.61.0 review-precision parses and formats Retracted: appendices without polluting active findings", () => {
  const repo = tempDir("tedy-v061-prec-");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/pay.ts"), "export function charge(cents: bigint) { return cents > 0n; }\n");

  const md = [
    "### 1. CONFIRMED · src/pay.ts:1",
    "State: Accepts zero-fee bypass when caller passes negative cents.",
    "Precondition: Any caller invoking `charge(-1n)`.",
    "Evidence: `src/pay.ts:1` `export function charge(cents: bigint)`",
    "",
    "## Retracted / Disproved Leads",
    "",
    "### 1. src/pay.ts:1 float rounding",
    "- Original signal: Suspected IEEE-754 float math on cents.",
    "- Disproving evidence: `src/pay.ts:1` types `cents: bigint` and uses `0n`.",
    "- Why it looked real: Parameter name `cents` matched money scan keyword.",
    "",
    "- Retracted: standards#4 (src/pay.ts:1) — duplicate of bugs#1",
  ].join("\n");

  const active = parseReviewerMarkdown(md, { lens: "bugs" });
  assert.equal(active.length, 1);

  const manual = parseReviewerRetracted(md);
  assert.equal(manual.length, 2);
  assert.equal(manual[0].originalSignal, "Suspected IEEE-754 float math on cents.");
  assert.match(manual[0].disprovingEvidence, /cents: bigint/);
  assert.match(manual[0].whyItLookedReal, /money scan keyword/);

  const res = verifyReviewerFindings(repo, md, { lens: "bugs" });
  assert.equal(res.kept.length, 1);
  assert.equal(res.manualRetracted.length, 2);
  assert.match(res.retractedAppendix, /## Retracted \/ Disproved Leads/);
  assert.match(res.retractedAppendix, /Original signal:/);
  assert.match(res.retractedAppendix, /Disproving evidence:/);
  assert.match(res.retractedAppendix, /Why it looked real:/);
  assert.match(formatRetractedAppendix([]), /None\./);
});

test("v0.61.0 Layer 3 craft references and Layer 1 governance invariants hold", () => {
  const uiCraft = readFileSync(join(REPO, "plugin/shared/ui-craft.md"), "utf8");
  for (const mode of ["PERSUADE", "OPERATE", "READ", "EXPERIENCE", "HYBRID"]) {
    assert.ok(uiCraft.includes(mode), `ui-craft.md missing mode ${mode}`);
  }
  for (const st of ["Default", "Loading", "Empty", "Error", "Disabled / Offline", "Permission"]) {
    assert.ok(uiCraft.includes(st), `ui-craft.md missing state ${st}`);
  }

  const stackChecks = readFileSync(join(REPO, "plugin/skills/review-pr/references/stack-checks.md"), "utf8");
  assert.match(stackChecks, /Store Side-Effect Map/);
  assert.match(stackChecks, /DANGEROUS RESETS/);
  assert.match(stackChecks, /Sequential Undo/);
  assert.match(stackChecks, /useEffect.*Interference/);

  const draftFmt = readFileSync(join(REPO, "plugin/skills/review-pr/references/draft-format.md"), "utf8");
  assert.match(draftFmt, /Internal findings report/);
  assert.match(draftFmt, /What:/);
  assert.match(draftFmt, /Problem:/);
  assert.match(draftFmt, /Fix:/);
  assert.match(draftFmt, /If skipped:/);
  assert.match(draftFmt, /Retracted \/ Disproved Leads/);
  assert.match(draftFmt, /Confirmed; fixed in newer head/);
  assert.match(draftFmt, /Kill List \(Skipped Non-Logic\)/);

  const openPr = readFileSync(join(REPO, "plugin/skills/dev/references/opening-the-pr.md"), "utf8");
  assert.match(openPr, /ASCII diff-sketch/);
  assert.match(openPr, /Merge Danger/);

  const spec3 = readFileSync(join(REPO, "docs/specs/three-layer-architecture.md"), "utf8");
  assert.match(spec3, /ADR 0088/);
  assert.match(spec3, /Zero-drop BE-to-FE DTO parity/);

  const manifest = loadManifest(REPO);
  assert.equal(manifest.clis.length, 47);
  assert.equal(manifest.skills.length, 9);
  for (const id of ["dev", "review-pr", "pm"]) {
    const s = manifest.skills.find((x) => x.id === id);
    assert.equal(s?.capChars, 8100);
  }
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
  assert.deepEqual(checkKit(REPO), []);
});

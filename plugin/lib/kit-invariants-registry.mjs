import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanCStyleSource } from "./source-tokens.mjs";

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const SKIP_DIRS = new Set(["tests", "evals", "node_modules"]);
const NODE_NET_SPEC = "(?:node:)?(?:http|https|http2|net|tls|dns|dgram)";
const STATIC_NET_IMPORT_RE = new RegExp(`\\bfrom\\s+["']${NODE_NET_SPEC}["']`, "g");
const DYNAMIC_NET_IMPORT_RE = new RegExp(`\\bimport\\s*\\(\\s*["']${NODE_NET_SPEC}["']\\s*\\)`, "g");
const CHILD_PROC_IMPORT_RE = /\bfrom\s+["'](?:node:)?child_process["']|\bimport\s*\(\s*["'](?:node:)?child_process["']\s*\)/g;
const FETCH_OR_WS_RE = /(?<!\.)\bfetch\s*\(|\bglobalThis\.fetch\b|\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*fetch\b|\bWebSocket\b/;
const CLI_NET_DIRECT_RE = /(?<!\.)\b(?:execFile|execFileSync|spawn|spawnSync|safeSpawnSync)\s*\(\s*(?:["'](?:gh|curl|rclone|ssh|aws|scp|rsync)["']|(?:claude|agy)Bin\b)/g;
const CLI_NET_WRAPPER_RE = /(?<!\.)\b(?:exec|execSync|execute)\s*\(\s*["'](?:gh|curl|rclone|ssh|aws|scp|rsync)["']/g;
const SHELL_NET_EXEC_RE = /(?<!\.)\b(?:exec|execSync)\s*\(\s*["'`][^"'`\n]*\b(?:gh|curl|rclone|ssh|aws|scp|rsync)\b/g;
const PUBLIC_HTTP_URL_RE = /https:\/\/[a-z0-9.-]+|http:\/\/(?!127\.0\.0\.1\b|localhost\b|\[::1\])[a-z0-9.-]+/i;
const VALID_SCOPES = new Set(["loopback-only", "outbound-http", "outbound-cli", "outbound-http+cli"]);

export const DATA_FLOWS_INVENTORY = Object.freeze([
  { path: "plugin/lib/anthropic-model-fixture.mjs", scope: "loopback-only", purpose: "Zero-cost offline Anthropic /v1/messages mock on 127.0.0.1" },
  { path: "plugin/lib/api-request.mjs", scope: "outbound-http", purpose: "Shared authenticated REST client for registered adapters" },
  { path: "plugin/lib/compat-check.mjs", scope: "outbound-http", purpose: "Public Claude/Antigravity changelog fetch plus local 127.0.0.1 wire-probe stub" },
  { path: "plugin/lib/draft-lint.mjs", scope: "outbound-cli", purpose: "Read-only PR metadata checks for draft pinning" },
  { path: "plugin/lib/dual-host-smoke.mjs", scope: "outbound-http+cli", purpose: "Loopback fetch against anthropic-model-fixture plus optional live claude/agy CLI smoke" },
  { path: "plugin/lib/env-safe.mjs", scope: "outbound-cli", purpose: "Read-only mapped dev/staging .env retrieval over SSH for blind inspect, clip, and run" },
  { path: "plugin/lib/figma-comments.mjs", scope: "outbound-http", purpose: "Optional --screenshot PNG fetch for pre-approval Figma pin preview" },
  { path: "plugin/lib/figma-read.mjs", scope: "outbound-http", purpose: "Figma rendered node PNG download" },
  { path: "plugin/lib/gdoc-comments.mjs", scope: "outbound-cli", purpose: "Google Docs/Drive read via rclone" },
  { path: "plugin/lib/github-write.mjs", scope: "outbound-cli", purpose: "Approved GitHub PR/review/comment API calls via gh" },
  { path: "plugin/lib/infra-run.mjs", scope: "outbound-cli", purpose: "Classified remote infra CLI execution and AWS identity/SSM readbacks" },
  { path: "plugin/lib/kit-digest.mjs", scope: "outbound-cli", purpose: "Weekly PR outcome readout via gh" },
  { path: "plugin/lib/lens-yield.mjs", scope: "outbound-cli", purpose: "Review reply telemetry readout via gh" },
  { path: "plugin/lib/merged-sweep.mjs", scope: "outbound-cli", purpose: "Merged PR sweep via gh" },
  { path: "plugin/lib/op-status.mjs", scope: "outbound-cli", purpose: "PR status check via gh" },
  { path: "plugin/lib/pending.mjs", scope: "outbound-cli", purpose: "Draft PR listing via gh" },
  { path: "plugin/lib/prior-art-sweep.mjs", scope: "outbound-http", purpose: "SSRF-guarded multi-channel research sweep" },
  { path: "plugin/lib/prior-art-verify.mjs", scope: "outbound-cli", purpose: "Pinned GitHub blob line excerpt verification via gh api" },
  { path: "plugin/lib/project-discover.mjs", scope: "outbound-cli", purpose: "Project repository discovery via gh" },
  { path: "plugin/lib/project-map.mjs", scope: "outbound-http+cli", purpose: "Project map repo metadata resolution via gh plus optional tracker HEAD probe" },
  { path: "plugin/lib/runtime-broker.mjs", scope: "loopback-only", purpose: "Local IPv4/IPv6 bind availability probe (127.0.0.1, ::1, 0.0.0.0, ::) for runtime port claims" },
  { path: "plugin/lib/source-pin-git.mjs", scope: "outbound-cli", purpose: "PR head SHA verification via gh" },
  { path: "plugin/lib/ui-layout-check.mjs", scope: "loopback-only", purpose: "Headless Chrome DevTools Protocol on 127.0.0.1" },
  { path: "plugin/lib/undo.mjs", scope: "outbound-cli", purpose: "Reversible PR body/base rollback via gh" },
]);

const VALID_AVAILABILITY = new Set(["active", "conditional", "absent"]);

export const CONTROL_AVAILABILITY_MATRIX = Object.freeze({
  gates: Object.freeze({
    "no-comments-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "PreToolUse write/edit comment block" },
    "context-firewall-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Bounds unbounded data/source/virtual-fs reads" },
    "git-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Clean feature push allow; one-way door AP grants" },
    "infra-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Classified remote ops and 30m non-prod lease" },
    "profile-guard-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Protects profile, settings, grants, locks, shell RC" },
    "tracker-token-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Blocks raw tracker token exposure in commands" },
    "infra-secrets-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Blocks raw secret values in infra commands" },
    "reviewer-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Read-only boundary on tedy-reviewer subagents" },
    "tester-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "App-run isolation on tedy-test-runner subagents" },
    "review-run-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Holds app execution during PR review until approved" },
    "host-write-gate": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Blocks host MCP PR/issue/review/comment writes" },
    "tester-spawn-gate": { claudeCli: "active", agyCli: "absent", agyIde: "absent", t3Acp: "absent", note: "Refuses a tedy:test-runner spawn while the personal verify store is locked" },
    "approval-question-gate": { claudeCli: "active", agyCli: "absent", agyIde: "absent", t3Acp: "absent", note: "Sends back a question whose approval code or first option the kit would not count" },
    "publish-quote-gate": { claudeCli: "conditional", agyCli: "conditional", agyIde: "conditional", t3Acp: "conditional", note: "Enforced by publish-batch and git-gate when publishQuote enabled" },
  }),
  hooks: Object.freeze({
    "antigravity-hook": { claudeCli: "absent", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Native Antigravity lifecycle & tool dispatcher" },
    "codex-hook": { claudeCli: "absent", agyCli: "absent", agyIde: "absent", t3Acp: "absent", note: "Native OpenAI Codex CLI 0.178+ lifecycle & tool dispatcher (SessionStart, PreToolUse, PostToolUse, PreCompact, Stop)" },
    "gate-dispatch": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "Shared PreToolUse and Claude PreSkillShellCommand gate orchestrator" },
    "push-report": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "PostToolUse push audit and grant revocation on batch fail (plus PostToolUseFailure on Claude Code)" },
    "review-run-approval": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "PostToolUse question parser minting [AP-<8hex>] grants" },
    "session-hooks": { claudeCli: "active", agyCli: "active", agyIde: "active", t3Acp: "active", note: "SessionStart, compaction recovery, and Stop decision nudge (PreCompact active on Claude Code and Codex; PreModelSwitch active on Claude Code only)" },
  }),
});

const VALID_TAXONOMIES = new Set(["context-budget", "security-bound", "cache-stability", "hook-latency", "grant-ttl"]);

export const FIXED_CEILINGS_REGISTRY = Object.freeze([
  { id: "hook-stdin-bytes", file: "plugin/lib/hook-io.mjs", symbol: "MAX_HOOK_STDIN_BYTES", expected: "1_048_576", taxonomy: "security-bound", spec: "docs/specs/gates.md", specRe: /\b1 MiB\b/, reason: "Cap hook stdin at 1 MiB to avoid memory exhaustion" },
  { id: "hook-output-spill-chars", file: "plugin/lib/hook-io.mjs", symbol: "MAX_HOOK_OUTPUT_CHARS", expected: "10_000", taxonomy: "cache-stability", spec: "docs/specs/gates.md", specRe: /\b10,000\b/, reason: "Spill hook output >10K chars so prompt cache prefix stays compact" },
  { id: "gate-log-rotation-bytes", file: "plugin/lib/hook-io.mjs", symbol: "MAX_GATE_LOG_BYTES", expected: "5_000_000", taxonomy: "security-bound", reason: "Rotate gate-log.jsonl at 5 MB to prevent unbounded disk growth" },
  { id: "agy-hook-timeout-ms", file: "plugin/lib/antigravity-hook.mjs", symbol: "HOOK_TIMEOUT_MS", expected: "3000", taxonomy: "hook-latency", spec: "docs/specs/gates.md", specRe: /\b3,000 ms\b/, reason: "Fail closed within 3s so Antigravity turns never wedge" },
  { id: "firewall-source-bytes", file: "plugin/gates/context-firewall-gate.mjs", symbol: "MAX_UNBOUNDED_BYTES", expected: "2 * 1024 * 1024", taxonomy: "context-budget", spec: "docs/specs/gates.md", specRe: /\b2 MB\b/, reason: "Deny unbounded source reads >2 MB" },
  { id: "firewall-data-bytes", file: "plugin/gates/context-firewall-gate.mjs", symbol: "MAX_UNBOUNDED_DATA_BYTES", expected: "512 * 1024", taxonomy: "context-budget", spec: "docs/specs/gates.md", specRe: /\b512 KB\b/, reason: "Deny unbounded data/index reads >512 KB" },
  { id: "firewall-media-bytes", file: "plugin/gates/context-firewall-gate.mjs", symbol: "MAX_VISUAL_MEDIA_BYTES", expected: "25 * 1024 * 1024", taxonomy: "context-budget", spec: "docs/specs/gates.md", specRe: /\b25 MiB\b/, reason: "Cap visual media reads at 25 MiB" },
  { id: "staged-ap-ttl-ms", file: "plugin/lib/action-grant.mjs", symbol: "STAGED_TTL_MS", expected: "7 * 24 * 60 * 60 * 1000", taxonomy: "grant-ttl", spec: "docs/specs/approvals.md", specRe: /\b7 days\b/, reason: "Expire staged AP outbox tokens after 7 days" },
  { id: "approved-grant-ttl-ms", file: "plugin/lib/action-grant.mjs", symbol: "GRANT_TTL_MS", expected: "15 * 60 * 1000", taxonomy: "grant-ttl", spec: "docs/specs/approvals.md", specRe: /\b15 minutes\b/, reason: "Expire one-use approved AP grants after 15 minutes" },
  { id: "non-prod-lease-ttl-ms", file: "plugin/lib/action-grant.mjs", symbol: "LEASE_TTL_MS", expected: "30 * 60 * 1000", taxonomy: "grant-ttl", spec: "docs/specs/approvals.md", specRe: /\b30-minute\b/, reason: "Expire scoped non-prod infra leases after 30 minutes" },
  { id: "gemini-inline-cap-bytes", file: "plugin/lib/antigravity-build.mjs", symbol: "GEMINI_CAP_BYTES", expected: "24_000", taxonomy: "context-budget", reason: "Respect Antigravity 24 KB GEMINI.md inline ceiling" },
  { id: "prd-shard-threshold-bytes", file: "plugin/lib/prd-section.mjs", symbol: "SHARD_THRESHOLD_BYTES", expected: "50 * 1024", taxonomy: "context-budget", spec: "docs/specs/extensibility.md", specRe: /\b50 KB\b/, reason: "Shard oversized PRD/spec documents above 50 KB into line-indexed TOC chunks" },
  { id: "fixture-http-body-bytes", file: "plugin/lib/anthropic-model-fixture.mjs", symbol: "MAX_BODY_BYTES", expected: "2 * 1024 * 1024", taxonomy: "security-bound", reason: "Reject oversized loopback fixture requests >2 MiB with HTTP 413" },
  { id: "pre-model-switch-min-tokens", file: "plugin/lib/session-hooks.mjs", symbol: "PRE_MODEL_SWITCH_MIN_TOKENS", expected: "50_000", taxonomy: "cache-stability", spec: "docs/specs/caching-and-context.md", specRe: /\b50,000\b/, reason: "Prompt before invalidating a warm Claude prompt cache >=50K tokens via mid-session model switch" },
  { id: "pre-compact-stdout-chars", file: "plugin/lib/session-hooks.mjs", symbol: "MAX_PRE_COMPACT_STDOUT_CHARS", expected: "9_500", taxonomy: "context-budget", spec: "docs/specs/gates.md", specRe: /\b9,500\b/, reason: "Stay below Claude Code's 10,000-char PreCompact stdout cap with headroom" },
  { id: "hook-spill-per-prefix", file: "plugin/lib/hook-io.mjs", symbol: "MAX_SPILLS_PER_PREFIX", expected: "40", taxonomy: "context-budget", spec: "docs/specs/gates.md", specRe: /\b40\b/, reason: "Cap retained hook-spill files per prefix so one noisy prefix never evicts quieter prefixes" },
  { id: "fresh-compact-anchor-ms", file: "plugin/lib/session-hooks.mjs", symbol: "FRESH_COMPACT_ANCHOR_MS", expected: "60_000", taxonomy: "hook-latency", spec: "docs/specs/gates.md", specRe: /\b60 s\b/, reason: "Fast-path SessionStart:compact from PreCompact anchor within 60 s without re-scanning 4 MB transcript tail" },
  { id: "read-burst-min-bytes", file: "plugin/lib/context-pressure.mjs", symbol: "READ_BURST_MIN_BYTES", expected: "25 * 1024", taxonomy: "context-budget", spec: "docs/specs/caching-and-context.md", specRe: /\b25 KB\b/, reason: "Count only unbounded non-media Read calls >=25 KB toward read-burst advisories" },
  { id: "read-burst-window-ms", file: "plugin/lib/context-pressure.mjs", symbol: "READ_BURST_WINDOW_MS", expected: "120_000", taxonomy: "context-budget", spec: "docs/specs/caching-and-context.md", specRe: /\b120 s\b/, reason: "Evaluate unbounded Read bursts over a 120 s rolling window" },
  { id: "read-burst-threshold", file: "plugin/lib/context-pressure.mjs", symbol: "READ_BURST_THRESHOLD", expected: "4", taxonomy: "context-budget", spec: "docs/specs/caching-and-context.md", specRe: />= 4\b/, reason: "Emit a non-blocking read-burst advisory on the 4th unbounded >=25 KB Read in window" },
  { id: "read-burst-cooldown-ms", file: "plugin/lib/context-pressure.mjs", symbol: "READ_BURST_COOLDOWN_MS", expected: "120_000", taxonomy: "context-budget", spec: "docs/specs/caching-and-context.md", specRe: /\b120 s`? cooldown\b/, reason: "Throttle repeat read-burst advisories to at most once every 120 s" },
]);

function hasCodeMatch(noComments, masked, re) {
  re.lastIndex = 0;
  for (const m of noComments.matchAll(re)) {
    if (/^[A-Za-z_]/.test(masked.slice(m.index))) return true;
  }
  return false;
}

export function classifyModuleEgress(raw) {
  const noComments = scanCStyleSource(raw, { maskStrings: false, ext: "mjs" }).scrubbed;
  const masked = scanCStyleSource(raw, { maskStrings: true, ext: "mjs" }).scrubbed;
  const netImport = hasCodeMatch(noComments, masked, STATIC_NET_IMPORT_RE) || hasCodeMatch(noComments, masked, DYNAMIC_NET_IMPORT_RE);
  const httpClient = FETCH_OR_WS_RE.test(masked);
  const importsChildProc = hasCodeMatch(noComments, masked, CHILD_PROC_IMPORT_RE);
  const cliNet =
    hasCodeMatch(noComments, masked, CLI_NET_DIRECT_RE) ||
    (importsChildProc && (hasCodeMatch(noComments, masked, CLI_NET_WRAPPER_RE) || hasCodeMatch(noComments, masked, SHELL_NET_EXEC_RE)));
  const publicUrl = PUBLIC_HTTP_URL_RE.test(noComments);
  return { netImport, httpClient, cliNet, publicUrl, hasEgress: netImport || httpClient || cliNet };
}

function walkPluginMjs(repo) {
  const root = join(repo, "plugin");
  const out = [];
  if (!existsSync(root)) return out;
  function visit(dir, rel = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(full, nextRel);
      else if (entry.isFile() && entry.name.endsWith(".mjs")) out.push({ abs: full, rel: `plugin/${nextRel}` });
    }
  }
  visit(root);
  return out;
}

function scopeMismatchError(row, sig) {
  const hasHttp = sig.netImport || sig.httpClient;
  if (!VALID_SCOPES.has(row.scope)) {
    return `data-flow-egress: "${row.path}" has invalid scope "${row.scope}"`;
  }
  if (row.scope === "loopback-only") {
    if (sig.cliNet) return `data-flow-egress: "${row.path}" declared loopback-only but invokes network CLI`;
    if (sig.publicUrl) return `data-flow-egress: "${row.path}" declared loopback-only but references non-loopback HTTP(S) URL`;
    if (!hasHttp) return `data-flow-egress: "${row.path}" declared loopback-only without HTTP/net usage`;
  } else if (row.scope === "outbound-http") {
    if (!hasHttp) return `data-flow-egress: "${row.path}" declared outbound-http without HTTP/net usage`;
    if (sig.cliNet) return `data-flow-egress: "${row.path}" declared outbound-http but also invokes network CLI (use outbound-http+cli)`;
  } else if (row.scope === "outbound-cli") {
    if (!sig.cliNet) return `data-flow-egress: "${row.path}" declared outbound-cli without network CLI usage`;
    if (hasHttp) return `data-flow-egress: "${row.path}" declared outbound-cli but also uses HTTP/net (use outbound-http+cli)`;
  } else if (row.scope === "outbound-http+cli") {
    if (!hasHttp || !sig.cliNet) return `data-flow-egress: "${row.path}" declared outbound-http+cli without both HTTP/net and network CLI usage`;
  }
  return null;
}

export function dataFlowEgressErrors(repo, inventory = DATA_FLOWS_INVENTORY) {
  const errors = [];
  const inventoryByPath = new Map();
  for (const row of inventory) {
    if (inventoryByPath.has(row.path)) errors.push(`DATA_FLOWS_INVENTORY: duplicate entry "${row.path}"`);
    inventoryByPath.set(row.path, row);
  }
  const detected = new Map();
  for (const file of walkPluginMjs(repo)) {
    const raw = readFileSync(file.abs, "utf8");
    const sig = classifyModuleEgress(raw);
    if (!sig.hasEgress) continue;
    detected.set(file.rel, sig);
    if (file.rel.startsWith("plugin/gates/")) {
      errors.push(`data-flow-egress: security gate "${file.rel}" must never perform network egress`);
    } else if (file.rel.startsWith("plugin/deployers/") || file.rel.startsWith("plugin/trackers/")) {
      continue;
    } else if (!inventoryByPath.has(file.rel)) {
      errors.push(`data-flow-egress: undocumented network egress in "${file.rel}"; declare it in DATA_FLOWS_INVENTORY`);
    }
  }
  for (const row of inventory) {
    if (!existsSync(join(repo, row.path))) {
      errors.push(`data-flow-egress: DATA_FLOWS_INVENTORY lists missing file "${row.path}"`);
    } else if (!detected.has(row.path)) {
      errors.push(`data-flow-egress: stale DATA_FLOWS_INVENTORY entry "${row.path}" no longer performs network egress`);
    } else {
      const mismatch = scopeMismatchError(row, detected.get(row.path));
      if (mismatch) errors.push(mismatch);
    }
  }
  return errors.sort(cmp);
}

export function controlAvailabilityErrors(repo, manifest) {
  const errors = [];
  const surfaces = ["claudeCli", "agyCli", "agyIde", "t3Acp"];
  for (const kind of ["gates", "hooks"]) {
    const matrix = CONTROL_AVAILABILITY_MATRIX[kind] ?? {};
    const manifestIds = new Set((manifest?.[kind] ?? []).map((item) => item.id));
    for (const id of manifestIds) {
      const row = matrix[id];
      if (!row) {
        errors.push(`control-availability: manifest ${kind.slice(0, -1)} "${id}" missing from CONTROL_AVAILABILITY_MATRIX`);
        continue;
      }
      for (const s of surfaces) {
        if (!VALID_AVAILABILITY.has(row[s])) {
          errors.push(`control-availability: "${id}" has invalid ${s} status "${row[s]}"`);
        }
      }
      if (typeof row.note !== "string" || !row.note.trim()) {
        errors.push(`control-availability: "${id}" must include a non-empty note`);
      }
    }
    for (const id of Object.keys(matrix)) {
      if (!manifestIds.has(id)) {
        errors.push(`control-availability: stale ${kind.slice(0, -1)} "${id}" not present in kit.manifest.json`);
      }
    }
  }
  return errors.sort(cmp);
}

export function readMaskedConstExpression(raw, symbol, { exportedOnly = false } = {}) {
  const masked = scanCStyleSource(raw, { maskStrings: true, ext: "mjs" }).scrubbed;
  const prefix = exportedOnly ? "export\\s+" : "(?:export\\s+)?";
  const re = new RegExp(`^[ \\t]*${prefix}const\\s+${symbol}\\s*=\\s*([^\\n;]+)(?:;|$)`, "m");
  const m = re.exec(masked);
  return m ? m[1].trim() : null;
}

export const STYLE_ENFORCEMENT_REGISTRY = Object.freeze([
  { id: "bare-figma-id-helper", adr: "0097", file: "plugin/lib/draft-prose-lint.mjs", symbols: ["findBareFigmaNodeIds", "BARE_FIGMA_NODE_ID", "NAMED_FIGMA_NODE_ID"], reason: "Blocks bare Figma node IDs across Figma, Doc, PR, and tracker channels" },
  { id: "vi-reader-e-address", adr: "0097", file: "plugin/lib/draft-prose-lint.mjs", symbols: ["READER_E_ADDRESS_VI"], reason: "Blocks addressing PMs/designers as 'e' in Vietnamese chat comments" },
  { id: "figma-container-and-target-pin", adr: "0096", file: "plugin/lib/figma-comments.mjs", symbols: ["validatePinContainer", "resolvePinTarget", "buildClientMeta"], reason: "Prevents SECTION/hidden pins and blind 0.5w x 0.75h Figma placement" },
  { id: "task-lint-blocks", adr: "0097", file: "plugin/lib/task-lint.mjs", symbols: ["DRAFT_SLUG_RE", "BACKEND_CLOSING_RE", "IMPL_LEAK_RE", "PATHY", "findBareFigmaNodeIds"], reason: "Hard-blocks bare node IDs, draft slugs, backend closing lines, and authored impl leaks" },
  { id: "pr-reply-no-stacking", adr: "0097", file: "plugin/lib/github-write.mjs", symbols: ["stackedOwnReply"], reason: "Blocks consecutive stacked self-replies on a PR review thread" },
  { id: "pr-figma-copy-verify", adr: "0098", file: "plugin/lib/github-write.mjs", symbols: ["figmaRefsIn", "loadFigmaTexts"], reason: "Verifies quoted PR review UI copy against cited Figma node text" },
  { id: "figma-visible-text-loader", adr: "0098", file: "plugin/lib/figma-read.mjs", symbols: ["extractFigmaNodeRefs", "visibleTextLines", "readFigmaNodeTexts"], reason: "Extracts canonical Figma refs and visible TEXT nodes for PR copy verification" },
  { id: "gdoc-reply-target-guard", adr: "0097", file: "plugin/lib/gdoc-comments.mjs", symbols: ["replyTarget"], reason: "Refuses replies to resolved or missing Google Doc comment threads" },
  { id: "git-commit-attribution-and-dirty-push", adr: "0097", file: "plugin/gates/git-gate.mjs", symbols: ["commitAttributionRefusal", "dirtyTreePush"], reason: "Blocks commit AI/Co-Authored-By trailers and tracked dirty-tree pushes" },
  { id: "stale-checkout-session-notice", adr: "0098", file: "plugin/lib/session-hooks.mjs", symbols: ["staleCheckoutNotice"], reason: "Warns on SessionStart when cwd sits on a stale git checkout" },
]);

export function styleEnforcementRegistryErrors(repo, registry = STYLE_ENFORCEMENT_REGISTRY) {
  const errors = [];
  const seenIds = new Set();
  for (const entry of registry) {
    if (seenIds.has(entry.id)) errors.push(`style-enforcement: duplicate id "${entry.id}"`);
    seenIds.add(entry.id);
    if (typeof entry.reason !== "string" || !entry.reason.trim()) {
      errors.push(`style-enforcement: "${entry.id}" must declare a reason`);
    }
    const abs = join(repo, entry.file);
    if (!existsSync(abs)) {
      errors.push(`style-enforcement: "${entry.id}" references missing file "${entry.file}"`);
      continue;
    }
    if (!Array.isArray(entry.symbols) || !entry.symbols.length) {
      errors.push(`style-enforcement: "${entry.id}" must declare at least one symbol`);
      continue;
    }
    const masked = scanCStyleSource(readFileSync(abs, "utf8"), { maskStrings: true, ext: "mjs" }).scrubbed;
    for (const sym of entry.symbols) {
      if (typeof sym !== "string" || !sym.trim()) {
        errors.push(`style-enforcement: "${entry.id}" contains an empty symbol name`);
        continue;
      }
      const escaped = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const symRe = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`);
      if (!symRe.test(masked)) {
        errors.push(`style-enforcement: "${entry.id}" missing required symbol ${sym} in ${entry.file}`);
      }
    }
  }
  if (registry === STYLE_ENFORCEMENT_REGISTRY) {
    const trackersDir = join(repo, "plugin/trackers");
    if (existsSync(trackersDir)) {
      for (const entry of readdirSync(trackersDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const rel = `plugin/trackers/${entry.name}/cli.mjs`;
        const abs = join(repo, rel);
        if (!existsSync(abs)) continue;
        const masked = scanCStyleSource(readFileSync(abs, "utf8"), { maskStrings: true, ext: "mjs" }).scrubbed;
        if (!/(?<![A-Za-z0-9_$])findBareFigmaNodeIds\s*\(/.test(masked)) {
          errors.push(`style-enforcement: tracker pack "${entry.name}" missing findBareFigmaNodeIds(...) call in ${rel}`);
        }
      }
    }
  }
  return errors.sort(cmp);
}

const MUTATING_HTTP_METHOD_RE = /\bmethod\s*:\s*["'](?:POST|PUT|PATCH|DELETE)["']/gi;
const NETWORK_WRITE_MODULE_IMPORT_RE = /\bfrom\s+["'](?:\.\/|\.\.\/lib\/)(?:github-write|publish-batch|release|doc-comment-file|gdoc-comments|merged-sweep|undo)\.mjs["']|\bimport\s*\(\s*["'](?:\.\/|\.\.\/lib\/)(?:github-write|publish-batch|release|doc-comment-file|gdoc-comments|merged-sweep|undo)\.mjs["']\s*\)/g;
const MUTATING_GH_OR_GIT_CLI_RE = /\b(?:execFile|execFileSync|spawn|spawnSync|safeSpawnSync)\s*\(\s*["']gh["']\s*,\s*\[\s*["'](?:pr|issue)["']\s*,\s*["'](?:create|merge|edit|review|ready|comment|close)["']|\b(?:execFile|execFileSync|spawn|spawnSync|safeSpawnSync)\s*\(\s*["']git["']\s*,\s*\[[^\]]*["']push["']/g;

export const OFFLINE_HTTP_EXEMPTIONS_BASELINE = Object.freeze([
  Object.freeze({ ruleId: "loopback-mutating-http", sourcePath: "plugin/lib/dual-host-smoke.mjs", exactCount: 3 }),
]);

export function exactSourceRuleRatchetErrors(currentEntries, baselineEntries, label, { repo = null, skipShrinkForRule = null } = {}) {
  const errors = [];
  const normPath = (p) => String(p ?? "").replace(/\\/g, "/");
  const currentMap = new Map();
  for (const row of Array.isArray(currentEntries) ? currentEntries : []) {
    const sourcePath = normPath(row?.sourcePath);
    const ruleId = String(row?.ruleId ?? "");
    const count = Number(row?.exactCount ?? row?.count ?? 0);
    if (!sourcePath || !ruleId || !Number.isInteger(count) || count < 0) continue;
    const key = `${sourcePath}\0${ruleId}`;
    currentMap.set(key, (currentMap.get(key) ?? 0) + count);
  }

  const baselineMap = new Map();
  for (const row of Array.isArray(baselineEntries) ? baselineEntries : []) {
    const sourcePath = normPath(row?.sourcePath);
    const ruleId = String(row?.ruleId ?? "");
    const exactCount = Number(row?.exactCount ?? row?.count);
    if (!sourcePath || !ruleId || !Number.isInteger(exactCount) || exactCount <= 0) {
      errors.push(`${label}: invalid baseline entry (${sourcePath || "<missing-path>"} ${ruleId || "<missing-rule>"} ${String(row?.exactCount ?? row?.count)})`);
      continue;
    }
    const key = `${sourcePath}\0${ruleId}`;
    if (baselineMap.has(key)) {
      errors.push(`${label}: duplicate baseline entry for (${sourcePath}, ${ruleId})`);
      continue;
    }
    baselineMap.set(key, exactCount);
    if (repo && !existsSync(join(repo, sourcePath))) {
      errors.push(`${label}: baseline entry (${sourcePath}, ${ruleId}) points to missing file "${sourcePath}"`);
    }
  }

  const allKeys = [...new Set([...currentMap.keys(), ...baselineMap.keys()])].sort(cmp);
  for (const key of allKeys) {
    const [sourcePath, ruleId] = key.split("\0");
    const cur = currentMap.get(key) ?? 0;
    const base = baselineMap.get(key) ?? 0;
    if (cur > base) {
      errors.push(`${label}: ${sourcePath} ${ruleId} ${cur} time(s), baseline lists ${base} (grew; fix the violation or update baseline)`);
    } else if (cur < base) {
      if (typeof skipShrinkForRule === "function" && skipShrinkForRule(ruleId)) continue;
      errors.push(`${label}: ${sourcePath} ${ruleId} ${cur} time(s), baseline lists ${base} (shrank; lower or remove baseline entry to prevent stale headroom)`);
    }
  }
  return errors;
}

export function countCodeMatches(noComments, masked, re) {
  re.lastIndex = 0;
  let count = 0;
  for (const m of noComments.matchAll(re)) {
    if (/^[A-Za-z_]/.test(masked.slice(m.index))) count += 1;
  }
  return count;
}

export const OFFLINE_TRANSITIVE_ROOTS = Object.freeze([
  "plugin/gates/context-firewall-gate.mjs",
  "plugin/gates/host-write-gate.mjs",
  "plugin/gates/no-comments-gate.mjs",
  "plugin/lib/action-grant.mjs",
  "plugin/lib/codex-transcripts.mjs",
  "plugin/lib/comment-scan.mjs",
  "plugin/lib/deploy-inventory.mjs",
  "plugin/lib/evidence.mjs",
  "plugin/lib/hook-io.mjs",
  "plugin/lib/public-scan.mjs",
  "plugin/lib/review-precision.mjs",
  "plugin/lib/review-run-approval.mjs",
  "plugin/lib/secret-redact.mjs",
  "plugin/lib/source-tokens.mjs",
  "plugin/lib/test-exit-status.mjs",
  "plugin/lib/trust-state.mjs",
  "plugin/lib/unicode-safety.mjs",
  "plugin/lib/weakened-tests.mjs",
]);

export function offlineCapabilityInvariantErrors(repo, graph, cliCapabilities = {}, inventory = DATA_FLOWS_INVENTORY, offlineRoots = OFFLINE_TRANSITIVE_ROOTS, httpExemptions = OFFLINE_HTTP_EXEMPTIONS_BASELINE) {
  const errors = [];
  const outbound = new Set(inventory.filter((row) => row.scope !== "loopback-only").map((row) => row.path));
  for (const file of walkPluginMjs(repo)) {
    if (!file.rel.startsWith("plugin/deployers/") && !file.rel.startsWith("plugin/trackers/")) continue;
    if (classifyModuleEgress(readFileSync(file.abs, "utf8")).hasEgress) outbound.add(file.rel);
  }
  if (graph && Array.isArray(graph.moduleEdges)) {
    const adj = new Map();
    for (const edge of graph.moduleEdges) {
      if (edge.kind !== "imports" && edge.kind !== "dynamic-imports") continue;
      if (!adj.has(edge.from)) adj.set(edge.from, []);
      adj.get(edge.from).push(edge.to);
    }
    for (const root of offlineRoots) {
      if (!existsSync(join(repo, root))) {
        errors.push(`offline-invariant: listed offline root "${root}" does not exist`);
        continue;
      }
      const seen = new Set([root]);
      const queue = [[root]];
      for (let i = 0; i < queue.length; i += 1) {
        const path = queue[i];
        const cur = path[path.length - 1];
        if (outbound.has(cur)) {
          errors.push(`offline-invariant: "${root}" transitively reaches outbound module "${cur}" via ${path.join(" -> ")}`);
          continue;
        }
        for (const next of adj.get(cur) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            queue.push([...path, next]);
          }
        }
      }
    }
  }
  const exemptSet = new Set((httpExemptions ?? []).filter((e) => e?.ruleId === "loopback-mutating-http").map((e) => e.sourcePath));
  const actualExemptHits = [];
  for (const [script, cap] of Object.entries(cliCapabilities).sort(([a], [b]) => cmp(a, b))) {
    if (cap?.effects?.networkWrite !== false) continue;
    for (const rel of [`plugin/lib/${script}`, `plugin/scripts/${script}`]) {
      const abs = join(repo, rel);
      if (!existsSync(abs)) continue;
      const raw = readFileSync(abs, "utf8");
      const noComments = scanCStyleSource(raw, { maskStrings: false, ext: "mjs" }).scrubbed;
      const masked = scanCStyleSource(raw, { maskStrings: true, ext: "mjs" }).scrubbed;
      const mutatingHttpCount = countCodeMatches(noComments, masked, MUTATING_HTTP_METHOD_RE);
      if (exemptSet.has(rel)) {
        if (mutatingHttpCount > 0) {
          actualExemptHits.push({ ruleId: "loopback-mutating-http", sourcePath: rel, exactCount: mutatingHttpCount });
        }
      } else if (mutatingHttpCount > 0) {
        errors.push(`offline-invariant: "${rel}" declares networkWrite:false but sends mutating HTTP method (POST/PUT/PATCH/DELETE)`);
      }
      if (hasCodeMatch(noComments, masked, NETWORK_WRITE_MODULE_IMPORT_RE)) {
        errors.push(`offline-invariant: "${rel}" declares networkWrite:false but imports a network-writing module`);
      }
      if (hasCodeMatch(noComments, masked, MUTATING_GH_OR_GIT_CLI_RE)) {
        errors.push(`offline-invariant: "${rel}" declares networkWrite:false but invokes a mutating gh/git push CLI command`);
      }
    }
  }
  if (Object.keys(cliCapabilities).length > 0 && Array.isArray(httpExemptions) && httpExemptions.length > 0) {
    errors.push(...exactSourceRuleRatchetErrors(actualExemptHits, httpExemptions, "offline-http-exemption", { repo }));
  }
  return errors.sort(cmp);
}

export function fixedCeilingRegistryErrors(repo, manifest, registry = FIXED_CEILINGS_REGISTRY) {
  const errors = [];
  const seenIds = new Set();
  for (const entry of registry) {
    if (seenIds.has(entry.id)) errors.push(`fixed-ceilings: duplicate id "${entry.id}"`);
    seenIds.add(entry.id);
    if (!VALID_TAXONOMIES.has(entry.taxonomy)) {
      errors.push(`fixed-ceilings: "${entry.id}" has unknown taxonomy "${entry.taxonomy}"`);
    }
    if (typeof entry.reason !== "string" || !entry.reason.trim()) {
      errors.push(`fixed-ceilings: "${entry.id}" must declare a reason`);
    }
    const abs = join(repo, entry.file);
    if (!existsSync(abs)) {
      errors.push(`fixed-ceilings: "${entry.id}" references missing file "${entry.file}"`);
      continue;
    }
    const found = readMaskedConstExpression(readFileSync(abs, "utf8"), entry.symbol);
    if (found === null) {
      errors.push(`fixed-ceilings: "${entry.id}" missing constant ${entry.symbol} in ${entry.file}`);
    } else if (found !== entry.expected) {
      errors.push(`fixed-ceilings: "${entry.id}" drifted in ${entry.file}: found "${found}", expected "${entry.expected}"`);
    }
  }
  for (const skill of manifest?.skills ?? []) {
    if (!Number.isInteger(skill.capChars) || skill.capChars <= 0 || skill.capChars > 9000) {
      errors.push(`fixed-ceilings: skill "${skill.id}" capChars (${skill.capChars}) exceeds 9000 ceiling`);
    }
  }
  return errors.sort(cmp);
}

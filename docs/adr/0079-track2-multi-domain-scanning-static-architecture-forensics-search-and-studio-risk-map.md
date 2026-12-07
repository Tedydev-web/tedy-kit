# 0079: Track 2 — Multi-domain static security scanning, `0 ms` architectural boundary and ReDoS governance, counterfactual cache/transcript forensics, tiered incomplete-aware search, and Studio PR Risk Map

Status: accepted 2026-12-07 (user decision: approve 5-line Track 2 plan from the 100%-manifest 29-project distillation covering universal web2/TMA/Web3/workflow/config-protection static scanning, `0 ms` architectural boundary/concentration/cross-host/numeric-symmetry/static-ReDoS/doc-freshness governance, counterfactual cache cost & 7-dimension transcript forensics, 7d/30d skill stocktake & stale-lock loop status, discrete tiered KB search & `INCOMPLETE` read-error signaling, multilingual token estimation, `ETag`/`304` + IDNA2008 sweep hardening, adversarial Studio word-diff fixes, and static PR Risk Map HTML). Extends [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md), [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md), and [ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md). Extended by [ADR 0080](0080-track3-on-demand-craft-references-and-role-depth-across-nine-roles.md) (Track 3 on-demand craft references and role depth across all nine skills).

## Context

Following the `v0.51.0` Track 1 release ([ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md)), four high-value structural capabilities distilled from the 29-project Wave 1 + Wave 2 audit remained open:

1. **Stack-wide static security scanning (`domain-check.mjs` + `domain-hazards.yml`):** `domain-check.mjs` focused narrowly on high-risk money arithmetic, RNG, swallowed catches, and destructive DDL, leaving common production hazards in Next.js, NestJS, Prisma/Mongoose, Telegram Mini Apps, Web3/EVM, GitHub Actions, and linter/tsconfig files unchecked during diff pre-passes.
2. **Zero-millisecond architectural and drift governance (`kit-graph.mjs`, `kit-governance-checks.mjs`, `kit-checks.mjs`):** `kit-ctl check` enforced acyclic ESM imports and manifest parity, but did not yet enforce pack import boundaries (`plugin/trackers/*`, `plugin/deployers/*`, leaf modules, runtime-to-test isolation), per-file shrink-only baselines, canonical skill cross-host variable/tool compatibility, numeric constant symmetry between code and `docs/specs/*.md`, static ReDoS pattern auditing on critical redaction regexes, or shallow-clone-safe doc freshness checks.
3. **Counterfactual cache/transcript forensics, stocktake, incomplete-aware search, and HTTP sweep hygiene (`kit-digest.mjs`, `kit-telemetry.mjs`, `kb-search.mjs`, `session-search.mjs`, `prior-art-sweep.mjs`):** `kit-digest.mjs` tracked drop counts without counterfactual cache savings, `(uncached+cacheWrite)/output` ratio, `coldExtraTokens`, upstream proxy `response-ID` family shifts, or a 7-dimension transcript health view; `kit-telemetry.mjs` lacked 7d/30d skill stocktake and stale-lock monitoring; `kb-search.mjs` and `session-search.mjs` lacked discrete exact-ID tiering, Vietnamese-calibrated token estimation, and explicit `INCOMPLETE` reporting when files cannot be read; and `prior-art-sweep.mjs` lacked IDNA2008 punycode/invisible-char blocking and `ETag`/`304` HTTP caching.
4. **Studio adversarial word-diff edge cases and PR Risk Map (`studio.mjs`, `studio-render.mjs`):** `tokenizeAtomicSpans` broke on multi-backtick spans containing single ticks, links with nested parentheses, NFD-vs-NFC Vietnamese combining marks, and modified Markdown tables; reviewers also lacked a zero-CDN static HTML PR Risk Map view pairing `domain-check` findings with diff blast-radius callers.

## Decision

1. **Multi-domain static security rules (`plugin/lib/domain-check.mjs`, `plugin/lib/domain-check-rules.mjs`, `plugin/shared/ast-rules/domain-hazards.yml`):**
   - Add 13 deterministic comment-aware diff rules covering Next.js `x-middleware-subrequest` (CVE-2025-29927, excluding defensive header-strip calls), unverified `jwt.decode` / `alg:none`, Telegram Mini App wildcard `postMessage('*')` & auth-boundary `initDataUnsafe`, raw SQL/NoSQL (`$queryRawUnsafe`, `$executeRawUnsafe`, `$where`, interpolated template queries), cloud IMDS metadata SSRF (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) & unvalidated standalone `req.*` fetch, wildcard CORS + `credentials: true` (hunk + local head-file window), untrusted `X-Forwarded-For` on rate-limit/allowlist paths, Node `sha3-256` vs Keccak-256 confusion, single- and multi-line IDOR missing `userId`/`tenantId` scope, `optional-fact-default-guard` (`?? 0/0n/false/[]` on critical high-risk paths), GitHub Actions `pull_request_target` untrusted expressions & unpinned third-party actions, and linter/tsconfig/`.npmrc` security weakening.
   - Mirror structural TypeScript patterns (`raw-sql-or-nosql-injection`, `jwt-unverified-auth`, `keccak-sha3-confusion`, `tma-postmessage-or-initdata-unsafe`) in `plugin/shared/ast-rules/domain-hazards.yml` with context/severity guards in `scanFilesWithAstGrep`.
2. **Static `0 ms` architecture and drift checks (`plugin/lib/kit-graph.mjs`, `plugin/lib/kit-governance-checks.mjs`, `plugin/lib/kit-checks.mjs`):**
   - Add `moduleBoundaryErrors` (port-only imports for `plugin/trackers/*` and per-pack `plugin/deployers/*`, `0` local imports on leaf modules, no runtime imports from `plugin/tests/*`) and `moduleConcentrationMetrics` (Shared-Kernel exempted fan-in/fan-out) in `plugin/lib/kit-graph.mjs`.
   - Add `compareFileBaselines` (wired to per-file shrink-only `moduleConcentrationMetrics` hotspot baselines), `crossHostSkillCompatErrors` (skills, references, and agents), `specNumericSymmetryErrors`, and stack-parsed `staticRedosPatternErrors` (covering `api-request.mjs`, `public-scan.mjs`, `domain-check.mjs`, `domain-check-rules.mjs`, and `prior-art-sweep.mjs`) wired into `runGovernanceChecks` in `plugin/lib/kit-governance-checks.mjs`, keeping `plugin/lib/kit-ctl.mjs` unchanged at `773 < 780` lines.
   - Add `SAFE_GIT_FLAGS` + `scrubGitEnv`-hardened shallow-clone-safe `assessDocFreshness` (`current | stale | cant-tell`, including same-second ancestry checks) to `plugin/lib/kit-checks.mjs`, enforced in `plugin/tests/kit-checks.test.mjs`.
3. **Caching/transcript forensics, stocktake, tiered incomplete-aware search, and sweep hardening (`plugin/lib/kit-digest.mjs`, `plugin/lib/kit-telemetry.mjs`, `plugin/lib/kit-audit.mjs`, `plugin/lib/kb-search.mjs`, `plugin/lib/session-search.mjs`, `plugin/lib/prior-art-sweep.mjs`):**
   - Add `compareCacheCost` (distinguishing 5m `1.25x` vs 1h `2.0x` cache writes and exact marginal `coldExtraSpendUnits`), `transcriptForensics` (7 dimensions rendered in `kit-digest.mjs` reports), `uncachedToOutputRatio`, `coldExtraTokens`, and provider-prefix `proxyFamilyShifts` to `plugin/lib/kit-digest.mjs`, and `skillStocktake` (7d/30d tri-state across `role`/`skill`/`file`/`path`/`command` + `<state>/locks/` live-PID-aware `loopStatus`) to `plugin/lib/kit-telemetry.mjs`, wired into `plugin/lib/kit-audit.mjs`.
   - Add `estimateTokensMultilingual` (attached to `kb get` and `session around` outputs), exported 4-tier `classifyKbTier` in `plugin/lib/kb-search.mjs`, and explicit `status: "COMPLETE" | "INCOMPLETE"` + `readErrors` (with CLI text warnings and safe fingerprint handling) across `plugin/lib/kb-search.mjs` and `plugin/lib/session-search.mjs`.
   - Add IDNA2008 punycode (`xn--`) and `unicode-safety.mjs`-backed invisible/bidi/soft-hyphen URL guards plus hop-0 conditional `ETag`/`If-None-Match`/`If-Modified-Since` `304` HTTP caching (defaulted in `executeSweep`) to `plugin/lib/prior-art-sweep.mjs`.
4. **Adversarial word-diff and static PR Risk Map (`plugin/lib/studio-render.mjs`, `plugin/lib/studio.mjs`, `plugin/gates/profile-guard-gate.mjs`):**
   - Harden `tokenizeAtomicSpans` with Unicode NFC normalization, collision-free sentinels, CommonMark exact-length multi-backtick scanning, and nested-bracket/nested-parenthesis link/badge protection; add row-LCS `computeTableRowDiffHtml` for modified Markdown tables.
   - Add `renderPrRiskMapHtml` (full-payload secret check, prototype-safe file heatmap, `buildDiffContextPack` `neighbors` Blast-Radius Callers table, and Uncertainties list) and `studio.mjs risk-map` (strict CLI parsing, guarded by `profile-guard-gate.mjs`, registered in `EXTRA_CLI_VERBS` without expanding `47` top-level CLIs).
   - **Kill criterion:** Demote or remove any new `domain-check.mjs` rule whose false-positive rate exceeds `25%` across 20 real PR reviews, and fold `studio.mjs risk-map` back into `domain-check.mjs --json` if unused across 60 days.

## Consequences

- Keeps `package.json` at **0 npm runtime dependencies**, `kit.manifest.json` at **47 top-level CLIs**, `MAX_KNOWN_SCC_CYCLES` at **0**, `plugin/lib/kit-ctl.mjs` at `773 < 780` lines, and `plugin/gates/profile-guard-gate.mjs` at `591 < 700` lines.
- All new governance checks run statically inside `kit-ctl check` / `npm test` with **0 ms** added to `PreToolUse` / `PostToolUse` hook hot paths.

## Prior art

- tt-a1i/archify (Apache-2.0, studied 2026-12-06, via github)
  - card: tt-a1i-archify
  - https://github.com/tt-a1i/archify/blob/98162e502eb4926752fe4f761206ade6ef80bbd5/archify/modules/code-analysis/evaluate/rules/coupling/scc.mjs#L3 "export function cyclicComponents(nodes, edges, includeSelf = false) {"
  - Lesson: static ESM graph analysis can enforce module boundaries and fan-in/fan-out concentration checks alongside SCC detection with zero runtime dependencies.
  - Taken: `moduleBoundaryErrors` and Shared-Kernel-exempted `moduleConcentrationMetrics` in `plugin/lib/kit-graph.mjs`.
- morluto/rea (MIT, studied 2026-12-06, via github)
  - card: morluto-rea
  - https://github.com/morluto/rea/blob/fc5fd502b87675874d65f7742fc7483131c9589b/scripts/verify/counted-baseline.mjs#L8-L9 "export const compareCountedBaseline = (counts, baseline, shrink) => {"
  - Lesson: per-file shrink-only ratchets and static code-to-spec contract checks stop architectural and documentation drift without global counter collisions.
  - Taken: `compareFileBaselines`, `specNumericSymmetryErrors`, `crossHostSkillCompatErrors`, and `staticRedosPatternErrors` in `plugin/lib/kit-governance-checks.mjs`.
- backnotprop/plannotator (MIT OR Apache-2.0, studied 2026-12-06, via github)
  - card: backnotprop-plannotator
  - https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."
  - Lesson: sentinel-protected word diffing must treat multi-backtick spans, nested-parenthesis links, and Unicode normalization atomically so inline diff HTML stays readable and portable.
  - Taken: NFC-normalized balanced-backtick/nested-link `tokenizeAtomicSpans`, `computeTableRowDiffHtml`, and zero-CDN `renderPrRiskMapHtml` in `plugin/lib/studio-render.mjs`.
- r/SpecDrivenDevelopment spec-to-code ast-grep discussion (community post, studied 2026-12-07, via reddit)
  - https://www.reddit.com/r/SpecDrivenDevelopment/comments/1updsst/anchoring_specs_to_code_with_astgrep_colescodes/ "each section maps to a structural query, agents use it to navigate, and a CI gate catches drift"
  - Lesson: pairing deterministic static/AST rules with CI drift gates catches regressions mechanically instead of relying on LLM reviewers to re-discover known bug classes.
  - Taken: 13 stack-specific static rules in `plugin/lib/domain-check.mjs` + `plugin/lib/domain-check-rules.mjs`, 4 mirrored rules in `plugin/shared/ast-rules/domain-hazards.yml`, and `specNumericSymmetryErrors` in `plugin/lib/kit-governance-checks.mjs`.
sweep-receipt: sha256:79d68bb06311e5d6b75c5b61da8aaa3685dc31c1a0f588dc7c06dd7c0cc28d80 (github, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv:error, openalex, lobsters, 28 hits)

position: enforcement-gates conforms

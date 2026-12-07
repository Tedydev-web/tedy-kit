# 0082: Track 5 — Dual-host hook spill wiring, login shell RC guard, default-session grant closure, `DATA_FLOWS` / `CONTROL_AVAILABILITY` / `FIXED_CEILINGS` CI ratchets, PID-reuse safety, eager import-cycle witness, and twin-aware line-range pinning

Status: accepted 2026-12-07 (user decision: ship Track 5 covering the first three high-leverage remaining `L2–L4` distillation clusters across context/cache protection, security boundaries, static egress/availability/ceiling governance, and structural graph/pinning precision while preserving `47` top-level CLIs, `0` npm runtime dependencies, and `0` SCC cycles). Extends [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md), [ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md), [ADR 0079](0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md), and [ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md).

## Context

Auditing the remaining `L2–L4` high-leverage items after `v0.54.0` ([ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md)) surfaced four concrete runtime and governance gaps:

1. **Unwired hook spill guard on lifecycle hooks, unprotected login shell startup files, and wildcard `default`-session grant asymmetry.** `spillHookOutput` in `plugin/lib/hook-io.mjs` only bounded `PreToolUse` `addContext`, leaving `SessionStart`/`Stop`/`role-reminder` (`plugin/lib/session-hooks.mjs`), `PostToolUse` `push-report` (`plugin/lib/push-report.mjs`), and Antigravity `injectSteps`/`overwriteResult` (`plugin/lib/antigravity-hook.mjs`) uncapped and unpruned. `plugin/gates/profile-guard-gate.mjs` guarded Claude/Antigravity settings and grants but allowed silent edits, directory copies, `sed w`, dangling symlinks, `$HOME` `cd` writes, or inline/script mutations targeting login shell startup files (`~/.bashrc`, `~/.zshrc`, `~/.profile`, `~/.config/fish/config.fish`). `plugin/lib/action-grant.mjs` still permitted `default`-session wildcard matching across named sessions on mint, consume, and batch revocation.
2. **Missing static egress, dual-host availability, and fixed-ceiling ratchets (`0 ms` runtime).** Adding an outbound `fetch`/`http`/`WebSocket`/`gh`/`rclone`/`aws` call inside a gate or undocumented module, misclassifying egress scope, adding a manifest gate without recording its 4-surface host status (`claudeCli`, `agyCli`, `agyIde`, `t3Acp`), or drifting a critical ceiling constant could pass unnoticed.
3. **Fragmented cycle/drift reporting and fragile snippet pinning.** Track 1 ([ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md)) shipped Tarjan SCC detection and `shortestDirectedCycle` inside `plugin/lib/kit-graph.mjs`, but `kit-graph.mjs` still lacked a unified witness module exposing `partitionSccEdges`, `indexPathEdges`, deferred-edge-traversing cycle witnesses (`analyzeImportCycles`), partial-initialization candidates (`findPartialInitCandidates`), and 2-snapshot architectural drift diffs (`compareArchitectureDrift`). `plugin/lib/source-pins.mjs` lacked twin-aware occurrence-counted multi-line range digests (`exact | shifted | ambiguous-twin | missing | invalid-pin`).
4. **No PID-reuse-safe process stop primitive.** Stopping background processes by raw PID alone risks signaling an unrelated process if Linux recycles the PID between start and stop.

## Decision

1. **Dual-host hook spill, host surface detection, shell RC protection, default-session closure, and PID-reuse safety:**
   - Extend `plugin/lib/hook-io.mjs` with `pruneStaleHookSpills` (7-day TTL cleanup with `ENOENT`-only ignore inside `spillHookOutput`), shared `isT3Host`, and `detectRuntimeHost` (`t3-code | antigravity-ide | antigravity-cli | antigravity | claude-desktop | claude-vscode | claude-cli` + `nestedChild`, checking explicit runtime entrypoints before path overrides); wire `spillHookOutput` across `plugin/lib/session-hooks.mjs`, `plugin/lib/push-report.mjs`, and `plugin/lib/antigravity-hook.mjs` (`SessionStart`, `PreInvocation`, `overwriteResult`), and include `plugin/lib/hook-io.mjs` in `gateEmptyCatchErrors`.
   - Extend `plugin/gates/profile-guard-gate.mjs` with `SHELL_RC_REASON` guarding writes/edits/redirects/directory copies/`sed w`/home-anchored code and shell-script mutations targeting login shell startup files (`~/.bashrc`, `~/.bash_profile`, `~/.bash_login`, `~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.zlogin`, `~/.profile`, `~/.config/fish/config.fish`) while keeping read-only inspections and repo-local dotfile fixtures open; expand `$HOME`/`${HOME}` in `plugin/lib/shell-segments.mjs` and dangling symlinks in `plugin/lib/cli-registry.mjs` (`realDeep`).
   - Tighten `plugin/lib/action-grant.mjs` (`consumeActionGrant`, `revokeSessionGrants`, and `recordActionGrants`) to strict session isolation so `"default"` never mints, consumes, or is cross-revoked against a named session (while unpinned `staged.session === "default"` still mints cleanly to the approving named session).
   - Add `plugin/lib/process-safety.mjs` (`parseProcStatStartTicks`, `readProcessStartTicks`, `isSameProcess`, `safeStopPid`) enforcing 32-bit signed `MAX_SAFE_PID`, rejecting no-op `signal: 0`, failing closed on non-Linux platforms when `expectedStartTicks` is supplied, and verifying Linux `/proc/<pid>/stat` start ticks before signaling.
2. **`DATA_FLOWS`, `CONTROL_AVAILABILITY`, and `FIXED_CEILINGS` CI ratchets (`plugin/lib/kit-invariants-registry.mjs` + `plugin/lib/kit-governance-checks.mjs`):**
   - Enforce bidirectional `dataFlowEgressErrors` using `scanCStyleSource` comment/string masking and mechanical `scope` validation (`loopback-only | outbound-http | outbound-cli | outbound-http+cli`), blocking any network egress inside `plugin/gates/*.mjs` and failing on undocumented, misclassified, or stale entries in `DATA_FLOWS_INVENTORY`; enforce `controlAvailabilityErrors` (1-to-1 coverage of all 12 gates and 5 hooks across 4 surfaces); unify `SPEC_NUMERIC_CONTRACTS` into `FIXED_CEILINGS_REGISTRY` as a single masked, ASI-safe source of truth inside `kit-ctl check`.
3. **Consolidated import-cycle witness, partial-init candidates, 2-snapshot drift, and twin-aware line ranges (`plugin/lib/cycle-witness.mjs` + `plugin/lib/kit-graph.mjs`, `plugin/lib/line-ranges.mjs` + `plugin/lib/source-pins.mjs`):**
   - Consolidate `shortestDirectedCycle` from `plugin/lib/kit-graph.mjs` into `plugin/lib/cycle-witness.mjs` alongside `partitionSccEdges`, `indexPathEdges`, `analyzeImportCycles` (with deferred-edge-traversing witnesses), `findPartialInitCandidates`, and `compareArchitectureDrift` (re-exporting all six from `plugin/lib/kit-graph.mjs`), and ship `splitLines`, `rangeDigest`, `findLineRanges`, `createLineRangePin`, and `verifyLineRangePin` (validating digest/snippet integrity, blank-line pins, and twin-deletion ambiguity) re-exported from `plugin/lib/source-pins.mjs`.

## Prior art

- bmad-code-org/BMAD-METHOD (MIT, studied 2026-12-04, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/AGENTS.md#L31 "Automated tests assert outcomes produced by deterministic code."
  - Lesson: enforce invariants (`DATA_FLOWS`, `CONTROL_AVAILABILITY`, `FIXED_CEILINGS`, and cycle witnesses) mechanically in deterministic CI checks rather than hoping prose rules stay synchronized.
  - Taken: `plugin/lib/kit-invariants-registry.mjs` wired into `plugin/lib/kit-governance-checks.mjs` (`kit-ctl check`).
- garrytan/gstack (MIT, studied 2026-12-06, via github)
  - card: gstack
  - https://github.com/garrytan/gstack/blob/c197a139b7eba04aa3a7a937bfcd1019bff224fb/review/gate-integrity.md#L13 "does this relaxation silence the failure it was added"
  - Lesson: keep safety boundaries fail-closed on session isolation, shell startup persistence, and network egress inside security gates.
  - Taken: `SHELL_RC_REASON` in `plugin/gates/profile-guard-gate.mjs`, default-session grant closure in `plugin/lib/action-grant.mjs`, and zero-egress enforcement for `plugin/gates/*` in `plugin/lib/kit-invariants-registry.mjs`.
- r/openclaw threat model discussion on agent credential leaks (community post, studied 2026-12-07, via reddit)
  - https://www.reddit.com/r/openclaw/comments/1s11gcs/threat_model_the_4_ways_your_agents_credentials/ "Threat model: the 4 ways your agent's credentials leak (and how to close them)"
  - Lesson: combine runtime file/shell-startup guards with static egress inventories and bounded hook context spilling so secrets and persistence hooks cannot silently enter future sessions.
  - Taken: `SHELL_RC_REASON`, `DATA_FLOWS_INVENTORY`, and dual-host `spillHookOutput` wiring across `plugin/lib/session-hooks.mjs` and `plugin/lib/antigravity-hook.mjs`.
sweep-receipt: sha256:053465d200027abf5f15cc08a0794d870ca276344f883b4f10c8ab46b10a1df1 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 70 hits)

position: none (adds mechanical CI ratchets, login-shell persistence guard, dual-host hook spill parity, PID-reuse safety, and graph/line-range libraries; no standing private position page is contradicted)

## Considered and rejected

- **Adding a runtime history-mutating tool-result compressor inside hooks (`hermes-agent/context_compressor_prune.py`):** Rejected for hook-level implementation because neither Claude Code nor Antigravity hooks can rewrite prior model message history already accepted by the host; bounding outgoing hook context via `spillHookOutput` and blocking oversized reads in `context-firewall-gate.mjs` is the strongest control available at the plugin boundary.
- **Blocking read-only inspection of `~/.bashrc`/`~/.zshrc`:** Rejected; developers legitimately inspect PATH/env setup during troubleshooting. Holding only mutations (`Edit`/`Write`, redirects, copies, inline write code) preserves ergonomics while closing silent persistence backdoors.

## Consequences and kill criterion

- All three governance ratchets (`DATA_FLOWS`, `CONTROL_AVAILABILITY`, `FIXED_CEILINGS`) run at `0 ms` runtime inside `kit-ctl check` and `npm test`, preserving `47` top-level CLIs, `0` npm runtime dependencies, and `0` SCC cycles.
- **Kill / revisit criterion:** If `plugin/lib/process-safety.mjs`, `plugin/lib/cycle-witness.mjs`, or `plugin/lib/line-ranges.mjs` acquires zero callers outside its own unit test across two releases (`v0.56.0`–`v0.57.0`), wire it into its target runtime command (`dual-host-smoke`, `kit-ctl`, `source-pins`) or remove the unused export.

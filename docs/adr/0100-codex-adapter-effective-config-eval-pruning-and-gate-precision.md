# 0100: OpenAI Codex `0.178+` host adapter, effective-config visibility & voice config, ADR 0081 eval pruning, and JS `.replace()` gate precision

Status: accepted 2026-12-17 (user-approved multi-host, configuration, evaluation, and gate-precision upgrade on `v0.76.5`). Extends [ADR 0068](0068-semantic-antigravity-compilation-compaction-role-recovery-dual-host-metrics-and-live-contract-smoke.md), [ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md), and [ADR 0083](0083-track6-pr-safety-prd-sharding-wcag-hitl-wizard-and-eval-hardening.md). Extended by [ADR 0101](0101-red-test-freeze-offline-gate-invariants-and-archive-smoke.md) (fixes Codex Markdown rewriting for `deployers/` and `trackers/` and adds Codex clean-room distribution acceptance + `.git`-free archive smoke), [ADR 0102](0102-code-proof-wave1-sync-precheck-helper-freeze-real-mutation-and-defang.md) (fixes non-JSON `tedy sync` Codex summary and adds two-phase multi-host sync precheck + exact `n === 1` `AGENTS.md` marker validation), [ADR 0105](0105-cycle2-context-session-hygiene-ergonomics-and-eval-hardening.md) (trims routine Codex `PreCompact` notices and adds trap-first, judge key-order, and silence-pair eval helpers), [ADR 0107](0107-codex-lifecycle-hooks-compaction-recovery-and-session-search-parity.md) (adds Codex `PostToolUse` push-report/grant-revocation, `PreCompact` -> `SessionStart:compact` recovery, `Stop` decision nudge, and `session-search.mjs` Codex transcript indexing), and [ADR 0110](0110-agent-core-diet-review-convergence-cap-reviewer-live-paths-and-three-host-advisor.md) (aligns `plugin/skills/advisor/SKILL.md` wording to three-host Claude Code, Antigravity, and Codex parity). Amended by [ADR 0128](0128-codex-gets-the-skills-and-the-rules-and-no-gate-and-doctor-says-what-runs.md) (Codex keeps the skills, the rules and the `AGENTS.md` block; its hooks never ran and are gone).

## Context

1. **Zero OpenAI Codex support despite active local usage and stable Codex hooks (`codex-cli 0.178.0`).** The user actively works across `Claude -> AGY -> Codex -> Other` (with Codex `0.178.0` and `gpt-6.3-astra` enabled locally and in T3 Code), and Codex `0.178.0` ships stable `hooks.json` (`SessionStart`, `PreToolUse`, `PreCompact`), `.codex-plugin/plugin.json`, `~/.codex/skills/`, and `~/.codex/AGENTS.md` — yet `tedy-kit` had zero Codex compilation, hook dispatch, sync hashing, or `doctor` checks.
2. **Configuration & personalization contradictions discovered by full-surface audit.**
   - `plugin/lib/profile.mjs:74` still checked stale `MIN_CLAUDE_VERSION = [2, 1, 301]` while `kit.manifest.json:8` required `2.1.323`.
   - `plugin/shared/agent-core.md:17-19` hardcoded Vietnamese in the bundled default core even when `config.json` had `language.chat: "en"`, while Claude `SessionStart` (`plugin/lib/session-hooks.mjs:534-556`) omitted `languageReminder`.
   - `plugin/lib/draft-lint.mjs:101` fell back to `chatLanguage()` when a map channel language was unset, while `project-map.mjs explain` (`:306`) reported `en`.
   - Addressing (`anh`/`em`) had zero profile config schema and was hardcoded in `plugin/lib/labels.mjs:148`.
   - `profile.mjs doctor` listed any `<profile>/<rel>` matching `plugin/shared/<rel>` as an active override even when no skill loads it via `profile.mjs path`, and `<profile>/runtime-pools.json` had no schema validation in `doctor`.
   - No single read-only command showed the merged effective global + project + override + multi-host configuration.
3. **Broad evaluation suite postmortem (`$132.79` across 159 saved `dev-eval` runs + 15 `devops` reports) and overdue ADR 0081 kill criterion.**
   - Saved Nov-2026 `dev-eval` ledgers showed `no-plugin` Opus already saturated at `30/30 (100%)` outcome (`$0.45/run`), `kit-skill` cost `3.35x` (`$1.54/run`) with lower outcome (`28/30`), and none of those broad suites predicted real Dec-2026 production failures.
   - `16` zero-caller exports in `plugin/lib/eval-rubric-harness.mjs` (1,204 lines -> 406 lines, 798 lines removed — 12 from ADR 0081 and 4 from ADR 0083) violated ADR 0081's `v0.55.0`–`v0.56.0` kill criterion by 20 releases, `plugin/lib/verified-eval.mjs:804-824` allowed non-zero `agy` exits to return `grade.pass: true`, and `plugin/skills/dev/evals/harness/response-eval.mjs:97-105` leaked host `HOME`/`CLAUDE_CONFIG_DIR`.
4. **Live `gate-log.jsonl` false positive on read-only Node.js scripts.** `plugin/lib/profile-guard-code.mjs:199` applied Python's `hasSingleArgReplace` (`Path.replace`) to JavaScript runtimes, causing read-only `node /tmp/...` forensic scripts containing `.replace(...)` and mentioning `infra.json` to be rejected with `UNDIFFABLE_TIER_REASON` / `deny-shape`.

## Decision

1. **First-class OpenAI Codex `0.178+` host adapter (`plugin/lib/codex-build.mjs`, `codex-hook.mjs`, `plugin/lib/host-sync.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/lib/profile.mjs`, `plugin/lib/release.mjs`, `kit.manifest.json`).**
   - Add `buildCodexPlugin` and `syncCodex` in `plugin/lib/codex-build.mjs` compiling `.codex-plugin/plugin.json`, `skills/tedy-<role>/` (rewriting `AskUserQuestion` -> `request_user_input`), managed `<!-- tedy-kit:begin -->` blocks in `~/.codex/AGENTS.md`, skill symlinks in `~/.codex/skills/tedy-*`, and atomic non-destructive user-hook merging in `~/.codex/hooks.json` (single registration point to avoid duplicate firing with plugin-bundled hooks).
   - Add `codex-hook.mjs` invoked via `tedy codex-hook <Event>` (preserving `47` top-level CLIs): uses bounded stdin reading (`MAX_HOOK_STDIN_BYTES`) and fail-closed `PreToolUse` semantics, normalizes `exec_command`/`shell`/`shell_command`/`Bash` (including argv arrays and `workdir`), multi-file `apply_patch` (`tool_input.command`/`patch`/`input`), and `spawn_agent`, delegates in-process to `dispatchPreToolUse` in `plugin/lib/gate-dispatch.mjs`, wires `PostToolUse` (`request_user_input`) to `recordActionGrants` for in-session `[AP-<8hex>]` approval, protects `~/.codex/` in `profile-guard-gate.mjs`, and strictly omits unsupported `permissionDecision: "ask"`, `continue`, `stopReason`, and `suppressOutput` on `PreToolUse` per Codex `0.178.0` wire contract.
   - Extend `host-sync.mjs`, `tedy init`/`sync`/`uninstall`, `profile.mjs doctor`, `release.mjs`, `dual-host-smoke.mjs check`, `profile-guard-gate.mjs`, and `kit.manifest.json` (`hosts.codex`, `hooks.codex-hook`) to auto-discover both `~/.codex` (`CODEX_HOME`) and T3 Code `providerInstances.*.config.homePath` (`driver === "codex"` in `<T3CODE_HOME>/userdata/settings.json`), compiling, hashing, guarding, verifying, and cleanly removing Codex targets across every active Codex home while skipping absent directories silently.
2. **Effective-config visibility and personalization fixes (`plugin/lib/config-explain.mjs`, `plugin/lib/profile-config.mjs`, `plugin/lib/profile-settings.mjs`, `plugin/lib/labels.mjs`, `plugin/lib/session-hooks.mjs`, `plugin/lib/draft-lint.mjs`, `plugin/lib/project-map.mjs`, `plugin/lib/runtime-broker.mjs`, `plugin/lib/profile.mjs`, `plugin/shared/agent-core.md`, `plugin/lib/cli-registry.mjs`, `plugin/lib/kit-governance-checks.mjs`).**
   - Add `tedy config explain [cwd] [--json]` showing merged global settings, active project map + resolved channel language precedence, wired vs unwired (ghost) overrides, `runtime-pools.json` validation (`validatePoolsConfig`), and Claude/Antigravity/Codex host sync status.
   - Add optional `voice: { userAddress, agentSelf }` to `config.json` and `profile.mjs set`, wired into `labels.mjs` (`batch.summary`) and `session-hooks.mjs` (`languageReminder`, now injected on Claude `SessionStart` as well as Antigravity and Codex).
   - Defer bundled `plugin/shared/agent-core.md` chat language to `config.json` `language.chat`, align `draft-lint.mjs` `mapLanguage` with `project-map.mjs explain`, source `MIN_CLAUDE_VERSION`/`MIN_AGY_VERSION`/`MIN_CODEX_VERSION` dynamically from `kit.manifest.json`, and warn on unwired ghost overrides plus validate `runtime-pools.json` in `profile.mjs doctor`.
3. **Enforce ADR 0081 eval pruning and fix eval isolation/exit bugs (`plugin/lib/eval-rubric-harness.mjs`, `plugin/lib/verified-eval.mjs`, `plugin/skills/dev/evals/harness/response-eval.mjs`, `plugin/lib/kit-telemetry.mjs`).**
   - Prune all 16 zero-caller dead exports from `plugin/lib/eval-rubric-harness.mjs` (retaining only the 5 live exports: `validateFourStageWitness`, `materializeReadOnlyGraderSnapshot`, `verifyReadOnlyGraderSnapshot`, `removeReadOnlySnapshot`, `estimateAaNoiseFloor`) and mark ADR 0081 `status: "met-pruned"` in `plugin/lib/kit-telemetry.mjs`.
   - Gate `grade.pass = grade.taskPassed && execution.ok` across all hosts (including `agy`) in `plugin/lib/verified-eval.mjs`, and isolate `HOME`, `CLAUDE_CONFIG_DIR` (staging `0600` `.credentials.json` when OAuth-authenticated), and `--setting-sources ""` in `plugin/skills/dev/evals/harness/response-eval.mjs`.
4. **Fix JS `.replace()` false positive in `plugin/lib/profile-guard-code.mjs`.**
   - Pass `language` into `mutatesOrSpawns(text, language)` and apply `hasSingleArgReplace` only to non-JS runtimes (Python `Path.replace`), keeping all JS write/spawn checks and Python `Path.replace` checks unchanged.

## Prior art

- netil/oh-my-hi (MIT, studied 2026-12-17, via github)
  - card: netil-oh-my-hi
  - https://github.com/netil/oh-my-hi/blob/bcea7652726ef369c159bc9b8a6ad919000a24fe/SPEC.md#L6-L9 "Each tool is discovered by its config directory (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`); a tool whose directory is absent is skipped, and present tools appear side by side via the scope selector."
  - Lesson: Auto-discover installed harnesses cleanly from their native config directories and surface effective config side by side without penalizing absent hosts.
  - Taken: `codexDir(env)` discovery in `plugin/lib/codex-build.mjs`, `profile.mjs doctor`, `tedy sync`, and unified multi-host output in `tedy config explain`.
- pandra-io/pandra (Apache-2.0, studied 2026-12-17, via github)
  - card: pandra-io-pandra
  - https://github.com/pandra-io/pandra/blob/4016aa1784d7c8f48829a917043999f252603f2d/README.md#L10 "Pandra runs each agent with your login, in a configuration of its own that leaves your personal setup untouched."
  - Lesson: Keep shared/kit-managed configuration cleanly bounded from user-authored personal config files so updates never overwrite user customizations.
  - Taken: Managed `<!-- tedy-kit:begin -->` blocks in `~/.codex/AGENTS.md` and non-destructive user hook preservation in `mergeCodexUserHooks`.
- runtypelabs/rsim (MIT, studied 2026-12-17, via github)
  - card: runtypelabs-rsim
  - https://github.com/runtypelabs/rsim/blob/e48434cd25f99a1f406165ed4cb486acf06da27b/ARCHITECTURE.md#L14 "Renders a finished run as one self-contained HTML file. Depends on `rsim-core` for data types only."
  - Lesson: Lean trace-driven deterministic verification and self-contained outputs outperform bloated synthetic eval scaffolding with zero runtime callers.
  - Taken: Pruned 16 dead exports from `plugin/lib/eval-rubric-harness.mjs` while keeping `$0` deterministic witness/snapshot/noise-floor helpers and fixing `agy` non-zero exit grading.
- sd0xdev/sd0x-harness (MIT, studied 2026-12-17, via github)
  - card: sd0xdev-sd0x-harness
  - https://github.com/sd0xdev/sd0x-harness/blob/27879b5c67729e6f5d2cda4aa976d5c6125b9141/README.md#L13 "Full control plane on Claude Code. Skills-only distribution for Codex CLI and other compatible agents."
  - Lesson: Skills-only Codex distribution leaves guardrails unenforceable; Codex `0.178.0`'s stable `hooks.json` enables full `PreToolUse` gate parity without duplicating gate logic.
  - Taken: Full Codex `SessionStart`/`PreToolUse`/`PreCompact` hook compilation delegating to `dispatchPreToolUse`.
- Langfuse 2026 Evals practitioner summary (X post, studied 2026-12-17, via x)
  - https://x.com/shao__meng/status/2130122509261644188 "一上来就配 LLM-as-a-judge 跑泛指标，分数好看但抓不到真问题。先人工读一批失败 trace 聚类，评测器从真实失败里长出来，后面才不会白跑。"
  - Lesson: Broad synthetic LLM-judge eval suites create high cost and high scores while missing real operational failures; trace-first error analysis and deterministic failure-derived regressions deliver higher signal.
  - Taken: Retired dead synthetic eval helpers (ADR 0081 kill criterion) and focused verification on deterministic gate/config/host-parity regressions.
sweep-receipt: sha256:8573101bd8800fd8c55ce56c4a664ea68401c2a2621f1a9be13d4a9fef635277 (github, repo_issues, x, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 83 hits)

position: eval-gating conforms

## Consequences and kill criterion

- **Positive:** `tedy-kit` now compiles and syncs skills, rules, and fail-closed `PreToolUse`/`PostToolUse`/`SessionStart`/`PreCompact` hooks across Claude Code, Antigravity, and OpenAI Codex `0.178+` while preserving `47` top-level CLIs and `0` npm runtime dependencies; `tedy config explain` exposes the full effective global/project/override/host config in one read-only call; `798` lines (`16` dead exports) of unused eval scaffolding are removed; read-only JS forensic scripts no longer trip Python `Path.replace` false positives.
- **Negative / Risk:** Codex requires one-time interactive approval in `/hooks` whenever bundled hook commands change; mitigated by keeping the hook entrypoint stable (`tedy.mjs codex-hook <Event>`) and documenting the trust step in `docs/specs/cross-host.md`.
- **Kill criterion:** If `plugin/lib/codex-build.mjs` or `plugin/lib/codex-hook.mjs` breaks on a Codex CLI upgrade and cannot be verified with an isolated smoke test within one release, mark `hosts.codex` degraded in `profile.mjs doctor` rather than failing open; prune `voice` config fields only if zero users set them across 90 days.

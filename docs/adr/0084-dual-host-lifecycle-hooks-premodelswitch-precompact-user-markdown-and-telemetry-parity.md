# 0084: Dual-host lifecycle hooks (`PreModelSwitch`, `PreCompact`, zero-token Antigravity `metadata.user_markdown`), `memory-hygiene` historical filtering, and ADR `0077–0084` telemetry parity

Status: accepted 2026-12-08 (user decision: approve 5-line `v0.57.0` plan after live contract probes against installed `Claude Code 2.1.337` and `Antigravity 1.5.25`, closing deferred `V052-15` lifecycle hooks where proven high-ROI, settling the `ADR 0044` review, registering standing kill criteria for ADRs `0077–0084`, and filtering historical retirement notes from `memory-hygiene`). Extends [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md) and [ADR 0083](0083-track6-pr-safety-prd-sharding-wcag-hitl-wizard-and-eval-hardening.md). Extended by [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (registering standing kill criteria for ADRs `0085–0089` in `plugin/lib/kit-telemetry.mjs` to reach 35 total rules) and [ADR 0090](0090-security-p0-closures-dual-host-caching-compaction-and-compat.md) (zero-token Antigravity warm model/`thinking_level` switch banner, completed external-write non-replay carryover + recency language anchor, expanded `memoryHygieneWarnings`, settled ADRs `0050`/`0051`, and `skillStocktake` subagent gate attribution) and [ADR 0103](0103-claude-code-reliability-security-hooks-and-honest-evals.md) (`<command-name>` and persisted `PreCompact` anchor recovery, `PostToolUse` conditional `"if"` filters + `PostToolUseFailure`, and tightened `Stop` `PROSE_QUESTION` + `background_tasks` guard). Amended by [ADR 0125](0125-the-question-before-a-switch-of-the-model-goes-because-the-host-asks-it.md).

## Context

Live probes on `2026-12-08` against installed `Claude Code 2.1.337` and `Google Antigravity 1.5.25` (including `dual-host-smoke.mjs live` 4/4 green and an isolated `/tmp` workspace-plugin `agy -p` run) surfaced four concrete operational gaps deferred in [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md):

1. **Unprotected mid-session Claude model switches and post-hoc-only compaction.** Switching models mid-session via `/model` or `Option+P` forfeits a warm 50K–400K prompt cache. `Claude Code 2.1.251+` (verified on `2.1.337`) provides `PreModelSwitch` carrying `prompt_cache_warm`, `context_tokens`, `cache_ttl`, and `estimated_cache_write_usd` with `permissionDecision: "ask"|"deny"|"allow"`. Similarly, `PreCompact` (`manual|auto`) feeds `exit 0` stdout (`<= 10,000` chars) directly into the compaction summarizer, preserving active `/tedy:*` role, PR/draft anchors, and settled decisions *during* compaction rather than relying solely on post-compaction `SessionStart:compact` injection.
2. **Human-only `configWarning` spending model tokens on Antigravity `1.5.25`.** Live probing confirmed Antigravity `1.5.25` supports `injectSteps: [{ systemMessage: { systemMessage: "", metadata: { user_markdown } } }]`, rendering the notice inline for the human while passing zero tokens to the model.
3. **Stale kill-criteria telemetry and `MEMORY.md` false warning.** `evaluateKillCriteria` in `plugin/lib/kit-telemetry.mjs` stopped its standing ledger at `ADR 0076` (missing ADRs `0077–0083`) and kept `ADR 0044` flagged `due: true` even after the `2026-12-08` audit observed `stashDropAsks = 2 <= 10/wk`. Meanwhile `memoryHygieneWarnings` in `plugin/lib/profile.mjs` flagged lines explicitly documenting past plugin uninstalls/quarantine (`uninstalled`, `disabled-261203-*`).
4. **Empirical verification of deferred leads (`PreToolUse.overwrite`, `PostToolUse` `raw.result`, OS sandboxes, and `antigravity-cli#1890`).** Live `agy 1.5.25` probing confirmed `PreToolUse.overwrite` works on `read_file` and `PostToolUse` still receives `raw.result` + honours `overwriteResult`; local telemetry across `137` Antigravity subagents (`3,587` turns) showed `tedy-reviewer` averaging `15,043` uncached tokens/turn (`91.6%` hit) vs built-in `self` at `19,118` (`90.2%` hit), refuting token-level 4x overhead (only Turn 1 cold prompt differs: `0` vs `9,382` shared parent cache); and both hosts ship native OS sandboxes (`sandbox.filesystem.denyRead` on Claude Code and kernel namespaces/`sandbox-exec` on Antigravity) requiring no kit daemon.

## Decision

1. **Claude Code `PreModelSwitch` warm-cache guard and `PreCompact` anchor instructions (`plugin/lib/session-hooks.mjs`, `plugin/hooks/hooks.json`, `plugin/lib/kit-invariants-registry.mjs`):**
   - Export `PRE_MODEL_SWITCH_MIN_TOKENS = 50_000`, `MAX_PRE_COMPACT_STDOUT_CHARS = 9_500`, `evaluatePreModelSwitch`, and `buildPreCompactInstructions` in `plugin/lib/session-hooks.mjs`, wired to `pre-model-switch` and `pre-compact` subcommands and registered in `plugin/hooks/hooks.json` (`PreModelSwitch` matcher `.*`, `PreCompact` matcher `manual|auto`).
   - `PreModelSwitch` emits `hookSpecificOutput.permissionDecision: "ask"` naming the forfeited token count, TTL, and `estimated_cache_write_usd` ONLY when `prompt_cache_warm === true`, `from_model !== to_model`, and `context_tokens >= 50_000`.
   - `PreCompact` emits compact `redact()`-scrubbed and `secretShaped()`-filtered plain-text instructions (`<= 9,500` chars, returning `""` whenever zero anchor bullets survive, including default English sessions with no active role or carryover) preserving the active `/tedy:*` role, settled Q->A decisions, PR/draft/commit/file anchors, and non-English reply language, and `readHookInput` (`plugin/lib/hook-io.mjs`) rejects non-object JSON payloads such as `null`.
   - Register both ceilings in `FIXED_CEILINGS_REGISTRY` (`plugin/lib/kit-invariants-registry.mjs`) paired with `docs/specs/caching-and-context.md` and `docs/specs/gates.md`.
2. **Antigravity zero-token `metadata.user_markdown` for `configWarning` (`plugin/lib/antigravity-hook.mjs`):**
   - Route `configWarning()` in `handleSessionStart` into a separate zero-token step `{ systemMessage: { systemMessage: "", metadata: { user_markdown } } }` on native Antigravity surfaces (`detectRuntimeHost().surface === "antigravity"`, stripping trailing `Tell the user in this reply.` wording for direct UI rendering) while preserving `configWarning` in `systemMessage` on T3 Code ACP until T3 inline `user_markdown` rendering is verified, and keeping model-actionable notices (`approvalNotice`, `agendaNotice`, `waitingNotice`, `languageReminder`) in `systemMessage` as the primary step.
3. **Kill-criteria parity and `memory-hygiene` precision (`plugin/lib/kit-telemetry.mjs`, `plugin/lib/profile.mjs`):**
   - Register standing kill criteria matching ADRs `0077–0084` verbatim in `evaluateKillCriteria`, record `reviewedOn: "2026-12-08"` and `outcome: "kept (2/wk <= 10 ceiling)"` on `ADR 0044`, and compute `due: !item.reviewedOn && String(today) >= item.reviewDate`.
   - Use clause-level historical-retirement filtering (`ACTIVE_RETIRED_USAGE` precedence + `HISTORICAL_RETIREMENT_CLAUSE` + retired-section headings) before matching `RETIRED_MEMORY_PLUGINS` in `memoryHygieneWarnings`, eliminating false warnings on historical audit notes while still catching active or mixed-line pointers.

## Prior art

- Claude Code Hooks Reference (official docs, studied 2026-12-08, via web)
  - https://code.claude.com/docs/en/hooks.md "Runs before Claude Code applies a model switch that you or a client requested. Use it to block a switch, require confirmation, or show what the switch will cost before it happens."
  - https://code.claude.com/docs/en/hooks.md "When a PreCompact hook exits 0 and doesn't block, Claude Code uses its stdout as instructions for the compaction summary. Keep that stdout under 10,000 characters per hook."
  - Lesson: use `PreModelSwitch` only when `prompt_cache_warm` and `context_tokens` make a switch genuinely costly, and keep `PreCompact` stdout compact and strictly below the 10,000-character truncation ceiling.
  - Taken: `evaluatePreModelSwitch`, `buildPreCompactInstructions`, and `PreModelSwitch`/`PreCompact` entries in `plugin/hooks/hooks.json`.
- Google Antigravity Terminal Sandbox & Custom Subagents documentation (official docs, studied 2026-12-08, via web)
  - https://antigravity.google/docs/sandbox.md "Antigravity includes a **terminal sandbox**, enabled by default, that isolates shell commands executed by agents."
  - https://antigravity.google/docs/subagents.md "Subagents inherit safety configurations from their parent agent"
  - Lesson: rely on native OS sandboxes (`sandbox.filesystem.denyRead` on Claude Code, kernel namespaces/`sandbox-exec` on Antigravity) for shell secret boundaries and Antigravity's `metadata.user_markdown` for zero-token human banners.
  - Taken: zero-token `metadata.user_markdown` routing for `configWarning` in `plugin/lib/antigravity-hook.mjs` and explicit host-config-only posture for OS sandboxing.
- r/ClaudeAI discussion on custom compaction instructions via PreCompact hooks (community post, studied 2026-12-08, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1stk3k1/custom_compact_instruction_on_autocompact_via/ "Custom Compact Instruction on Auto-compact via PreCompact Hook"
  - Lesson: emitting crisp structural preservation rules from `PreCompact` protects active task invariants before summarization discards them, complementing post-compaction `SessionStart:compact` recovery.
  - Taken: `buildPreCompactInstructions` preserving role, settled decisions, PR/draft/commit anchors, and reply language.
sweep-receipt: sha256:b44cc31f29214cd22f6ee11765d6856875b651aa2be66e47cf97b24f3fbdb3e9 (github, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, 41 hits)

position: enforcement-gates conforms

## Considered and rejected

- **Auto-clamping `>512 KB` unbounded `read_file` via Antigravity `PreToolUse.overwrite` (`StartLine: 1, EndLine: 200`):** Rejected despite live `1.5.25` verification proving `overwrite` works; silently injecting 200 head lines of a 750 KB index/JSON file pollutes the append-only KV prefix permanently, whereas hard-denying with `rg -n` / `kb-search` keeps zero junk tokens in context.
- **Re-architecting `tedy-reviewer` / `tedy-test-runner` onto built-in `self` over `antigravity-cli#1890`:** Rejected after measuring 137 real Antigravity subagents (`3,587` turns) showed `tedy-reviewer` burns `21%` fewer uncached tokens per turn than `self` (`15,043` vs `19,118`).
- **Auto-modifying `~/.claude/settings.json` to enable `sandbox.filesystem.denyRead`:** Rejected as out-of-scope host mutation (`profile-guard-gate`); host sandbox enablement remains an explicit user decision outside the kit repo.

## Consequences and kill criterion

- Keeps `0` npm runtime dependencies, `47` top-level CLIs, `5` hook modules in `kit.manifest.json`, and `0` SCC cycles while bringing `tedy compat --check --all` (`Claude Code 2.1.337` and `Antigravity 1.5.25`) to `inSync=true` and `tedy audit` dated reviews to `0 due`.
- **Kill / revisit criterion:** Drop `PreModelSwitch` or `PreCompact` from `plugin/hooks/hooks.json` if `gate-log.jsonl` records zero warm-cache switches or zero compaction-anchor rescues across 90 days.

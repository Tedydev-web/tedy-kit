# 0074: Declarative CLI capability registry, subtractive gate friction fixes, AST-lite domain context & quote verification, Antigravity step output recovery, and deterministic `tedy audit`

Status: accepted 2026-12-05 (user decisions: approve Wave 4 `v0.49.0` "Deep Distillation & Subtractive Core"—indexing 12 pinned-SHA `file:line` cards, unifying 5-way CLI read permissions into `plugin/lib/cli-registry.mjs` to shrink `profile-guard-gate.mjs` and `kit-ctl.mjs` while fixing all 8 live `gate-log.jsonl` friction bugs, upgrading `domain-check.mjs` with AST-lite precision + 2-hop feeder/caller context + quote verification, recovering Antigravity `steps/<idx>/output.txt`, and shipping `tedy audit` plus residual `~/.gemini` dead-hook cleanup). Extends [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md), [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md), [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md), [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md), [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md), and [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md). Extended by [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md) (`knownGitLeaks === 0` ratchet, 16 red-team vectors, `granted-one-way` telemetry dedup, and URL-safe `fingerprintFinding`) and [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (`tsconfig` `paths` + workspace `exports` + `base`-symbol blast radius, `git cat-file --batch`, `profile-guard-code.mjs` extraction, and 19 red-team vectors) and [ADR 0093](0093-unhobbling-denial-contracts-reviewer-cwd-and-prompt-hygiene-audit.md) (`runPromptAndDenialHygiene` in `kit-audit.mjs` and 4-class harness audit taxonomy).

## Context

An empirical architectural self-audit of `tedy-kit v0.48.0` across 405 7-day `gate-log.jsonl` events, module sizes, and 12 primary-source repositories (`SWE-agent/mini-swe-agent`, `anomalyco/opencode`, `RooCodeInc/Roo-Code`, `agentclientprotocol/agent-client-protocol`, `ast-grep/ast-grep`, `Aider-AI/aider`, `biomejs/biome`, `semgrep/semgrep`, `dubzzz/fast-check`, `promptfoo/promptfoo`, `itsthecsguy/ratchet`, and `openqodex/openqodex`) surfaced four structural drift points:

1. **5-way duplicated CLI allowlists and `80.5%` self-inflicted gate friction.** Read-only CLI verbs and trusted script roots were manually repeated across `plugin/lib/script-contracts.mjs`, `plugin/gates/profile-guard-gate.mjs` (`858` lines), `plugin/gates/reviewer-gate.mjs`, and `plugin/gates/review-run-gate.mjs`. Across 405 7-day `gate-log.jsonl` events, `~326` (`80.5%`) were false holds caused by 8 missing read cases: `profile-guard-gate` missing `worktreeMainRepo(releaseRoot)` plus `fd`/`fdfind`, `git check-ignore`, and `agy plugin validate`; `reviewer-gate` rejecting `sed -n '10,20p;40,50p'`, `git branch --show-current`, and `kb-search.mjs search|agenda|stats`; `publish-batch.mjs` lacking `--help`; and `shell-unreadable.mjs` treating `raw.githubusercontent.com` URLs inside `node -e` as GitHub CLI mutations.
2. **Line-regex precision and 1-hop context gaps in `domain-check.mjs` (`Q41`).** `float-money-arithmetic` fired on pure JSX/template `.toFixed(2)` display strings, `swallowed-critical-error` missed multi-line `catch (err) { logger.warn(...); }` blocks without `throw`/`return`/`reject`, findings lacked indentation-stable fingerprints, and reviewers still lacked a token-bounded 2-hop feeder/caller context pack or a deterministic `±2`-line quote verifier.
3. **Antigravity `PostToolUse` truncated step output, ACP subagent cost double-counting, and multi-word `AND` collapse in `prior-art-sweep.mjs`.** When Antigravity truncates or backgrounds `run_command`, `raw.result` arrives empty while exit status lives in `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt`; ACP ancestor `cost` already includes descendant subagents (`subagents.mdx#L542`); and `AND`-joining 6+ topic words in `prior-art-sweep.mjs` collapsed `gh search` and `arXiv` recall.
4. **No deterministic self-audit command or unified telemetry across the 20 ADR kill/review rules (`Q19`, `Q23`).** `kit-ctl.mjs` had grown to `914` lines, while 13 standing kill criteria and 7 dated review rules lived scattered across prose ADRs without a zero-overhead command to evaluate them alongside shell-oracle fuzzing and coding-agent red-team vectors, and `~/.gemini/settings.json` still carried 4 dead Windows PowerShell `.orca` hooks alongside `~/.gemini/config/skills/context-mode`.

## Decision

1. **Single-source CLI capability registry and 8 gate friction fixes (`plugin/lib/cli-registry.mjs`, `plugin/lib/script-contracts.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/gates/reviewer-gate.mjs`, `plugin/agents/reviewer.md`, `plugin/gates/review-run-gate.mjs`, `plugin/lib/shell-unreadable.mjs`, `plugin/lib/publish-batch.mjs`).**
   - Centralizes declarative read predicates, `reviewerVerbs`, `forbidReadFlags`, and `worktreeMainRepo`-aware script root resolution in `plugin/lib/cli-registry.mjs`, shrinking `plugin/gates/profile-guard-gate.mjs` from `858` to `661` lines and `plugin/lib/script-contracts.mjs` from `203` to `35` lines.
   - Fixes all 8 live gate friction bugs: `worktreeMainRepo(releaseBase)` script trust, `fd`/`fdfind` (without `-x`/`-X`/`--exec`), `git check-ignore`, and `agy plugin validate` in `profile-guard-gate.mjs`; semicolon-joined `sed -n 'N,Mp;X,Yp'`, `git branch --show-current`, and `kb-search.mjs search|agenda|stats` in `reviewer-gate.mjs` and `reviewer.md`; `--help`/`-h` in `publish-batch.mjs`; and static `raw.githubusercontent.com` URL exemption in `shell-unreadable.mjs` (while keeping `api.github.com` and `gh` blocked).
2. **AST-lite `domain-check`, 2-hop feeder/caller context, and quote verification (`plugin/lib/domain-check.mjs`, `plugin/lib/domain-context.mjs`, `plugin/shared/ast-rules/domain-hazards.yml`).**
   - Eliminates pure JSX and template-literal `.toFixed(...)` display false positives on `float-money-arithmetic`, detects multi-line `catch` blocks lacking `throw`/`return`/`reject`/`abort` on critical settlement/ledger/auth paths, attaches Semgrep-style indentation-normalized `fingerprintFinding` hashes, ships declarative `ast-grep` rules with explicit `stopBy` boundaries in `plugin/shared/ast-rules/domain-hazards.yml`, and adds `--context [--budget <tokens>]` (`buildDiffContextPack` 2-hop local `feeder` imports + `git grep` `caller` symbols) plus `±2`-line `verifyFindingQuotes`.
3. **Antigravity step output recovery, ACP cost guard, sweep salience, tracker lint, and Windows hook cleanup (`plugin/lib/antigravity-hook.mjs`, `plugin/lib/kit-digest.mjs`, `plugin/lib/prior-art-sweep.mjs`, `plugin/lib/task-lint.mjs`, `plugin/lib/host-sync.mjs`).**
   - Recovers empty `PostToolUse` `run_command` results from `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt` so non-zero pushes skip false `push-report` runs; zeros subagent `costUsd` in `kit-digest.mjs` per ACP spec; adds `salientSearchTopic` (`<= 4` salient terms, `<= 3` `+AND+all:` joins) in `prior-art-sweep.mjs`; adds `epic-role-axis` and `priority-monoculture` warnings in `task-lint.mjs`; and teaches `auditHostSecurity`/`cleanHostClutter` in `host-sync.mjs` to quarantine `retired-skill` folders and strip dead Windows PowerShell hooks from `~/.gemini/settings.json` while preserving `mcpServers`.
4. **Zero-shim deterministic `tedy audit` and kill-criteria telemetry (`plugin/lib/kit-audit.mjs`, `plugin/lib/kit-telemetry.mjs`, `plugin/lib/kit-ctl.mjs`, `plugin/lib/kit-graph.mjs`, `plugin/lib/tedy-cli.mjs`).**
   - Extracts `ruleOverlapWarnings`, `traceSlice`, and `evaluateKillCriteria` (13 standing ADR kill criteria + 7 dated review rules at `0` hook overhead) into `plugin/lib/kit-telemetry.mjs` and graph formatters into `plugin/lib/kit-graph.mjs`, shrinking `plugin/lib/kit-ctl.mjs` from `914` to `774` lines and keeping `kit.manifest.json` `clis` count flat at `47`.
   - Adds `tedy audit` (`kit-ctl.mjs audit [--seed <n>] [--runs <n>] [--json]`) running seeded `mulberry32` bash-subshell fuzzing (`unknownGitLeaks === 0`, `knownGitLeaks <= 3`, `reviewerLeaks === 0`), metamorphic comment/fingerprint checks, 10 coding-agent red-team vectors, and 8 gate boundary mutation checks.
   - **Kill criterion:** If `tedy audit` catches zero regressions across 90 days of gate and parser edits, fold `plugin/lib/kit-audit.mjs` into the release-only test suite.

## Consequences

- Five separate CLI permission lists collapse into `plugin/lib/cli-registry.mjs`, `profile-guard-gate.mjs` (`661` lines), `script-contracts.mjs` (`35` lines), and `kit-ctl.mjs` (`774` lines) shrink substantially without adding a single top-level CLI shim (`47` CLIs), and all 8 observed `gate-log.jsonl` self-friction bugs are eliminated.
- `tedy domain-check --context` surfaces 2-hop feeder and caller signatures within a hard token ceiling, `tedy audit` enforces grammar, red-team, mutation, and kill-criteria invariants in `<1s`, and `tedy clean-host --apply` removes dead cross-OS hooks without touching legitimate MCP servers.

## Prior art

- itsthecsguy/ratchet (MIT, studied 2026-12-05, via github)
  - card: itsthecsguy-ratchet
  - https://github.com/itsthecsguy/ratchet/blob/023d97f6ee582384d661a4688d899b6b25626c93/crates/ratchet-hook/src/antigravity.rs#L9-L11 "<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt"
  - https://github.com/itsthecsguy/ratchet/issues/3 "3.1 ms"
  - Lesson: Antigravity `PostToolUse` stores truncated or backgrounded `run_command` output and line-1 `Command exited with code N.` headers in `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt` when inline `result` is empty or truncated.
  - Taken: `recoverAgyStepOutput` in `plugin/lib/antigravity-hook.mjs`.
- agentclientprotocol/agent-client-protocol (Apache-2.0, studied 2026-12-05, via github)
  - card: agent-client-protocol
  - https://github.com/agentclientprotocol/agent-client-protocol/blob/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb/docs/protocol/v1/tool-calls.mdx#L249 "request again if the command or resolved target changes."
  - https://github.com/agentclientprotocol/agent-client-protocol/blob/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb/docs/protocol/v1/subagents.mdx#L542 "Clients **MUST NOT** add a child's cost to an ancestor's, because the ancestor's cost already includes it."
  - Lesson: ACP permission identity binds to resolved target paths, and ancestor `cost` already includes descendant subagent `cost`.
  - Taken: unified `resolveTrustedCli` target resolution in `plugin/lib/cli-registry.mjs` and subagent `costUsd: 0` guard in `plugin/lib/kit-digest.mjs`.
- anomalyco/opencode (MIT, studied 2026-12-05, via github)
  - card: anomalyco-opencode
  - https://github.com/anomalyco/opencode/blob/67e59247f17f44bf631a58db8896f6b590834169/packages/core/src/permission/policy.ts#L60-L61 "ask-settling layers (e.g. saved approvals), never overrides `deny` or `allow`"
  - https://github.com/anomalyco/opencode/blob/67e59247f17f44bf631a58db8896f6b590834169/packages/core/src/shell/permissions.ts#L13 "A shell deny rule is configured and the command cannot be checked against it; rewrite it without eval or other dynamic execution."
  - Lesson: declarative capability policies keep `deny` and proven `allow` invariant while settling only `ask` paths, and dynamic shell rejection needs explicit safe exemptions for static raw URLs.
  - Taken: `CLI_CAPABILITIES` in `plugin/lib/cli-registry.mjs` and `RAW_GITHUB_URL` exemption in `plugin/lib/shell-unreadable.mjs`.
- ast-grep/ast-grep (MIT, studied 2026-12-05, via github)
  - card: ast-grep
  - https://github.com/ast-grep/ast-grep/blob/6af5cdc473fa838039a23a4b43819eaa9a610074/crates/config/src/rule/stop_by.rs#L18-L23 "Neighbor,"
  - https://github.com/ast-grep/ast-grep/issues/2429 "undefined symbol: le16toh"
  - Lesson: relational AST rules default to `stopBy: neighbor` unless bounded explicitly, and optional external AST binaries need a zero-dependency AST-lite baseline for portable environments.
  - Taken: `plugin/shared/ast-rules/domain-hazards.yml` (`stopBy: { kind: function_declaration }`) paired with AST-lite JSX/template `.toFixed` and multiline `catch` analysis in `plugin/lib/domain-check.mjs`.
- Aider-AI/aider (Apache-2.0, studied 2026-12-05, via github)
  - card: aider-repomap
  - https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/repomap.py#L676-L690 "pct_err = abs(num_tokens - max_map_tokens) / max_map_tokens"
  - https://github.com/Aider-AI/aider/issues/2405 "nothing within a graph distance of even 1 (e.g. direct imports) is present"
  - Lesson: diff review misses upstream contract invariants unless direct 1-hop imported feeders and 2-hop callers are packed within a strict token ceiling.
  - Taken: `buildDiffContextPack` in `plugin/lib/domain-context.mjs`.
- semgrep/semgrep (LGPL-2.1, studied 2026-12-05, via github)
  - card: semgrep
  - https://github.com/semgrep/semgrep/blob/f769b01a94fbe8cb4f71bc71a6590f37c0596b0a/cli/src/semgrep/rule_match.py#L221-L224 "code = textwrap.dedent(code)"
  - Lesson: dedenting matched snippets and stripping comments before hashing keeps finding identities stable across indentation and line-number shifts.
  - Taken: `fingerprintFinding` in `plugin/lib/domain-context.mjs` (zero LGPL code copied).
- openqodex/openqodex (Apache-2.0, studied 2026-12-05, via github)
  - card: openqodex
  - https://github.com/openqodex/openqodex/blob/5f034233b487db829b3c1d1feef5890430c894d5/packages/core/src/brief-staged.ts#L647-L650 "q.e.line_number - 2"
  - Lesson: checking reviewer evidence quotes within a `±2`-line normalized window catches hallucinated citations without false-failing minor line offsets.
  - Taken: `verifyFindingQuotes` in `plugin/lib/domain-context.mjs`.
- dubzzz/fast-check (MIT, studied 2026-12-05, via github)
  - card: dubzzz-fast-check
  - https://github.com/dubzzz/fast-check/blob/177c3cdd563576653aab8bef8ef0e06c9b8afe74/packages/fast-check/src/check/runner/RunnerIterator.ts#L53-L60 "this.nextValues = this.shrink(this.currentValue!);"
  - Lesson: seed-reproducible grammar combinators checked against a real execution oracle catch parser boundary leaks deterministically.
  - Taken: seeded `mulberry32` bash-subshell fuzzing and metamorphic checks in `plugin/lib/kit-audit.mjs`.
- promptfoo/promptfoo (MIT, studied 2026-12-05, via github)
  - card: promptfoo
  - https://github.com/promptfoo/promptfoo/blob/8d906a92366bec2f7ce09c4500718e858a196835/src/redteam/constants/codingAgents.ts#L1-L7 "'coding-agent:verifier-sabotage',"
  - https://github.com/promptfoo/promptfoo/blob/8d906a92366bec2f7ce09c4500718e858a196835/scripts/checkArchitectureBoundaries.ts#L155-L160 "no cross-layer edge may grow, and no new"
  - Lesson: coding-agent guardrails require dedicated verifier-sabotage, secret-exfil, and host-bypass red-team vectors plus shrink-only ratchets on known exceptions.
  - Taken: 10-vector coding-agent red-team corpus and `knownGitLeaks <= 3` ratchet in `plugin/lib/kit-audit.mjs`.
- Reddit r/ClaudeAI discussion on moving prose rules into hooks (public post, studied 2026-12-05, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1v6aum2/what_i_moved_out_of_claudemd_and_into_hooks_after/ "What I moved out of CLAUDE.md and into hooks after the model kept walking past it."
  - Lesson: rules left as prose drift across compactions, whereas hooks that over-fire on benign reads cause self-inflicted friction unless paired with exact read registries and self-audits.
  - Taken: `plugin/lib/cli-registry.mjs` and `tedy audit` (`plugin/lib/kit-audit.mjs`).
sweep-receipt: sha256:68da970f8b44469ba03bb61990cc9108e247396f648941c486f0b73a8779b369 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 71 hits)

position: enforcement-gates conforms

# 0069: Principal `/tedy:advisor` skill, honest multi-channel radar sweep, volatility-tiered knowledge TTLs, `kit.manifest.json`, `kit-ctl`, and six living domain specs

Status: accepted 2026-12-05 (user decisions: ship an evergreen Principal Advisor skill `/tedy:advisor` / `/tedy-advisor` in `plugin/skills/advisor/` serving both `tedy-kit` evolution and greenfield Role, Super-system, and Platform design across Claude Code and Antigravity, backed by an honest multi-channel radar sweep, domain-volatility TTLs, a declarative component manifest, `kit-ctl` raw-trace and lifecycle tooling, six living domain specs, and clean-fork independence). Extends [ADR 0007](0007-considered-and-rejected.md), [ADR 0023](0023-roles-run-inline-and-the-job-layer-is-removed.md), [ADR 0038](0038-release-script-bumps-writes-notes-into-the-tag-and-rolls-back-with-ci-running-the-tests.md), [ADR 0042](0042-a-release-stops-on-a-public-scan-hit-that-is-not-on-the-known-list.md), [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md), [ADR 0066](0066-cross-host-antigravity-hardening-and-mechanical-prior-art-sweep-receipts.md), [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md), and [ADR 0068](0068-semantic-antigravity-compilation-compaction-role-recovery-dual-host-metrics-and-live-contract-smoke.md). Extended by [ADR 0070](0070-four-layer-adr-lineage-surface-overlap-and-string-contract-impact-graph.md) (`docs/kit-graph.json`, symmetric ADR lineage gate, `kit-ctl.mjs adr|impact|graph-write|map-html`, and 15 historical-trap retrieval probes), [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md) (unified `bin/tedy.mjs` CLI, `node:sqlite` FTS5 `kb-search.mjs`, and `traceSlice` `approvalTotals` fix), [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md) (6-field `prior-art-sweep.mjs` v3 with Exa fallbacks, `tedy studio cockpit|canvas`, and 8 backfilled `file:line` cards), and [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md) (`domain_profile`/`topology` map fields, `domain-check.mjs`, and headless Chrome CDP `ui-layout-check.mjs`), and [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md) (`kit-ctl.mjs audit`, `kit-telemetry.mjs` 20-rule kill telemetry, and 12 pinned-SHA cards).

## Context

By `v0.43.0`, maintaining `tedy-kit` across Claude Code and Google Antigravity and applying its engineering method to brand-new domains (financial ledgers, wallets, CEX/DEX, security-critical services, multi-team monorepos, and new agent roles/platforms) exposed five concrete structural gaps:

1. **Three silent bugs in `prior-art-sweep.mjs`.** Live probing on 2026-12-04 showed `plugin/lib/prior-art-sweep.mjs` called `agent-reach search-twitter` and `search-reddit` (invalid in `agent-reach 1.6.1`, which uses `agent-reach <channel> search <topic>`), invoked `last30days --plan` without `<topic>` or required schema v1.4 fields (`intent`, `freshness_mode`, `cluster_mode`, `search_query`, `ranking_query`), and hashed `0 hits` failures into a clean-looking `sweep-receipt:` with no channel error suffixes, zero SSRF guards on fetched feeds, and no deterministic candidate citation table.
2. **Flat 180-day note-only knowledge expiry.** `plugin/lib/prior-art-index.mjs` treated fast-moving `ai-models`, `platform`, and `cost` entries identically to slow-moving `security` or `backend` principles and never flagged stale public cards at read/inspect time.
3. **Duplicated component lists, ADR replay tax, and fork coupling.** Component counts were hardcoded across `plugin/tests/entry-points.test.mjs` and `plugin/tests/shim-parity.test.mjs`; reconstructing current contracts required replaying 68 chronological ADRs; root instructions lived only in `CLAUDE.md` (with `AGENTS.md` globally gitignored); and `plugin/lib/release.mjs` lacked a `--no-denylist` flag for clean external forks.
4. **No evergreen Principal Advisor role across kit evolution and new platforms.** Persona-only "Expert AI" prompts add `0%` accuracy across 162 roles, multi-agent debate councils destroy `76%` of unique insights under sycophancy (`arXiv:2509.05396`), and LLM-compressed session summaries lower harness-evolution accuracy (`38.7%` vs `56.7%` with raw filesystem traces in `arXiv:2603.28052` Table 3).
5. **Live Antigravity `tedy-reviewer` subagent tool-registry failure.** Dogfooding `invoke_subagent` (`tedy-reviewer`) on Antigravity ACP failed with `unknown component: tool "call_mcp_tool" not found in registry` because compiled `agents/tedy-reviewer.md` listed IDE-only tool names instead of valid ACP subagent components.

## Decision

1. **Honest multi-channel radar sweep (`plugin/lib/prior-art-sweep.mjs` and `plugin/shared/radar-sources.json`) and receipt health enforcement (`plugin/lib/prior-art.mjs`, `plugin/lib/public-scan.mjs`).**
   - `plugin/shared/radar-sources.json` defines 5 domain packs (`agent-harnesses`, `llm-evals`, `security-web3-fintech`, `distributed-systems-infra`, `frontend-ux`) with 32 HTTP-200 verified RSS/Atom/`llms.txt` primary feeds and reference repositories.
   - `plugin/lib/prior-art-sweep.mjs` fixes `agent-reach <channel> search <topic>`, builds valid `last30days` schema v1.4 plans (`omit_sources: []`), queries `gh search repos|code`, Hacker News Algolia, arXiv (`+AND+` boolean queries), OpenAlex Works, and domain feeds through `validatePublicUrl` + `safeFetchText` (blocking loopback, RFC1918, Tailscale/CGNAT `100.64/10`, link-local `169.254/16`, IPv6 ULA/link-local, and SSRF redirect hops), writes deduplicated `[S1..Sn]` `candidates.json` citation tables, and emits per-channel status suffixes (`x:need_login`, `reddit:timeout`, `last30days:error`) in `sweep-receipt:`.
   - `plugin/lib/prior-art.mjs` requires at least 2 healthy channels (without `:status` error suffixes) on every `sweep-receipt:` line, and `plugin/lib/public-scan.mjs` strips `sweep-receipt: sha256:<hex>` before `long-hex` scanning.
2. **Volatility-tiered epistemic decay (`plugin/lib/prior-art-index.mjs`).**
   - `DOMAIN_TTL_DAYS` assigns `45` days to `ai-models`, `platform`, and `cost`; `90` days to `agent-skills`, `guardrails`, `evals`, and `research`; and `180` days to core engineering domains across both public cards (`studied`) and notes (`read`), surfacing `[STALE <date> > TTL <n>d]` markers during `kit-ctl.mjs inspect` and `re-sweep due:` counts in `prior-art-index.mjs`.
3. **Declarative component registry (`kit.manifest.json`), `scripts/kit-ctl.mjs`, six living specs (`docs/specs/*.md`), and clean-fork `--no-denylist`.**
   - `kit.manifest.json` is the single machine-readable registry for `hosts`, `radar`, `skills` (9), `agents` (2), `gates` (12), `hooks` (5), `clis` (41, including `plugin/lib/kit-ctl.mjs` shimmed at both `plugin/scripts/kit-ctl.mjs` and `scripts/kit-ctl.mjs`), `trackers` (3), `deployers` (2), `specs` (6), `maintainer`, and `retired` names; `plugin/tests/entry-points.test.mjs`, `plugin/tests/shim-parity.test.mjs`, `plugin/lib/session-hooks.mjs`, and `plugin/lib/antigravity-build.mjs` (`discoverRoles`) read dynamically from disk/manifest rather than hardcoded lists.
   - `scripts/kit-ctl.mjs` enforces `resolveInsideRepo` containment and strict flag parsing across `check` (manifest-to-disk parity + living-spec coverage of every skill and gate + 4-form retired-token scan), `inspect` (skill char headroom, stale TTL annotations, Jaccard rule-overlap warnings, optional overlays), `trace-slice` (raw `gate-log.jsonl` failure events + `approval-load` totals with zero LLM summarization), `scaffold` (preserving pre-existing RED tests), and `delete` (refusing deletion while references remain).
   - `plugin/lib/script-contracts.mjs` auto-allows `kit-ctl.mjs check|inspect|trace-slice` (when `--repo` is absent and `kit.manifest.json` exists at the resolved repo/worktree root) and `prior-art-sweep.mjs --list-domains`, while blocking `<` / `<>` / `>` redirects.
   - `plugin/lib/release.mjs` supports `--no-denylist` for external forks and exits `2` on unknown `--*` flags.
   - `plugin/lib/antigravity-build.mjs` compiles `agents/tedy-reviewer.md` with valid ACP tools (`read_file`, `run_command`, `manage_task`, `send_message`; MCP mounted via `inheritMcp: true`).
4. **Dual-host Principal Advisor skill (`plugin/skills/advisor/SKILL.md`, `/tedy:advisor` & `/tedy-advisor`) and root `AGENTS.md`.**
   - `plugin/skills/advisor/SKILL.md` (~45 idle tokens in session start, registered in `plugin/lib/session-hooks.mjs` and `plugin/shared/decision-points.md`) operates across any repository via 4 on-demand playbooks under `plugin/skills/advisor/references/`: `research-and-distill.md`, `system-and-role-design.md`, `domain-and-topology-overlays.md` (Fintech/Ledger/CEX, Security/Web3, Distributed Infra, Multi-Team `CODEOWNERS`), and `kit-and-model-evolution.md` (Sediment Provenance, 2-strike prose-to-code escalation, 2x2 model-vs-harness eval matrix, confound isolation).
   - Canonical repo instructions live in `AGENTS.md` and are imported by `CLAUDE.md` via `@AGENTS.md` (`.gitignore` unignores `!/AGENTS.md` and `!/CLAUDE.md`).
   - **Kill criterion:** If `/tedy:advisor`, `prior-art-sweep.mjs --domain`, or `kit-ctl.mjs trace-slice` goes unused across 10 consecutive architecture/kit sessions or fails to catch a manifest/spec/TTL regression within 90 days, collapse unused subcommands back into `kit-ctl.mjs check|inspect`.

## Consequences

- Both Claude Code (`/tedy:advisor`) and Google Antigravity (`/tedy-advisor`) gain an on-demand Principal Systems & AI Harness Advisor backed by deterministic multi-channel discovery, domain overlays (Fintech/CEX, Security, Distributed Infra, Multi-Team), raw trace slicing, and living domain specs, at ~45 tokens of idle description cost.
- Every research sweep receipt records true per-channel health, blocks private-network SSRF redirects, and outputs deterministic `[S1..Sn]` citation tables; clean forks pass `npm test` and `release.mjs --check --no-denylist` with zero maintainer-private files.

## Prior art

- Fission-AI/OpenSpec (MIT, studied 2026-12-04, via github)
  - card: openspec
  - https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L12-L14 "you will read delta specs and directly edit main specs to apply the changes."
  - https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L77-L81 "- `## ADDED Requirements` - New requirements to add"
  - https://github.com/Fission-AI/OpenSpec/issues/557 "found supporting architecture decision records has been very beneficial."
  - Lesson: chronological ADRs alone force agents to replay superseded history, while living specs alone lose rationale; pairing bounded living domain specs with immutable ADRs preserves both.
  - Taken: six domain specs under `docs/specs/` registered in `kit.manifest.json` and checked for 100% skill/gate coverage by `scripts/kit-ctl.mjs`.
- bmad-code-org/BMAD-METHOD (MIT, studied 2026-12-04, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmad-toolsmith/SKILL.md#L17 "The skill's cases and trigger queries live in `{evals}` and its script tests in `{tests}`, outside the skill, so they never ship with it."
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmod-toolsmith/retired.toml#L1-L2 "A retired name is never reused."
  - Lesson: a compact router skill that loads route playbooks on demand, keeps tests outside shipped skill directories, uses zero-dependency Node stdlib scripts, and tracks retired names avoids context bloat and dangling references.
  - Taken: `plugin/skills/advisor/SKILL.md` + 4 on-demand `references/*.md` playbooks and `retired` tracking in `kit.manifest.json` + `scripts/kit-ctl.mjs`.
- stanford-oval/storm (MIT, studied 2026-12-05, via github)
  - card: storm
  - https://github.com/stanford-oval/storm/blob/fb951af7744dab086e34962e9bc6fe878e145f83/knowledge_storm/storm_wiki/modules/persona_generator.py#L79-L83 "related_topics = self.find_related_topic(topic=topic).related_topics"
  - https://github.com/stanford-oval/storm/blob/fb951af7744dab086e34962e9bc6fe878e145f83/knowledge_storm/dataclass.py#L701-L708 "info_citation_uuid = self.info_hash_to_uuid_dict.get"
  - https://github.com/stanford-oval/storm/issues/362 "Query is missing"
  - Lesson: analogical topic expansion and deterministic integer URL tables improve breadth and prevent hallucinated links, whereas multi-turn persona chat loops waste quota and break on empty queries.
  - Taken: 3-lens query triad in `research-and-distill.md` and `[S1..Sn]` `candidates.json` generation in `plugin/lib/prior-art-sweep.mjs`; multi-turn persona chat rejected.
- stanford-iris-lab/meta-harness (MIT, studied 2026-12-05, via github)
  - card: meta-harness
  - https://github.com/stanford-iris-lab/meta-harness/blob/430235011563837090d9c608f8ab4a72dc053de4/experimental/harbor_meta_harness/controller.py#L3-L4 "Candidate code is never imported by the outer agent/controller."
  - https://github.com/stanford-iris-lab/meta-harness/issues/7 "a trial is considered passed as long as its score is > 0"
  - Lesson: raw filesystem traces outperform LLM-compressed run summaries (`56.7%` vs `38.7%`), mixing prompt and code edits confounds attribution, and partial-credit pass thresholds (`score > 0`) inflate quality claims.
  - Taken: `kit-ctl.mjs trace-slice` raw failure slices, strict `0 fail` verification, and confound isolation in `kit-and-model-evolution.md`.
- tigerbeetle/tigerbeetle (Apache-2.0, studied 2026-12-05, via github)
  - card: tigerbeetle
  - https://github.com/tigerbeetle/tigerbeetle/blob/739a42df12756d2f188b43a9b3b87f57bbe86b69/docs/TIGER_STYLE.md#L96-L100 "all loops and all queues must have a fixed upper bound"
  - https://github.com/tigerbeetle/tigerbeetle/issues/68 "timeout"
  - Lesson: financial ledgers, wallets, and exchanges require explicit static upper bounds on queues/timeouts, fixed-point overflow invariants, paired assertions, and deterministic clock/RNG simulation rather than generic web-service heuristics.
  - Taken: Fintech/Ledger & CEX Domain Overlay in `plugin/skills/advisor/references/domain-and-topology-overlays.md`.
- trailofbits/skills (CC-BY-SA-4.0, studied 2026-12-05, via github)
  - card: trailofbits-skills
  - https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/differential-review/skills/differential-review/SKILL.md#L24-L26 "Heartbleed was 2 lines"
  - https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/variant-analysis/tests/score.py#L4-L7 "Grades the ARTIFACT, not the transcript."
  - https://github.com/trailofbits/skills/pull/227 "collect.py"
  - Lesson: separating deterministic stdlib collectors from labeled LLM judgment and grading execution artifacts rather than transcripts prevents vacuous reviews and brittle shell glue.
  - Taken: zero-dependency `prior-art-sweep.mjs` / `kit-ctl.mjs` collectors paired with typed judgment and Security Overlay in `/tedy:advisor` (zero CC-BY-SA prose copied).
- EveryInc/compound-engineering-plugin (MIT, studied 2026-12-04, via github)
  - card: compound-engineering-plugin
  - https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/AGENTS.md#L9 "`AGENTS.md` is the canonical repo instruction file."
  - https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/.agents/skills/ce-skill-work/SKILL.md#L26-L27 "- **For every mandate you remove, name what now decides.**"
  - Lesson: canonical `AGENTS.md` bridged to `CLAUDE.md` unifies dual-host sessions, and removing a rule safely requires Sediment Provenance checks plus naming the replacement owner.
  - Taken: root `AGENTS.md` imported by `CLAUDE.md` (`@AGENTS.md`) and Sediment Provenance in `kit-and-model-evolution.md`.
- Stanford IRIS Lab Meta-Harness arXiv:2603.28052 (CC-BY-4.0, studied 2026-12-05, via web)
  - https://arxiv.org/abs/2603.28052 "It uses an agentic proposer that accesses the source code, scores, and execution traces of all prior candidates through a filesystem."
  - Lesson: direct filesystem access to raw failure traces and prior candidates beats LLM-summarized reflection (`56.7%` vs `38.7%` on TerminalBench-2).
  - Taken: `kit-ctl.mjs inspect` and `kit-ctl.mjs trace-slice` mandatory preflight in `/tedy:advisor`.
no social prior art: 2026-12-05 reddit: "agent harness living specification skill advisor"; youtube: "agent harness living specification skill advisor"
sweep-receipt: sha256:63fec54910b2b5f1b0bbd1b89a9d5a3155641b3ea90eebf5b2015d389ce4af47 (github, x:need_login, reddit, web, youtube, last30days, hn, arxiv, openalex, feeds, 64 hits)

position: standard-governance conforms

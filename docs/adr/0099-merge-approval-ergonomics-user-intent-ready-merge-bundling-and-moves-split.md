# 0099: Merge approval ergonomics — multi-PR user-turn intent, implied draft ready, `ready && merge` pairing, and `--moves` split guidance

Status: accepted 2026-12-17 (user request following live session friction on `#1146`–`#1151` and `#66` where draft PR merges triggered 2–4 confirmation cards per turn despite explicit user prompts). Extends [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) and [ADR 0092](0092-canonical-action-grant-fingerprints-outbox-quoting-and-ipv4first.md). Extended by [ADR 0120](0120-a-one-way-door-opens-for-words-the-user-wrote-and-an-answer-that-cannot-count-is-sent-back.md). Extended by [ADR 0133](0133-a-posted-review-is-watched-and-a-typed-merge-gets-an-age.md) (30 minutes for a typed merge or ready).

## Context

1. **Measured approval fatigue on PR merges in `~/.local/state/tedy/gate-log.jsonl` (2026-12-16 to 2026-12-17).** Across `78` one-way grants in `gate-log.jsonl`, `via: "user-intent"` fired **`0` times** (`70` `grant`, `8` `lease`), and **8 out of 8** draft-PR merges (`#1136`, `#1138`, `#1139`, `#1145`, `#1148`, `#1149`, `#66`, `#1151`) tripped **two separate `[AP-<8hex>]` holds** (`gh pr ready` first, then `gh pr merge` second).
2. **Five mechanical root causes in `v0.76.4`:**
   - **Narrow regex in `userTurnAuthorized` (`plugin/lib/action-grant.mjs:954-965`).** Real Vietnamese/English user prompts such as `"merged luôn #1146 và update status task cho tôi đi"` and `"merged luôn #1148 #1149 và update status task cho tôi đi"` failed because the regex rejected `"merged"`, rejected short imperative fillers (`luôn`, `ngay`, `giúp`, `giùm`), only extracted the first PR number in a multi-PR list, and did not strip `<t3_code_instructions>` / `<t3_context>` wrappers before matching.
   - **Explicit `merge #<n>` did not authorize prerequisite `gh pr ready <n>`.** Even when the user explicitly wrote `"merge #1148"`, `gh pr ready 1148` still held behind a separate `[AP-<8hex>]` card even though a draft PR cannot be merged without first marking it ready.
   - **Workspace-root `cd <child-repo> && gh pr ready|merge <n>` blocked `userTurnAuthorized`.** Multi-repo workspaces (where `callerCwd` is a non-git parent directory containing multiple repos) routinely run `cd <child-repo> && gh pr ready <n>` without `--repo`; requiring `sameCwd || repoFromTokens(tokens)` silently rejected user turn intent even when the user named `#<n>` explicitly.
   - **No compound `ready && merge` recognition and silent `outbox.mjs stage --` multi-command footgun.** `describeOneWayDoor` and `userTurnAuthorized` only handled single-segment `parts.length === 1` commands, standalone `gh pr ready` holds did not remind agents to bundle `ready` + `merge` into one `[AP-<8hex>]` card, and passing multiple quoted commands after `outbox.mjs stage --` silently joined them into one unmatchable string.
   - **Mixed `--moves` + `--shows` batches.** Combining Tier 0 reversible status moves (`openproject.mjs set --status ...`) with Tier 2 external writes (`openproject.mjs apply ...`) in a single batch turned `movesOnly(items)` false and blocked routine status moves behind new-issue approval.

## Decision

1. **Harden and expand user-provenance PR intent (`extractGhPrIntent`, `userTurnAuthorized`, `plainPromptText` in `plugin/lib/action-grant.mjs`).**
   - Strip `<t3_code_instructions>...</t3_code_instructions>` and `<t3_context...>...</t3_context>` wrappers in `plainPromptText` before intent matching.
   - Accept natural imperative phrasing `merge`/`gộp`, `ready`, and Vietlish `merged` paired with an explicit Vietnamese imperative particle (`luôn`, `ngay`, `đi`, `giúp`, `giùm`, `hộ`, `nhé`, `nha`, `cho tôi/anh/em/mình`), with a strict allowlist of up to 5 short imperative fillers (quantifiers like `all`/`tất cả`/`mấy`/`các` only when immediately paired with `pr`/`pull request`), Unicode-safe chained multi-PR lists (`#1148 #1149`, `#1148, #1149`, `#1148 và #1149`, `org/repo#1148` with explicit `#`/`pr`/`owner/repo#` markers on subsequent targets), suffix-verb forms (`#1148 merge luôn` or end-of-clause `#1148 merge`, rejecting noun compounds like `#1148 merge conflicts`), and repo-qualified targets (`owner/repo#N` verified against a strict single literal `--repo`/`-R` flag skipping other `gh` value flags like `--body`). Never bridge across unrelated clauses (so `"merged luôn và update status task #21882"` never captures `#21882`).
   - Fail closed on negated (`đừng`, `không`, `ko`, `chưa`, `khoan`, `do not`, `don't`, `được chưa`, `được không`, `không?`) AND past-tense/conditional/question clauses (both pre-match `đã`, `vừa`, `mới`, `sau khi`, `nếu`, `khi`, `có nên`, `was`, `already`, `after`, `if`, `when`, `should/can/did/would/will`, trailing `?` clauses, and post-match `if`/`when`/`once`/`after`/`unless`/`until`/`nếu`/`khi`/`sau khi`), advancing past leading clause separators so adjacent sentences do not leak negation, with any explicit negation of `#<n>` winning over earlier positive mentions in the same prompt.
   - Monotonic privilege: explicit `merge #<n>` authorizes prerequisite `gh pr ready <n>` once in the same turn (unless `ready` or `merge` is negated), while `ready #<n>` never authorizes `merge #<n>`, and implicit prompts without a PR number (`"merged luôn"`) remain held behind one `[AP-<8hex>]` card to preserve strict user-provenance safety.
   - Workspace-child `cd` scope (`isWithinAuthorizedPrCwd`): permit `cd <child-repo> && gh pr ready|merge <n>` without `--repo` only when `callerCwd` has no `.git` in itself or any ancestor directory (`!hasGitAncestor(callerCwd)` and never `/` or `$HOME`), while continuing to refuse cross-repo sibling switches (`repoA` -> `repoB`) and nested repos inside an existing git checkout without `--repo`.
2. **First-class same-PR `gh pr ready <n> && gh pr merge <n>` pairing and hold bundling hint (`plugin/lib/action-grant.mjs`).**
   - Add `parseGhPrReadyAndMergePair(canonCommand, canonCwd)` accepting strictly a 2-part `&&`-only pair where part 1 is `gh pr ready <n>` and part 2 is `gh pr merge <n>` for the exact same numeric PR `<n>` and identical single literal `--repo` value, with zero extra commands, input/output redirects, or substitutions.
   - Render a concise blast-radius summary in `describeOneWayDoor` (`Mark PR <target> ready and merge (<method>)`), authorize it once in `userTurnAuthorized` when the user explicitly commanded `merge #<n>` (claiming both `pr-ready:<n>` and `pr-merge:<n>` atomically with rollback if the second claim races), and append a one-line bundling hint to standalone `gh pr ready` hold messages in `holdOrAllow`.
3. **Fail-loud `outbox.mjs stage --` multi-command guard (`plugin/lib/outbox.mjs`) and mixed `--moves` split hint (`plugin/lib/publish-batch.mjs`).**
   - In `outbox.mjs`, exit `2` with usage instructions when `stage --` receives multiple tokens whose first non-env (or whitespace-bearing env-prefixed) command token contains whitespace and is not an existing executable path, directing callers to repeated `--cmd "<cmd1>" --cmd "<cmd2>"`.
   - In `publish-batch.mjs --summary`, when a `--shows` batch in `standard`/`light` mode contains reversible `isMove` items, print a one-line note prompting the caller to split reversible status/PR-body updates into a moves-only batch.
   - Update `plugin/shared/decision-points.md`, `plugin/skills/review-pr/references/status-after-merge.md`, and `docs/specs/approvals.md`.

## Prior art

- openai/codex (Apache-2.0, studied 2026-12-04, via github)
  - card: openai-codex
  - https://github.com/openai/codex/blob/828fa3c2d43427c29213560df861468ae7a10081/codex-rs/app-server/tests/suite/v2/guardian_goal_tests.rs#L10 "automatic goal is not authorization"
  - Lesson: Explicit user-originated prompts carry authorization only for targets named with user provenance; implicit or assistant-inferred targets must stay gated to avoid indirect prompt injection.
  - Taken: Broadened natural-language parsing strictly over `isUserPrompt` entries (with past/conditional/negation rejection) while keeping PR-less `"merged luôn"` prompts behind one combined `[AP-<8hex>]` card.
- Anish Moonka on Claude Code permission prompts (X post, studied 2026-12-04, via x)
  - https://x.com/anishmoonka/status/2036515888296501267 "Claude Code asked one developer for permission 47 times in a single work session. He said yes every time without reading."
  - Lesson: Asking twice for two sequential steps of one logical intent (`ready` then `merge`) or dragging low-risk reversible moves into high-risk approval prompts induces reflex clicking without adding real oversight.
  - Taken: Implied `ready` for explicit `merge #<n>`, single-card `ready && merge` pairing / `outbox.mjs stage --cmd` bundling, and `--moves` split hints.
- aaif-goose/goose (Apache-2.0, studied 2026-12-04, via github)
  - card: aaif-goose
  - https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_store.rs#L15 "context_hash: String, // Hash of the tool's arguments/context to differentiate similar calls"
  - Lesson: Scoped action grants and multi-command bundles preserve strict cryptographic binding to exact targets while avoiding spurious prompt repetition across equivalent invocations.
  - Taken: Exact same-PR same-repo `ready && merge` fingerprintable pair and fail-loud `outbox.mjs stage --` multi-command validation.
sweep-receipt: sha256:a846696f4a56c5e2d13174a45f0537d030d381330d54cbc3a4c73325a46dcd24 (github, x, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 55 hits)

position: none (refines ADR 0067 and ADR 0092 user-intent matching, `ready && merge` bundling, and `--moves` batch clarity without weakening user-provenance boundaries, SHA-256 grants, or PR-number targeting)

## Consequences and kill criterion

- **Positive:** Prompts naming PRs (`"merged luôn #1146"`, `"merged luôn #1148 #1149"`) drop from 2–4 `[AP-<8hex>]` cards to **0** across both `ready` and `merge`; implicit prompts without a PR number (`"merged luôn"`) drop from 2 cards to **1** combined card; `outbox.mjs stage -- "cmd1" "cmd2"` fails fast instead of silently minting an unmatchable token; Tier 0 status moves stay decoupled from Tier 2 new-issue/comment cards.
- **Negative / Risk:** Overly broad natural-language matching could false-positive on descriptive mentions of `"merged"` in non-imperative text; mitigated by strict allowlisted fillers, past/conditional/question clause rejection, explicit negation precedence, repo-qualifier checks, and adversarial regression tests.
- **Kill criterion:** Revert any filler or suffix-verb pattern immediately if a live or test transcript ever triggers a false-positive `via: "user-intent"` grant on a descriptive, conditional, or negated sentence; never relax the requirement that an explicit numeric PR ID appear in the user's own prompt for zero-card merges.

# Living specification: Approvals, script contracts, grants, and undo

This page states how `tedy-kit` classifies every action into three tiers so routine and reversible work runs uninterrupted while irreversible external writes require explicit human confirmation through structured question cards. Historical rationale lives in [ADR 0022](../adr/0022-one-approval-per-publish-at-the-command-prompt.md), [ADR 0035](../adr/0035-approval-modes-and-one-approval-per-action.md) and [ADR 0067](../adr/0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md).

## Zero shell `permissions.ask` rules

- `plugin/lib/publish-approval-settings.mjs` retires all legacy `Bash(*...mjs*)` `permissions.ask` entries (`RETIRED_ASK_RULES`) and installs `permissions.deny` rules (`Read`, `Edit`, `Write`) protecting `<state>/grants/**`.
- `plugin/scripts/profile.mjs` `doctor` fails if any retired `Bash` ask rule remains in `~/.claude/settings.json` and warns when any of the three grant-guard deny rules is missing (`profile-guard-gate.mjs` enforces `<state>/grants/` unconditionally); `profile.mjs publish-approval ask` repairs both.

## Three-tier action model

### Tier 0 — Auto-allow (provably safe reads and reversible two-way doors)

- **Canonical script contracts (`plugin/lib/script-contracts.mjs` and `plugin/lib/cli-registry.mjs`).** Plain, non-redirected, non-piped invocations of trusted kit scripts (`project-map.mjs get|resolve|missing|doctor|explain|schema|discover`, `project-state.mjs get`, `pending.mjs list`, `evidence.mjs check`, `infra-run.mjs read|preview`, `github-write.mjs --dry-run`, `publish-batch.mjs --summary|--moves`, `outbox.mjs summary|list`, `undo.mjs list`, `approval-load.mjs`, `pr-execution-surface.mjs`, `pr-env-names.mjs`, `labels.mjs`, `dual-host-smoke.mjs check`, `prior-art-sweep.mjs --list-domains`, and repo-local `kit-ctl.mjs check|inspect|trace-slice|adr|impact|audit` without `--repo`) return explicit `allow`; mutating verbs (`outbox.mjs stage|clear`, `draft-lint.mjs pr-comment|carry`, `doc-comment-file.mjs post`) are excluded from read-only contracts, and strict flag schemas (`plugin/lib/cli-flags.mjs`) fail closed on unknown or incomplete flags.
- **Two-way workflow moves (`--moves` + `plugin/lib/undo.mjs`).** In `standard` and `light` modes (`gates.approvals`), tracker status/assignee updates and `github-write.mjs pr-body` updates run directly through `plugin/scripts/publish-batch.mjs` `<batch.json> --moves "<summary>"` without prompting, recording reversible rollback snapshots under `<state>/undo/` (`plugin/scripts/undo.mjs` `list|pop`). Only `strict` mode holds `--moves` behind an `[AP-<8hex>]` card.
- **Clean feature-branch git pushes and draft PRs.** Pushing a clean non-protected feature branch free of secret-shaped strings and opening a `--draft` PR (with a verified `app-run` record where required) pass without prompting.

### Tier 1 — Agent-facing denies (fixable by the agent without asking the user)

- Sloppy command wrappers around kit publish/infra scripts (`hiddenPublish`), `Bash`/`ctx_execute` edits on `infra.json` or project maps (use `Edit`/`Write` or `project-map.mjs set`), unbounded `>512 KB` data/index or `>2 MB` source reads (`context-firewall-gate.mjs`), comments in source code (`no-comments-gate.mjs`), and unquoted publish payloads (`publish-quote-gate.mjs`) return `deny` with recovery instructions directed at the agent.

### Tier 2 — One-way doors (`plugin/lib/action-grant.mjs` and `plugin/lib/outbox.mjs`)

Irreversible or shared-state actions (`publish-batch.mjs --shows`, `gh pr merge`, `gh pr ready`, non-draft base retargets, protected or secret-bearing `git push`, `infra-run.mjs run`, `release.mjs`, and guarded profile/settings/tier-lowering edits) pass through `holdOrAllow`:

1. **User-provenance turn intent (`userTurnAuthorized`).** If the human prompt opening `currentTurn` (`isUserPrompt`, rejecting tool outputs, assistant text, negated clauses, subagents, and nested child invocations carrying `TEDY_TURN_LINEAGE`) explicitly names `merge #N` / `--merge`, `ready #N`, `release vX.Y.Z`, or `publish-approval ask`, that exact target is authorized once in that turn.
2. **Pre-staged and auto-staged `[AP-<8hex>]` tokens (`STAGED_TTL_MS` = 7 days, `GRANT_TTL_MS` = 15 minutes).**
   - `publish-batch.mjs <batch.json> --summary` and `plugin/scripts/outbox.mjs` `stage --cmd "<cmd>"` pre-stage actions in `<state>/grants/staged/AP-<8hex>.json` with a 2-line blast radius (sanitized through `collapseDisplayPadding` in `plugin/lib/unicode-safety.mjs` to defeat bidi, invisible-char, and whitespace-flood spoofing); unstaged attempts auto-stage and return `deny` naming `[AP-<8hex>]` (or park into `<state>/grants/outbox/` during autonomous sessions).
   - Approving the `(Recommended)` option in `AskUserQuestion` (Claude) or `ask_question` (Antigravity) triggers `PostToolUse` (`recordActionGrants`), promoting staged items into one-use SHA-256 grants bound to `cwd`, exact command/edit input, and SHA-256 digests of every referenced draft/batch/preview file. Mutating any referenced file invalidates the grant, and any failed `publish-batch.mjs` execution revokes remaining grants for that session (`revokeSessionGrants`, keeping unrelated named sessions intact) both inside `plugin/lib/publish-batch.mjs` and in `PostToolUse` (`plugin/lib/push-report.mjs` / `plugin/lib/antigravity-hook.mjs`).
   - Selecting the 30-minute lease option on a non-prod `infra-run.mjs run` target (single command or homogeneous `outbox.mjs stage` bundle sharing one `<map>/<env>`) mints a 30-minute `<session>:<map>/<env>` lease (`LEASE_TTL_MS`); mixed or `prod` targets never lease.

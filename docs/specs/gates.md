# Living specification: Execution and lifecycle gates

This page states the current contract of every hook and gate in `tedy-kit`. Historical rationale lives in `docs/adr/` (notably [ADR 0001](../adr/0001-re-architecture-consolidation.md), [ADR 0040](../adr/0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md), [ADR 0060](../adr/0060-host-pull-request-and-issue-writes-are-refused-and-three-read-forms-pass.md), [ADR 0064](../adr/0064-deferred-host-writes-duplicate-flags-ssh-secrets-and-ctx-paths-are-held-and-pure-reads-pass.md), [ADR 0066](../adr/0066-cross-host-antigravity-hardening-and-mechanical-prior-art-sweep-receipts.md) and [ADR 0067](../adr/0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md)). Any change that adds, modifies or removes a gate updates both `kit.manifest.json` and this specification.

## Dispatch architecture

- **Single binary `PreToolUse` dispatcher.** `plugin/hooks/hooks.json` routes Claude Code `PreToolUse` through `plugin/scripts/gate-dispatch.mjs` (`plugin/lib/gate-dispatch.mjs`) with `onFailure: "block"`, and Antigravity's root `hooks.json` routes `PreToolUse` through `plugin/scripts/antigravity-hook.mjs` (`plugin/lib/antigravity-hook.mjs`), which normalizes CLI, ACP and Desktop IDE tool calls into `dispatchPreToolUse`.
- **Binary output only (`allow` or `deny`).** Neither dispatcher ever emits `permissionDecision: "ask"` or `force_ask`. Unreadable hook input, malformed JSON, empty tool names or uncaught exceptions fail closed with a JSON `deny`.

## `PreToolUse` gate order (`GATES_IN_DISPATCH`)

1. `plugin/gates/no-comments-gate.mjs` — denies source-code edits (`Edit`, `Write`, `MultiEdit`, `write_file`, `edit_file`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`) that add non-directive comments when `gates.noComments` is active.
2. `plugin/gates/context-firewall-gate.mjs` — denies unbounded `Read` (`read_file`, `view_file`, `read_many_files`) or shell `cat`/unbounded `head`/`tail` dumps on files exceeding 2 MB, returning bounded read alternatives.
3. `plugin/gates/git-gate.mjs` — parses shell and `ctx_execute` commands (`plugin/lib/shell-segments.mjs`), blocks unreadable shell forms, enforces `--draft` on PR creation (`gates.draftPrOnly`), requires an `app-run` record or explicit `--allow-no-app-run` on mapped app PRs, scans pushed patches for secrets and `.claude`/`settings.local.json` leaks (`plugin/lib/pushed-claude-settings.mjs`), blocks direct writes to GitHub (`gates.ghWrites`), and routes one-way git/PR actions (`merge`, `ready`, protected/force push, `stash drop/clear`) to `holdOrAllow`.
4. `plugin/gates/infra-gate.mjs` — refuses direct cloud/cluster/deploy mutations outside `plugin/scripts/infra-run.mjs` and holds one-way `infra-run.mjs run` calls unless backed by a grant or non-prod lease.
5. `plugin/gates/profile-guard-gate.mjs` — hard-denies any read, search, edit or shell access to `<state>/grants/`, and holds edits to `<profile>/{config.json,rules.md}`, Claude/Antigravity settings and `GEMINI.md`/`tedy-rules.agy.md`, workspace `.agents`/`.agent`/`_agents`/`_agent` hook/plugin configs, `release.mjs`, `tedy-kit-release`, deploy-tier records, kill switches, and weakening map edits (including lowering `domain_profile` or `topology` in `plugin/lib/deploy-tier-edits.mjs`).
6. `plugin/gates/tracker-token-gate.mjs` — denies tool or shell reads of tracker credential files and direct writes to tracker hosts outside registered tracker CLIs.
7. `plugin/gates/infra-secrets-gate.mjs` — denies tool or shell reads of `<state>/infra-secrets/` and personal verify-secret files.
8. `plugin/gates/reviewer-gate.mjs` — restricts `reviewer` (`tedy-reviewer`) subagents to read-only file, Figma and shell commands (allowing safe named-remote `git fetch` and `domain-check.mjs scan` without `--repo`).
9. `plugin/gates/tester-gate.mjs` — confines `test-runner` (`tedy-test-runner`) writes to evidence folders and isolated verify worktrees while forbidding commits, pushes, publishes and subagent spawns.
10. `plugin/gates/review-run-gate.mjs` — blocks executing untrusted code inside a PR review checkout (`.worktrees/pr-<N>`) until the exact head SHA is approved via `plugin/lib/review-run-approval.mjs`.
11. `plugin/gates/host-write-gate.mjs` — denies host MCP pull-request, issue, review and comment write tools (including deferred `tool_call` wrappers) while allowing read, link and watch tools.

## Library publish gate

- `plugin/gates/publish-quote-gate.mjs` (`shimmed: false`) runs inside `plugin/lib/github-write.mjs`, `plugin/lib/gdoc-comments.mjs`, `plugin/lib/figma-comments.mjs` and tracker CLIs before external writes when `gates.publishQuote` is on, verifying that every outgoing text was shown verbatim in the main session (including `send_to_user` in T3 Code, with a 120 ms transcript re-read on initial miss).

## Lifecycle hooks (`SessionStart`, `PreInvocation`, `PostToolUse`, `Stop`)

- **`SessionStart`** (`plugin/lib/session-hooks.mjs` and `handleSessionStart` in `plugin/lib/antigravity-hook.mjs`): injects profile warnings, approval mode notice, due research-agenda counts outside client projects, waiting drafts from `plans/drafts/`, and host-native `languageReminder`; on Claude `source: "compact"` also restores active `/tedy:*` role and reload hints.
- **`PreInvocation` (Antigravity only)**: inspects `lastUserInput` in O(1); when `<CONTEXT_SUMMARY>` appears on a main conversation, deduplicates by SHA-256 in `<state>/agy-compactions/<convId>.json` and injects the active role plus `languageReminder(..., "agy")` once per compaction.
- **`PostToolUse`**: `plugin/lib/push-report.mjs` reports dirty trees, comments or stray commits after `git push`; `plugin/lib/review-run-approval.mjs` records SHA-bound PR test approvals and mints `[AP-<8hex>]` action grants after `AskUserQuestion` / `ask_question`.
- **`Stop`**: `decideNudge` in `plugin/lib/session-hooks.mjs` nudges when a reply ends with an unasked prose decision question or leaves a previewed write unpublished (guarded on `stop_hook_active` in Claude and `fullyIdle`, `continuationActive` and `executionNum > 0` in Antigravity).

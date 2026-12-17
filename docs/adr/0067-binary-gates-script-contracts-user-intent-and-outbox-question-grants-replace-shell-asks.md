# 0067: Binary PreToolUse gates, script contracts, user-turn intent, and outbox question grants replace shell ask prompts

Status: accepted 2026-12-04 (user decisions: eliminate raw shell approval popups, stop asking for two-way or provably safe actions, turn agent-sloppiness asks into agent-facing denies, and route real one-way approvals through structured `AskUserQuestion` / `ask_question` cards with outbox batching across Claude Code and Antigravity). Amends [ADR 0002](0002-publishing-and-push-approval.md), [ADR 0012](0012-work-package-status-follows-pull-requests.md), [ADR 0022](0022-one-approval-per-publish-at-the-command-prompt.md), [ADR 0035](0035-approval-modes-and-one-approval-per-action.md), [ADR 0044](0044-the-git-gate-holds-local-commands-that-touch-state-every-session-shares.md), [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md), [ADR 0062](0062-a-text-shown-through-the-hosts-send-to-user-tool-counts-as-shown.md), [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md) and [ADR 0066](0066-cross-host-antigravity-hardening-and-mechanical-prior-art-sweep-receipts.md). Refined by [ADR 0068](0068-semantic-antigravity-compilation-compaction-role-recovery-dual-host-metrics-and-live-contract-smoke.md) and extended by [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md) (`script-contracts.mjs` `kit-ctl` and redirect hardening) and [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md) (`cli-registry.mjs` unified capability table and 8 gate friction fixes) and [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md) (homogeneous `stageBundle` non-prod 30-minute leases and literal-concat `<state>/grants` hardening) and [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md) (main-agent `auto_approve`, `512 KB` data/index cap, and `[AP-<8hex>]` `publish-quote-gate` wording) and [ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md) (per-`cwd` `_active.json` outbox scoping and safe `"default"` staging without cross-session hijacking) and [ADR 0092](0092-canonical-action-grant-fingerprints-outbox-quoting-and-ipv4first.md) (strict-allowlist shell canonicalization in `actionFingerprint`, `outbox.mjs stage --` quote preservation, and default `ipv4first` DNS across REST and batch clients) and [ADR 0093](0093-unhobbling-denial-contracts-reviewer-cwd-and-prompt-hygiene-audit.md) (aligning remaining gate, skill, and tracker approval copy with `[AP-<8hex>]` one-way doors) and [ADR 0099](0099-merge-approval-ergonomics-user-intent-ready-merge-bundling-and-moves-split.md) (natural-phrasing multi-PR user intent, implied draft `ready` for explicit `merge`, same-PR `ready && merge` pairing, `outbox.mjs stage --` multi-command guard, and mixed `--moves` batch split hints).

## Context

1. **Measured approval fatigue on the maintainer's machine (2026-12-01 to 2026-12-04).** `gate-log.jsonl` recorded 221 hook `ask` prompts in four days alongside 44 `github-write.mjs … --dry-run` prompts from `permissions.ask` (`~65` raw shell prompts per day):
   - `121` (`55%`) came from `profile-guard-gate` on `node` / `python3` one-liners or helper scripts reading project maps or `settings.json` (`95` inline reads fixed in `v0.39.0`, `26` argv script reads still prompting because `changesTiers` checked argv tokens before `namesInCode`, and `project-map.mjs` lacked a `get` subcommand);
   - `44` came from `Bash(*github-write.mjs*post*)` matching read-only `--dry-run` checks, plus `Bash(*infra-run.mjs* read *)` matching already-verified `R0`/`R1` read probes;
   - `41` came from two-way workflow updates (`tracker set status/assignee` and `github-write.mjs pr-body` with verified work-package references, even though `git-gate` already allowed `gh pr edit --body-file` without a prompt);
   - `19` came from gates asking the human to excuse agent command-shape mistakes (`pr-create` without an `app-run` record, wrapped kit script invocations, and undiffable `Bash` edits on maps instead of `Edit`/`Write`).
2. **Wrong approval medium in T3 Code and CLI.** Both Claude Code `permissions.ask` rules and hook `permissionDecision: "ask"` (`force_ask` on Antigravity) render a raw shell-command approval widget (`cd … && node …/publish-batch.mjs …`). The user reported never reading raw script boxes and reading only structured `AskUserQuestion` / `ask_question` cards. By Claude Code's documented precedence, any `Bash(...)` rule in `permissions.ask` forces that raw shell prompt even when a hook returns `"allow"`.
3. **Unbounded file reads bloated transcripts past V8's string limit.** Five session transcripts reached 381 MB to 554 MB from unbounded file/log reads, crashing `approval-load.mjs` with `ERR_STRING_TOO_LONG`.

## Decision

1. **Binary `PreToolUse` dispatcher (`allow` / `deny` only) and zero `Bash` `permissions.ask` rules.**
   - `plugin/hooks/hooks.json` routes `PreToolUse` through a single fail-closed `plugin/lib/gate-dispatch.mjs` (`plugin/scripts/gate-dispatch.mjs`) process (`onFailure: "block"`) shared with `plugin/lib/antigravity-hook.mjs`, cutting per-Bash spawns from up to 8 Node processes to 1.
   - `plugin/lib/publish-approval-settings.mjs` retires the 31 `Bash(*...mjs*)` ask rules (`RETIRED_ASK_RULES`) and installs `permissions.deny` guards (`Read`, `Edit`, `Write`) on `<state>/grants/**`, backed by a hard `deny` in `plugin/gates/profile-guard-gate.mjs` across `Read`, `Grep`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `Bash`, `Monitor` and `ctx_execute` covering grants, `staged/`, `outbox/` and `turn-intents/`. Neither Claude Code nor Antigravity hooks ever emit `permissionDecision: "ask"` or `force_ask`.
2. **Tier 0 Auto-Allow (`Build the Lever`, `script-contracts`, Two-Way Doors, and `undo.mjs`).**
   - `plugin/lib/project-map.mjs` (`get [<name>] [<dot.path>] [--raw]`) reads any map field directly, and `plugin/gates/profile-guard-gate.mjs` defers non-redirected interpreter script operands to `namesInCode` (`stripReadCalls`).
   - `plugin/lib/script-contracts.mjs` returns explicit `allow` on canonical read, preview, `--dry-run`, `infra-run.mjs read|preview`, `publish-batch.mjs --summary|--moves`, `outbox.mjs` and `undo.mjs` invocations.
   - `plugin/lib/publish-batch.mjs` (`--moves`) covers tracker `status`/`assignee` moves and `github-write.mjs pr-body` in both `standard` and `light` modes (only `strict` holds moves), recording local rollback entries in `<state>/undo/` (`plugin/lib/undo.mjs`, `plugin/scripts/undo.mjs` `list|pop`) across `plugin/lib/github-write.mjs`, `plugin/trackers/openproject/cli.mjs` and `plugin/trackers/github/cli.mjs`. Safe named-remote `git fetch` (`origin` / `upstream` without URL exfiltration or `+` local-branch refspecs) passes in `plugin/gates/reviewer-gate.mjs` and `plugin/gates/tester-gate.mjs`.
3. **Tier 1 Agent-Facing Denies (`context-firewall-gate.mjs` and sloppy command shapes).**
   - `plugin/gates/context-firewall-gate.mjs` (`plugin/scripts/context-firewall-gate.mjs`) denies unbounded `Read` (`read_file`, `view_file`, `read_many_files`) or shell full-file dumps (`cat`, unbounded `head`/`tail`) on files over 2 MB with concrete bounded alternatives, and `plugin/lib/approval-load.mjs` streams transcripts in chunks.
   - `Bash` / `ctx_execute` map edits (`UNDIFFABLE_TIER_REASON`), `gh pr create` without an `app-run` record (`--allow-no-app-run` after user question or `evidence.mjs`), wrapped publish/runner calls (`hiddenPublish`, `!call.plain`), and missing publish quotes return `deny` to the agent (with a 120 ms transcript re-read on quote misses in `plugin/gates/publish-quote-gate.mjs` before denying).
4. **Tier 2 One-Way Doors (`action-grant.mjs` + `outbox.mjs` + `PostToolUse` SHA-256 grants).**
   - Every remaining one-way door (publishing external comments/tasks via `publish-batch.mjs --shows`, `gh pr merge`/`ready`/non-draft base retarget, protected or secret-bearing `git push`, `infra-run.mjs run`, `release.mjs`, and guarded config/settings/tier-lowering edits) passes through `holdOrAllow` in `plugin/lib/action-grant.mjs`:
     1. **User-provenance turn intent:** if the human prompt opening `currentTurn` (`isUserPrompt`, never tool results, assistant text, or negated clauses) explicitly names `merge #N` / `--merge`, `ready #N` or `release vX.Y.Z`, it authorizes that exact target once in that turn with zero prompts.
     2. **One-use SHA-256 grant or 30-minute non-prod lease:** `PostToolUse` on `AskUserQuestion` / `ask_question` (`plugin/lib/review-run-approval.mjs` and `plugin/lib/antigravity-hook.mjs`) inspects `[AP-<8hex>]` tokens in answered questions; selecting the `(Recommended)` approve option promotes `<state>/grants/staged/AP-<8hex>.json` (or all items of a staged Outbox bundle) to `<state>/grants/` bound to the exact SHA-256 of the command and every referenced draft/body/preview file, and selecting the 30-minute lease option on a non-prod `infra-run.mjs run` target writes a 30-minute `<session>:<map>/<env>` lease (`prod` never leases).
     3. **Auto-stage and Outbox:** `plugin/lib/publish-batch.mjs` (`--summary`) and `plugin/lib/outbox.mjs` (`plugin/scripts/outbox.mjs` `stage|summary|list|clear`) pre-stage `[AP-<8hex>]` with a 2-line code-computed blast radius so the happy path runs in one `AskUserQuestion` with zero `deny` bounce; an unstaged attempt auto-stages `[AP-<8hex>]` and denies with the exact `AskUserQuestion` instructions (or parks into `<state>/grants/outbox/` without stopping when the user's prompt sets an autonomous session phrase).

## Consequences

- Raw shell permission popups drop to zero on both Claude Code and Antigravity; routine reads, dry-runs, `pr-body` updates and tracker moves run uninterrupted with `undo.mjs` rollback records; multi-PR sweeps batch into one end-of-turn `AskUserQuestion` card.
- Because `permissions.ask` is removed in favor of `PreToolUse` + `<state>/grants/` protected by `permissions.deny` and `profile-guard-gate`, the local stop remains model-error and prompt-injection resistant (identical in class to `PreToolUse` `deny` under `bypassPermissions`), while server-side branch protection remains the hard boundary against a compromised UID.

## Prior art

- michael-denyer/pstack-claude (MIT, studied 2026-12-04, via github)
  - card: pstack-claude
  - https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/hooks/pre-tool-use.awk#L83 "if (script_contract(rel, runner, T, first + 1, n)) allow()"
  - Lesson: a `PreToolUse` hook that outputs only binary `allow` or `deny` and auto-allows canonical plugin script calls through an explicit argument contract eliminates shell approval prompts without opening arbitrary commands.
  - Taken: `script-contracts.mjs` and binary `allow`/`deny` output across `gate-dispatch.mjs` and `antigravity-hook.mjs`.
- cursor/plugins pstack (MIT, studied 2026-12-04, via github)
  - card: cursor-plugins-pstack
  - https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/poteto-mode/worker.md#L7 "Never call a tool that shows a person a question."
  - Lesson: reversible work and missing CLI levers (`Build the Lever`) should be handled by deterministic subcommands and optimistic execution, pausing only at irreversible external doors or parking them during autonomous runs.
  - Taken: `project-map.mjs get`, two-way `--moves` with `undo.mjs`, and autonomous session outbox parking. Not taken: opening PRs ready for review or posting external comments without approval.
- mattpocock/skills (MIT, studied 2026-12-04, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/misc/git-guardrails-claude-code/scripts/block-dangerous-git.sh#L8 "git reset --hard"
  - Lesson: shell guardrails block (`exit 2`) or pass (`exit 0`) rather than dumping shell prompts on the user, and PR actions separate two-way doors from one-way doors with explicit blast radius.
  - Taken: two-way versus one-way door split and 2-line computed blast radius on `outbox.mjs` and `publish-batch.mjs --summary`.
- openai/codex (Apache-2.0, studied 2026-12-04, via github)
  - card: openai-codex
  - https://github.com/openai/codex/blob/828fa3c2d43427c29213560df861468ae7a10081/codex-rs/app-server/tests/suite/v2/guardian_goal_tests.rs#L10 "automatic goal is not authorization"
  - Lesson: an explicit command in the user's own prompt (`origin == "user"`) already carries human authorization for that target, whereas model- or tool-originated text never does.
  - Taken: `userTurnAuthorized` in `action-grant.mjs` reading only non-negated `isUserPrompt` entries of `currentTurn`.
- aaif-goose/goose (Apache-2.0, studied 2026-12-04, via github)
  - card: aaif-goose
  - https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_store.rs#L15 "context_hash: String, // Hash of the tool's arguments/context to differentiate similar calls"
  - Lesson: binding grants to a hash of tool arguments plus referenced context with optional TTL expiry allows scoped non-prod session leases without weakening prod one-for-one checks.
  - Taken: SHA-256 `action-grant.mjs` records and 30-minute non-prod `infra-run` leases.
- ak-engineer (proprietary (installed), studied 2026-12-04, via local)
  - ~/.agentkit/adapters/claude-code/engineer/rules/review-audit-self-decision.md:33
  - Lesson: bounding oversized file/log reads at `PreToolUse` with concrete narrowed alternatives prevents multi-hundred-MB transcript blowups without prompting the user, while model-writable `APPROVED:` path prefixes fail as a trust boundary.
  - Taken: `context-firewall-gate.mjs` (>2 MB unbounded read deny with bounded strategy) and `--merge` user-flag intent. Not taken: model-written `APPROVED:` markers or fail-open `exit(0)` error catches.
- Claude Code documentation, Manage permissions (Anthropic, studied 2026-12-04, via web)
  - https://code.claude.com/docs/en/permissions "PreToolUse hook decisions don't bypass permission rules."
  - Lesson: keeping `Bash(...)` entries in `permissions.ask` forces a raw shell prompt even when a `PreToolUse` hook returns `allow`, whereas removing `permissions.ask` and enforcing in `PreToolUse` stops blocked commands without raw shell prompts.
  - Taken: retiring `KIT_PUBLISH_ASK_RULES` and `KIT_INFRA_ASK_RULES` from `settings.json` and enforcing in `gate-dispatch.mjs`.
- Anish Moonka on Claude Code permission prompts (X post, studied 2026-12-04, via x)
  - https://x.com/anishmoonka/status/2036515888296501267 "Claude Code asked one developer for permission 47 times in a single work session. He said yes every time without reading."
  - Lesson: frequent shell permission prompts induce reflex rubber-stamping rather than human review.
  - Taken: reserving prompts exclusively for one-way doors presented as structured `AskUserQuestion` / `ask_question` cards.

position: approval-to-absent-user deviates: shell permissions.ask rules and PreToolUse ask prompts are replaced by binary PreToolUse allow/deny gates, PostToolUse AskUserQuestion SHA-256 grants, user-turn intent authorization, and outbox batching

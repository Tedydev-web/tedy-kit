# 0035: Approval modes, one approval per action, and a one-approval release

Status: accepted 2026-11-21 (user decision: `standard` as the default); amends the asking rules of [ADR 0002](0002-publishing-and-push-approval.md) and the next-step menu of the role skills, and keeps [ADR 0022](0022-one-approval-per-publish-at-the-command-prompt.md). Amended by [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) (PreToolUse gates become binary allow/deny and route one-way approvals through `[AP-<8hex>]` question cards and `outbox.mjs` instead of shell `ask` prompts; `strict`, `standard`, and `light` modes remain). Extended by [ADR 0122](0122-the-advised-option-is-one-the-agent-can-carry-out-and-a-count-shows-whether-it-helps.md) (which option a card advises, and a count of how often that advice is followed).

## Context

The user said the kit asks for more and more approvals.

The gate log and the Claude Code transcripts from 2026-11-16 to 11-20, counted once per tool_use id, show:
- 39 to 96 hook "ask" prompts a day. In the week from 2026-11-14:
  - profile-guard-gate 158;
  - `publish-batch.mjs` 128;
  - `gh pr merge` 32;
  - `gh pr ready` 12.
- 76 to 128 `AskUserQuestion` calls a day, counted once per tool_use id.
- From 2026-10-16 to 10-24 the rate was 0.08 to 0.35 calls per typed prompt. From 2026-11-17 to 11-20 it was 0.46 to 1.2.

Since 2026-11-01:
- **A question before a prompted command.** An `AskUserQuestion` came earlier in the same turn as:
  - 217 of 335 publish batches;
  - 50 of 77 merges;
  - 164 of 254 pushes;
  - 13 of 17 release-root checkouts.

  Each of these commands also had its own prompt. This is an upper bound on double approvals, because the earlier question may have been about something else.
- **The recommended option.** The user took it in 992 of 1,696 answered questions (58%):
  - publish 426 of 613;
  - next-step menus 126 of 272;
  - other decisions 440 of 811.

  So the remaining questions carry real information, and auto-accepting the recommendation would be wrong about four times in ten.

A hook "ask" does reach the user under `bypassPermissions`. A `claude -p` session in that mode had profile-guard's ask on a release-root checkout denied rather than run. The docs say `-p` denies exactly the calls that would prompt in an interactive terminal.

## Decision

1. **The mode lives in the profile config.** `gates.approvals` is `"strict"`, `"standard"` (the default) or `"light"`.
   - Any other value is a config error, and an unreadable config gives the all-gates-on switches, where the mode is `strict`.
   - SessionStart names the mode only when it is not `standard`.
2. **What `standard` does** (`plugin/shared/decision-points.md`, Approval modes):
   - Ask only for what the user must decide: a source conflict, a scope cut, an approach that is costly to undo, or another role's work. Put every open decision of a turn in one call.
   - Never ask before a command whose own permission prompt approves it.
   - Decide small, reversible choices and say what was chosen and why.
   - End a finished unit with its summary and one recommended next step instead of the `next.header` menu.
   - The role skills' next-step steps now defer to that file.
3. **What `strict` does:** it is `standard` plus the menu and a question before a push, PR, merge or release. This is the behaviour before this ADR.
4. **What `light` does:** questions are asked only for a conflict or a scope cut.
   - A batch whose every item only sets the status or assignee of one tracker item runs as `publish-batch.mjs <batch> --moves "<summary>"`. That form matches no `permissions.ask` rule, and git-gate allows it. (Amended 2026-12-14, user decision: the Accountable is a move too, because it is a reversible people field like the assignee.)
   - git-gate and the script both refuse `--moves` in any other mode, for any other item, or with a summary that differs. `--summary` prints the `--moves` form only when it applies.
5. **A release is one approval.**
   - `release.mjs --check vX.Y.Z` writes nothing.
   - `release.mjs vX.Y.Z` tags main, smokes the tag in a temporary worktree (npm test, plugin validate), pushes main and the tag, writes `release-tag`, and checks out the tag in the release worktree.
   - profile-guard asks once for it, naming the push and the live-root move. Its git commands run as child processes, so no gate asks again.
6. **Measurement.** `approval-load.mjs [--days N]` prints hook asks per day and per gate, `AskUserQuestion` calls and questions, and typed prompts, as a report only, to run weekly and compare before and after a mode change.

## Consequences

- **A wrong reversible choice surfaces later.** In `standard` it is noticed after the fact, not before. The reply names every choice so the user can undo it.
- **Rule 25 is relaxed for `light` only.** In `light`, a tracker status, assignee or accountable move is not approved at a prompt. It stays a mode the user picks; the default keeps the prompt.
- **`release.mjs` hides its pushes from git-gate.** Its pushes have a fixed shape (`origin main`, `origin <tag>` from the development clone), and the profile-guard prompt names them. The release worktree itself is refused as a source.
- **Interactive approval is still not tested live.** Whether a `PermissionRequest` hook could approve an explicit ask-rule match is untested. The kit does not rely on it.

## Prior art

- Claude Code permission modes (Anthropic docs, studied 2026-11-21, via web)
  - https://code.claude.com/docs/en/permission-modes "Claude Code doesn't auto-approve the following in any mode, including `bypassPermissions`"
  - https://code.claude.com/docs/en/permissions "Rules are evaluated in order: deny, then ask, then allow. The first match in that order determines the outcome, and rule specificity doesn't change the order."
  - Lesson: a named mode is chosen once, and explicit ask rules are the checkpoint for an irreversible action.
  - Taken: the mode switch, and ask rules as the one approval. Not taken: auto mode, because the user already runs bypassPermissions, which prompts less, and auto mode lets a push and a PR through without a prompt.
- Anthropic engineering, How we designed Claude Code auto mode (Anthropic blog, studied 2026-11-21, via web)
  - https://www.anthropic.com/engineering/claude-code-auto-mode "in practice users accept 93% of them anyway."
  - Lesson: a prompt the user nearly always accepts buys little attention.
  - Taken: removing the asks that only confirm. Not taken: a classifier as the approver.
- Felt et al., How to Ask For Permission (HotSec 2012 paper, studied 2026-11-21, via web)
  - https://www.usenix.org/system/files/conference/hotsec12/hotsec12-final19.pdf "Conserve user attention, utilizing it only for permissions that have severe consequences."
  - Lesson: tier asks by severity and reversibility, and grant reversible actions with an audit trail.
  - Taken: the ask lists of `standard` and `light`.
- mattpocock/skills grilling (MIT, studied 2026-11-21, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/skills/productivity/grilling/SKILL.md#L24 "Word each question so \"yes\" accepts your recommended answer."
  - Lesson: put the open questions in one round and never ask the user for facts.
  - Taken: one call for every open decision of a turn.
- The kit's approval-fatigue research (kit research report, studied 2026-11-21, via local)
  - ~/Documents/workspace/plans/reports/research-261121-approval-fatigue-modes.md:145 "**ak-cook keeps going by default.** It pauses only for a changed product decision, an unauthorized destructive action or an evidenced blocker (`skills/ak-cook/SKILL.md:21-23,58-62`)."
  - ~/Documents/workspace/plans/reports/research-261121-approval-fatigue-modes.md:70 "| publish-batch | 217 | 335 |"
  - Lesson: AgentKit continues within the authorized scope and stops only at its risk tier, and most of the kit's gated commands already had a question before their own prompt.
  - Taken: the `standard` ask list, and no question before a prompted command.
- Anish Moonka on Claude Code permission prompts (X post, studied 2026-11-21, via x)
  - https://x.com/anishmoonka/status/2036515888296501267 "Claude Code asked one developer for permission 47 times in a single work session. He said yes every time without reading."
  - Lesson: repeated prompts train an approval reflex, not review.
  - Taken: fewer, higher-stakes asks.

position: none (no position page covers approval frequency)

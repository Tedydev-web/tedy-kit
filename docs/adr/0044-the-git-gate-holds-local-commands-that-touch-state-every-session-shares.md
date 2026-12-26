# 0044: The git gate holds local commands that touch state every session shares

Status: accepted 2026-11-23 (user decisions: the narrow form chosen over a wider list of destructive commands; the five-line plan approved with a refusal for an unnamed stash and a question for the rest). Amended by [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) (shared-state commands are held via `[AP-<8hex>]` question grants rather than shell `ask` prompts). Extended by [ADR 0127](0127-only-the-user-answers-a-card-and-a-push-or-a-removal-is-judged-by-what-the-command-will-do.md) (removing a worktree that holds the only copy of files under `plans/`).

## Context

The git gate holds what leaves the machine: a push to an integration branch, a history rewrite, a merge, a GitHub write. A local git command passes it. On 2026-11-23 a probe gave `evaluate` twelve local forms (`git stash`, `git stash drop`, `git worktree prune`, `git reset --hard`, `git clean -f`, `git branch -D` and others) and all twelve were allowed.

Two pieces of local state do not belong to one checkout. The stash list is one per repository, so every worktree and every session sees and can pop or drop the same entries. The worktree records are one per repository too, and `git worktree prune` deletes the record of every worktree whose folder is missing, whoever owns it. The kit works in several worktrees at once, with subagents inside them.

On 2026-11-11 a reviewer subagent ran `git worktree prune` on the real repository; nothing was lost that time. From 2026-11-17 the briefs handed to subagents carry "Never run `git worktree prune`" and "never use a bare `git stash`" as prose. The maintainer's session transcripts from 2026-10-01 to 2026-11-23 (1,713 files) hold 244 distinct Bash calls that mention a stash or a worktree prune. Replayed through the gate before and after this change, 85 moved from allowed to refused (an unnamed stash, 48 of them inside subagents), 25 moved from allowed to a question (prune, drop or clear, 9 inside subagents) and no other verdict changed. No call was found that lost work.

## Decision

1. **An unnamed stash is refused.** `git stash` with no subcommand, with `push` or with `save`, and without a message (`-m`, `--message`, or the positional message of `save`), is refused. The refusal names the two ways to keep the work: `git stash push -m <tag>` restored with `git stash apply`, or a WIP commit on the branch. A refusal costs the user no question, and the agent has a form to move to.
2. **Three commands ask.** `git worktree prune` (not with `-n` or `--dry-run`), `git stash drop` and `git stash clear` ask the user, because none has a safe form to move to: each deletes shared state by design.
3. **Always on.** There is no setting for it. The class is read through `-C`, global options and the wrappers the push gate already reads.
4. **Everything else stays open.** `git reset --hard`, `git clean -f`, `git branch -D`, `git commit --amend`, `git stash pop` and `git checkout -- <path>` pass as before. They act on one checkout, the dev skill uses several of them on its own worktree, and no incident here involves them. An observed loss reopens this.
5. **Review on 2026-12-07.** Count the gate's rows for this class in the gate log. If `git stash drop` of a named entry asks more than ten times a week, let a drop that names its entry pass.

## Consequences

- Dropping one's own named stash now asks. A WIP commit avoids the question, and the refusal says so.
- One entry of an earlier gate review's list of everyday commands is reversed: `git stash && git checkout -b <branch>` was expected to pass and is now refused, and its named form (`git stash push -m <tag> && git checkout -b <branch>`) passes (`plugin/tests/git-gate-review-probes.test.mjs`).
- No approval mode lowers these verdicts; the `approvals` setting touches only status moves in a publish batch.
- The oracle test runs its 213 command forms with `git stash` and with `git worktree prune` in place of the push. Wherever bash or zsh runs the command, the gate holds it, except the three heredoc forms already known for the push.
- A command inside a script file passes, as it does for a push. The gate reads command text and stays friction against an honest mistake, not a boundary.
- A question raised inside a subagent depends on the host showing it to the user. That was not probed for this change.

## Prior art

- mattpocock/skills (MIT, studied 2026-11-23, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/docs/engineering/implement.md#L57 "so worktrees alone do not fix the stash case"
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/skills/misc/git-guardrails-claude-code/scripts/block-dangerous-git.sh#L8 "git reset --hard"
  - Lesson: sessions that shared one checkout lost a stash and amended each other's commits, and separate worktrees did not protect the stash; the project's own hook blocks nine destructive commands by substring.
  - Taken: decisions 1 and 2, for the two pieces of state that worktrees share. Not taken: the substring match, which a second space walks past, and the wider list of commands (decision 4).
- NousResearch/hermes-agent (MIT, studied 2026-11-23, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/pull/103492 "318 of 323 retries succeeded by rewording the same command"
  - Lesson: an agent that is refused rewords and tries again, so a refusal works where the reworded command is the one wanted, and only teaches evasion where every form does the same harm.
  - Taken: the split between decision 1 (refuse and name the form to use) and decision 2 (ask). Not taken: a table of dangerous patterns.
- u/Far_Business4773 on r/ClaudeCode (Reddit post, studied 2026-11-23, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1wg1vky/i_tried_40_ways_to_make_my_coding_agent_rewrite/ "40 tool calls, fed to the hook the way Claude Code feeds them (JSON on stdin), no model, no native deny list, just the script."
  - Lesson: a command hook is measured by replaying command forms through it with no model involved, and it never reads an opaque script.
  - Taken: the oracle run in Consequences as the check of this change. Not taken: a claim that the gate bounds crafted input.

position: enforcement-gates conforms

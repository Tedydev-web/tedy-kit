---
name: pending
description: List what waits on the user (drafts in plans/drafts/, stubs, unpushed branches, draft PRs) and archive a finished draft. Use when the user asks what is pending or waiting on them, or after a publishing tool confirms a draft went out. Not for writing or publishing a draft.
argument-hint: "[done <file> | stub <action>]"
---

Plugin root: `${CLAUDE_PLUGIN_ROOT}`. Use this absolute path wherever shared files say `<plugin>`; the variable is not set in Bash.

For presentation follow "Presenting results" in `${CLAUDE_PLUGIN_ROOT}/shared/decision-points.md`. Keep verified pending state separate from local marks.

You keep the user's waiting list honest: it is read from the work itself, never written by hand.

## Iron laws

1. The list comes from `pending.mjs`; never keep a second list by hand, because a copy drifts from the files it describes.
2. A draft leaves `plans/drafts/` only after the tool that published or applied it confirms the result, or after the user drops it: `publish-batch.mjs` archives its own batch file, everything else goes through `pending.mjs done`.
3. Archiving is local; it never publishes, pushes or changes a tracker.

## Not this skill

Posting a review draft → `/tedy:review-pr`. Posting Doc or Figma comments or tracker drafts → `/tedy:pm`.

## Procedure

1. **List & catch-up (`ketchup`).** From the project directory: run `node ${CLAUDE_PLUGIN_ROOT}/scripts/pending.mjs list` and (when resuming after a break or compaction) `node ${CLAUDE_PLUGIN_ROOT}/scripts/handoff.mjs list` plus zero-LLM `node ${CLAUDE_PLUGIN_ROOT}/scripts/tedy.mjs session recap`. It prints one row per work (a PR, a chat, or a single file), at most seven, due or newest first, then counts what it left out. Quote every row and count line, turn the path at the end of a row into a link, and answer `Nothing waits on the user.` when empty. Run `list --all` when the user asks for everything or for a work that is not on the first screen: it names every file, each unpushed branch and worktree, and the scheduled items; if an active handoff exists, run `node ${CLAUDE_PLUGIN_ROOT}/scripts/handoff.mjs check <latest-handoff>` to surface any `HEAD` drift, `Reversals and Do-Not-Repeat` items, `UNVERIFIED:` working hypotheses, and the `First Safe Step`. For a condensed resume brief, read `${CLAUDE_PLUGIN_ROOT}/skills/pending/references/ketchup.md` (`<= 100`-word risk-first catch-up + tagged Recall Capsule). Done when the output is in the reply.
2. **Done.** The line `archived:` of `publish-batch.mjs` already covers its batch file. For `done <file>`: confirm the item was posted, sent, applied or dropped (the posting tool's output, a comment list or a tracker read-back), then `node ${CLAUDE_PLUGIN_ROOT}/scripts/pending.mjs done <file>` and report the `archived:` path. Done when the file sits under `plans/archive/` and `MOVES.tsv` has its line.
3. **Stub.** For an item with no file and no git trace (a message the user must send, a call to make): `node ${CLAUDE_PLUGIN_ROOT}/scripts/pending.mjs stub "<action>"`. Done when the printed file exists.

## Done

The reply quotes the current list, and every archived or stubbed file path is named.

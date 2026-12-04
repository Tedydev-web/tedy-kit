# Work item status from PRs

The map's `tracker.flow` (`<plugin>/shared/project-map-schema.md`) says where each type goes; `op-status.mjs` decides from facts: every PR whose body links the work item, only those into the repo's integration branch, and the author's project roles. It moves forward only, a revert is the only way back, and a status outside the flow (On hold, Blocked, Rejected…) is a person's choice it leaves alone.

## Steps

A map without a tracker has nothing to move: `op-status.mjs` says so in one line, and these steps are skipped.

1. From the checkout of a map repository: `node <plugin>/scripts/op-status.mjs plan <id>... [--started] [--merging <PR number>]`. `--started` when the work begins and no PR exists yet; `--merging <n>` previews the status as if PR `<n>` of this checkout were merged.
2. A `skip:` line goes into the reply as one line; never force it. A skip saying the type has no flow in the map is a gap, not a decision: ask that type's flow once, as "Filling a gap mid-task" in `<plugin>/shared/setup-flow.md` says, write it with `project-map.mjs set`, and plan again.
3. For each printed `set` command, run it without `--apply` and quote its preview line. A work item with several `set` lines (a `merged` list such as `["Fixed (Dev Done)", "Closed"]`, because the tracker allows no shortcut) previews only its first: the later steps fail the form until the one before them is saved.
4. For each `set` command, show its preview line as the item (`<plugin>/shared/decision-points.md`), then run the same command with `--apply --lock <n>` through `publish-batch.mjs` (`--moves` in `standard` or `light` mode with no prompt; `--shows` with `[AP-<8hex>]` in `strict` mode, per `<plugin>/shared/decision-points.md`). The later steps of one work item go into the same batch, in order, each at the lock its batch item carries (`<n+1>`, `<n+2>`… for a pack that locks on a version, the status of the step before for one that locks on the status, as its reference says), each shown as its `<from> → <status>` line; a lock that moved otherwise refuses that step and the ones after it. Holding in `strict` mode leaves the status as it is.
5. A work item handed back to its author (a tester's bug) shows the new assignee in the same preview line.

## Callers

- `/tedy:dev` step 3, when the work begins: `plan <id> --started`.
- `/tedy:dev` step 8, after the draft PR opens: `plan <id>`; its status preview lines are shown and their commands run before the next-step question.
- `/tedy:review-pr`, after a merge it was asked to make: `references/status-after-merge.md`.
- `merged-sweep.mjs` catches what happened outside the skills (a merge on GitHub, a revert) and prints the status changes as a ready batch for `publish-batch.mjs` (`/tedy:review-pr` step 1a).

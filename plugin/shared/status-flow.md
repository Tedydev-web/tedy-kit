# Work item status from PRs

The map's `tracker.flow` (`<plugin>/shared/project-map-schema.md`) says where each type goes; `op-status.mjs` decides from facts: every PR whose body links the work item, only those into the repo's integration branch, and the author's project roles. It moves forward only, a revert is the only way back, and a status outside the flow (On hold, Blocked, Rejected…) is a person's choice it leaves alone.

## Steps

A map without a tracker has nothing to move: `op-status.mjs` says so in one line, and these steps are skipped.

1. From the checkout of a map repository: `node <plugin>/scripts/op-status.mjs plan <id>... [--started]`, with `--started` when the work begins and no PR exists yet. It prints one `<from> → <status>` line per work item (with the new assignee when a tester's bug goes back to its author), then the command that makes every move it planned. An item it cannot read gets a `not planned:` line and makes the exit code 1; the command still holds for the others.
2. A `skip:` or `not planned:` line goes into the reply as one line; never force it. A skip saying the type has no flow in the map is a gap, not a decision: ask that type's flow once, as "Filling a gap mid-task" in `<plugin>/shared/setup-flow.md` says, write it with `project-map.mjs set`, and plan again.
3. Run the printed command as it stands, in the folder the plan ran in (`cd <folder> &&` in front when the shell stands elsewhere; a `strict` approval stays valid), then quote each `<from> → <status>` line in the reply. In `strict` mode it comes with an `[AP-<8hex>]`: quote the lines and ask once first (`<plugin>/shared/decision-points.md`); holding leaves the status as it is.
4. The run stops at the first step it refuses: the steps before it are written, also an earlier one of the same work item, and the ones after it are not. Plan the same ids again, in the folder of their project, when the item changed after the plan, the batch file is gone or the command ran in another project: what has moved is skipped. After any other refusal, such as `form errors`, quote it in the reply, say where the item stands now, and plan the ids after it.
5. `plan <id>... --merging <PR number>` previews the status as if that PR of this checkout were merged. It prints no command: plan again once the merge is done.

## Callers

- `/tedy:dev` step 3, when the work begins: `plan <id> --started`.
- `/tedy:dev` step 8, after the draft PR opens: `plan <id>`, then its command, before the closing reply.
- `/tedy:review-pr`, after a merge it was asked to make: `references/status-after-merge.md`.
- `merged-sweep.mjs` catches what happened outside the skills (a merge on GitHub, a revert) and prints the status changes with the command that makes them (`/tedy:review-pr` step 1a).

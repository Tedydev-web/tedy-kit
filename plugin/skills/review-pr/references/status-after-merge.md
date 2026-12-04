# Status after merge

## Sweep (step 1a)

Run from any directory the project map covers: `node <plugin>/scripts/merged-sweep.mjs`.

It finds the user's PRs opened, merged or reverted since the last sweep whose body links a work item (in its tracker reference's form) assigned to the user, plans each work item from all of its PRs (`<plugin>/shared/status-flow.md`), writes a ready batch with one `set … --apply --lock <n>` item per work item to `plans/drafts/<stamp>-status-from-prs.json`, and prints an `update #<id> …` line per work item, `batch: <path>` and the `publish-batch.mjs <path> --summary` command. It never blocks the review. When it printed a batch, run that `--summary` command, show each `update` line as the item (through `send_to_user` in T3 Code; `<plugin>/shared/decision-points.md`) and run the `--shows` (or `--moves` in `light` mode) command it prints in a later message of the same turn; its permission prompt is the approval. Then `pending.mjs done <path>`. A "No" leaves the statuses as they are and the batch in `plans/drafts/`; a `set` refused because the work item moved past its lock needs the sweep's plan again (`<plugin>/shared/status-flow.md`).

## Merge step (step 12)

When a re-review of a teammate's PR leaves no finding, every review thread is resolved, `gh pr checks <n>` passes and the PR is not a draft:

0. Run the Env names check of `stack-checks.md` again on the head being merged. A name an environment's store still lacks is shown first in the reply, with its `secret set` stub; the merge waits until the user has set it or says to merge without it.
1. From the reviewed repo: `node <plugin>/scripts/op-status.mjs plan <id>... --merging <n>` for every work item the PR body links, then each work item's first printed `set` command without `--apply`, quoting its preview line (`<plugin>/shared/status-flow.md` step 3).
2. No `AskUserQuestion` in `standard` or `light` mode (ADR 0022; `strict` mode asks first per `<plugin>/shared/decision-points.md`). Show in the reply (or `send_to_user` in T3 Code) the PR, its base branch, the merge method and every status preview line, then run `gh pr merge <n> --repo <owner/repo> --<method>` as a command of its own: one PR per command, with no `cd`, loop or other command in it, so its permission prompt shows exactly that merge; that prompt (git-gate's ask) is the one approval, and a "No" keeps the PR open. The method is the one the repository allows (`gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed`); when more than one is allowed, the method of its latest merged PRs.
3. Only after the merge command's output shows the PR merged: `op-status.mjs plan <id>...` again, each work item's first printed `set` command without `--apply`, then all status writes of the turn as one `publish-batch.mjs` run (`<plugin>/shared/status-flow.md` step 4), never `set --apply` on its own.
4. Report the merge commit and each work item's new status and assignee as the commands printed them; nothing is reported as merged or moved before its command has run.

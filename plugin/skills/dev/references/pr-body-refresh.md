# Refresh a PR body

When the work continues an open PR of the user's, compare the work item's `updatedAt` with the body's `Task read at`: newer means reconcile again (SKILL step 2) and refresh the body (below); a closed or rejected work item means stop and ask the user; a PR closed without merge means ask whether to drop the work item or open a new PR.

To refresh the body of the user's PR from its work item: write a new body with the PR-body command of the tracker reference (`<plugin>/trackers/<tracker.type>/reference.md`) into `<tmp>/pr-body.md`, show a line `PR #<pr> · body` and that file's text verbatim, with no command line (`shared/decision-points.md`), then run `github-write.mjs pr-body <pr> --body-file <tmp>/pr-body.md --repo <o/r>` through `publish-batch.mjs` (`shared/decision-points.md`).

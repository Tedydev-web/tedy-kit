# Scripted checks

The one list of project scripts that check code, and the rule that says when a run is green. A role adds only its trigger and whose consent it needs:

- `/tedy:dev` runs the whole list on its own commit (step 6).
- `/tedy:review-pr` runs only what the user's run answer allows, in the PR's review worktree (`<plugin>/skills/review-pr/references/checkout.md`), because the PR's scripts are code from someone else.

## The list

1. The repository's typecheck, lint and test scripts from `package.json`.
2. Its format script in check mode.
3. The map's `verify_gotchas` for that repository.

## Green

A test run meant to cover the change that executed 0 tests, or skipped a test in a file the change touched, is not green.

The app itself is not on this list: `<plugin>/shared/app-run.md` owns running it.

# Dev Anti-Rationalization Cases

| Thought | What happened |
|---|---|
| The PRD does not mention it, so it is out of scope | A feature was cut for that reason and had to be restored; the product's other apps shipped it |
| The external review is probably right; fix it now | The user asks to accept what is right and argue what is wrong; bot reviews have been wrong on several points |
| Typecheck passed locally, so the PR is fine | A commit took the `git rm` but left other edits unstaged; local checks passed on the working tree and the integration branch broke |
| The working agreement says one task, one PR, so open it | Draft PRs opened after the user asked only for a report had to be withdrawn |
| The fix is obvious, the test can come after | A test written after the code passed against the bug too |
| Loosen the assertion, the release is blocked | The weakened test shipped the bug it was written to catch |
| The spec never mentioned empty/null/duplicate inputs, so skip testing them | Every implementer shipped the same crash on spec-silent edge inputs; list up to 5 in `## Review Focus` and pin each with a red->green test |
| Round 1 fix missed; try a quick tweak right away | Guessing a second patch without loading `<plugin>/shared/root-cause-debug.md` masked the real fault and broke a sibling caller |

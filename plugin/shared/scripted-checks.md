# Scripted checks

The one list of project scripts that check code, and the rule that says when a run is green. A role adds only its trigger and whose consent it needs:

- `/tedy:dev` runs the whole list on its own commit (step 6).
- `/tedy:review-pr` runs only what the user's run answer or the user's rule allows, in the PR's review worktree (`<plugin>/skills/review-pr/references/checkout.md`), because the PR's scripts are code from someone else.

## The list

1. The repository's typecheck, lint and test scripts from `package.json`.
2. Its format script in check mode.
3. The map's `verify_gotchas` for that repository.
4. In the worktree (or reviewed repo), `node <plugin>/scripts/domain-check.mjs scan --base origin/<integration branch> --head HEAD` alongside `<plugin>/shared/domain-overlays.md` (`## 0` baseline Expand–Contract & Idempotency Key apply to `web2`, along with `## 5` Cross-Domain Verification Discipline, and profile sections layer on when `domain_profile` goes beyond `web2` or `topology: "multi-team"`; default `web2` rules cover Next.js, JWT, TMA, SQL/NoSQL, SSRF, CORS, IDOR, workflows and config weakening). Inspect every hit before marking green; exit 2 means the scan did not run.
5. In `/tedy:dev`, when the branch adds or changes `process.env` / `import.meta.env` reads or `.env*` template files, run `node <plugin>/scripts/pr-env-names.mjs origin/<integration branch> HEAD` in the worktree and update the nearest committed template (`.env.example`, `.env*.example`, `.sample`, `.template`, `.schema`, `.dist`) directly before opening the PR.

## Green

A test run meant to cover the change that executed 0 tests, or skipped a test in a file the change touched, is not green.

`/tedy:dev` also runs `node <plugin>/scripts/weakened-tests.mjs --base origin/<integration branch>` in its worktree (append `--require-diff` to fail closed on an empty `merge-base..HEAD` range). For new untracked red-step test files, freeze them right after seeing the red failure (`node <plugin>/scripts/weakened-tests.mjs --freeze <test-file>...`), so `--base` checks both committed test diffs and any post-red edits or deletions against the frozen SHA-256 baseline — transitively pinning imported local test helpers/fixtures/mocks globally while keeping production SUT files editable, and refusing or flagging `.gitignore`-hidden red tests or helpers (clear once done with `--clear-freeze`). It lists each committed test file the branch deleted, moved out of the test paths, left with fewer `expect`/`assert` calls, shadowed `expect`/`assert` primitives in, or gave a new `.skip`, `.only` or `.todo`. Each listed file is not green unless the commit message or the dev report names that file and why, such as a test removed with the code it covered, merged into another file, or a flaky test removed under `<plugin>/skills/dev/references/flaky-and-property-tests.md`; a file listed by mistake is restored in a new commit. The step 7 reviewer gets the list with each reason (`<plugin>/shared/reviewer-reply.md`). Exit 2 means the check did not run: say so, do not count it as green.

The app itself is not on this list: `<plugin>/shared/app-run.md` owns running it.

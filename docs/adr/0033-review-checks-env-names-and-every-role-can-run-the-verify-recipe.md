# 0033: Review checks env names against the example and the store, and every role can run the repository's verify recipe

Status: accepted 2026-11-19 (user decision); extends [ADR 0027](0027-dev-runs-the-app-review-converges-and-gates-may-observe.md), where only dev ran the app. Superseded in part by [ADR 0034](0034-the-pr-body-is-written-for-the-reviewer.md) (decision 5 PR-body line), amended by [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) (`tedy:test-runner` executes the verify recipe), and reversed in decision 4's file path by [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md) (`plugin/shared/running-the-app.md`).

## Context

- A teammate's PR that reads a new env name builds and deploys without it when the name never reached the environment's store, and a name left in `.env.example` after its last read went away misleads the next setup. review-pr checked neither.
- The user also runs DevOps for the project: the store (`pass`, synced to SSM or a Jenkins credential) is theirs to update before the merge, not the PR author's.
- A repository's verify recipe (`<main checkout>/.claude/skills/verify/SKILL.md`) drove the real app end to end, but only dev step 6 read it. Edge cases found in review, reconcile rows that need live behaviour, and a promote's smoke check were checked by hand on request.

## Decision

1. **Env names, base against head.** `pr-env-names.mjs` reads git objects only and compares the names code reads (`process.env.X`, `import.meta.env.X`) with every `.env` example file. Reads in a folder with no example of its own count for every example, since a shared package in a monorepo is bundled by each app. Only drift the PR caused is listed.
2. **Split by owner.** Example drift goes to the PR author as a finding. A new name the store lacks goes to the user only, under `Env store (user)` in the findings report, with a `/tedy:devops secret set` stub; it never becomes a PR comment. The store is read names only, as the devops `drift` command reads it. A map without `deploy.secrets` says the store was not checked.
3. **The merge waits.** The merge step runs the check again on the head being merged; a name a store still lacks is shown first, and the merge waits until the user has set it or says to merge without it.
4. **One recipe, every role.** `running-the-app.md` stays in dev's references, since dev's SKILL.md is at its size cap, and gains the other roles: review-pr under a new `run.app` answer to the run question, recorded by `review-run-approval` like `run.lint` and `run.all`, since the recipe's install step runs PR code; reconcile on `origin/<integration branch>` when code reading cannot settle an item; devops after a promote's smoke check, when the recipe can reach that environment.
5. **The app-run line is enforced.** The transcript of 2026-11-17 13:45 shows `/tedy:dev` in a client repository whose main checkout holds a recipe never opening `running-the-app.md` and opening a PR whose body listed tsc, prettier and vitest only. git-gate now refuses `gh pr create` in a repository with a recipe unless the body's `## Verification` section has `- App run: <what was seen>` or `- App run: none: <reason>`.

## Consequences

- The check sees direct reads only; a loader or schema (`env.X`, t3-env, zod), dynamic keys and destructuring are named as not checked.
- Running the check on a teammate's PR runs no PR code, so it needs no run question.

## Prior art

- dotenv-safe (MIT, studied 2026-11-19, via github)
  - card: rolodato-dotenv-safe
  - https://github.com/rolodato/dotenv-safe/blob/6e452c6075d5e01d993e800cbc780be47c14e07e/README.markdown#L4 "The names of the needed variables are read from `.env.example`, which should be commited along with your project."
  - https://github.com/rolodato/dotenv-safe/blob/6e452c6075d5e01d993e800cbc780be47c14e07e/README.markdown#L81 "If any variables are missing from the environment, a [`MissingEnvVarsError`](MissingEnvVarsError.js) will be thrown, which lists the missing variables."
  - Lesson: the committed example is the contract of names an environment must hold, checked by name and never by value.
  - Taken: the example as the contract and names-only comparison; not taken: failing at app start, since review wants the gap before the merge.
- dotenv-linter (MIT, studied 2026-11-19, via github)
  - card: dotenv-linter-dotenv-linter
  - https://github.com/dotenv-linter/dotenv-linter/blob/68abff5e1c0644651aec83618632d5a941fa1827/README.md#L130 "In addition, `dotenv-linter` can compare `.env` files with each other and output the difference between them:"
  - Lesson: a key diff between env files is the established shape of the check; it compares files, not code against files.
  - Not taken: file-to-file diff alone, because the drift a PR causes is between what the code reads and what the example lists.

- envradar announcement (proprietary post, studied 2026-11-19, via x)
  - https://x.com/chenzeling4/status/2043094389493301330 "envradar — Catch undocumented, unused, and drifting environment variables in your repo. Scans source code, .env files, Docker Compose, and GitHub Actions."
  - Lesson: practitioners treat undocumented, unused and drifting names as three separate findings from one scan of code and env files.
  - Taken: the three author lines (missing, added but unused, no longer read).

position: none (no position page covers env checks or app runs in review)

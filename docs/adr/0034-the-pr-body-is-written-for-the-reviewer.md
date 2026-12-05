# 0034: The PR body is written for the reviewer; the task and the evidence stay out of it

Status: accepted 2026-11-19 (user decision); supersedes the body rule of [ADR 0004](0004-pull-requests-follow-work-packages.md) and [ADR 0027](0027-dev-runs-the-app-review-converges-and-gates-may-observe.md) (the `## Verification` section) and decision 5 of [ADR 0033](0033-review-checks-env-names-and-every-role-can-run-the-verify-recipe.md) (git-gate's app-run line). Superseded in part by [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md).

## Context

- A body dev wrote on 2026-11-19 held 3,842 characters: the work item's title, goal, checklist, acceptance criteria and open questions (31%), a `## Verification` log of commands, counts and baselines (44%), and two sections the agent added on its own. It had no sentence on what the change does or why.
- The user found the task copy redundant for a reviewer, who opens the work item from its reference, and the verification log of no interest to anyone reading the PR.
- Three sources disagreed: the profile's PR style said the body is the single line `OP#<id>`, rule 21 asked the body to carry the goal, checklist and acceptance criteria, and the kit appended a `## Verification` section that git-gate, since v0.15.0, required an app-run line in.

## Decision

1. **The pack prints a header only.** `pr-body` prints the reference and `<!-- task read at <time> -->`, which GitHub does not render; the task text stays in the tracker. The read time keeps rule 24 working: a work item changed after the PR opened is still caught.
2. **Dev writes the rest for the reviewer.** Two to four sentences on what the change does and why, then a notes heading only when a reviewer or the merger must act: a flow not run, a known gap, an env name a store needs before the merge, a decision without a source.
3. **Evidence stays in the dev report.** Commands, counts, the app run and flaky or deleted tests are written to the dev report only. `github-write.mjs pr-body` no longer requires a `## Verification` section, and a ready PR takes any body that starts with the unedited header.
4. **git-gate drops the app-run line.** Whether the app ran is recorded in the dev report; nothing refuses a PR without it.

## Consequences

- Bodies opened before this change keep parsing: the tracker packs still read the old `Task read at` header.
- A skipped app run is no longer stopped by a gate; the dev report is the only record of it.

## Prior art

- Google engineering practices, Writing good CL descriptions (CC-BY-3.0, studied 2026-11-19, via web)
  - https://google.github.io/eng-practices/review/developer/cl-descriptions.html "**What** change is being made? This should summarize the major changes such that readers have a sense of what is being changed without needing to read the entire CL."
  - https://google.github.io/eng-practices/review/developer/cl-descriptions.html "If there are any shortcomings to the approach, they should be mentioned."
  - Lesson: a change description answers what and why for its reader and names its shortcomings; it is not a log of the checks that ran.
  - Taken: the what-and-why summary and a notes heading for shortcomings; not taken: background links in the body, since the work item reference already points to them.

no social prior art: 2026-11-19 x: "pull request description too long reviewers skip, keep PR description short what and why"; youtube: "how to write a good pull request description what and why reviewer"

position: none (no position page covers pull request bodies)

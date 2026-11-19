# Opening the PR

How dev step 8 opens a PR when the work has no work item, and which language the PR's own prose takes.

- **No work item yet.** Stop before the PR and ask: run `/tedy:pm` for one now, or open the PR without one, its body's first line the tracker reference's no-item line with the user's reason. git-gate denies a PR with neither in a project with a tracker.
- **No tracker.** In a project whose map has no `tracker`, skip `pr-body`; the body file holds only the Verification section below.
- **Language.** Prose you write into a PR body follows the map's `language.pr_body` (English when unset), such as the reason on the no-item line; the tracker's PR-body output stays as printed, because git-gate and the status sweep read its header.

## Verification section

Every PR body dev writes ends with a `## Verification` section, appended after the tracker reference's PR-body output (or as the whole body in a no-tracker project). It is the last section of the body and says how this commit was proven, from step 6:

- the typecheck, lint and test commands that ran, with their counts;
- the app flow that ran (`running-the-app.md`), as `- App run: <the flow that ran and what was seen>`, with a screenshot path when there is one, or `- App run: none: <reason>`; in a repository with a verify recipe git-gate refuses a body without this line;
- any flaky test, with both runs, and any test deleted, with its reason (`flaky-and-property-tests.md`);
- or `none: <reason>` for a part that did not run.

The heading stays in English, because `github-write.mjs pr-body` finds the section by it; the lines under it follow `language.pr_body`. The section holds no work item reference or link: the tracker reads links from the whole body. Commands and counts are enough; leave out full logs.

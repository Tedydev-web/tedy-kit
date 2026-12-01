---
name: laulauraluo/looks-good-to-ai
pinned: https://github.com/laulauraluo/looks-good-to-ai/tree/bc918e794bc22dececa5bc302f8575de5a07752a
license: MIT
studied: 2026-11-18
channel: github
domains: qa, governance
use-when: shaping a PR review skill for AI-written code, especially risk tiers, unit checks on changed constants and a scoped sign-off
verdict: IMPLEMENTED
stars: 93 (created 2026-10-23)
---

# laulauraluo/looks-good-to-ai

A prose skill: triage into Low, Medium or High, then run 1, 2 or all 3 jobs (fresh-context bug pass, context alignment, scoped sign-off). The screen row holds as a procedure. No script enforces the tier. One deviation from the screen: the "human aligns" step is written as agent commands (`git log -p`, `git log -S`, `grep -rn`), and the CI workflow runs every step with the agent alone.

## Evidence
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/skills/looks-good-to-ai/SKILL.md#L28-L31 "**High**: production behavior, data, security, money, anything hard to roll back. Run all three steps fully."
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/skills/looks-good-to-ai/SKILL.md#L37-L40 "Mark findings `CONFIRMED` when reproduced and `PLAUSIBLE` when not."
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/skills/looks-good-to-ai/SKILL.md#L47-L54 "Seconds vs. milliseconds and minutes vs. hours are the classic mix-ups, and they pass every test that doesn't hit the boundary."
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/skills/looks-good-to-ai/SKILL.md#L56-L62 "git log --grep=revert -i -- <changed files>      # was this tried and rolled back"
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/skills/looks-good-to-ai/SKILL.md#L82 "A signature with a stated scope is honest. A blanket approve is not."
- https://github.com/laulauraluo/looks-good-to-ai/blob/bc918e794bc22dececa5bc302f8575de5a07752a/.github/workflows/review.yml#L35-L39 "Post the finished report as a single PR comment with `gh pr comment`. Do not approve, request changes or push commits."

## Issues and changelog
- none read (9 issues and PRs, all docs, i18n, packaging or the reusable workflow; no failure reports)

## Lessons
- For each changed constant, write one line `name: old -> new (unit)` and check it against real traffic. Unit mix-ups pass every test that misses the boundary: touches plugin/skills/review-pr/references/stack-checks.md:42 (the pre-pass lists debug code, secrets and dependencies, but not changed constants or units); gap; cost low.
- Search history for a revert of the same change (`git log --grep=revert -- <files>`): touches plugin/skills/review-pr/references/stack-checks.md:55; overlap (Prior work covers PRs, a log grep and git grep, but not a revert search); cost low.
- Scale the review to the risk, from the bug pass alone up to all three jobs: touches plugin/skills/review-pr/references/stack-checks.md:36-38; overlap (the lens threshold uses size plus money, auth, schema and infra triggers); cost low.
- The approval states what was verified and what was not: touches plugin/skills/dev/references/opening-the-pr.md:16 (`none: <reason>` in the PR Verification section); overlap for dev; for review-pr a grep for "not verified" or "unverified" found no scope line in the posted review, so likely a gap; cost low.
- If this session wrote the code, it cannot review it independently: touches plugin/skills/dev/SKILL.md:39; overlap (dev spawns `tedy:reviewer` on the diff); cost low.

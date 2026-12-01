---
name: Bil0000/Hill-Climb
pinned: https://github.com/Bil0000/Hill-Climb/tree/84b95909383379d4a84ad02ecadf928aba6b3b9b
license: MIT
studied: 2026-11-18
channel: github
domains: testing, guardrails
use-when: designing any agent loop that must not pass by editing its own tests, checks or runner config
verdict: IMPLEMENTED
stars: 140 (created 2026-11-02)
---

# Bil0000/Hill-Climb

One Python script (`climb.py`) runs each agent step: refuse if locked files changed, score, run guards, commit only a better and safe tree, `git reset --hard` plus `git clean` otherwise, append a JSONL row. The screen row holds. Changing a locked check needs `relock --why`, which is committed and logged.

## Evidence
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L666-L670 "if card["lock"] and fingerprint(card["lock"]) != card["fingerprint"]:"
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L711-L723 "failed = failing_guards(card["guards"], card["timeout"])"
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L724-L737 "why = edited_while_scoring(edited, card["lock"]) if edited else None"
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L392-L405 """"Commit exactly the snapshot trees, in every checkout that changed.""""
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L331-L334 "git("reset", "--hard", "-q", "HEAD", cwd=path)"
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L836-L860 "raise Fail("Relock changes only the locked check files. Undo or try these first: ""
- https://github.com/Bil0000/Hill-Climb/blob/84b95909383379d4a84ad02ecadf928aba6b3b9b/skills/hill-climb/scripts/climb.py#L89-L92 "with (folder / "log.jsonl").open("a") as handle:"

## Issues and changelog
- https://github.com/Bil0000/Hill-Climb/pull/6 "A guard rewrites code (`prettier --write`, `eslint --fix`) | The rewrite is committed, but it was never scored."
  - Broke: a kept commit could differ from the scored tree (a guard rewrote files, a check wrote reports, `--paired` hid edits). Fixed: snapshot each step into a private git index, refuse the step if the check or a guard edits a snapshot file, commit the exact snapshot tree; lock the test runner config too.
- https://github.com/Bil0000/Hill-Climb/issues/12 "nothing stops the climber or a helper from reading it."
  - Broke: the holdout set sits in the repo, so "never train on it" is honour-system only. Open; proposal moves it outside the repo and stores a hash.

## Lessons
- Lock the test runner config (`vitest.config.*`, `pytest.ini`), not just test files, or a step goes green by running fewer tests: touches plugin/shared/scripted-checks.md:16 and plugin/shared/scripted-checks.md:16; overlap (prose rule plus the 0-tests rule; ADR 0010 rejected a weakening hook for lack of a separating case); cost low.
- Score and commit the same tree: a formatter or fixer that rewrites after the check ships unscored code: touches plugin/skills/dev/SKILL.md:35-36; overlap (kit formats in write mode before the commit, then verifies on the commit with format in check mode, which is the order PR #6 arrived at); cost low.
- A protected file the agent can read is not protected: eval graders or expected values the agent under test can open leak the answer: touches docs/adr/0009-fact-based-ablation-evals.md:15 (fact graders only); not checked whether the agent under test can open the grader files, so gap unverified; cost medium.
- An out-of-scope edit should be undone by the script, with the reason logged, not left for prose to forbid: touches plugin/hooks/hooks.json (no test-integrity hook) and docs/adr/0010-dev-red-step-and-honest-green.md:15 (hook A3 not adopted: no case separated P2); gap, and adopting it reopens that measured decision; cost medium.

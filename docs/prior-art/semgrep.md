---
name: semgrep/semgrep
pinned: https://github.com/semgrep/semgrep/tree/f769b01a94fbe8cb4f71bc71a6590f37c0596b0a
license: LGPL-2.1
studied: 2026-12-05
channel: github
domains: security, testing, governance
use-when: you design line-number-invariant finding fingerprints (`match_based_id`) and rename-aware shrink-only baselines without mutating the git working tree
---

# semgrep/semgrep

Studied on 2026-12-05 at `f769b01a` (rejected as a runtime binary due to LGPL-2.1 license, heavy OCaml+Python footprint, and working-tree checkout bugs; zero LGPL code copied). Extracted Semgrep's line-number-invariant `match_based_id` fingerprinting: stripping inline directives and dedenting matched code before hashing `(rule_id, relative_path, normalized_snippet, ordinal)` so formatting edits or lines inserted above a match never create phantom regressions.

## Evidence
- https://github.com/semgrep/semgrep/blob/f769b01a94fbe8cb4f71bc71a6590f37c0596b0a/cli/src/semgrep/rule_match.py#L221-L224 "code = textwrap.dedent(code)"
- https://github.com/semgrep/semgrep/blob/f769b01a94fbe8cb4f71bc71a6590f37c0596b0a/cli/src/semgrep/rule_match.py#L343-L348 "we no longer count formatting + line number changs"

## Issues and changelog
- https://github.com/semgrep/semgrep/issues/4786 "semgrep modifies all of the repo's directories when going back to baseline"
  - Broke: running `git checkout` on the user's live working tree during `--baseline-commit` deleted files outside `cwd`; baselines must always read git objects in memory (`git show <base>:<path>`).

## Lessons
- Reject Semgrep's binary and working-tree checkout model; key finding fingerprints by `(rule, path, sha256(dedented_snippet))` and read baseline blobs via `git show` in memory: touches `plugin/lib/domain-context.mjs:26`; indexed in ADR 0074; zero runtime overhead.

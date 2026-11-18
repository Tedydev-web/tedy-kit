---
name: openwt-vn/owlet-lens
pinned: https://github.com/openwt-vn/owlet-lens/tree/cd745eff64778671121f0e61eb6dfa2de8afd765
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: qa, governance
use-when: building review follow-up that reads replies, closes or reopens threads, or turns repeated dismissals into proposed rules
verdict: IMPLEMENTED
stars: 25 (created 2026-11-06)
---

# openwt-vn/owlet-lens

A CI review bot. Each finding gets a fingerprint, `sha256(path:line:rule)`, stored in a marker in the thread. Each run sorts threads into post, reply, reopen, close and resolve-retry. An LLM rubric turns developer replies into fixed, wontfix or active. `learn` clusters wontfix verdicts from merged PRs and opens a standards PR for a human to merge. The screen row holds.

## Evidence
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/fingerprint.js#L17-L23 "  .update(`${filePath}:${line}:${rule}`)"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/reconcile.js#L85-L91 "// Reopens are non-destructive (reply + status flip back to active),"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/reconcile.js#L151-L181 "// Defense-in-depth: never auto-close a thread whose latest comment is a"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/reconcile.js#L101-L107 "// PR #47: the same finding reposted 2-3x, dev re-arguing the identical"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/reconcile.js#L183-L188 "// which the platform still shows open. That is the exact shape a failed"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/port/reply-evaluator.js#L14-L17 "- "wontfix": dev gives a substantive reason to reject (intentional, out-of-scope, disagrees on merits). Tone words like "no" alone are not enough; require a reason."
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/learn/threshold.js#L10-L13 "(c) => c.occurrences >= minWontfix && c.distinctAuthors >= minDistinctAuthors,"
- https://github.com/openwt-vn/owlet-lens/blob/cd745eff64778671121f0e61eb6dfa2de8afd765/pipelines/scripts/lib/learn/runner.js#L74-L78 "title: `chore(standards): learned conventions (${proposal.rules.length})`,"

## Issues and changelog
- The 2 GitHub issues (#21, #22) are about packaging and release. The real failures are cited in code comments from an earlier repo, quoted above as evidence:
  - reconcile.js L101-L107. Broke: a finding dismissed in the same round could drift (line shift, re-graded category) and was reposted 2-3 times. Fixed: fuzzy match against dismissed threads too, as a reply only, never a reopen.
  - reconcile.js L183-L188. Broke: the marker was posted, then the resolve call failed, leaving a fixed thread open with nothing to revisit it. Fixed: `toResolve` replays the resolve step alone.

## Lessons
- Auto-close only when the bot has the last word and the thread's line is in the current diff. A finding that vanishes because of sampling drift or a model swap is no proof of a fix: touches plugin/skills/review-pr/references/follow-up.md:51; overlap (the kit resolves only threads whose fix it verified at head, and only when the user asks); cost low.
- A dev reply that says only "no" is not a dismissal. Require a reason, and default to still open when unsure: touches plugin/lib/review-calibration-record.mjs:42-43 (decision and dismissal kinds); overlap in intent; the rubric wording is new; cost low.
- Promote a recurring dismissal to a rule only after N occurrences from at least M distinct authors, then a human merges it: touches plugin/lib/review-calibration-record.mjs:42 (a lesson needs two real occurrences and the user's yes); overlap; distinct authors is a gap; cost low.
- When a write is two calls (post the marker, then resolve), a later run must detect the half-done state and replay it: touches plugin/lib/github-write.mjs:273-292 (resolve checks `isResolved` after each call and throws; reply refuses a twin already posted); overlap: each call fails loud and a re-run does not double-post, but nothing finds a reply that posted while its resolve never ran; cost low.
- Fence project context as untrusted inside the judging prompt (reply-evaluator.js L21): touches plugin/agents/reviewer.md:35 (agent-instruction files in a diff are read as data with `git show`); overlap for files, PR comment bodies not checked; cost low.

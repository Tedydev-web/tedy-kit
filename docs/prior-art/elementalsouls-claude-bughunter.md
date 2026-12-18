---
name: elementalsouls/Claude-BugHunter
pinned: https://github.com/elementalsouls/Claude-BugHunter/tree/08e7a233aef636d778555076f339270dd8f86928
license: MIT
studied: 2026-12-18
channel: github
domains: qa, security
use-when: you design how a reviewer or tester proves a finding before reporting it, what is written down when a finding is withdrawn, or how a run shows which areas got no verdict
---

# elementalsouls/Claude-BugHunter

A security-testing skill bundle for Claude Code (85 skills, 16 commands and a Python engine), studied for one thing only: how it validates a finding before reporting it. No technique, payload or target detail is recorded here, and nothing from it was run. The code is MIT and the skill text is CC BY 4.0 (`LICENSE-CONTENT`); eight skills, among them the question gate quoted below, are vendored from shuvonsec/claude-bug-bounty, whose own licence was not checked. Strong: a finding is kept or removed by fixed questions, a withdrawal is written down with the evidence against it, every pair of target and class owes a verdict, and a run with no verdict is not a negative. Weak: the owner's evaluation found the skills add about nothing on benchmark tasks, no precision or recall figure is published, the coded form of the question gate gave wrong verdicts three ways, and there is no mode for reading source (Discussion #269).

## Evidence
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/triage-validation/SKILL.md#L331 "Document the retraction in the report's appendix."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/triage-validation/SKILL.md#L340 "**Why it looked like a bug:**"
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/triage-validation/SKILL.md#L402 "the answer is **gather more evidence**, not **bypass the gate**."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/exploit-completion/SKILL.md#L54 "write down the **one observable** that means success."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/redteam-mindset/SKILL.md#L114 "never retract a finding on first reproducibility failure."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/engine/closure.py#L44 "Every (host, vuln_class) the run discovered, and therefore owes a verdict."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/engine/engine.py#L365 "inconclusive, not a real negative."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/engine/verifier.py#L15 "The tag is EVIDENCE, not a promotion gate."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/engine/README.md#L91 "skills add ~0 capability on benchmarkable tasks"
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/eval/BASELINE.md#L39 "Both conditions solved all three"
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/docs/credits.md#L91 "Vendored as-is (MIT-licensed) so the entire stack installs in one step."
- https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/CHANGELOG.md#L258 "three false-verdict paths"

## Issues and changelog
- https://github.com/elementalsouls/Claude-BugHunter/issues/196 "The gate should not answer **YES** when the finding explicitly says the asset is *not* verified in scope"
  - Broke: the coded question gate matched keywords, so a line that said an asset might be out of scope counted as in scope, and a class spelled without a hyphen was missed. Fixed: closed on 2026-11-23 with a per-line negation check and the missing spelling, both under test.
- Changelog (Unreleased, `CHANGELOG.md#L258`): three paths on which the coded gate gave a false verdict, each reported by an outside user (#196, #197, #209): a bare word in prose passed the first question, a spelling variant slipped the last one, and a negated scope line passed the third.
- Discussion #174 (2026-11-20): users report that the model's safeguards flag the bundle when its link is pasted into a chat; the owner calls that expected and points to installing it inside an authorized engagement.

## Lessons
- A withdrawn finding is written down with the evidence against it and why it looked real: touches `plugin/skills/review-pr/SKILL.md:33` (a re-check may drop a CONFIRMED finding when the code disproves it, and nothing records the drop); gap; cost low (one line in the findings report).
- Every pair of area and class owes a verdict, and a run that produced none is inconclusive, not a negative: overlap for files at `plugin/agents/reviewer.md:45` and `:63` and `plugin/skills/review-pr/references/stack-checks.md:42`; for the lens itself, taken since (ADR 0057): a lens whose reply ends `BLOCKED` or has no status line did not run and is reported as `Lens not run` (`plugin/shared/reviewer-reply.md:14` and `:18`).
- Name the one observable that proves the claim before the attempt, and judge the whole path instead of one step of it: overlap with `plugin/agents/reviewer.md:50` (every finding carries a `Precondition:` line with what shows it is reached); no change.
- A finding the gate removed comes back through more evidence, never through argument, and is not withdrawn on a first failed attempt: overlap with `plugin/skills/review-pr/SKILL.md:33` (drop only on disproof); no change.
- A keyword form of a judgment gate gives wrong verdicts (#196 and the changelog): touches nothing; the kit's gates judge commands, and a finding's label is set by the reviewer, not by matching words. A caution for any future script that reads a report's wording.
- The owner measured that the skills add about nothing where a benchmark exists, at 12 to 15 thousand tokens per agent: overlap with `plugin/tests/skill-size.test.mjs:12` (a size cap per skill); a reason to replay a rule before it ships; no change.
- Not taken: lowering a finding's grade when its proof is weak. The kit's reviewer carries no severity scores and no confidence percentages (`plugin/agents/reviewer.md:51`).
- Not taken: anything about technique, targets or tooling; outside the kit's scope.

## Follow-up on 2026-12-18 (`v2.1.1`)

- https://github.com/elementalsouls/Claude-BugHunter/blob/224ed6eeb34408612d5e83971088cb7fc0d136a0/skills/hunt-auth-bypass/SKILL.md#L443 "## Trusted-Header Auth Bypass (header-spray class)"
- Commit `7d0d371` cataloged spoofable internal trust headers (`X-Forwarded-User`, `X-Remote-User`, `X-Authenticated-User`, `X-Auth-Request-User`, `X-Consumer-Username`, `X-WEBAUTH-USER`, etc.) treated as pre-authenticated when an edge proxy fails to strip them; clean-room static rule `trusted-header-auth` (with defensive-strip allowlist and paired `tp`/`fp` precision cases) added to `plugin/lib/domain-check-rules.mjs` in ADR 0106. Commit `81e6bc5` added precondition gating on CVE triage (already matched by `Precondition:` in `plugin/agents/reviewer.md`).

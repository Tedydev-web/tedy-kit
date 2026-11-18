---
name: the-open-engine/zeroshot
pinned: https://github.com/the-open-engine/zeroshot/tree/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7
license: MIT
studied: 2026-11-18
channel: github
domains: qa, agent-skills
use-when: deciding whether the build-review-deliver order should be enforced by a graph engine rather than by skill prose
verdict: PARTIAL
stars: 2190 (created 2025-12-25)
---

# the-open-engine/zeroshot

A Rust engine builds typed graphs out of Step, Choice, Par, Loop and Map nodes. The `software-change` template runs a worker step, then two parallel verifiers (acceptance and code) with `Join::All`. A Choice node moves on only if both verdicts are `accepted`, else it loops. Delivery (push, PR or merge) loops again on `ci_failed`, `conflict` or `repair_required`. The loop is capped at 10 iterations and then fails with `change_attempts_exhausted`. The graph, not an agent, picks the next node. PARTIAL: tests are not a graph node. Running checks is an instruction in the worker prompt and in the verifier runtime guidance, so the engine routes on the verifiers' verdicts but does not itself run tests.

## Evidence
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L230-L247 "fail("change_attempts_exhausted", "change_attempts_exhausted")?,"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L290-L296 "join: Join::All {},"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L354-L367 "otherwise: Some(Box::new(next_iteration("review_retry", state)?)),"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L540-L547 "signal_guard("code", VERDICT_FIELD, &[ACCEPTED_LABEL])?,"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L423-L449 "DELIVERY_CI_FAILED_LABEL,"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_templates.rs#L118-L123 "Both independent reviewers verify these responses before trusted delivery posts them and"
- https://github.com/the-open-engine/zeroshot/blob/5eb9c59b53808cd05acb529f2a4731a4c7cbb5e7/zeroshot/src/native_v2_runner/response/guidance.rs#L6-L10 "Verify the prepared shared checkout. Do not modify reviewed material or implement repairs."

## Issues and changelog
- https://github.com/the-open-engine/zeroshot/issues/1624 "Replaying the downloaded log through unchanged production functions retains the exit-code annotation but drops both the panic and its error."
  - Broke: CI repair feedback kept only the 64 KiB before the last error annotation, so a panic 476,244 bytes earlier never reached the repair worker. Fixed: PR #1632 "preserve early CI failure context", which carries raw failure positions next to the redacted text. A sibling, #1647 (ANSI-coloured compiler errors dropped), followed.
- https://github.com/the-open-engine/zeroshot/issues/1570 "workers and fresh reviewers have separate homes"
  - Broke: a verifier treated a missing dependency, which the worker had cached in its own home, as an environment blocker and ended a repairable run. Fixed: guidance tells workers to put tools in shared paths, and tells verifiers to return installable gaps as rejected feedback, keeping "blocked" for external limits.

## Lessons
- Put the order (build, both reviews accepted, delivery, CI) in an engine or gate, not prose, so no agent can skip a step: touches plugin/skills/dev/SKILL.md:40 and plugin/hooks/hooks.json (no hook checks that a reviewer ran before `git push`); gap; cost high.
- Cap the repair loop and fail with a named reason: touches plugin/skills/dev/SKILL.md:36 (at most two fix rounds, then stop with the last failing output); overlap; cost low.
- When failure output is cut to fit, keep the first failure markers, not only the tail: touches plugin/skills/dev/SKILL.md:36 ("show the user the last failing output"); gap, a "last output" rule can hide the first error; cost low.
- A fresh-context reviewer may lack what the writer prepared, so report a missing setup as a fixable finding, not a blocker: touches plugin/agents/reviewer.md:31 (a check you could not run makes the finding PLAUSIBLE); overlap; cost low.
- The worker drafts thread replies, but only trusted delivery posts them and resolves threads after both reviewers check: touches plugin/skills/review-pr/references/follow-up.md:51; overlap (the kit resolves only on the user's ask after verification); cost low.

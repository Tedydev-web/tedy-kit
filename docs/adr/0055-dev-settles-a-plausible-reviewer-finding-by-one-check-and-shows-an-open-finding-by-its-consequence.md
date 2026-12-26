# 0055: Dev settles a PLAUSIBLE reviewer finding by one check and shows an open finding by its consequence, with a removal rule fixed in advance

Status: accepted 2026-12-01 (user decision: the five-line plan to settle a lower-label finding before the PR and to show an open one by what the app's user sees); reverses the user's answer of 2026-11-27 to keep four lower-label findings in the report only, given to a question that called them smaller; not released as written: the replay of 2026-12-01 failed the first condition of decision 6 (decisions 12 to 15); second version accepted 2026-12-01 (user decision: settle the stated failure, with the link as the start), its rerun passed decision 18 on 2026-12-01 (decisions 16 to 22); released 2026-12-01 in v0.36.0; amended by [ADR 0130](0130-the-tester-acts-as-a-user-does-at-the-height-a-page-gets.md) (a repair of the kit's own gates, masks and checkers gets one more reader; the pull requests of a client keep the one round)

## Context

- Dev step 7 fixed each CONFIRMED finding the change introduced and listed the PLAUSIBLE ones in the report. The reviewer gives the label by how far its own reading got: CONFIRMED when it read the line and the source that proves it, PLAUSIBLE when one link stayed unchecked, and it names that link.
- Measured on 2026-12-01 on three merged changes of one project, 18 reviewer passes with the `bugs` lens: 53 findings, 13 CONFIRMED and 40 PLAUSIBLE. Against 15 known defects, written down as scoring keys before the runs, a pass matched one 26 times under a strict reading of a match. 17 of those 26 findings were PLAUSIBLE.
- The 26 matches cover 7 distinct defects. Four of the seven came back under both labels across passes on the same code (CONFIRMED and PLAUSIBLE 4 and 2 times, 2 and 3, 2 and 2, 1 and 1). The count was made after the results were seen, by one rater.
- Not measured: how many PLAUSIBLE findings are false. The other 27 findings were not judged.
- In the sessions that built one of those changes, lower-label findings were left with a reason the session had read nowhere (how many tabs the app runs in, how fast the backend indexes). One came back CONFIRMED a day later and was left as accepted the day before. A question to the user called four of them smaller, and the user answered to keep the report only. A later review by another agent raised the same points.
- So three things pointed the same way: the label, the session's own reason, and the wording of the question. The label was the first of them, and a second pass gives it differently.
- The position on review independence already says to filter findings by verifying them against the code, not by a score from the model. The label is such a score with two values.
- The dev skill is at its 9,000-character limit, so a rule of this size lives in a reference file.

## Decision

1. **A PLAUSIBLE finding is settled, not listed.** In dev step 7 the session checks the one link the reviewer named, once: it reads what the link points at, or runs a throwaway script or a red test.
2. **Four outcomes, one line each.** Under the finding in the dev report the session adds `Outcome: real | not real | cannot settle | pre-existing · <what was read or run>`. `real` is fixed like a CONFIRMED finding, or goes to the user as one question when the fix changes what the task covers. `not real` needs a line that was read or a command that was run; a belief about how the app is used is not a reading and gives `cannot settle`. `cannot settle` names what the session could not reach. `pre-existing` needs the commit `git blame` shows.
3. **One round.** No second reviewer pass and no new lens to settle a finding. The reviewer agent and its labels are unchanged, and so is `review-pr`: a review of a teammate's PR keeps its labels.
4. **An open finding is shown by its consequence.** In the report's summary, the reply, a question and the notes of the PR body, an open finding is one line: what the app's user sees, when it happens, and why it is still open. The label and ranking words (minor, smaller, edge case, unlikely) stay out of those lines. The dev report keeps the reviewer's text and label as the record.
5. **Where it lives.** `plugin/skills/dev/references/settling-findings.md`. Step 7 of the skill points to it, the next step of step 8 names an open finding instead of a label, and the Done line asks for findings fixed or settled. A contract test pins the outcome line and the wording rules. The glossary gains Settle and Open finding.
6. **Release gate, fixed before the replay runs.** Before release the step is replayed on recorded reviewer outputs of the three changes: every PLAUSIBLE finding that matched a known defect (17 instances of 7 defects, strict reading) and a sample of the unjudged ones picked by a rule written down before the first run. A fresh agent gets one reviewer output, the change at its head and the reference file, and writes the outcome lines; it fixes nothing. The unit is one finding instance. The rule is not released as written when any of these holds:
   - more than 1 of the 17 gets `not real`, because a real defect dismissed with a reason is worse than one that is listed;
   - fewer than 9 of the 17 get `real`, because the check then changes too little;
   - the replay's cost divided by the findings that end `real` or `not real` is higher than the measured cost of one reviewer pass over a whole change on the same price table, because settling one link must not cost more than reviewing the diff again.
7. **Removal rule in use, fixed now.** Count the `Outcome:` lines in the dev reports written after the release, after the first 20 lines or on 2026-12-29, whichever comes first; with fewer than 5 lines on that date, count once more on 2027-01-26. Keep the step when all three hold: at least 1 line in 5 is `real` and was followed by a fix or a user decision before the PR; `cannot settle` and `pre-existing` together are at most half of the lines; at most 1 `not real` line was later contradicted by a review, a bug report or a later reviewer pass. Otherwise step 7 goes back to listing PLAUSIBLE findings and the reference keeps only decision 4, which this count does not measure.
8. **Left out.** No change to the lens threshold, no extra reviewer passes, no step that lists scenarios at build (a second test of that step is pending), no change to how the reviewer labels.

## Amended 2026-12-01, before the replay ran

9. **The replay set.** Eleven recorded passes holding 28 PLAUSIBLE findings: the 17 that matched a known defect, and the 11 unjudged ones that share a pass with them or sit in the first pass of each arm on the third change. One agent run per pass, on the reviewer's model.
10. **A fourth condition, against a check that agrees with everything.** Before the replay the rater judged the 11 unjudged findings by reading the code: 5 hold, 4 need something outside the code (the backend's answer, the chain's behaviour), and 2 are not real, one of those with less confidence (a stale value that lives for one render). The rule is not released as written when the replay gives `real` to both. Two findings are a thin base, and the count is reported with that said.
11. **What the model choice does to the conditions.** A dev session runs on a stronger model than the reviewer's. The three conditions on outcomes are therefore measured on a floor, and the cost condition compares a settle run with a reviewer pass on the same model.

## Amended 2026-12-01, after the replay

12. **Counted.** Eleven runs, 28 findings, USD 6.78 at assumed list prices. Of the 17 known-real instances 15 came back `real` and 2 `not real`; none ended `cannot settle` or `pre-existing`. Of the 11 unjudged ones 6 came back `real`, 3 `not real` and 2 `cannot settle`. A finding that ended `real` or `not real` cost USD 0.26, against USD 0.65 for one reviewer pass. One of the two findings the rater had judged not real came back `real`.
13. **The gate fails on its first condition, so the rule is not released as written.** The other three conditions pass. Both dismissals are the same defect, in both outputs that carried it, by the same reasoning. The reviewer's unchecked link asked whether another backend worker does the job the app stopped doing. One does, so the link breaks, and the outcome was `not real` although an effect the app's user sees is left: a control held with no message for minutes. One run wrote that leftover down beside its `not real`. This is the chain of the measured sessions again, with a line that was read where the session had a belief.
14. **What the failure says about decisions 1 and 2.** They key the outcome on the reviewer's link. The link stands in for the failure, and a broken link can leave a visible effect behind. The reverse happened once: a link that holds came back `real` for a stale value that lives for one render. A second fault is separate: one `real` rested on "no file has a timer" where a third file has one, a read the run did not make. A second version has to settle the failure the app's user would see, with the link as the place the check starts, and has to say where it looked when its outcome rests on something being absent. That version is a new decision for the maintainer and is not made here.
15. **The rater's verdicts, corrected.** Decision 10 counted 5 that hold, 4 that need something outside the code and 2 not real. After the pilot the rater corrected one (the label said to outlive its expiry is bounded by a 30-second interval in a file the rater had not read): 4, 4 and 3. After the replay the rater read the backend lines behind two `not real` outcomes and agrees with both: 4, 2 and 5. Against those, the replay agrees on 9 of 11 and gives `real` to 2 of the 5 judged not real. Two of the five verdicts were formed after seeing the replay's evidence, so that agreement is not independent.

## Amended 2026-12-01, second version (user decision), before its rerun

16. **The outcome is about the stated failure, and the link is where the check starts.** Decisions 1 and 2 keyed the outcome on the reviewer's link. The session now starts at the link and follows the failure the finding states to its effect: what the app's user sees, loses or cannot do, or what is stored or sent wrongly, and for how long. `real` when the failure or a part of it reaches an effect; the line names the effect, how long it lasts and, when the link broke, which part is left. `not real` only when no part reaches an effect: the link breaks and no other path leads there, or the state lasts one render and nothing reads it. The outcome line's shape, the other two outcomes, the one round, decision 4 and decision 7 are unchanged. The glossary entry for Settle follows.
17. **An outcome that rests on something being absent says where it looked.** The search and the folders it covered go in the line. The files a run read do not show what another file holds, which is how one `real` of the first replay went wrong.
18. **Gate for the second version, fixed before its rerun.** The same 11 recorded passes and 28 findings, the same model, one agent run per pass. Outcomes are counted by the word the run wrote. The second version is not released when any of these holds:
   - either instance of the defect the first version dismissed comes back `not real`; one of the two is enough, because the change exists for that defect;
   - more than 1 of the 17 known-real instances comes back `not real`;
   - fewer than 14 of the 15 instances that were `real` under the first version are `real` again;
   - more than 1 of the 5 findings the rater judged not real (decision 15) comes back `real`; the first version gave `real` to 2. One of the five is a label that outlives its expiry by at most 30 seconds, so a run that finds the interval may write `real` for those seconds; that counts as `real` here;
   - the rerun's cost divided by the findings that end `real` or `not real` is above the cost of one reviewer pass (USD 0.65 on the same price table).
19. **What the rerun runs on and what it can show.** The protocol is that of decisions 6 and 9 with two changes: the runs write to a new folder and may not read the first replay's folder, and each run reads a copy of the reference file outside the kit checkout, because this record now describes the first replay's failure. The rerun is in sample for the dismissed defect, and the reference file's example has the same shape in another domain. For the other 15 instances it is a regression check. One rater, who knows the expected outcomes. Only the count in use (decision 7) tests the rule on findings nobody has seen.

## Amended 2026-12-01, after the rerun of the second version

20. **Counted.** Eleven runs on the reviewer's model, 28 findings, USD 5.75 at the same assumed prices. All 17 known-real instances came back `real`, both instances of the dismissed defect among them. Of the 11 unjudged ones 4 came back `real`, 4 `not real` and 3 `cannot settle`. One of the five findings the rater judged not real came back `real`: the label that outlives its expiry, now with the 30-second interval read and named. A finding that ended `real` or `not real` cost USD 0.23. Every outcome line parsed in the exact shape, and the transcript scan raised no flag.
21. **The second version passes decision 18 on all five conditions.** Against the first version 4 of 28 outcomes changed: the two dismissals became `real` for the effect that is left; the state that lasts one render became `not real`; one `real` became `cannot settle`, because the replay worktree has no installed packages to read a library from.
22. **What the pass does not show.** It is in sample for the dismissed defect, and 19 of the 21 `real` lines carry the example's wording. Of three outcomes that rest on absence one names its search; the gate has no condition on decision 17. Several `real` outcomes are effects of about 30 seconds: the rule states the duration and does not weigh it. Fresh agents that only read, one rater. The count in use (decision 7) is the test on findings nobody has seen, and release is the maintainer's decision.

## Consequences

- The second version asks for more reading per finding, past the link to the effect. The fifth condition of decision 18 measures what that costs.
- The step costs the dev session a reading for each PLAUSIBLE finding: 40 of the 53 findings in the measured passes, a little over 2 per pass. What one costs is measured by the replay, not known today.
- A wrong `not real` hides a real defect behind a reason; before, the finding was at least listed. The gate and the removal rule both count it, but only for defects someone confirms later.
- The replay uses a fresh agent that did not write the change. What went wrong in the measured sessions was the authoring session leaving findings with reasons of its own, and a fresh agent has no such stake. Only the count in use tests that.
- "A belief is not a reading" pushes findings to `cannot settle`. If most end there the step only renames the label; the second condition of the removal rule counts it.
- `cannot settle` and `pre-existing` remain exits a session can take with little work. Each needs its evidence in the line, and both are counted.
- The labels stay in the reviewer's output and in the dev report, so the lens-yield count reads what it read before.
- The user reads a line for every open finding, and may be asked one more question per change when a real finding's fix changes what the task covers.
- The replay and the recount have one rater, who knows which findings were real.
- Nothing here raises how many defects the reviewer finds: 8 of the 15 known defects were raised by no `bugs` pass.

## Prior art

- Greptile, How to Make LLMs Shut Up (vendor blog, studied 2026-12-01, via web)
  - https://www.greptile.com/blog/make-llms-shut-up "The LLMs judgment of its own output was nearly random."
  - https://www.greptile.com/blog/make-llms-shut-up "LLMs are bad evaluators of severity"
  - Lesson: a code-review vendor asked the model to rate its own comments from 1 to 10 and cut those under 7; the rating was close to random, and prompting could not cut nits without cutting critical comments. Self-reported, with no numbers for this step.
  - Taken: nothing is decided from the reviewer's own two-value rating. Not taken: their filter by similarity to past downvoted comments, which needs a history of votes this kit does not have.
- Claude Code documentation, Code Review (public docs, studied 2026-12-01, via web)
  - https://code.claude.com/docs/en/code-review "A verification step checks findings against the code before they’re reported."
  - https://code.claude.com/docs/en/code-review "Verify: a verification step checks the candidate findings against the code and filters out false positives."
  - Lesson: the managed reviewer puts a verification stage between finding and posting. The page does not say how the stage works or what it costs.
  - Taken: a finding is checked against the code before it reaches a person. Not taken: a separate verifying agent per finding; here the dev session that holds the change does the check, once.
- Zeng et al., SWR-Bench, arXiv 2509.01494 (paper, studied 2026-12-01, via web)
  - https://arxiv.org/html/2509.01494v2 "Single passes of large language models exhibit significant randomness and miss different defects across runs."
  - https://arxiv.org/html/2509.01494v2 "This observed variability and the implied limitations of single-pass reviews directly motivated our exploration into whether integrating diverse review outputs could yield a more comprehensive and reliable final report."
  - Lesson: on 1,000 real pull requests one review pass varies from run to run, and merging several passes raises the score. The paper measures which defects a pass finds, not the label it gives one.
  - Taken: one pass's output, its label included, is treated as a draw. Not taken: several passes merged by one more call; the comparison with that spend is the third condition of the release gate.
- Claude Code team, How the Claude Code team does code review (vendor blog, studied 2026-12-01, via web)
  - https://claude.dev/blog/solving-code-review-at-anthropic/ "You either fix it or close the thread with a short reason, which is how you clear a false positive."
  - https://claude.dev/blog/solving-code-review-at-anthropic/ "The reviewer was rarely finding new bugs, it was finding a few more old ones each round."
  - Lesson: in their repositories every finding ends as a fix or as a thread closed with a short reason, and more review rounds mostly found older code again. Self-reported.
  - Taken: each finding ends with an outcome and a reason, and settling takes one round with no further reviewer pass. Not taken: blocking the merge on an open finding; here an open finding goes to the user in plain words.
- Boris Cherny on X (post, studied 2026-12-01, via x)
  - https://x.com/bcherny/status/2007179861115511237 "Verification looks different for each domain. It might be as simple as running a bash command, or running a test suite, or testing the app in a browser or phone simulator."
  - Lesson: the tool's author names a way for the model to verify its work as the largest gain, by running something. Post 13 of a thread, with no measurement.
  - Taken: the check may be a command or a test, not only a reading. Not taken: the claimed size of the gain, which nothing here measures.
- tedy-kit reviewer agent (MIT, studied 2026-12-01, via local)
  - plugin/agents/reviewer.md:47 "`PLAUSIBLE`: follows from what you read, with one link you could not check; name that link."
  - Lesson: the kit's reviewer already names the single link that keeps a finding from CONFIRMED, so the check has a stated target.
  - Taken: the dev session checks exactly that link. Not taken: changing how the reviewer labels.

position: review-independence conforms

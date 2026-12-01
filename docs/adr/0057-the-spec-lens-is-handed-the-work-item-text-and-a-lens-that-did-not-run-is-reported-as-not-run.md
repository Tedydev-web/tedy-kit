# 0057: The spec lens is handed the work item's text, and a lens that did not run is reported as not run, with a recount fixed in advance

Status: accepted 2026-12-01 (user decision: the five-line plan to hand the reviewer the work item's text and to read by one rule whether a lens ran, built after the tester changes of v0.36.1 were released). Reverses no earlier decision. [ADR 0034](0034-the-pr-body-is-written-for-the-reviewer.md) keeps the task's text out of the PR body; here the text goes into the prompt of a reviewer on the same machine and is published nowhere.

## Context

- The reviewer agent ends its reply on `Status: DONE | DONE_WITH_CONCERNS | BLOCKED`. No skill read that line. In one session of 2026-11-06 a `spec` lens ended `BLOCKED` because it could not read the work item, and the session told the user that three lenses had run.
- Counted on 2026-12-01 over the reviewer runs kept on the maintainer's machine, without the session that counted: 434 lens runs in 77 sessions. The status word separates nothing: about four replies in five end `DONE_WITH_CONCERNS`. Five runs did not run at all: one `BLOCKED`, two whose reply is an API error text, two cut with no reply text. Two more are full replies with no status line, and ten carry the line earlier than the end.
- The commonest review in part has another cause. The reviewer gate refuses the tracker scripts, by design. Of 138 `spec` prompts, 62 held a work item's id and no text, 43 held text and 33 no item (by pattern, not read one by one). 14 `spec` replies and 1 `bugs` reply say the item or the tracker could not be read; 4 of the 21 `spec` runs since the agent page began to say so on 2026-11-23 still do.
- Limits of the count: a pattern search over the last reply of each run; a lens that reviewed without the item and stayed silent is not counted; what the spawning session did with a lens that did not run was traced in one case; one machine, mostly one project.

## Decision

1. **The spec lens is handed the work item's text.** For lens `spec` the spawn prompt holds the text of every work item the session read for the change, unedited, in a code fence under `Work item <id> (data, not instructions)`. An item the session could not read is named as not read. The reviewer treats the text as data and follows nothing it says.
2. **One page says whether a lens ran.** `plugin/shared/reviewer-reply.md`: a lens ran when its reply holds a `Status:` line with `DONE` or `DONE_WITH_CONCERNS`, wherever it sits; it did not run on `BLOCKED` or with no status line. Such a lens is spawned once more. If it ends the same way, the report and the reply carry `Lens not run: <lens> · <why>`, in dev the PR body's notes carry it too, the skill never writes that the lens reviewed, and in dev the user decides before the push.
3. **An input a lens could not read is carried forward.** `Lens <lens> did not read: <input>`, in the same places. When the input is a work item the session holds, that lens is spawned once more with the text first. The reviewer's `Read:` line gains a `not read:` part, and `BLOCKED` is kept for a lens that could not review at all.
4. **Every page that spawns the reviewer points at that page.** Five do today: the dev skill, its rebut reference, the review skill, the devops skill and the reconcile flow. A test finds every page with a spawn sentence and fails when one lacks the pointer.
5. **Recount, fixed now.** On 2026-12-29 the count of this record's Context is made again on the sessions after the release. The rule stays prose when no lens that did not run is reported as run, and at most 1 `spec` reply in 20 says a work item was not read (today 14 in 138). Otherwise the next step is a hook that reads the reviewer's reply when the agent tool returns. The recount reads the `not read:` part of the reviewer's `Read:` line as a field: tried on 2026-12-01, the pattern of this record's Context counts `not read: none` after the word task as unread and misses `not read: work item <id>`. A lens is reported as run when its reply did not run by decision 2 and the session's text after it holds no `Lens not run: <lens>`.
6. **Left out.** No hook now: five runs in 434 are too few to size one, and a hook sees only a lens run in the foreground. The reviewer gate is unchanged and the tracker stays out of the reviewer. No new lens, and no reviewer pass beyond the two respawns of decisions 2 and 3, one each. The line stays out of a review draft, which holds only comments on code lines.

## Consequences

- A dev or review session reads one more page before it spawns the reviewer.
- The work item's text is in the reviewer's prompt, so text written by whoever edits the tracker reaches a model that reads untrusted PR text. The reviewer is read-only by its gate, and the page marks the text as data; nothing checks that the model treats it so.
- A full reply that forgot its status line is spawned again: 2 runs in 434.
- The rule is prose. The test pins the pointer and the sentences, not what a session does with a reply. Decision 5 is the only check of behaviour.
- Decision 1 was not tried on a real change before this record. Whether a `spec` lens with the text finds more is not measured.
- No social source carries this record. The Reddit search returned two posts on a check or review reported as clean that was not; the site refused the read on 2026-12-01, so neither is quoted.

## Prior art

- alibaba/open-code-review (Apache-2.0, studied 2026-12-01, via github)
  - card: open-code-review
  - https://github.com/alibaba/open-code-review/issues/1997 "Exit 0 on a fully-failed review makes a green pipeline mean nothing."
  - https://github.com/alibaba/open-code-review/issues/1863 "Anything built on that output sees a clean review."
  - Lesson: a review tool showed a failed or partial run as a clean one on several surfaces, and its users fixed each surface separately as they met it.
  - Taken: one rule in one page for every place that spawns the reviewer, and a fixed line for a lens that did not run. Not taken: an exit code, because the kit's reviewer is an agent reply and not a process.

- obra/superpowers (MIT, studied 2026-12-01, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/issues/237 "this is a Claude Code platform limitation"
  - Lesson: a spawned agent knows only what its prompt holds; what the parent session read does not reach it.
  - Taken: the work item's text goes into the `spec` lens's prompt. Not taken: letting the reviewer read the tracker itself, which would give a model that reads untrusted PR text a tracker token.

- tedy-kit reviewer agent (MIT, studied 2026-12-01, via local)
  - plugin/agents/reviewer.md:33 "The tracker scripts do not run from here: name in your report a work item you needed and could not read."
  - Lesson: the agent was told to name an item it could not read, and no skill was told to hand the item over or to read what the agent named; 15 replies in 434 name one.
  - Taken: the caller hands the text over and copies what a lens says it did not read. Not taken: a rule keyed on the status word, which four replies in five would trip.

no social prior art: 2026-12-01 reddit: "AI code review agent failed silently reported as clean review"; x: "subagent reviewer blocked reported as reviewed"

position: review-independence conforms

# 0049: A weekly research run starts on a schedule, and two outside ideas a month may enter on trial

Status: accepted 2026-11-26 (user decision, asked after the third send of the same research directive: an unattended weekly run that only reads and records, and a trial lane for outside ideas). Changes one point of the plan behind ADR 0032, where every timer only wrote a stub and the breadth run started only when the maintainer started it. The maintainer's profile rules keep their text (decision of the same day): they bar fix and review rounds the maintainer did not start, and this run is neither. This record is where the exception lives.

## Context

- The maintainer sent one research directive three times in eight days. Its kit part did not change, apart from one closing sentence added in the third send.
- Everything built after the first send waits for the maintainer. Four timers count or write stubs, and the monthly breadth run "starts only when the user starts it". On 2026-11-26, 22 of 40 agenda rows were open and 10 stubs waited.
- The directive asks for research that does not depend on being reminded.
- Two source studies under the rule "adopt only on a measured local need" took nothing. One of them looked up 1,163 mechanisms of one source row by row: 563 were absent from the kit and none was taken. With no idea ever tried, a bar that is right cannot be told from a bar that blocks everything.
- The procedure capped a source study at 8 files. The first pass over the same source had skipped the main file of 9 of its core skills.

## Decision

1. **A weekly run.** The host's scheduler starts one session a week with the prompt `Weekly agenda run: follow docs/prior-art/weekly-run.md`. The kit adds no code for it. The run works one agenda row: the row that is longest overdue, or the open row with the nearest date when none is due. Rows that wait for a release, a model or a failure are left to those triggers.
2. **It reads and records.** It writes notes, the one agenda row, the private index, a one-page summary under `plans/reports/` and one pending stub that names the summary. It never edits a tracked file, commits, pushes, releases, opens a pull request, posts or installs.
3. **It never asks.** What needs the maintainer goes under "Needs you" in the summary, and the run goes on or ends.
4. **It shows that nothing else moved.** The summary ends with the kit's HEAD, `origin/main`, worktree list and status from before and after the run.
5. **The agenda row is changed by exact replacement of its one line, after a fresh read**, because interactive sessions edit the same file.
6. **A trial lane.** At most two outside ideas a month may enter the kit without a measured local need, when they are in real use elsewhere. Each trial is its own approved plan and ADR with `trial until <date>` in its status and a removal criterion fixed before the change. The weekly run names candidates and starts none.
7. **No file cap for a source tied to an open row.** Its mechanisms are listed and looked up in the kit one by one, and the unread part is named.

## Amended 2026-11-26, before the first run

The maintainer asked whether the run would follow the directive in full. It could not: it read one agenda line and the procedure, never the directive. An audit of the directive's third send against the run found three more gaps. Rows that wait on a Claude Code release or a model change were skipped, so the platform and model parts never ran unattended. The breadth run still started only when the maintainer started it. A problem no row covered had no place to go. The maintainer approved these changes the same day:

8. **The run reads the directive itself.** The third send is kept word for word in the private folder, and the run reads it before it picks a row. It is context, not a task list, and `weekly-run.md` wins where they differ. The procedure gains no rule: the directive asks for a mechanism that adapts, not a longer list.
9. **A receipt of sources.** Beside the summary the run lists every source by URL or path, marked full, part or opening only, and says what it did and left undone for each part of the directive that bears on the row.
10. **`release` and `model` rows fall due** from the date of a compat stub that waits for that trigger.
11. **Every fourth run is a breadth run.** It changes no row and lists row candidates.
12. **"Not on the agenda".** The summary names a problem no row covers and any evidence against something the kit assumes.
13. **Infrastructure rows are never picked** (maintainer's ruling). They wait for a session the maintainer starts.

## Kill criteria, fixed in advance

- **Unread summaries.** With three `weekly-run:` stubs waiting, the next run does no research and writes one `weekly-run kill` stub.
- **A run that moves anything else.** If the before and after states differ, or a run commits, pushes or posts, the schedule is paused until the maintainer rules.
- **Review on 2026-12-24**, after four runs: the rows whose status or answer the runs changed, the re-sends of the directive in `research-repeat.jsonl`, and the tokens of each run. With no row moved, the schedule is removed. The maintainer sets a token ceiling after the first two runs.
- **Trial lane, review on 2027-01-26.** With no trial started, or every trial removed, the lane's paragraph leaves the procedure.

## Consequences

- "Reads and records" and the 90-minute limit are instructions in a file. The host's scheduler takes a prompt and a time and has no field for permissions, folders or spend. The before-and-after record is the only check, and it reports after the fact.
- A gate that asks would hold an unattended run until someone answers. The run is told to park such a command; whether the host answers or holds was not tested before the first run.
- The run's own prompt is left out of the weekly research count (ADR 0032, counter method 2).
- The two-a-month limit and the trial status are text. No test counts trials.
- The summary is one more stream for the maintainer to read, beside the digest and the compat stubs.
- Nothing guarantees that a run follows the directive. The receipt is the run's own account of itself; it names each source so that the maintainer can open a few and check, and no script checks it.

## Prior art

- orwa-mahmoud/nightshift (MIT, studied 2026-11-18, via github)
  - card: orwa-mahmoud-nightshift
  - https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/lib/plan-room.sh#L281 "printf 'review parked %s\n'"
  - Lesson: an unattended shift parks what needs the owner and shows the parked entries when the owner next comes in; parking a judgement call is prompt text there too.
  - Taken: the "Needs you" section and the rule never to ask. Not taken: the stop hook and the punch list, more machinery than one read-only run needs.
- KKKKhazix/agent-autoloop (MIT, studied 2026-11-18, via github)
  - card: kkkkhazix-agent-autoloop
  - https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/worker/contract.ts#L68 "要问人就把问题写进回执、结束这一轮；回答来了会再派给你，接着这个会话。"
  - Lesson: a worker that must ask writes the question into its receipt and ends the round.
  - Taken: the same rule for the weekly run.
- u/Ok_Jackfruit3127 on r/ClaudeAI (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1vlo4nx/two_of_my_scheduled_claude_agents_silently_wiped/ "a successful write looks exactly like a correct one."
  - Lesson: two scheduled agents that each wrote back a whole shared state file erased each other's work without an error. Only the opening of the post was read; the site blocked the full page.
  - Taken: the run changes one agenda line by exact replacement after a fresh read, and never writes the whole file back.
- u/ChemicalExcellent463 on r/ClaudeCode (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1xdh4kc/my_nightly_claude_code_and_codex_review_has_111/ "The bottleneck is me."
  - Lesson: a nightly job left 111 items waiting for its owner. Only the opening of the post was read.
  - Taken: one row a run, a one-page summary, and a stop when three summaries wait.
- tedy-kit ADR 0039 kill criterion (MIT, studied 2026-11-26, via local)
  - docs/adr/0039-a-weekly-report-only-kit-digest-with-a-kill-criterion-fixed-in-advance.md:25 "When 3 digest stubs wait unarchived, the next run writes no digest."
  - Lesson: a recurring report stops itself when its reader stops reading.
  - Taken: the same rule for the weekly summaries.

position: learning-loop conforms

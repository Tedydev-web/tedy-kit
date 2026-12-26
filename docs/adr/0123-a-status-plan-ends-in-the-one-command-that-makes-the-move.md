# 0123: A status plan ends in the one command that makes the move

Status: accepted 2026-12-26 (the maintainer approved the trial and its budget before it ran, and this change after its result). Amends [ADR 0012](0012-work-package-status-follows-pull-requests.md) and the runtime part of [ADR 0025](0025-the-tracker-is-a-port-and-openproject-a-pack.md).

## Context

The question was where the kit makes a small task heavier than it needs to be. Of the `101` runs of `/tedy:dev` in one project of the maintainer between 2026-11-20 and 2026-12-26, `11` led to a pull request of at most thirty changed lines of code. Read one by one:

- **Questions, the app run, the checks, the reviewer and the report stay.** In nine of `14` answers the maintainer chose something else than the advice. The app was started in six runs, and four of them changed the code after it. The checks went red in four, and two of these changed the code after it. The reviewer found a real defect in four of `14` readings; one led to a change of the code. Four of `11` reports were opened again later.
- **Moving the status of the work item is where steps repeat each other.** The page asked for five of them: plan, preview each `set`, write a batch file, ask for its summary line, run it. The plan already knew the target and the lock.

Counted over all roles on the maintainer's machine, 2026-11-20 to 2026-12-25, Claude Code only, without subagents and without the threads of the kit itself:

| Command | Calls |
|---|---|
| `op-status.mjs plan` | `189` |
| `set` without `--apply` | `218` |
| writing the batch file, `116` of them with `--summary` in the same call | `255` |
| `--summary` alone | `142` |
| running the batch | `261` |

That is `1,065` calls for `261` runs of a batch that holds nothing but status or assignee changes: `4.1` for each run, with the plans that moved nothing counted in, and about `71` USD at public prices. A second program, written from the definition alone, found `1,078` calls and the same `261` runs. Nine of the runs were refused or failed, none because of the tracker's form; five of the `218` previews showed a form error. `merged-sweep.mjs` has written its batch by itself since the job layer went ([ADR 0023](0023-roles-run-inline-and-the-job-layer-is-removed.md)).

## Decision

1. **`op-status.mjs plan` writes the batch and prints the command that runs it.** For each work item it prints one line, `[<from>] → <status>` or `skip:` with the reason, then the summary line of the batch and `publish-batch.mjs <file> --moves "<summary>"`. The `set` lines are gone, and with them `statusPreview` from the contract of a tracker pack. The batch lies in `<state>/status-batches/`, not in the project, under a name made from its content, so a later plan never changes what an earlier command runs. `publish-batch.mjs` deletes it once every item ran. An item that cannot be read is named, the others are still planned, and the exit code is 1.
2. **`publish-batch.mjs` stays the only writer.** `plan` starts it with `--summary` and passes on what it prints. So the checks of the gate, the form, the lock and the undo record are the ones from before, and in `strict` mode the command has `--shows`, comes with its `[AP-<8hex>]` and waits for the user.
3. **`merged-sweep.mjs` prints that command too,** instead of the `--summary` command that led to it.
4. **`--merging <n>` only previews.** It prints the lines and no command, because the merge has not happened.
5. **`plugin/shared/status-flow.md` and the merge page of `/tedy:review-pr` say: run the printed command as it stands, then quote its lines.** They also say what to do when it is refused: after a change of the item, without the batch file or in another project, plan the same items again; for any other reason, name the refused item in the reply and plan the ones after it.
6. **A batch names the project it was planned in,** by the file of its map, and `publish-batch.mjs` refuses to run it in a folder of another project or of none. The command holds only absolute paths and looks as if it ran from anywhere, while the numbers of GitHub issues repeat between repositories. In the old way the preview line showed the repository.

Rejected:

- A verb that writes by itself (`op-status.mjs move`). It would be a second way to write that the gates do not see, since `op-status.mjs` passes them as a command that only reads.
- A form check inside the plan. It would find a refused form before the first write, for two to five more requests with every item, and the form refused five of `218` previews.
- `--repo` in every GitHub item. `--moves` would have to accept that flag, and with it a change of status in any repository the account can write to. Such a batch is held for approval, and stays so.

## Trial

Claude Code 2.1.358 with Opus 5.6 at medium effort in a sandbox, a stand-in for OpenProject and one for `gh`, approvals on `light`. Each cell starts where the draft pull request is open and only the status is left. The criteria were written before the first cell. Three versions, three cells each for each task. The new code and the new page were an early build of this change:

| Task | v0.89.0 | the new code, the old page | the new code and the new page |
|---|---|---|---|
| `In progress`, must move: calls for the status | 4, 4, 5 | 5, 4, 4 | 2, 2, 2 |
| the same: all calls | 7, 9, 8 | 10, 8, 6 | 4, 4, 4 |
| the same: seconds | 22, 27, 26 | 33, 23, 19 | 16, 14, 16 |
| `On hold`, must stay: calls for the status | 2, 1, 2 | 2, 2, 2 | 1, 1, 1 |

- A call counts when it names one of the status scripts, so reading the help of `publish-batch.mjs` counts too: every second call in the `On hold` row is one, and one call in three of the `In progress` cells.
- All `18` ended with the right status, wrote nothing else and named the right status in the reply. No gate refused a call.
- **The code alone did not lower the number of calls.** With the old page the agent ran the batch that lay ready, but it asked for the summary first in all three moves and previewed the `set` in two of them. So code and page go together.
- The new version was faster in every cell of both tasks and cheaper in every cell of the first one only. The amounts depend on how warm the prompt cache is, so they do not measure a saving.
- **Nine more cells followed:** `3` on Opus 5.6 and `3` on Sonnet 5.6 with the code and the page as they went into review, `2` on Sonnet 5.6 after the first repairs, and `1` on Sonnet 5.6 with the finished version. Each took `2` status calls for a move and `1` for the item on hold, and all were right. No cell met a refused run or used GitHub Issues; for these there are the tests and the readers below.
- One whole run with the early build, from "do this work item" to the draft pull request with two moves, met its four criteria with `4` status calls and no question. It is one run and proves no rate.
- Three pairs of readers who had only the pages, each time one on Opus 5.6 and one on Sonnet 5.6, named the right next step in `15` of `15` invented situations, in `7` of `7` harder ones and, with the last repairs in the page, in `10` of `10`: an item refused in the middle of a batch or between its two steps, a batch file that is gone, an item that cannot be read, a shell that stands elsewhere or in another project. Four phrases that the last pair had to guess at were rewritten after that.
- Eleven scripted cases without a model, and two on v0.89.0 as a check of the harness, cover the lock that moved, two steps in one move, the bug that goes back to its tester, `strict`, a type without a flow and the preview of a merge.

## Prior art

- opentofu/opentofu at `4a6a490e` (MPL-2.0, studied 2026-12-26, via github)
  - card: opentofu-opentofu
  - https://github.com/opentofu/opentofu/blob/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb/internal/command/views/operation.go#L379 "To perform exactly these actions, run the following command to apply:"
  - https://github.com/opentofu/opentofu/blob/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb/internal/backend/local/backend_local.go#L393 "The given plan file can no longer be applied because the state was changed by another operation after the plan was created."
  - Lesson: the plan is saved to a file, its output ends in the command that applies this very file, and the file is refused once something has changed.
  - Taken: the file and the command. The refusal was there already, as the lock of the item.
- Anthropic, writing effective tools for agents (engineering post, studied 2026-12-26, via web)
  - https://www.anthropic.com/engineering/writing-tools-for-agents "handle frequently chained, multi-step tasks in a single tool call"
  - Lesson: count the calls of real sessions, and let one tool do what the agent chains every time.
  - Taken: plan, preview, batch and summary in one call. Not taken: the write as well, because the gate has to see it as a command of its own.
- Command Line Interface Guidelines (CC BY-SA 4.0, studied 2026-12-26, via web)
  - https://clig.dev/ "When several commands form a workflow, suggesting to the user commands they can run next helps them learn how to use your program"
  - Lesson: when commands form a workflow, the output of one names the next.
  - Taken: the next command is complete and can be run without a change.

no social prior art: 2026-12-26 x: "agent tool preview prints the exact apply command to run next"; reddit: "agent tool preview prints the exact apply command to run next"

X asked for a login and Reddit refused the request, so both were searched only through a web search.

sweep-receipt: sha256:208d8742cdf613d3b3d09787ffb439550d643232285f7e9c7b93eecd5d28bd9f (github, repo_issues, x:need_login, x_fallback, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 124 hits)

position: tracker-status conforms

## Consequences and kill criterion

- Except before a merge, the maintainer reads the `<from> → <status>` line after the move and no longer before it. Whoever wants to see it first sets `gates.approvals` to `strict`.
- `undo.mjs pop` takes back the last write only, which is one step of one item, and a second `pop` brings it back. Another item of the batch goes by its id from `undo.mjs list`. Of a move in two steps only the last one can be taken back this way on OpenProject. That was so before; nobody had called `undo.mjs` in the counted time.
- The form of the tracker is checked when the batch runs, not one step earlier. A refused step is not written and stops the batch: what stands before it stays written, also an earlier step of the same item, and what stands after it does not run.
- The reminder at the end of a turn looks for `--summary`. The agent no longer types it for a status, so a planned move that nobody ran brings no reminder. A later plan of the item finds it again; a sweep does when its pull request was opened or merged since the last sweep and the item is assigned to the user.
- A plan that is never run leaves its file in the state folder, a few hundred bytes for one item, and nothing clears it away.
- In `strict` mode two sessions that plan the same item get the same approval code, and the yes counts only in the one that planned the item or tried its command last. The other is asked again.
- Shown for two small status tasks in short threads of an invented project. What it saves in a long thread or in a real project is not known.

**Kill criterion.** Thirty days after the release, count again as in the table above: calls for each run of a batch of nothing but status or assignee changes. Above `3`, look first at how many plans moved nothing. When the moves themselves still take more than two calls, the page is not followed, and the page or this decision goes. If a status was moved wrongly and the preview of the old way would have shown it, the preview comes back.

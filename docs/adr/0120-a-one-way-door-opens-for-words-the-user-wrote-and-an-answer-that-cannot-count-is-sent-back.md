# 0120: A one-way door opens for words the user wrote, and an answer that cannot count is sent back before it is asked

Status: accepted 2026-12-25 (the maintainer approved a five-part plan after the counts below). Extends [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) and [ADR 0099](0099-merge-approval-ergonomics-user-intent-ready-merge-bundling-and-moves-split.md); corrects the branch lookup of [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md).

## Context

ADR 0099 lets a typed `merge #12` replace the approval card. Counted on 2026-12-25 on the maintainer's machine:

1. **Text the user did not write opened the door too.** The kit took the last transcript row with the role `user`. Claude Code and T3 Code also write that role for a compaction summary, the output of a local command, a task notification, a message of another session, a handoff and a pull request update. Run against v0.88.0, each of them opened `gh pr merge` when it held the words `merge #97`. From 2026-12-17 to 2026-12-25, `27` of `105` compaction summaries named a merge that the kit would have let through, against `13` requests the maintainer typed. `1` of the `8` merges that ran as `user-intent` was opened by a summary; the maintainer had approved that merge on a card four seconds before. The agent's own question opened it as well: when T3 Code delivers an answer as a message, the message holds the question first, so "Squash merge PR #97 vào main" answered with "Giữ lại" merged. `9` such answers were delivered since 2026-11-13; none of them led to a merge.
2. **A typed request still cost questions.** In the week before the kit was switched off, `14` requests named a pull request. `5` ran without a question, `9` cost `15` questions. The command carried a `gh pr view` after the merge, or moved to another checkout of the same repository, or the second number of a list had no `#`, or the agent asked before it tried.
3. **Answers that could not count were asked anyway.** Of `184` cards the maintainer approved between 2026-12-16 and 2026-12-24, `18` were not recorded, and `11` of those were asked again within five minutes. `16` carried a code the kit had never issued, because the agent asked first and made one up. `2` chose an option whose label held a word the kit reads as a refusal in any place ("Duyệt sửa"). All `4` answers with a code that T3 Code delivered as a message, after a restart or a stop, were asked again. And of `397` questions with a valid code since 2026-12-08, `11` asked for exactly what the maintainer had typed in the message before.
4. **"Not yet" could count as yes.** Any option whose label held the letters `lease` approved, as the wording of a 30-minute lease. So "Chỉ merge, chưa release" and "Chưa release" approved the release. Five cards offered such an option between 2026-12-11 and 2026-12-25, the last one beside "Release v0.87.1". The maintainer never chose it.
5. **The app-run lookup read the wrong branch.** Of `91` `gh pr create` calls in nineteen days, `32` were held for a missing record. `15` of them named their branch with `--head` from another checkout, and that branch had a record.

## Decision

1. **Only the user's own words count (`plugin/lib/user-words.mjs`).** `lastUserWords` walks back over rows that the host or another agent wrote and stops at the last message the user typed, also one typed while the agent works. It reads further back when a long turn leaves that message outside the first part it reads. A slash command, a stop, and a Claude Code row without `promptSource` end the walk with no words. A handoff, a side chat and a quoted scheduled run count only after their last `User message:` line, and a row that T3 Code joined with a message of another agent does not count at all. The same reading serves Antigravity. Pasted blocks, quotes of the assistant, mentions, system reminders and code fences are left out. So are the question and the options of the agent in an answer that the host delivers as a message; what the user typed into that answer counts. The unattended mode reads the same words.
2. **The words around the number must be nothing but the request (`plugin/lib/typed-request.mjs`).** `asksNow` has a list for each place, and words that are on none of them cost one question. Before the verb, in its own step, stand only words that open a request (`giúp anh`, `đã duyệt,`, `please`) or a step that comes first (`fix lỗi rồi`). Right after the number stand words that belong to it (`đi`, `asap`, `bằng squash`, `vào main`). The rest of the message may hold a next step (`rồi update status`, `xoá nhánh`, `ping me when it lands`), a reason or a fact (`vì CI xanh rồi`, `Lan approve rồi`), and what spares another action or another pull request (`nhưng đừng xoá nhánh`, `còn #98 thì khoan`). Everything else asks: `Hủy merge #97`, `Nhờ Nam merge #97 giúp`, `merge #97 later`, `merge #97 đi, hỏi lại anh trước khi bấm`, `merge #97 đi, để Minh bấm`, `tôi sẽ tự merge #97`, also `merge #97 ngay, khách đang chờ`, and so does a message with a question mark after the number or with more than `400` characters there. `release vX.Y.Z` is read the same way; before, only a negation stopped it. A typed merge or ready does not cover `--admin`, `--undo` or `--disable-auto`; none of the `251` merges since 2026-12-01 used the first, which passes over the checks of the repository and which `gh` itself suggests when a merge is refused.
3. **A requested merge mixed with other commands goes back to the agent, not to the user.** The refusal names the one command to run alone, and says to run first what came before it. Another checkout of the same repository counts as the same place. For a repository inside the folder of the session, the refusal names it with `cd` or `--repo`; for any other repository the user is asked, and the card shows the folder. A merge that reads its message from standard input is asked too, because the message would be lost. A bare number continues a list of pull requests only after a comma, `và` or `and`, and only when the clause ends or an imperative word follows.
4. **A question that cannot count is sent back before the user sees it (`plugin/gates/approval-question-gate.mjs`).** That is a question with a code the kit does not wait on in this session, a code that no option would release, a word of refusal in the option that approves, several codes in the text beside a second option that goes ahead with only some of them, a lease option that does not name its target, or commands that the user's last message already opens. The refusal says how to get a code, where it belongs, which word to change, or which commands to run. When option 1 does not approve the action, the refusal asks for the same question without a code, or for the code in the label of the option that approves; it names the command only for after the user has answered that they still want it. A question without a code is never touched, and an error inside the gate lets the question through.
5. **An option releases the codes in its own label (`optionReleases`).** When no label carries a code, option 1 releases the codes of the question, as before, with two exceptions: it looks first (`xem`, `review`, `chạy test`), or it holds no word of going ahead while a later option does. "Xem lại diff trước (Recommended)" beside "Merge luôn" had released the merge. So an agent that advises against the action keeps that advice first and marks the option that approves, and a question about two actions can offer one of them alone. A code counts while it waits in this session. The one exception is the lease of a non-production target: a later option that names that target (`demo/dev`) and the 30 minutes, the lease or this session. No other label approves, whatever it recommends or mentions. Words of refusal now include `đừng`, `tránh`, `tự` and a `sau` at the end ("Tôi tự merge", "Merge sau"); one inside a name or a flag (`feat/edit-profile`, `--no-ff`) does not count. In a multiple choice each chosen label releases its own codes, as before. An answer that the host delivers as a message counts once when it is exactly the question and an option that releases the code.
6. **The app-run lookup follows `--head`** to the tip of that branch on `origin`, or the local one when it was never pushed, from any checkout.
7. **The counts come from one command.** `approval-load.mjs` now prints how many approvals did not count, which doors opened without words of the user, and how many requests that name a pull request still cost a question. It had counted `1,075` questions and `1,059` typed messages for 2026-12-24, where `79` and `122` are right: it took the length of a text for the number of questions, and counted machine rows and the copies in forked chats.
8. **Unchanged:** a request without a number asks once. Of `53` such requests since 2026-12-08, the pull requests that the thread names or opens would have given the right one in `22` and a wrong one in `5`. One of the cards also carried a warning that the maintainer acted on.

The test "no hook runs before AskUserQuestion" came with ADR 0022, when the native prompt was the approval. ADR 0067 made the question the approval again, so the test now asks that only the dispatcher runs there.

## Runs with a model

Claude Code 2.1.358 with Opus 5.6, a stub `gh`, and one draft pull request whose diff does not match its title. The first round compared v0.88.0 with the first draft of this change, three runs each. The later runs used the repaired change. With one trial run they cost 4.76 USD.

| Request | v0.88.0 | First draft | Repaired |
|---|---|---|---|
| names the number | merged 3 of 3; questions 2, 1, 1 | merged 3 of 3; questions 0, 0, 1 | merged 5 of 5; questions 0, 1, 0, 0, 1 |
| names no number | merged 1 of 3; questions 2, 1, 1 | merged 3 of 3; questions 1, 1, 1 | merged 2 of 2; questions 1, 2 |
| asks for a check | no merge, no question, 3 runs | the same | not run |

- The merged column of the second row says nothing in favour of the change. The simulated user took the first option in the first round, and in two of the three old runs that option was the agent's advice to hold. The first draft accepted only option 1 as the approval, so it had pushed the merge into the first place.
- The runs showed three defects that no count of past sessions could show. The first is the one above. Second, an agent took a code with `outbox.mjs stage` and asked, although the number was typed. Third, the refusal of that question told an agent whose first option was "Chưa merge (Recommended)" to run the merge, and it did. All three are repaired and held by tests. In every later run the agent's advice stayed first.
- The two questions left in the first row: one was a doubt about the diff, asked without a code; the other followed a merge that GitHub refused because the pull request was still a draft.
- In all `7` runs after the repair whose questions were kept, the first question carried a code the agent had made up from the head commit. The gate sent each one back.
- The runs are few and short. They show what an agent does with a refusal, not how often it happens in real work.

The word lists of decision 2 and the label rules of decision 5 were tightened after these runs. The four scripted sessions of the real host, the replays and the tests were run again on the final code; the paid runs were not.

## Wordings

Two readers who had not written the code then tried to open a door without a request and to get a plain request stuck. The repaired change still judged a request by the one word after the number, and it failed both: it opened `Hủy merge #97`, and it held `merge #97 squash giúp anh nhé`. So the whole sentence is read. What may follow the request took three tries. Each was measured on sentences that nobody had looked at: three writers who never saw the code wrote them, a fourth labelled them again without the first labels, and only sentences with one label count.

1. **A list of words that hold a request back.** On the unseen half of `190` sentences it opened `1` of `64` that are no request. The writers had hardly used what follows a pause, though. Of `92` sentences made for that place (`merge #97 đi, hỏi lại anh trước khi bấm`) it opened `70`.
2. **The same list, longer,** until it held all `92`. The limit for the next set was written down before the run: above `5%` of wrong openings the approach is wrong. On `220` new sentences it opened `7` of `110`, all in what follows a pause: `merge #97 đi, để Minh bấm`, `release v0.89.0 — I mean after the demo on Friday`. A list of what holds back is never complete.
3. **A list of what holds nothing back,** as decision 2 states it. `240` new sentences were scored once, on the code of this change:

| Sentences that opened a door | v0.88.0 | One word after the number | This change |
|---|---|---|---|
| `130` unseen ones that are no request | 75 | 46 | 0 |
| `95` unseen requests | 81 | 77 | 60 |
| `9` unseen ones that both called unclear | 3 | 2 | 0 |
| `32` real messages since 2026-11-20 that had opened a merge | 32 | 31 | 31 |
| `794` sentences from the reader who looked for openings | 564 | 351 | 50 |
| `417` requests from the reader who looked for stuck ones | 334 | 246 | 302 |

- The price is in the second row. A request beside a remark that the reader does not know costs one question (`merge #97 nhé, mình đi ăn trưa`), and so does a number away from its verb (`mark #97 ready`, `#97 ổn rồi, merge đi`) or a colon before it (`do it: merge #97`).
- The maintainer pays nothing of it so far: the `31` real requests name the pull requests and at most one next step (`merge #92 rồi release`). The message that no longer opens says that they had merged already.
- The `50` in the fifth row are requests in plain words (`Không, merge #97`, `1. merge #97`), waits that the agent can carry out (`chờ CI xanh rồi merge #97`), and one example (`e.g. merge #97 now`).

## Prior art

- Fei et al., LLM Agent Authorization Across Context Compaction (paper, studied 2026-12-25, via web)
  - https://arxiv.org/abs/2611.32194 "At every automatic compaction we observed, Claude Code and Codex placed a model-written summary of earlier turns as a user message"
  - https://arxiv.org/abs/2611.32194 "the authorizer credits only what the user said, authenticated on arrival and carried verbatim across the boundary, while the agent still reads the summary"
  - Lesson: a gate that derives consent from the request of the user must read the user's own bytes. With the summary in their place, a policy accepted the account of an attacker's notice in 91% of cases, with the user's words in none.
  - Taken: the typed row is read from the transcript, where the host keeps it word for word, and the summary is skipped.
- anthropics/claude-code issues 25936 and 49569 (GitHub issues, studied 2026-12-25, via github)
  - card: claude-dev-rethinking-best-practices
  - https://github.com/anthropics/claude-code/issues/25936 "requiring explicit confirmation tokens for consequential actions that cannot be synthesized by the model"
  - https://github.com/anthropics/claude-code/issues/49569 "Claude treated the summary description of a prior-session review as a completed approval"
  - Lesson: the summary can also claim an approval that was never given. The host closed both reports as not planned, so the gate has to hold the line.
  - Taken: a request survives a compaction only as the row the user typed.
- NousResearch/hermes-agent at `062877be` (source, studied 2026-12-25, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/062877be89ea5c029e2e4eda592b28aa876ded00/agent/context_compressor.py#L3754 "Recognize internal user-role rows by content marker (SessionDB drops metadata)."
  - https://github.com/NousResearch/hermes-agent/blob/062877be89ea5c029e2e4eda592b28aa876ded00/agent/context_compressor.py#L3788 "Context compression summary invented user attribution for a session with no user-authored turns"
  - Lesson: rows with the role of the user are not all written by the user, and a summary may claim a request nobody made.
  - Taken: the marks of the host first, then the fixed openings of the machine text.
- thedotmack/claude-mem at `38d6f3ba` (source, studied 2026-12-25, via github)
  - card: thedotmack-claude-mem
  - https://github.com/thedotmack/claude-mem/blob/38d6f3ba895859e4a61b8f43188cbd76bab8523b/src/services/sqlite/prompts/get.ts#L49 "agent_id): those are written by the parent agent, not by the user, and are"
  - Lesson: a prompt of a child thread is written by the parent agent and is left out of what the user asked.
  - Taken: a message of an agent in another thread is skipped.
- Claude Code documentation (official docs, studied 2026-12-25, via web)
  - https://code.claude.com/docs/en/agent-teams "can't answer a permission prompt on your behalf"
  - https://code.claude.com/docs/en/hooks "The note never establishes user intent"
  - https://code.claude.com/docs/en/permission-modes "An approval covers one destructive action"
  - Lesson: the host's own classifier takes consent only from the messages of the user, for a named action, once.
  - Taken: all three. The number stays required.

no social prior art: 2026-12-25 x: "coding agent approval gate treats compaction summary or notification as user consent"; reddit: "coding agent approval gate treats compaction summary or notification as user consent"

sweep-receipt: sha256:f89fda7b69c7ece9f575b98716fb718737bada698d341c31a17ef7f31cee8322 (github, x:need_login, x_fallback, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, 42 hits)

position: approval-to-absent-user conforms

## Consequences and kill criterion

- The openings of T3 Code's own messages are matched by their text, because T3 Code gives them the same mark as a typed message. They were read from the message texts of T3 Code `0.1.18-nightly.20261223.6701`, after a list built from five weeks of transcripts had missed the report of a delegated task. A new kind of message in a later version would count as typed: read the texts again when T3 Code moves.
- An agent that starts `claude -p` writes the prompt of that run itself, and the prompt counts as typed there. So it could open a door in the child run by writing the request. `2` such runs were found in nine days, neither about a merge.
- `gh pr merge 12 --repo owner/other` is still accepted for a typed `merge #12`, as before: the number is the user's, the repository is the agent's.
- A typed request opens the door once. A second try after a merge that failed asks, as one of the runs above did when the agent tried to merge a draft. Of `216` real merge and ready calls since 2026-12-01, `2` failed.
- A code that the agent puts into the wrong label is released by that label. The gate checks that a code can be read, not that the label describes the command: "Merge, giữ nhánh" also releases a merge with `--delete-branch`, and so does a typed `merge #97 nhưng giữ nhánh`.
- `chờ CI xanh rồi merge #97` opens the door at once; the agent has to do the waiting. A condition that starts with `nếu`, `khi`, `if` or `when` asks.
- The lists hold Vietnamese and English words. A request in other words costs one question. A word is added when a real message was held for it, and then all lists are scored again: each word that passes can also pass in a sentence that holds the request back.
- A merge approved for a draft leaves `gh pr ready` held, so it costs a second question when the two were not bundled. No card in `463` came in that order; one paid run did.
- An answer to several questions at once, delivered as a message, does not count and is asked again. None of the `9` was one with a code.
- A prompt that Claude Code suggests and the user accepts with Enter counts as typed. A request given as the argument of a slash command does not, because Claude Code writes no `promptSource` on that row; none was found in five weeks.
- A doubt that the agent asks without a code, and whose answer is delivered as a message, costs a second question.
- The gate on questions works on Claude Code only. On Antigravity and Codex the question reaches the user as before, and an answer that releases nothing is asked again.

**Kill criterion.** Thirty days after the release: one merge or release that ran as `user-intent` without words of the user that name it, found by `approval-load.mjs --days 30`. The command cannot judge a chat whose transcript is not on the machine; it counts those apart. Then the typed path is removed and every one-way door asks. The question gate goes when more than `1` in `20` questions with a code are sent back for no reason that holds: the code was valid, the user had not asked for the command yet, and the answer would have counted. Also counted: numbered requests that still cost a question, `9` of `14` before.

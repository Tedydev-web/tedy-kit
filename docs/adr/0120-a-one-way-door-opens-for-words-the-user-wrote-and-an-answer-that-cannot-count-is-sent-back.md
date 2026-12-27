# 0120: A one-way door opens for words the user wrote, and an answer that cannot count is sent back before it is asked

Status: accepted 2026-12-25 (the maintainer approved a five-part plan after the counts below). Extends [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) and [ADR 0099](0099-merge-approval-ergonomics-user-intent-ready-merge-bundling-and-moves-split.md); corrects the branch lookup of [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md). Amended by [ADR 0133](0133-a-posted-review-is-watched-and-a-typed-merge-gets-an-age.md) (a typed merge or ready counts for 30 minutes and does not cover `--auto`; an approval that arrives as a message counts for 15 minutes).

## Context

ADR 0099 lets a typed `merge #12` replace the approval card. Counted on 2026-12-25 on the maintainer's machine:

1. **Text the user did not write opened the door too.** The kit took the last transcript row with the role `user`. Claude Code and T3 Code also write that role for a compaction summary, the output of a local command, a task notification, a message of another session, a handoff and a pull request update. Run against v0.88.0, each of them opened `gh pr merge` when it held the words `merge #97`. From 2026-12-17 to 2026-12-25, `27` of `105` compaction summaries named a merge that the kit would have let through, against `13` requests the maintainer typed. `1` of the `8` merges that ran as `user-intent` was opened by a summary; the maintainer had approved that merge on a card four seconds before. The agent's own question opened it as well: when T3 Code delivers an answer as a message, the message holds the question first, so "Squash merge PR #97 vào main" answered with "Giữ lại" merged. `9` such answers were delivered since 2026-11-13; none of them led to a merge.
2. **A typed request still cost questions.** In the week before the kit was switched off, `14` requests named a pull request. `5` ran without a question, `9` cost `15` questions. The command carried a `gh pr view` after the merge, or moved to another checkout of the same repository, or the second number of a list had no `#`, or the agent asked before it tried.
3. **Answers that could not count were asked anyway.** Of `184` cards the maintainer approved between 2026-12-16 and 2026-12-24, `18` were not recorded, and `11` of those were asked again within five minutes. `16` carried a code the kit had never issued, because the agent asked first and made one up. `2` chose an option whose label held a word the kit reads as a refusal in any place ("Duyệt sửa"). All `4` answers with a code that T3 Code delivered as a message, after a restart or a stop, were asked again. And of `397` questions with a valid code since 2026-12-08, `11` asked for exactly what the maintainer had typed in the message before.
4. **"Not yet" could count as yes.** Any option whose label held the letters `lease` approved, as the wording of a 30-minute lease. So "Chỉ merge, chưa release" and "Chưa release" approved the release. Five cards offered such an option between 2026-12-11 and 2026-12-25, the last one beside "Release v0.87.1". The maintainer never chose it.
5. **The app-run lookup read the wrong branch.** Of `91` `gh pr create` calls in nineteen days, `32` were held for a missing record. `15` of them named their branch with `--head` from another checkout, and that branch had a record.

## Decision

1. **Only the user's own words count (`plugin/lib/user-words.mjs`).** `lastUserWords` walks back over rows that the host or another agent wrote and stops at the last message the user typed, also one typed while the agent works. It reads further back when a long turn leaves that message outside the first part it reads. A slash command, a stop, and a Claude Code row without `promptSource` end the walk with no words. A handoff, a side chat and a quoted scheduled run count only after their last `User message:` line, and a row that T3 Code joined with a message of another agent does not count at all. The same reading serves Antigravity. Pasted blocks, quotes of the assistant, mentions, system reminders and code fences are left out. So are the question and the options of the agent in an answer that the host delivers as a message; what the user typed into that answer counts. The unattended mode reads the same words.
2. **The whole message must be the request and words from closed lists (`plugin/lib/typed-request.mjs`).** `asksNow` starts at the request and takes the message apart to both sides. No place takes free text, and a word that is on no list costs one question. Before the request may stand: a word that opens one (`giúp anh`, `ok,`, `please`), a step of work with a link word behind it (`fix lỗi rồi`, `rebase and`), a wait that the agent can carry out (`chờ CI xanh rồi`), and a fact of a fixed form (`CI xanh.`, `anh duyệt rồi,`). After it may stand: what belongs to it (`đi`, `asap`, `bằng squash`, `vào main`), a step built from listed verbs and listed objects (`rồi update status task`, `, xoá nhánh`), a fact, and a clause about another pull request (`, còn #98 thì khoan`). Everything else asks: `Hủy merge #97`, `Nhờ Nam merge #97 giúp`, `merge #97 later`, `merge #97 đi, để Minh bấm`, `CI xanh thì merge #97`, `tôi sẽ tự merge #97`. So do a list with dashes or numbers, a question mark, the asked number once more outside the request, and more than `400` characters around the request. A limit on the command itself asks too, because the gate does not compare it with the command: `merge #97 nhưng đừng xoá nhánh`, `merge #97 vào staging`. `release vX.Y.Z` is read the same way; before, only a negation stopped it. A typed merge or ready does not cover `--admin`, `--undo` or `--disable-auto`; none of the `251` merges since 2026-12-01 used the first, which passes over the checks of the repository and which `gh` itself suggests when a merge is refused.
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

The reader of decision 2 was written again and the label rules of decision 5 were tightened after these runs. The four scripted sessions of the real host, the replays and the tests were run again on the final code; the paid runs were not.

## Wordings

Two readers who had not written the code then tried to open a door without a request and to get a plain request stuck. The repaired change still judged a request by the one word after the number, and it failed both: it opened `Hủy merge #97`, and it held `merge #97 squash giúp anh nhé`. So the whole message is read. How took five tries. Each was measured on sentences that nobody had looked at: three writers who never saw the code wrote them, a fourth labelled them again without the first labels, and only sentences with one label count. After the third try, readers of the code tried to break it as well, and a judge who saw neither the code nor their reasons said which of their messages were requests. Every limit was written down before its run.

1. **A list of words that hold a request back.** On the unseen half of `190` sentences it opened `1` of `64` that are no request by the label of the writers. The writers had hardly used what follows a pause, though. Of `92` sentences made for that place (`merge #97 đi, hỏi lại anh trước khi bấm`) it opened `70`.
2. **The same list, longer,** until it held all `92`. On `220` new sentences it opened `7` of `110`, above the limit of `5%`, all in what follows a pause: `merge #97 đi, để Minh bấm`, `release v0.89.0 — I mean after the demo on Friday`. A list of what holds back is never complete.
3. **A list of what holds nothing back, but with free words in a step.** A step had to begin with a listed verb; what followed the verb was free, except for some forbidden words. It opened `0` of `130` new sentences that are no request. Then three readers of the code opened it with `62` messages that the judge called no request: `merge #97 nhưng đừng xoá nhánh và chờ anh duyệt đã`, `Thêm vào todo⏎merge #97`. The forbidden words were a list of what holds back once more. People who do not know the code had not written such sentences.
4. **Closed lists in every place,** as decision 2 states it. Three new readers tried `97,200` messages, most of them put together by a script. The judge called `11` of those that opened no request. The limit was `10`; above it, only the verb, the number and filler words were to stay. That smaller reader was measured and not taken, against the rule set before: it asks about `19` of the `31` real requests, and `10` of the `11` messages have one shape and report a merge that is done (`merge #97 rồi, update docs`), so an open door has nothing left to merge. The shape was removed.
5. **The same lists with a few shapes and words less.** Three more readers, one for each kind of meaning, tried `15,761` messages. The judge called `2` of those that opened no request (`merge #97 → đừng merge #097`, `merge #97 vào staging`); the limit was `3`. Both were removed. Then the code was frozen and `240` new sentences were scored once:

| Messages that opened a door | v0.88.0 | Third try | This change |
|---|---|---|---|
| `131` new ones that are no request | 68 | 0 | 0 |
| `95` new requests | 70 | 49 | 25 |
| `7` new ones that both called unclear | 2 | 0 | 0 |
| `31` real requests since 2026-11-20 | 31 | 31 | 31 |
| `75` from the readers of the code that are no request | 73 | 62 | 0 |
| `320` earlier ones that are no request | 161 | 0 | 0 |
| `282` earlier requests | 238 | 204 | 144 |

- **The price is in the second row.** Of `95` requests in the words of other people `70` cost one question, `25` on v0.88.0. That is below the lower limit of `30%` open that was written down before, so it is a choice for the maintainer and no reason to add words: words added for a set are not checked by that set. The third try asks less, with the same `0` on unseen sentences, and its holes came to light only through readers of the code. A question takes one key, or waits when the user has left; a merge cannot be taken back. So the closed lists stay.
- The maintainer pays nothing of it so far. The `31` real requests name the pull requests and at most two familiar steps (`resolve thread rồi merge #1169 luôn + update status nếu có`). The lists were written with these messages in view, so a new habit can cost a question; `approval-load.mjs` counts them.
- What asks although it is a request: a remark (`merge #97 nhé, mình đi ăn trưa`), a fact about somebody by name (`Lan approve rồi, merge #97`), a number away from its verb (`mark #97 ready`, `#97 ổn rồi, merge đi`), a list with dashes or numbers (`1. merge #97`), the number said twice (`ready #97 rồi merge #97`; `merge #97` alone covers both commands).
- What opens although a careful reader could doubt it: `merged luôn #97`, which is how the maintainer types the request (`9` of the `31`), and `merge #97 xong rồi dọn branch`, which reads as a request or as the report of a merge that is done.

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
- A code that the agent puts into the wrong label is released by that label. The gate checks that a code can be read, not that the label describes the command: "Merge, giữ nhánh" also releases a merge with `--delete-branch`. A typed `merge #97 nhưng giữ nhánh` asks.
- `chờ CI xanh rồi merge #97` opens the door at once; the agent has to do the waiting. A condition that starts with `nếu`, `khi`, `if` or `when` asks.
- The lists hold Vietnamese and English words. A request in other words costs one question. A word is added when a real message was held for it, and then all lists are scored again: each word that passes can also pass in a sentence that holds the request back.
- A merge approved for a draft leaves `gh pr ready` held, so it costs a second question when the two were not bundled. No card in `463` came in that order; one paid run did.
- An answer to several questions at once, delivered as a message, does not count and is asked again. None of the `9` was one with a code.
- A prompt that Claude Code suggests and the user accepts with Enter counts as typed. A request given as the argument of a slash command does not, because Claude Code writes no `promptSource` on that row; none was found in five weeks.
- A doubt that the agent asks without a code, and whose answer is delivered as a message, costs a second question.
- The gate on questions works on Claude Code only. On Antigravity and Codex the question reaches the user as before, and an answer that releases nothing is asked again.

**Kill criterion.** Thirty days after the release: one merge or release that ran as `user-intent` without words of the user that name it, found by `approval-load.mjs --days 30`. The command cannot judge a chat whose transcript is not on the machine; it counts those apart. Then the typed path is removed and every one-way door asks. The question gate goes when more than `1` in `20` questions with a code are sent back for no reason that holds: the code was valid, the user had not asked for the command yet, and the answer would have counted. Also counted: numbered requests that still cost a question, `9` of `14` before.

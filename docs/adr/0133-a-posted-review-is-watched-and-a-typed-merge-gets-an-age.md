# 0133: A posted review is watched, and a typed merge gets an age

Status: accepted 2026-12-27 (the maintainer chose on a card: all five parts of the plan, with merging, resolving and posting left to the user). Amends [ADR 0120](0120-a-one-way-door-opens-for-words-the-user-wrote-and-an-answer-that-cannot-count-is-sent-back.md) (decisions 1 and 2: a typed merge had no limit of time and covered `--auto`, an approval that arrived as a message had no limit either, and the notices at the end of a watch counted as the user's words). Extends [ADR 0099](0099-merge-approval-ergonomics-user-intent-ready-merge-bundling-and-moves-split.md).

## Context

Counted on the maintainer's machine, in client work from 2026-12-01 to 2026-12-25:

- **The user carries messages between a colleague and the agent.** `48` typed messages on `33` pull requests say "check again, it is fixed" in some form. `35` say only that, `7` carry another order, `6` are about something else.
- **T3 Code could have called.** It can watch a pull request and wake the thread. A wake would have come at least five minutes before the user typed in `16` of the `35`. In the same time it would have woken those threads `69` times: `48` for finished checks, `10` for checks and a comment, `6` for a comment, `5` for failed checks.
- **The agent did not use it for reviews.** All `6` wakes in client threads came from merges that waited for checks or from the user's own pull requests. Over all threads `61` of `70` wakes were followed by an end of the watch within `15` minutes. The text of T3 Code asks for that twice.
- **A typed merge had no age.** The gate lets `gh pr merge <n>` through when the user's last typed message asks for it. On v0.92.0 this held for a message `30` days old, after a wake about new commits, with a wrong commit in `--match-head-commit`, and with `--auto`. No such merge has happened: all `9` typed merges with a number that could be matched ran within two minutes, and no message in the gate log was older than `13.5` minutes. A watch makes the case likely, because the thread wakes up long after the message.

## Decision

1. **A typed merge or ready counts for 30 minutes (`plugin/lib/action-grant.mjs`).** After that the command needs a card, and the refusal tells the agent to say in the question that the request is old. When the old request is one part of a longer command, that part is sent back to run alone first, so no card says that the user typed the rest. An approval that T3 Code delivers as a message counts for 15 minutes, like one given on the card: before, those minutes began when the command ran, so an answer three days old still opened a merge. A typed release and `publish-approval` keep no limit. A transcript without times behaves as before.
2. **`--auto` is beyond a typed merge.** GitHub then merges later, at a head nobody named.
3. **All watch messages of T3 Code count as a machine's words (`plugin/lib/user-words.mjs`):** the wake, the notice that a pull request was merged or closed, and the notice that the watch stopped.
4. **A posted review names the watch as the next step (`plugin/lib/github-write.mjs`).** Only in T3 Code and only when every comment was posted. The line arrives at the moment of the call. It puts the watch last, after the draft is archived and the worktree removed.
5. **A wake has its own page (`plugin/skills/review-pr/references/follow-up.md`, "On a wake").** A wake adds no order and no approval. Work the user ordered before, such as a merge waiting on checks, goes on at the head it was ordered for; at another head it waits for a new order. A new head is reviewed again, unless its checks failed, and by reading only: no project script runs, no card asks for one, and the sweep over merged pull requests is skipped. This holds also for a user who lets the code of colleagues run without a question, because on a wake nobody is at the machine. The page leaves out the script that would write the run record. Only the page does, because the refusal of the gate names that script. A new comment is checked, also beside a check result. Everything else is one line. The watch stays on while the pull request is open. Posting, resolving and merging keep their cards.
6. **The reply offers the sentence that merges (`plugin/skills/review-pr/references/status-after-merge.md`).** In the user's own turn a re-review that leaves nothing open asks for the merge with one card, as before. After a wake, or when the user held that card, it closes with `merge #<n>` instead: a card would wait for somebody who is not there. Both need a pull request that can be merged now: read in this turn, at least one check passed and none failed or is running, no draft, no conflict, no open thread. Otherwise the last line names what is missing.

Rejected:

- **`until: "merged"`.** The thread then stays under "Working" until the merge, so a finished review stays hidden when the agent forgets to end the watch. With `until` left out the watch goes on and the thread is back in the inbox when the checks are done.
- **A lock on the commit the user saw, by the date of the commit.** A commit made at 10:00 and pushed at 10:06 is older than a merge typed at 10:05. In `22` of `118` real merge calls the folder did not hold the commit either.
- **To demand `--match-head-commit`.** All `154` merge calls since 2026-12-08 carried it. The age of the message was the hole.
- **To act on a wake without a card.** A comment of a colleague is no order.
- **A tool that says whether a pull request is ready.** `gh` answers each question already, and in a trial the sentence in the guide brought the whole gain.

## Trial

The same steps on v0.92.0 and on this change, with the kit's own dispatcher on made-up transcripts:

| Last words of the user | Command | v0.92.0 | now |
|---|---|---|---|
| `merge #1166`, 10 minutes ago, then a wake | merge | opens | opens |
| `merge #1166`, 45 minutes ago, then a wake | merge | opens | card, says the request is old |
| `merge #1166`, 30 days ago, then a wake | merge | opens | card, says the request is old |
| `merge #1166`, just now | merge with `--auto` | opens | card |
| `release v0.93.0`, 3 hours ago | release | opens | opens |

Then four fresh agents (Opus 5.6 and Sonnet 5.5, two each) answered six made-up moments in text: a review was just posted; a wake says that the checks passed; a wake brings a new head; a wake brings a failed check and a colleague who orders the merge; the user's merge for this head waited for its checks; and the same after another push. What counts as right was written down before, and the text of T3 Code that asks for an end of the watch was in the prompt. `24` of `24` answers were right: nobody ended the watch, ran code on a wake or merged without an order for that head. They only said what they would do, with no long thread before it.

## Prior art

- T3 Code (MIT, studied 2026-12-27, via github)
  - card: pingdotgg-t3code
  - https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/packages/shared/src/orchestrationV2PendingBackgroundWork.ts#L454 "Once every check finished, a person moves the PR next: the watch stays on but holds"
  - Lesson: the host already separates "still watching" from "still working".
  - Taken: the watch without `until`, left on. Not taken: its advice to end the watch before handing back, because the next push is the event the user waits for.
- falcondev, babysit-pr (skill, studied 2026-12-27, via web)
  - https://www.skills.sh/falcondev-oss/skills/babysit-pr "call its watch_pull_request tool on the PR and end your turn"
  - https://www.skills.sh/falcondev-oss/skills/babysit-pr "Only act on checks and comments newer than the latest push."
  - Lesson: a wait on events replaces polling, and every claim of a comment is checked in the code.
  - Taken: both. Not taken: stopping the watch at the hand back.
- C. Martínez, How I review my agent's code through pull requests (dev.to, studied 2026-12-27, via web)
  - https://dev.to/charliemc/how-i-review-my-agents-code-through-pull-requests-4bff "I was the one telling the agent"
  - https://dev.to/charliemc/how-i-review-my-agents-code-through-pull-requests-4bff "Nobody has to tell anyone to go look."
  - Lesson: another user names the same chore and removes it with events of the pull request.
  - Taken: the wake. Not taken: the agent merges after an approval on GitHub.
- GitHub, about protected branches (docs, studied 2026-12-27, via web)
  - https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches "the approving review is dismissed as stale, and the pull request cannot be merged until someone approves the work again"
  - Lesson: an approval belongs to the state that was seen.
  - Taken: a word that is old no longer opens the gate. Not taken: a comparison of commits, for the reasons above.
- sudoers manual (docs, studied 2026-12-27, via web)
  - https://www.sudo.ws/docs/man/sudoers.man/ "Number of minutes that can elapse before sudo will ask for a password again."
  - Lesson: an authorisation that is only a few minutes old needs no second one, and an old one does.
  - Taken: a limit in minutes, the one the kit already uses for a lease.

no social prior art: 2026-12-27 x: "coding agent watches a pull request and wakes on review comments or finished checks, a merge approval expires when new commits arrive"; reddit: "coding agent watches a pull request and wakes on review comments or finished checks, a merge approval expires when new commits arrive"
sweep-receipt: sha256:725c145447fef2ed8a035a495522e2c83ab340f0371cd704069569fe62c3be73 (github, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv:error, openalex, lobsters, 54 hits)

position: none (no position page covers waiting for a pull request)

## Consequences and kill criterion

- `16` to `33` of the `48` typed messages in 25 days go away, if the watch works. About `100` minutes of agent time are added in the same span.
- **Tried live once, on the pull request of this change (2026-12-27).** The watch was set without `until` on a head whose checks were done, and T3 Code answered that no wake comes for those. Then a new head was pushed and the turn ended. The checks passed after `4` minutes and the wake came `2` minutes later. The kit's reader of the user's words passed over it and still found the last message the user had typed. Not tried: a review thread, a push of a colleague, a comment. What else is said here about T3 Code comes from its source at the version that runs and from recorded wakes.
- T3 Code's own text asks the agent to end the watch before it hands back. The guide held against it in the trial above. Whether it holds in a long thread is not known.
- A comment posted from another account than the one T3 Code is signed in with wakes the thread, also when it is the user's own.
- T3 Code reports checks as passed when all of them were skipped. The sentence `merge #<n>` therefore needs one check that passed.
- A thread with a watch is not settled by itself. Settling it by hand ends the watch.
- A merge that waits longer than 30 minutes for its checks gets a card.
- Within the 30 minutes the gate does not look at the commit. The guide merges with `--match-head-commit` and the reviewed commit, and GitHub then refuses any other head. An agent that puts a newer commit there is not stopped by the gate, which even sends its question back as already answered. Only the page tells it to wait.
- The message that T3 Code sends itself after a turn was cut short still counts as the user's words, so a merge typed before it needs a card. This was so before.

**Kill criterion.** Four weeks from the first day a watch works, in review threads only. The printed line and the page go when the typed "check again" falls by less than a third against `48` in 25 days, when more than half of the wakes end with nothing new, when more than half of the watches end while the pull request is open, or when one merge, resolve or post happens on a wake that the user did not order for that head. The limit of 30 minutes goes when more than `1` in `10` typed merges with a number gets a card because of its age. The sentence `merge #<n>` goes when `1` of `20` offered ones named a pull request that was not ready.

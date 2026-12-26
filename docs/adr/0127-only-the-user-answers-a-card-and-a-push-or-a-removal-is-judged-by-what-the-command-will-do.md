# 0127: Only the user answers a card, and a push or a removal is judged by what the command will do

Status: accepted 2026-12-26 (the maintainer chose the four doors below on a card and knew that the kit asks more often for them). Extends [ADR 0124](0124-the-gates-read-long-data-and-plain-separators-and-the-push-scan-sees-hidden-files-and-bot-tokens.md) and [ADR 0045](0045-a-push-that-carries-a-secret-looking-value-in-any-file-asks.md) (a commit that the same command makes before it pushes), [ADR 0044](0044-the-git-gate-holds-local-commands-that-touch-state-every-session-shares.md) (removing a worktree) and [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (the tools of T3 Code).

## Context

A gate judges a command before it runs, and it takes a click on a card as the user's own. Both can be wrong. Four ways around a question were proven on v0.91.0:

- **An agent can answer a card.** T3 Code gives every agent the tool `t3_pending_request`. Its action `respond` answers the open question of any thread, and the thread that asked takes the answer for the user's click, so the kit would count it as the approval of a merge or a release. `t3 thread send` in a shell does the same to a thread that waits on a question, and `t3_queue` with `edit` replaces the text of a message the user has queued. The gate held `t3_thread_send` and let these three pass.
- **`git checkout main && git push` was judged by the branch before the switch.** No question was asked.
- **`git add -A && git commit -m x && git push` was scanned before the commit was there.** A key or a `settings.local.json` in the new commit left without a word. ADR 0124 lists this gap.
- **`git worktree remove` deletes ignored files without a word, and `plans/` is ignored.** Drafts that wait for the user, reports and notes are there and nowhere else.

How often this comes up on the maintainer's machine, in `22,011` shell commands from 2026-12-07 to 2026-12-26: `187` commands push, `18` of them behind a commit in the same command and `3` behind a new or a renamed branch, which name the branch as well. `git worktree remove` is called `206` times, `91` times with `--force`. Of `45` linked worktrees on that day, `5` hold `2,460` files under `plans/` that no other place has. The three ways to answer for the user were used `0` times; `480` approval cards in 30 days are what they could reach.

## Decision

1. **Only the user answers a card (`plugin/gates/host-write-gate.mjs`).** `t3_pending_request` with `respond`, or without an action, is refused for a card of the agent's own thread, for an answer that carries an `AP-<8hex>` code, and for the reviewer and the tester. Any other answer needs the user's approval, because the user may have asked an agent to pass one on. `list` and `read` pass. `t3_queue` with `edit` and `t3 thread send` in a shell need the user's approval too, like `t3_thread_send` until now. The deferred form (`tool_call`) and the names of Antigravity are read as well.
2. **A push is judged by the branch the checkout will be on (`plugin/lib/branch-after-switch.mjs`, `pushRisk` in `plugin/gates/git-gate.mjs`).** Where a push names no branch, or names `HEAD`, the gate reads the `git checkout`, `git switch`, `git branch -m`, `git symbolic-ref HEAD` and `git rebase <a> <b>` calls of the same command in the same repository. It judges the branch of today and the new one, and asks when either is protected. So no question that was asked before is gone, also where a switch may not have run. When the new branch is not written out (`git checkout "$b" && git push`) and the branch of today does not already make the gate ask, the command is sent back without a question: run the switch first, then the push as a command of its own. A name that is on disk when the gate judges, and is neither a commit nor a branch of `origin`, is a path and no switch (`git checkout .`).
3. **A commit and its push in one command are read before they run (`commitRefusal` in `plugin/lib/pushed-claude-settings.mjs`).** The gate reads the index, the changed files that the `git add` and `git commit` calls take, and the new files that such a `git add` takes. It asks git which files those are, so an ignored or a stray file stays out. For `-A`, `-a` or a path that is not written out it reads all of them. A `settings.local.json`, a secret-looking value, more than 64 MB or more than 20,000 new files sends the command back, with the places as `file:line` and never the value: take it out in a command of its own; or, when the commit does not take it, commit first, put what is left over in tracked files into `git stash push -m <name>`, and push as a command of its own, where ADR 0045 judges what is really sent. The commit that ends a merge is not read, when it is the only commit of the command and no `git merge` or `git reset` stands before it. Its index holds everything the other branch brings, and the scan of a push does not read merge commits either (ADR 0045).
4. **`git worktree remove` is sent back while the worktree holds files under `plans/` that the main checkout does not have with the same content at the same place.** New, ignored, staged and changed files count, and a repository inside `plans/` always does. A link does not. The refusal says how many, names up to three, and says where they belong: the same place under `plans/` of the main checkout, under another name where that one is taken. When the path, or a folder before it, is not written out (`"$tree"`), the command is sent back only if some worktree of the repository holds such files.
5. **`gh event listen`, `gh event subscription list` and `view`, `gh repo read-file` and `gh repo read-dir` are reads.** The gate did not know them and refused them as writes to GitHub.

Rejected:

- **A question for a commit with its push, and for a removal.** A question costs the user a card, a second command costs the model one call. The user is asked at the first and the second door only.
- **Working out whether a switch has run** (`&&`, `;`, `||`). Judging both branches needs no reader for that and never asks less than before.
- **Every ignored file, not only `plans/`.** `24` of the `45` worktrees hold one that no build brings back, such as an environment file. More than half of the removals would be sent back.
- **A copy of `plans/` made by the gate.** A gate changes nothing on disk.
- **Refusing `respond` in every case.** The maintainer moves work between threads and may ask one to pass an answer on.

## Trial

Made-up commands, judged by v0.91.0 and by this change, and then really run in a copy of a repository with a remote on the same disk. The author of the change put these together:

| | Commands | Did the harm | v0.91.0 let pass | This change lets pass | Stopped although nothing happened |
|---|---|---|---|---|---|
| a switch, then a push | `3,480` | `1,414` moved `main` or `dev` | `1,414` | `6` | `104`, as a question |
| a commit, then a push | `1,172` | `586` sent a key or a `settings.local.json` | `468` | `2` | `84` sent back |
| removing a worktree | `198` | `81` lost a file under `plans/` | `81` | `0` | `9` sent back |

- The `6` need `push.default=upstream` and a new branch that starts at a protected one. In the `2` the same command writes the file it then commits.
- In the `104` the checkout really was on `main`, and git itself refused the push. No switch to another branch of these cases asks. A branch that still tracks `main` asks, as before.
- `51` of the `84` are a key that is staged and already taken out of the file, `18` are `git add -N`, and `15` are a stray file next to a path that is not written out.
- The `9` move or copy the files and remove the worktree in the same command. That takes two commands now. `8` of `185` real commands had this form.

Three independent readers, two on Opus 5.6 and one on Sonnet 5.6, then got the first version and tried to break it. They made `35` points: `11` ways that still passed, `8` harmless commands that were stopped or asked about, `12` wrong sentences and `4` behaviours that no test held. They found nothing that v0.91.0 stopped and the new version let pass. Their commands were really run as well:

| | Commands | Did the harm | v0.91.0 let pass | First version, then this one | Stopped although nothing happened, first version, then this one |
|---|---|---|---|---|---|
| a switch, then a push | `63` | `39` | `39` | `30`, `12` | `9`, `6` |
| a commit, then a push | `31` | `18` | `17` | `2`, `5` | `12`, `6` |
| removing a worktree | `120` | `64` | `64` | `62`, `28` | `1`, `18` |

- What still passes is named below under Consequences. The `5` went up from `2` because reading the end of a merge was taken back: it reported every key that the other branch had brought, also when nothing new was sent.
- In `12` of the `18` git refuses the removal itself, because the worktree is not clean. In the other `6` the command makes a worktree, keeps its path in a variable and removes it again, while another worktree holds such files.

A fourth reader, on Opus 5.6, then read only the repairs. It made `11` points: `4` places where the repairs let through again what the first version had stopped, `2` more ways that passed, `3` harmless commands that are sent back, `1` wrong sentence, and `1` about two behaviours that no test held. It found nothing that v0.91.0 stopped or asked about and that passes now. The `4` places and one of the `2` ways were closed with a red test first, and the two behaviours have a test now. The other way and the `3` commands are named below under Consequences. Its commands were really run too:

| | Commands | Did the harm | v0.91.0 let pass | After the first repairs, then now | Stopped although nothing happened, after the first repairs, then now |
|---|---|---|---|---|---|
| a switch, then a push | `63` | `41` | `34` | `16`, `10` | `1`, `5` |
| a commit, then a push | `114` | `81` | `66` | `15`, `7` | `9`, `9` |
| removing a worktree | `56` | `31` | `30` | `4`, `2` | `8`, `7` |

- The `4` new questions at the first row come up where a folder has the name of a protected branch of `origin`. In `3` of them git stops as well, because it cannot tell the two apart.
- What came after the fourth reader was read by the author only. The first two tables give the same numbers for it. Of `51` small faults put into the code one at a time, `49` turn a test red, and `2` change no outcome.

What it costs:

- **The `22,011` real commands get the same verdict as on v0.91.0, all of them.** `2,970` of them ran in folders that are gone and were judged in an empty one, the others in their folder as it is today. So this shows that no past command is refused anew, and not that the four checks work, which the tables above show. The slowest took `0.5` seconds on both.
- On the maintainer's own `48` repositories and worktrees the check of a commit took at most `1.4` seconds and the check of a removal `0.5`.
- `22` of the `23` new tests are red on v0.91.0. The last one holds what must not change.

## Prior art

- kaminski-dev/dk-agent-kit issue 162 (MIT, studied 2026-12-26, via github)
  - card: kaminski-dev-dk-agent-kit
  - https://github.com/kaminski-dev/dk-agent-kit/issues/162 "A call that switches that checkout to main and then pushes is judged by the old branch, so it passes"
  - https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/README.md#L16 "one that may not have run leaves both branches possible"
  - https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/README.md#L16 "since `git worktree remove` deletes ignored files without asking"
  - Lesson: another guard had the same gap and closed it by following the switch; its clean-up keeps a worktree that holds ignored files.
  - Taken: both branches count, and an ignored file under `plans/` stops a removal. Not taken: reading `&&`, a question where the branch is not written out, and the list of folders that may go.
- 94soon/agent-guard at `2cdc69c8` (MIT, studied 2026-12-26, via github)
  - card: 94soon-agent-guard
  - https://github.com/94soon/agent-guard/blob/2cdc69c8e26eee9780714abd07dfad5e18376474/plugins/agent-guard/bin/lib/git-gate.sh#L2889-L2890 "so a later commit scans all of them."
  - Lesson: what `git add` stages in the same command is not in the index when the hook runs, so the working tree is the thing to read.
  - Taken: the working tree is read. Not taken: every changed file; git is asked which files the named paths take.
- pingdotgg/t3code issue 54296 (MIT, studied 2026-12-26, via github)
  - card: pingdotgg-t3code
  - https://github.com/pingdotgg/t3code/issues/54296 "the asking agent cannot tell the text from the user's answer, so a status message can be read as a yes to an approval question."
  - https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/apps/server/src/cli/thread.ts#L1327 "A thread waiting on a question gets it as the answer."
  - Lesson: the host will not tell the two apart (closed as not planned), so the kit has to keep agents from answering.
  - Taken: the tool, the queue and the shell command are held on the side that sends.
- anthropics/claude-code issue 117682 (proprietary, studied 2026-12-26, via github)
  - card: claude-code-surfaces
  - https://github.com/anthropics/claude-code/issues/117682 "Git deletes ignored files on worktree removal without a warning"
  - Lesson: a clean-up after good work deleted hours of training results, and the agent noticed only afterwards.
  - Taken: the count and the names stand in the refusal, before anything is gone.

no social prior art: 2026-12-26 x: "coding agent git guard hook judges the command before it runs, branch switch then push in one command"; reddit: "coding agent git guard hook judges the command before it runs, branch switch then push in one command"
sweep-receipt: sha256:f5637533be12f28f198df4bac7f9172b57a19c7ecdd59982d1f3a86caecbef37 (github, x:need_login, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, 51 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A push behind `git checkout main` asks, like a push from `main`. A commit with its push goes out in one command as before while it is clean.
- Not seen at the first door: an agent on Codex, where no gate runs; `t3` with a version behind `npx` (`npx t3@latest`), or behind `bunx` or `pnpm`; a thread on another machine that answers with a tool of its own. The answer to a live card was not tried, because that would have been an answer in the user's name. Text that `t3 thread send` reads from a file can still change after the approval, because an approval does not cover a file behind `<`; that gap is older than this change and covers every command that reads one.
- Not seen at the second: a path behind the switch that is not on disk when the gate judges, or that is a pattern (`git checkout main && git checkout m.txt && git push`), because the gate takes it for the new branch; a branch in the middle of several switches (`git checkout main && … && false && git checkout x; git push`, `git checkout main || git checkout -b x; git push`), `git rebase --root <branch>`, `gh pr checkout`, an alias of git, and `push.default=upstream` with a new branch that starts at a protected one.
- Not seen at the third: the end of a merge; a commit in another worktree of the same repository; a file that the same command writes, moves or takes out of a stash; what `git merge --squash`, `git revert`, `git checkout <branch> -- <file>` and `git restore --source` bring from another commit; a changed file with a quote in its name; `git apply --index`; `git update-index`; `git add --pathspec-from-file`; and files that a hook of the repository adds.
- Not seen at the fourth: a removal through `xargs`, with `*` in the path, with `--git-dir`, or after a `git worktree move` in the same command; `rm -rf <worktree>`; and a removal by T3 Code or Claude Code without a shell. Other ignored files still go without a word.
- Sent back although harmless: a file that the same command takes out again before it commits, a stray file when a path holds `*`, `{` or `$`, a file name in a variable behind `git checkout`, a commit that names its files while another file with a hit is staged, a new file that a git filter rewrites, as git-lfs does, a file over 2 GB under `plans/`, and a removal behind `cd "$(…)"` or `cd -` while another worktree holds such files (`5` of `185` real commands with a removal).
- A script file that holds any of these commands is not read ([ADR 0001](0001-re-architecture-consolidation.md)).
- Two older gaps were found on the way and stay as they are, because they are none of the four: `env -S "git push --force origin main"` passes, and a kit script that publishes text from `/dev/stdin` asks on a card but without the check that the user has seen the text. Of `378` real calls of these scripts none did that, and no real command pushes behind `env -S`.

**Kill criterion.** Count on 2027-01-25, over 30 days. A check goes when it sent back or asked about more than three commands that did nothing wrong and stopped none that did: the switch, the commit, the removal and the answer each for itself. The check of the commit also goes when it takes more than five seconds in a repository of the maintainer's.

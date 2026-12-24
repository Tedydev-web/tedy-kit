# 0046: A test run piped into tail or head is refused before it runs

Status: superseded in its refusal by [ADR 0115](0115-a-test-run-piped-into-tail-or-head-is-no-longer-refused.md) (2026-12-23): the review of decision 8 found no hidden failure and the piped form runs again, while the runner list of decision 4 and the fail-open rule of decision 6 stay in use by the no-tests refusal; accepted 2026-11-25 (user decisions: the check approved as a refusal, not a question, in the three-commit plan; confirmed the same day after the first count behind it proved wrong and the corrected count, twelve times larger, was shown).

## Context

A shell reports the exit status of the last command in a pipeline. An agent that shortens test output with `| tail -25` or `| rg … | head` therefore gets the filter's status, and a failed run exits 0. What the agent then knows about the run is only what the kept lines show.

On 2026-11-25 every Bash call recorded on the maintainer's machine since 2026-10-01 was replayed through this check: 102,011 distinct calls in 2,372 transcript files. 1,928 of them (1.9%, in 272 files) pipe a test run into a last stage `tail` (439) or `head` (1,489) with neither `pipefail` nor a later read of `PIPESTATUS`. 1,083 are from sessions on the kit itself. Read by pattern, the kept output of those runs showed a failure in 924, a pass summary in 806 and neither in 198; 36 of the last group were followed within three shell calls by `git commit` or `git push`. Whether any of them hid a real failure was not determined: the true exit status was never recorded. A first count of 161 came from a text pattern that matched `grep` commands naming a runner and missed the `2>&1 |` form; it is withdrawn.

Measured on zsh 5.9: with `set -o pipefail`, `seq 100000 | tail -2` exits 0 and `seq 100000 | head -2` exits 141.

## Decision

1. **The masked form is refused before it runs.** The git gate, which already reads every Bash, Monitor and context-mode shell command, refuses a command in which a test runner's own stage feeds, directly or through filters, into a last stage that is `tail` or `head`.
2. **It refuses, it does not ask.** The agent can always run the same test in a form that keeps the status, so no person has to decide anything. The reason names that form.
3. **The reason offers what works.** When every later stage is `tail`, it offers `set -o pipefail;` in front of the command. Otherwise it offers a log file with the status printed: `<test command> > /tmp/test.log 2>&1; echo "exit=$?"; tail -n 40 /tmp/test.log`, because `pipefail` with `head` exits 141 and a filter with no match exits 1. Both offered forms pass the gate.
4. **The runner is read by position.** The program word of the stage, after environment assignments and wrappers such as `timeout`, decides: the `test` script of npm, pnpm, yarn or bun, `vitest`, `jest`, `pytest`, `mocha` and `playwright test` directly or through `npx`, `node --test`, `go test`, `cargo test`, `forge test`, an `nx` or `turbo` test target and `make test`. A command that only mentions a runner (`rg jest package.json | head`) passes.
5. **What passes.** `pipefail` set earlier in the same command (`set -o pipefail`, `setopt pipefail`); a later read of `PIPESTATUS` or `pipestatus`; a run with no pipe; a last stage other than `tail` or `head`; a grouped or looped form; a run inside a command substitution or a script file; a build, lint or typecheck run.
6. **A fault in the check passes the command.** It is logged as `allow-on-error` with `check: test-exit-status` and never becomes a question.
7. **Always on**, with no setting.
8. **Review on 2026-12-23.** Count the refusals in the gate log by their `tedy gate (test-exit-status)` reason. In the transcripts, count the reruns after a refusal that printed a non-zero status while their kept lines showed no failure. If there is none, remove the check: it then cost a call each time and caught nothing.

## Consequences

- At the recorded habit the check refuses about 32 commands a day, 354 of the 1,928 with the `pipefail` form and 1,574 with the log-file form. Each costs one refused call; the user is not interrupted. A sample of 24 refusals held only test runs.
- The log-file form keeps the whole output, so a second look at a failure reads the file instead of running the suite again.
- The check adds about 0.04 ms to a Bash call and no process: it runs inside the gate that already reads the command.
- Not covered: a pipe into `cat`, `tee`, `wc` or `sort`; `|| true` and `; echo done`; builds and linters; a pipeline inside `$(…)`; a stale pass, where an earlier green run is reported after a later edit.
- The runner list is fixed. A project whose test command is a custom script name is not read.
- A runner asked only to list its tests (`jest --listTests`, `pytest --collect-only`, `go test -list`) is read as a run and refused when piped into `tail` or `head`. The offered forms work for it too.
- Under zsh `PIPESTATUS` is empty and the array is `pipestatus`. A command that reads `PIPESTATUS` there passes the gate and prints an empty status, which is visible but is not a status.
- No eval measures whether the refusal changes what the agent claims. The replay counts refusals, not failures caught, and one of the sources below found real contradictions to be rare.

## Prior art

- GNU Bash manual, Pipelines (official documentation, studied 2026-11-25, via web)
  - https://www.gnu.org/software/bash/manual/html_node/Pipelines.html "The exit status of a pipeline is the exit status of the last command in the pipeline, unless the pipefail option is enabled"
  - Lesson: the masking is the documented default, not a defect of one tool.
  - Taken: decision 1, and `pipefail` as the first form offered. Not taken: `pipefail` for every pipeline.
- NousResearch/hermes-agent (MIT, studied 2026-11-25, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L100 "Masked-success detection: `cargo build 2>&1 | tail -20` exits with tail's 0"
  - https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L105 "Advisory only — exit_code is never changed."
  - https://github.com/NousResearch/hermes-agent/issues/155298 "terminal tool reports `status: success, exit_code: 0` when a pipeline stage fails"
  - Lesson: an agent runtime with a large user base treats this command shape as a known cause of a wrong "passed", and warns after the run when the output also shows a failure.
  - Taken: the command shape. Not taken: a warning after the run that needs a visible failure, which is silent for the 198 recorded runs whose kept lines showed no result.
- langchain-ai/deepagents (MIT, studied 2026-11-25, via github)
  - card: langchain-ai-deepagents
  - https://github.com/langchain-ai/deepagents/pull/5943 "It also makes `seq 100000 | head -2` report exit 141, because `head` closes the pipe and the producer dies on `SIGPIPE`."
  - Lesson: forcing `pipefail` on every command turns correct commands into false failures; the pull request relabels the result instead, and was closed without a merge.
  - Taken: decision 3, `pipefail` only where every later stage is `tail`. Not taken: a relabelled result, which a plugin cannot do to the host's Bash tool.
- anthropics/claude-code issue 104504 (proprietary, studied 2026-11-25, via github)
  - card: claude-code-surfaces
  - https://github.com/anthropics/claude-code/issues/104504 "1,514 of 2,084 test runs (73%) were piped through `tail` or `head`."
  - Lesson: one reporter measured their own sessions and found most test runs piped through a filter that hides the status, and asked for an instruction to use `pipefail` or no pipe.
  - Taken: the size of the habit as a reason to act. Not taken: an instruction in text, which the kit's dev skill has no room for and which a gate replaces.
- u/Ramona-Rio-Stone on r/ClaudeAI (Reddit post, studied 2026-11-25, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1xevcl3/i_blocked_claude_code_from_using_2devnull/ "I added a PreToolUse hook that blocks commands which hide errors. If it catches one, Claude just reruns the command without it."
  - Lesson: a refusal before the run costs the user nothing, because the agent reruns the command in the open form by itself.
  - Taken: decision 2. Not taken: the stderr redirect as a refused form, which is a different habit and not measured here.
- u/SmiLePLSSS on r/ClaudeAI (Reddit post, studied 2026-11-25, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1w5y64s/i_measured_how_often_claude_code_told_me_tests/ "98 percent of verification runs (8794 of 9011) hid the exit status behind a pipe or a redirect"
  - Lesson: over 180 days of one user's sessions nearly every verification run hid its status, while "Actual contradictions were rare"; that author rewrites the command to a log file with an explicit exit line.
  - Taken: the log file with a printed status as the second form offered, and the review's kill criterion, since the harm may be rare here too. Not taken: rewriting the agent's command silently.

position: enforcement-gates conforms

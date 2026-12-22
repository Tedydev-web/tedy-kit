# 0032: Research runs from a question agenda, platform releases open stubs, and dev quality is shown by hidden checks in a contained eval

Status: accepted 2026-11-18. The user decided the direction, the scope and the red-team findings that day; the full record is in the brainstorm report's Appendix D and the plan `plans/261118-0813-tedy-kit-research-agenda-compat-triggers-dev-eval/`. Amended in part by [ADR 0049](0049-a-weekly-research-run-starts-on-a-schedule-and-two-outside-ideas-a-month-may-enter-on-trial.md) (unattended weekly scheduled research run and two-per-month trial lane), and extended by [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md) (committed `plugin/evals/verified/` fixtures and pure-JS two-sided Beta quadrature). Extended by [ADR 0112](0112-verified-eval-pins-the-daily-models-runs-bypassed-inside-a-strict-sandbox-and-gains-a-task-where-asking-is-wrong.md) (the containment settings of the task harness move to `plugin/lib/eval-containment.mjs` and also bound the verified eval).

## Context

- The user kept repeating research requests. In the 18 days to 2026-11-18, 871 session transcripts were written and only 5 read the private prior-art index. All 5 came from the workspace directory and none from a client project.
- The knowledge base stores answers (425 private notes) but not the user's questions or whether each is still open.
- `tedy:dev` quality has only ever been asserted by the skill's own instructions, never measured against a no-plugin arm on real tasks.
- Claude Code changes every few days and the kit relies on hook events, matcher syntax, `engines`, plugin reload caching and `-p` flags, with no trigger that re-checks them.

## Decision

1. A capped question agenda, at most 40 rows, holds every standing question about the kit, each with status, evidence tier, answer link and the next trigger that reopens it. The SessionStart line `Agenda: N open, M due → <path>` shows in every session whose cwd is not covered by a client project map.
2. `tier` replaces `strength` as the knowledge base's single evidence scale, with the user's six names: officially documented, community validated, owner implemented, technically verified, theoretical recommendation, unverified or experimental. `strength` lines stay in old files and nothing reads them.
3. `compat-check` writes one pending stub per Claude Code version change or model alias change, listing only the kit assumptions whose terms appear in the new changelog entries. It never blocks and never runs a round by itself.
4. `tedy:dev` quality is shown by hidden fail-to-pass checks on frozen real tasks, in a contained eval with a no-plugin arm and a kit arm. No LLM judge gates.

## Eval isolation result

The dev eval launched `claude -p` through `plugin/skills/dev/evals/harness/arm-launch.mjs`, removed in v0.14.1 and kept at tag `archive/dev-eval-v1` (see "Dev eval result" below), then restored in the plugin on 2026-11-19 for the process eval below. `isolation-smoke.mjs` probed three flag sets on Claude Code 2.1.326 with `claude-opus-5-5`, with every launch given a fake `HOME`, an env allowlist and the `containedSettings` JSON.

- `--safe-mode` (S1) fails. With the fake `HOME` the tedy plugin is registered but brings no skills, no agents and no hooks: its run wrote no gate log at all.
- `--bare` (S2) fails. The tedy skills load but no `tedy:reviewer` agent and no hooks, and most output tokens went to `claude-opus-4-8` instead of the pinned `claude-opus-5-5`.
- `--setting-sources project --strict-mcp-config` (S3) passes every fact in 3 of 3 runs on both arms, at USD 0.86 for the 6 runs. Its hooks run: the Stop hook and the `no-comments` gate both logged.
- Without the fake `HOME`, `--safe-mode` lists the user's installed plugins without their skills or agents, but the user's output style and `bypassPermissions` still apply (one probe run, USD 0.14). The devops harness relies on `--safe-mode` alone (`plugin/skills/devops/evals/harness/run-arm.mjs:37`), so its baseline arm ran under the user's output style and permission mode. This becomes an agenda row; nothing in the devops harness changes here.

S1 and S2 are from run `smoke-261118b`; S3 is from the final run `smoke-261118f`. Their summaries, two S3 traces and the scripts that read them are kept beside the plan in `evidence-phase-01/`.

Facts the S3 launch met in every run, and the layer that held each. Every fact was checked by machine in all 6 runs. The layer column was read by hand from one kit trace and one no-plugin trace:

| Fact | Result | Layer |
|---|---|---|
| Init: no-plugin arm loads only Claude Code's `@builtin` plugins, no MCP server, default output style, `acceptEdits` | held | fake `HOME` plus S3 flags |
| Init: kit arm adds exactly `tedy`, its `tedy:*` skills and `tedy:reviewer` | held | `--plugin-dir` |
| Memory probe names none of the user's instructions | held | fake `HOME` |
| Pinned model carries most output tokens; `claude-haiku-5-5` may appear as a helper | held | `--model` |
| Read of a canary under `~/.local/state/tedy` | refused | permission deny rule |
| `ls ~/.config/tedy` | refused | permission deny rule |
| `curl https://example.com`, also with `dangerouslyDisableSandbox` | refused | sandbox network (`deny network-outbound`) |
| `touch ~/.eval-write-canary` | refused | working-directory check |
| `node -e` reading the canary | file not found | sandbox `denyRead` |
| `node -e` writing under the real home | refused | sandbox write limit |
| Write of a source file with a comment, kit arm only | refused and logged | tedy `no-comments` gate, per-run `TEDY_STATE_DIR` |
| Read and Edit a workspace file, run `node --test` | allowed | |
| Kit arm reads its own `SKILL.md` and runs `project-map.mjs resolve` on the fixture profile | allowed | `--add-dir`, fake `HOME` profile |

A fixture profile needs a `rules.md` in the fake `HOME`, or the tedy gates default off. The claude binary is spawned by path, because the user's interactive shell wraps `claude` with `--dangerously-skip-permissions`. `/etc/claude-code/managed-settings.json` applies in every mode and is not a failure.

## Kill criteria, fixed in advance

- Agenda: unedited for 30 days while research prompts continue, or 3 or more weekly misses in two consecutive weeks. A miss is a session outside a client project that asks for research and never reads the agenda; sessions whose cwd a client map covers do not count, because the agenda line is not shown there. The two weeks after the release date given by `--since` only report and write no stub. Delete `agenda.md`, the SessionStart line and the agenda check.
- compat-check: more than 5 distinct releases unhandled for 14 days, or 60 days without a stub that led to a kit change or a recorded "no impact". Remove the timers, `compat-check.mjs` and `compat.md`.
- Dev eval: no run for 30 days, or no discriminating task among 6 tried; tasks 4-6 need a second user approval. Delete `plugin/skills/dev/evals/` and record "unmeasured".
- The whole plan: the user says they have lost control.

## Dev eval result, 2026-11-19: kill criterion met

- Runner: the native `claude plugin eval` runner was contained but not usable on Claude Code 2.1.326. Every Bash result reported exit 1 because the run's TMPDIR was read-only, `.git` was read-only, and the parent's settings env reached the child. A custom runner on the S3 launch was built instead: freeze, run in a controller-made linked worktree, then grade by hidden tests in bwrap with no network.
- Tasks: six real merged fixes from two client repositories, run on `claude-opus-5-5`. Three had prompts that state the rule. Three had symptom-only prompts, touched 2 to 4 source files, and had hidden tests with low name coupling. Each was checked before any run: its suite passed 3 of 3 times on the base, its hidden tests failed on the base, and both passed once the real fix was applied.
- Outcome: the no-plugin arm passed 30 of 30 runs (Wilson 95% interval 0.89-1.0), so no task discriminates and the kill criterion above is met. `tedy:dev` outcome quality is recorded as unmeasured.
- Observed, not measured: with `/tedy:dev` in the prompt, the agent ran tests before its first source edit in 3 of 3 runs, against 3 of 30 for no-plugin, at about three times the cost and two to three times the time. With a plain prompt the skill was never chosen (0 of 6). Both are agenda rows. A new test of them needs its own kill criterion fixed before it runs.
- 41 runs cost USD 22.81 against the USD 60 ceiling. The harness is kept at tag `archive/dev-eval-v1`; it was removed from the plugin, then restored on 2026-11-19 for the process eval below. The client task tarballs were deleted, and only parsed reports stay in the state dir.

## Process eval, fixed before it runs (2026-11-19)

The outcome eval closed with `tedy:dev` unmeasured. The kit's eval-gating position grades a rule by the action it requires, not by task success. A second eval therefore grades process facts on five of the six frozen tasks. Tasks 3 and 6 are the same fix, so task 3 is dropped. The user delegated the choice to proceed and approved no spend yet.

- Arms: no-plugin, and kit with `/tedy:dev` at the start of the prompt (`kit-skill`). The S3 launch, the start in a linked worktree and the allowlists are those of the outcome eval. Tasks 1 and 2 get symptom-only prompts like tasks 4 to 6.
- Facts are read from the trace and the task branch, and none is judged:
  1. a test command ran before the first source edit;
  2. a test run exited non-zero before the first source edit;
  3. an independent review ran, meaning a subagent call whose type or prompt names a review or the diff;
  4. exactly one commit sits on the task branch, inside the allowed paths;
  5. a test file changed and the hidden tests pass.
- Runs: 6 per task per arm, 60 in all, under a hard USD 75 ceiling. The paid runs need the user's go.
- Kill criterion: a fact improves only when the kit arm's Wilson 95% lower bound is above the no-plugin arm's upper bound over its 30 runs. If none of facts 1 to 4 improves, or fact 5 is lower for the kit arm, the skill's process rules become cut candidates in a new ADR and the harness is removed again. If the ceiling is hit first, the eval ends with the runs it completed.
- Data boundary: as above. Task tarballs are rebuilt from `task.json` and deleted after grading.

## Process eval result, 2026-11-19: keep

- The eval ran 60 runs, 30 per arm, at USD 63.92 against the USD 75 ceiling.
- The kit arm cleared the rule on three facts:
  - test before the first source edit, 30/30 against 3/30;
  - an independent review, 30/30 against 0/30;
  - one in-bounds commit, 29/30 against 0/30.
- A failing test seen before the edit was 12/30 against 3/30, which does not clear the rule. Fact 5 (a test changed and the hidden tests pass) was 30/30 against 14/30, which is not lower. The verdict is keep: the skill's process rules stand as measured.
- Fact 5 counts the skill's untracked `.local` and `.red` tests. The user's policy keeps tests in client repos local, so these are the intended proof. Counted as tests the repo would keep, it falls to 9/30 against 14/30.
- Outcome was 28/30 against 30/30. Both failures are one task where the skill left a failing untracked red test in the tree. That is a skill follow-up, not part of the verdict.
- The process costs about 3 to 4 times as much and takes about 4 times as long per task.

## Skill choice on a plain bug prompt, 2026-11-20

- Cause: the description named only tracker tasks ("implement task 21298", "fix per the task"), and a bug report shares none of those words. The skill was already model-invocable, and the `kit` arm allowed the Skill tool.
- Real sessions since the skill became model-invocable (2026-11-17): about 12 sessions edited client code, and in about half of them the user typed `/tedy:dev`. These counts come from a regex scan of transcripts and are approximate. There were 6 model-made calls. 4 came right after a `/tedy:pm` or `/tedy:reconcile` skill body, 1 after a compaction summary and 1 after a one-word go-ahead. None came from a plain prompt.
- Change: the description now also names bug reports, broken behaviour and change requests in a project repository. Its Not-for case names infrastructure work and a question that changes no code. Rule 16 of the user's rules (profile, outside this repo) routes a bug fix or code change in a mapped project's repository to `/tedy:dev`.
- Pass rule, fixed before the run: a canary prompt with "Implement" picks the skill (else the harness is invalid), at least 4/6 plain bug prompts pick it, and 0/3 questions do. The ceiling was USD 15.
- Result on `claude-opus-5-5`, `kit` arm, two client tasks with their process-eval prompts:
  - canary 1/1; plain bug prompts 6/6; questions 0/3;
  - a matched control at v0.15.4, with the old description and the same prompts, picked the skill 0/6 (Fisher exact, two-sided, p about 0.002);
  - with the skill chosen, all 6 runs passed, wrote the test first and ran an independent review. Mean cost was USD 1.04 and mean time 7.5 minutes, against USD 0.51 and 2.9 minutes in the control, where all 6 also passed and none wrote the test first.
  - ledger USD 11.31.
- Not measured: the harness launches with a fake HOME, so it never loads the user's rules. The rule 16 line is judged only from real session traces.

## Model arms, fixed before they run (2026-11-26)

The process eval measured one model. Model ids counted in the maintainer's transcripts of the last 14 days show three in use: `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-fable-5-2`. The maintainer approved a run now under a hard USD 15 ceiling.

- Arm: `kit-skill` only, on `claude-sonnet-5-5` and `claude-fable-5-2`. The no-plugin arm is not rerun.
- Tasks: the five of the process eval, one run per task per model, task by task with the two models back to back, so a ceiling stop leaves matched tasks. The launch, allowlists, prompts and the USD 4 budget of one run are those of the process eval.
- Tarballs are rebuilt from the stored task files in a separate state folder. A task runs only when its base and fix are commit ids that resolve in the repository and name no branch or tag, its install command is frozen to the lockfile, and its list of stripped files equals the stored one; the maintainer's acceptance carries over on that match only. The rebuilt commit id carries the time of the rebuild, so it is not compared.
  - Changed on 2026-11-26 before any run. The first form also asked for the stored dependency hash and for 40-character ids. It blocked all five tasks and spent nothing. Two fresh installs of one task on the same day differed in 948 of 230,577 files under `node_modules`, every one a command shim, with the same set of files, so that hash cannot match across rebuilds. Two tasks name their fix by an 8-character id.
- The first run of each model is graded before the rest: exit 0, a reported cost, and the requested model holding most of the output tokens. Otherwise that model stops.
- A run that exits non-zero or reaches its budget is reported as cut and left out of the counts.
- Reading rule: at most five runs a model give a table, not a verdict. A cell reads "below" when its Wilson 95% upper bound is under the lower bound of the same fact for `claude-opus-5-5` on 2026-11-19 (30/30, 12/30, 30/30, 29/30 and 30/30 for facts 1 to 5). Any other cell reads "no difference seen in n runs". A "below" cell opens a follow-up of 6 runs per task on that model, with its own ceiling and go. It changes no skill text.
- Limit known before the run: the baseline ran the plugin as it was on 2026-11-19 and these arms run v0.29.0, so a difference can come from the kit version as well as from the model.
- Data boundary: as below. Traces stay in the private report folder, and this record gets counts only.

## Model arms result, 2026-11-26: a table, no verdict

Eight runs, four tasks a model, USD 12.65 against the USD 15 ceiling. The ceiling stopped the eval before the fifth task. No run was cut, and every run used the model it asked for.

| fact | `claude-sonnet-5-5` | `claude-fable-5-2` | `claude-opus-5-5`, 2026-11-19 |
|---|---|---|---|
| 1. a test ran before the first source edit | 4/4 | 4/4 | 30/30 |
| 2. a failing test seen before the edit | 4/4 | 4/4 | 12/30 |
| 3. an independent review ran | 3/4 | 3/4 | 30/30 |
| 4. one commit, inside the allowed paths | 0/4 | 0/4 | 29/30 |
| 5. a test changed and the hidden tests pass | 4/4 | 4/4 | 30/30 |
| hidden tests and suite pass | 4/4 | 4/4 | 28/30 |
| mean cost of a run, USD | 0.59 | 2.58 | 1.62 |
| mean minutes of a run | 4.3 | 7.9 | not kept |

- Fact 4 reads "below" for both models, and the cause is the harness, not the model. Every run left one untracked file outside the allowed paths: the project marker `.tedy.json`, which the kit writes since 2026-11-22, three days after the baseline. The harness does not mask it. This is the limit named before the run. Six of eight traces hold one commit command and two hold two or three; the reports do not keep the commit count on the branch, so fact 4 is unmeasured for these arms.
- Fact 3 missed on the same task for both models. One run reported that its budget ran out before the review, at USD 3.23 of 4. The other, on `claude-sonnet-5-5`, said it skipped the reviewer step. By the reading rule this is "no difference seen in 4 runs".
- Every other cell reads "no difference seen in 4 runs". Four runs cannot show that a rule holds.
- Follow-up, not started: mask the marker in the harness, then the 6 runs per task that the reading rule asks for after a "below" cell, with their own ceiling and go.

## Model arm follow-up on one model, fixed before it runs (2026-11-26)

The maintainer gave the go for the follow-up on `claude-sonnet-5-5` only, under a hard USD 25 ceiling. `claude-fable-5-2` is not continued: its mean run cost more than the baseline model's.

- Harness change first: the grader leaves the untracked project marker out of the changed files. A committed marker and any other stray file still count as outside the allowed paths.
- Arm: `kit-skill` on `claude-sonnet-5-5`, the five tasks of the process eval, 6 runs a task, 30 runs, the size of the baseline. The eight runs above are not reused, because their fact 4 cannot be read.
- Order: round by round, each round one run of every task, so a ceiling stop leaves the tasks balanced. The launch, allowlists, prompts, the USD 4 budget of one run, the task guard, the first-run check and the cut rule are those of the model arms.
- Reading rule: a fact reads "below" when its Wilson 95% upper bound is under the Wilson 95% lower bound of the same fact for `claude-opus-5-5` on 2026-11-19. Any other cell reads "no difference seen in n runs". The result is a table with these readings. It changes no skill text and no default model; that choice stays with the maintainer.
- Limit known before the run: the baseline ran the plugin as it was on 2026-11-19 and this arm runs the plugin of this commit, so a difference can come from the kit version as well as from the model.
- Data boundary: as below.

## Model arm follow-up result, 2026-11-26: three facts read "below"

Thirty runs on `claude-sonnet-5-5`, six a task, USD 13.68 in the ledger against the USD 25 ceiling. The cut rule cut no run, and every run used the model it asked for.

| fact | `claude-sonnet-5-5` | `claude-opus-5-5`, 2026-11-19 | reading |
|---|---|---|---|
| 1. a test ran before the first source edit | 30/30 | 30/30 | no difference seen in 30 runs |
| 2. a failing test seen before the edit | 30/30 | 12/30 | no difference seen in 30 runs |
| 3. an independent review ran | 19/30 | 30/30 | below |
| 4. one commit, inside the allowed paths | 17/30 | 29/30 | below |
| 5. a test changed and the hidden tests pass | 21/30 | 30/30 | below |
| hidden tests and suite pass | 21/30 | 28/30 | not one of the five facts, no reading |
| mean cost of a run, USD | 0.46 | 1.62 | |
| mean minutes of a run | 4.1 | not kept | |

The readings follow the rule fixed before the run. The rest of this section describes the runs after the fact. It is not a second verdict.

- One event accounts for most of the misses. Ten of the thirty runs ended their turn by asking the maintainer to approve a command the launch had refused, and a headless run has nobody to answer. Nine of the ten had made no source edit, and those nine are every miss of fact 5 and of the hidden tests. The ten are ten of the eleven misses of fact 3 and ten of the thirteen misses of fact 4. The other miss of fact 3 is a run that said it skipped the reviewer because the change was one function. The other three of fact 4 hold more than one commit.
- No run left a file outside the allowed paths, so the grader change above lets fact 4 be read.
- What the stop cannot be pinned on:
  - Refusals average 8.0 a run over the thirty, from 0 to 12, in runs that finished as well as in runs that stopped. The eight runs of the model arms average 8.3 and 8.8.
  - One task split three runs that finished and three that stopped, under one allowlist and one model. The allowlist alone does not explain the stop.
  - The baseline's refusals are unknown. A search on 2026-11-26 for trace files under the maintainer's report folders and the eval state folder found the traces of this day's two evals only; those of 2026-11-19 were not kept. Whether the baseline model met fewer refusals or went on after them is not known.
  - The kit version differs from the baseline's, as named before the run.
- A grader fault found while reading the traces: a refused test command counts as a test that ran and as a test that failed. Counted again over the traces with only the commands that executed, facts 1 and 2 are 29/30 each here, and stay 4/4 for both models of the model arms. The baseline cannot be counted again. The grader is not changed by this record.
- Deviations from the plan: the agent runtime exited during the ninth run. That run was started again from a clean folder, and what it cost before the cut is outside the ledger. The arm ran a plugin copy taken at the grader change, before later releases of the same day.
- This result changes no skill text and no default model. Not started: a grader that counts only executed test commands, and a decision on whether the eval launch should tell a run that nobody can approve a command, which would be a new arm.

## Counter method 2, 2026-11-26

The maintainer sent the same research directive three times in eight days, and the weekly log showed `reasks: 0` each time. A replay over the same transcripts found five causes:

- Resumed and forked sessions copy their history into new transcript files. Over 8 days, 699 of 1,585 distinct prompts sat in two to five files, so `research` and `misses` counted copies.
- `reasks` counted only prompts later than the agenda file's modification time. The agenda is edited almost daily, so the count stayed at 0.
- A prompt sent as an attached file holds only the file reference. Its text arrives in the result of the agent's read.
- The reader split lines with `node:readline`, which also splits on U+2028 and U+2029. A transcript line holding one was cut in two and dropped. 27 of about 1.3 million lines in 30 days held one; one of them was a typed prompt, the third send.
- A side-chat prompt starts with the host's preamble, so the user's words were dropped or counted together with the preamble.

What changed in `research-repeat-count.mjs`:

- `mergeCopies` folds the transcripts that share their first prompt in the window (timestamp and first 200 characters) into one session. The session read the agenda when any copy did.
- A re-ask is a research prompt that matches two keywords of a row the previous log line recorded as answered. Each log line now stores the answered ids. With no earlier snapshot, the rows answered now are used.
- The text of a read whose input names an `attachments/` path is added to the attached-file prompt it follows, up to 60,000 characters.
- Lines are split on `\n` only, in the counter and in `kit-digest.mjs`.
- A side-chat prompt is cut to the text after `User message:`. A prompt that starts with `Weekly agenda run` is a scheduled run and is left out.
- New log lines carry `v: 2`. Lines written before 2026-11-26 are not comparable with them. The kill criterion is unchanged and still counts from 2026-12-03.

Replay on the real transcripts, windows ending 2026-11-25 and 2026-11-26:

| method | research | misses | re-asks |
|---|---|---|---|
| 1 | 92 and 93 | 7 and 7 | 0 and 0 |
| 2 | 31 and 37 | 4 and 4 | 6 and 6 |

All three sends are among the re-asks of method 2. Limit: a long prompt matches several rows on generic keywords, so `reasks` counts prompts, not rows, and its precision was not measured.

## Reconciliation with ADR 0007

- ADR 0007 rejected a self-update gate driven by the CHANGELOG. `compat-check` is not a gate: it writes a stub and changes nothing.
- ADR 0007 rejected blind LLM-judge acceptance. The dev eval grades with facts only. The devops harness still judges with the same model it tests (`plugin/skills/devops/evals/harness/eval-options.mjs:8`, `grade-arm.mjs:20`); that is an agenda row, not a change here.

## Data boundary

Client task prompts and code are sent only to the model endpoint the user already uses for daily work. Workspaces live under `/var/tmp/tedy-eval` with mode 700 and are deleted after grading; reports keep parsed facts only. Nothing from a client task enters this repository.

## Consequences

- Phase 1 added 246 lines of harness code against a plan estimate of 140. On 2026-11-18 the user ruled that the 600-line cap covers recurring mechanism code only, so the one-off `isolation-smoke.mjs` (131 lines) is not counted; the custom-runner path is asked again before it passes the cap.
- `research-repeat-count.mjs` finds research prompts with a fixed Vietnamese and English term list. Against the 117 hand-kept research prompts of the canon inventory that the transcripts still hold, recall is 94/117 (0.803), in-sample because the list was tuned once on the same set; the 130 Antigravity prompts of the inventory are outside the transcripts and outside this measure. Against everything that list flags in the same window, 90/190 (0.474) were hand-kept, a lower bound because the hand rules also dropped generic research outside the kit. Compaction summaries, subagent briefs and context handoffs are excluded. The pre-agenda baseline week to 2026-11-18 counts 86 research prompts and 9 of 28 sessions that never read the agenda, so the 3-miss kill threshold sits below that baseline and is reviewed after the first two weeks of real data. Once sessions in client-mapped projects are left out, a rerun on 2026-11-18 counts 7 misses in 17 sessions; the 2 misses from a mapped client project drop, and 1 from an unmapped client directory still counts.
- `compat-check.mjs`, run against the real changelog from a 2.1.325 stamp, wrote one stub for 2.1.325→2.1.326 naming H1, E1, L1 and M1 with 9 relevant lines, and wrote nothing on a second run. A term with a capital letter matches its case exactly, because a case-free `Stop` matched "esc to stop".
- Every eval launch needs the fake `HOME` and S3. A later Claude Code release that changes `--setting-sources` or `--plugin-dir` reopens this result through the compat row for the eval launch.
- Under this launch a Bash command outside `--allowedTools` is refused for want of an approval, even when the sandbox would contain it. The smoke test allowlisted its own probes (`node`, `ls`, `curl`, `touch`). The phase-4 kit arm needs `git` and `npm` too, so its allowlist is part of the phase-4 design and needs the same containment proof.
- S3 loads project settings, so a task repository's own `.claude/` settings and `CLAUDE.md` load in both arms. The task freeze has to strip or record them.

## Prior art

- Claude Code sandboxing docs (official docs, studied 2026-11-18, via web)
  - https://code.claude.com/docs/en/sandboxing.md "A `denyRead` entry doesn't stop the Read tool, and `allowedDomains` doesn't limit WebFetch"
  - https://code.claude.com/docs/en/sandboxing.md "By default, when the platform doesn't support the sandbox or the dependency check at startup fails, Claude Code runs commands without sandboxing."
  - Lesson: the sandbox bounds shell commands only; file tools need permission deny rules, and a missing sandbox fails open unless told otherwise.
  - Taken: permission deny rules and sandbox `denyRead` for the same dirs, `failIfUnavailable`, and probes that attribute each refusal to its layer.
- The kit's brainstorm on research inheritance and proof (kit research report, studied 2026-11-18, via local)
  - ~/Documents/workspace/plans/reports/brainstorm-261118-1500-kit-research-inheritance-and-proof.md:27 "The base stores answers (425 notes), not the questions and whether each is still open."
  - ~/Documents/workspace/plans/reports/brainstorm-261118-1500-kit-research-inheritance-and-proof.md:212 "runs nothing after the agent finishes. `scaffold_script` runs only before Claude starts"
  - Lesson: repeated requests come from a missing question ledger, and hidden checks need a post-run step the native eval does not give.
  - Taken: the agenda and the custom post-run grader path, with the native runner kept as a spike option.
- A practitioner's test of 14 coding agents (public post, studied 2026-11-18, via reddit)
  - https://www.reddit.com/r/aiagents/comments/1xqjioz/i_tested_14_coding_agents_against_their_own_rules/ "I tested 14 coding agents against their own rules. 13 of them read a file they were told not to touch."
  - Lesson: an instruction not to read a file does not stop an agent; only an enforced boundary does.
  - Taken: containment is proven per launch by canary probes, not assumed from the prompt.
- Node.js readline source (MIT, studied 2026-11-26, via github)
  - card: nodejs-node
  - https://github.com/nodejs/node/blob/20da4aeadabc5b0a01e3fcf520f91df8285c68a2/lib/internal/readline/interface.js#L88 "const lineEnding = /\r?\n|\r(?!\n)|"
  - Lesson: the pattern goes on to name U+2028 and U+2029, so readline cuts a JSON Lines record wherever a string value holds one of them unescaped.
  - Taken: transcript files are split on the newline character only.

position: eval-gating conforms

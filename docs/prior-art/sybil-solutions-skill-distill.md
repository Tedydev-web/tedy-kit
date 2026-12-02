---
name: sybil-solutions/skill-distill
pinned: https://github.com/sybil-solutions/skill-distill/tree/4c3b307096aea36ecd6cffddf52d1b415cf63d68
license: MIT
studied: 2026-12-02
channel: github
domains: agent-skills, testing
use-when: you turn a good agent session into a reusable skill or reference page, or prove an eval's checks before grading runs with them
verdict: PARTIAL
---

# sybil-solutions/skill-distill

One 12,823-character SKILL.md plus `distill.py`, published 2026-11-21 in two commits. The agent that did a task well (the teacher) writes a skill, a fresh student model replays the same prompt with it, and the teacher grades the replay and fixes the skill. The loop is sound: acceptance checks must pass on the reference first, each trial starts clean, three trials per skill version, and the fix goes at the first divergence. The tool is not: no finished run backs it (the README's `examples/` folder exists on no ref), the one pilot in the skill was rejected by its user, the Claude adapter runs the student with `--dangerously-skip-permissions`, nothing redacts the transcript, and the report it builds embeds the prompt and workspace paths and is meant to be published. Because the prompt is kept verbatim, it cannot shorten a long prompt either. Three open PRs, none merged or answered on 2026-12-02.

## Evidence
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/SKILL.md#L69 "The checks must pass on the reference."
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/SKILL.md#L141 "The student's final message is not evidence."
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/SKILL.md#L27 "Do not improve it: the student gets the same prompt"
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/SKILL.md#L134 "I scored them 8.5–9 and the user rejected"
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/SKILL.md#L182 "publish it as a private page"
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/skills/skill-distill/adapters/claude.sh#L6 "claude -p --dangerously-skip-permissions"
- https://github.com/sybil-solutions/skill-distill/blob/4c3b307096aea36ecd6cffddf52d1b415cf63d68/README.md#L51 "finished runs: the prompt, the produced skill, the ledger, screenshots"
  - note: no `examples/` folder on any branch, tag or release at the pin

## Lessons
- Prove an eval's checks on the reference solution before grading any run with them (SKILL.md line 69): `plugin/skills/dev/evals/harness/task-freeze.mjs:56` refuses a task unless its suite and hidden tests pass once the reference fix is applied to the frozen base; taken: before, only a one-off script outside the harness had checked this, for the tasks frozen so far; cost low.
- A run's own final message is not evidence of a pass (SKILL.md line 141): overlap with `plugin/skills/dev/evals/harness/task-grade.mjs:64`, which copies the hidden tests into the run's worktree and grades by running them, not by reading the agent's reply; no change.
- Not taken: the tool. It has no redaction, runs the student with every permission skipped, and builds a report meant for publishing; the kit's transcripts hold client data.
- Not taken: shortening a long prompt with it, since the student receives the prompt verbatim plus the skill.
- Not taken: a teacher-written skill judged only by its result; the kit's skill text is written or reviewed by its maintainer.

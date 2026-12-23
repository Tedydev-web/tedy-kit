---
name: NousResearch/hermes-agent
pinned: https://github.com/NousResearch/hermes-agent/tree/31a161a6d2b9169dddf6633c096fe038e6925d0f
license: MIT
studied: 2026-12-06
channel: github
domains: guardrails, agent-skills, evals, security, testing
use-when: you weigh a pattern table of dangerous commands, a model as the approver, an agent that writes its own skills, or a shell tool that reports the exit status of the last stage of a pipeline
---

# NousResearch/hermes-agent

A Python agent runtime that screens shell commands with a pattern table, lets a model approve flagged commands by default, and writes its own skills in a background pass. Its code, tests and tracker show what each of the three costs.

## Evidence
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/SECURITY.md#L60 "**The only security boundary against an adversarial LLM is the"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/SECURITY.md#L144 "complete; a denylist over shell strings is structurally"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/approval_floors.py#L92 "# Running the payload from a file would execute a script the approval guard never read."
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/agent/background_review.py#L534 "A pass that does nothing is a missed learning"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/evals/core_tool_deferral/README.md#L67 "Same-denominator rule: errored runs score 0 and STAY in the accuracy"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/tool_search.py#L145 "absent: A/B showed deferring it collapsed structured-clarify usage (18/18 -> 7/18)"
- https://github.com/NousResearch/hermes-agent/pull/103492 "318 of 323 retries succeeded by rewording the same command"
- https://github.com/NousResearch/hermes-agent/issues/141346 "running Microsoft PowerPoint via"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L100 "Masked-success detection: `cargo build 2>&1 | tail -20` exits with tail's 0"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L103 "masking command shape AND a strong tool-specific failure shape must hold"
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L105 "Advisory only — exit_code is never changed."
- https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L116 "re-run the command WITHOUT the pipe"
- https://github.com/NousResearch/hermes-agent/issues/155298 "terminal tool reports `status: success, exit_code: 0` when a pipeline stage fails"
- https://github.com/NousResearch/hermes-agent/blob/9efc37608a512aa743c38d2f95b1a5467576b052/evals/compaction/README.md#L3 "Measures what context compaction actually costs in *recall*, not just tokens."

## Lessons
- A pattern table over shell strings needs steady upkeep: its detection file took 205 commits in eleven weeks, 152 of them fixes, as many as the project's main entry files, and its owner still calls the table incomplete. Touches plugin/gates/git-gate.mjs; taken: nothing, the kit refuses a command word it cannot read. A replay of 932 strings from this repository's approval tests found no push the kit lets through that a shell would run; that corpus holds no quote-split push and no `gh` write.
- An agent retries a refused command by following the wording of the refusal. Touches plugin/gates/git-gate.mjs (the REWRITE text); taken: the text is a control surface and stays under test. This project sends the agent away from script files; the kit sends it to one and forbids a push inside it, which nothing enforces.
- A model as the approver approved a command that lost a user's unsaved work. Touches docs/adr/0035; taken: nothing, the kit asks the user.
- A background pass that is told to write a skill every time raises utility and carries harm into later sessions. Touches docs/adr/0023 and docs/adr/0039; taken: nothing, skills stay human-written.
- An errored eval run stays in the denominator. Touches plugin/skills/devops/evals/harness/grade-arm.mjs; taken: ADR 0043 counts every failed run as failed in a strict rate next to the existing one.
- An eval result that decides code is written next to the decision. Touches docs/adr; taken: already so, the kit records it in the ADR.
- A pipe into `tail` or `head` replaces a run's exit status with the filter's; this project warns after the run, and only when the kept output also shows a failure. Touches plugin/lib/test-exit-status.mjs and plugin/gates/git-gate.mjs; taken until 2026-12-23: the command shape, read by argv position inside one pipeline; since ADR 0115 only the runner read by argv position is used. Not taken: the warning after the run, which is silent when the kept output shows no result; ADR 0046 refused the masked test run before it ran; ADR 0115 removed that refusal on 2026-12-23 after its review found no hidden failure, and the kit now neither refuses nor warns.
- Index local session transcripts in an incremental SQLite FTS5 store (`tedy session search`) and carry settled `AskUserQuestion` decisions across compaction (`buildCompactionCarryover`): touches `plugin/lib/session-search.mjs:1` and `plugin/lib/session-hooks.mjs:1`; gap closed in ADR 0076; zero external dependencies.

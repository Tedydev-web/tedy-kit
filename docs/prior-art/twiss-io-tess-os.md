---
name: twiss-io/tess-os
pinned: https://github.com/twiss-io/tess-os/tree/7157bd7e3cc218e52495e5846db798b0b85439e6
license: Apache-2.0
studied: 2026-12-26
channel: github
domains: guardrails, platform
use-when: you ship hooks to a host that runs them only after the user has approved them, or a doctor has to say whether hooks really run
verdict: REFERENCE
stars: 3 (created 2026-06-28)
---

# twiss-io/tess-os

A folder of instructions, memory and safety hooks for Claude Code and Codex. Read on 2026-12-26: pull request 223 and the file that records that a hook ran.

## Evidence
- https://github.com/twiss-io/tess-os/blob/7157bd7e3cc218e52495e5846db798b0b85439e6/scripts/brain/brainlib/hooksalive.py#L3 "Codex runs a project's hooks only after the operator approves them in `/hooks`,"
- https://github.com/twiss-io/tess-os/blob/7157bd7e3cc218e52495e5846db798b0b85439e6/scripts/brain/brainlib/hooksalive.py#L5 "Until then nothing tells the operator the safety checks are off."

## Issues and changelog
- https://github.com/twiss-io/tess-os/pull/223 "Blocker: Codex hooks off, user never told"
  - Broke: the safety hooks were installed and did not run, and nobody was told; a test with a person who is no developer found it. Fixed: every hook leaves a row with host, session and time, the first reply of a session says when the hooks are off, and the doctor compares the approval in the settings of Codex with the text of the hook.

## Lessons
- A hook that is installed proves nothing; a row that it wrote when it ran does. Touches plugin/lib/host-liveness.mjs; gap closed by the line `last-hook`, which reads the gate log; cost: one line of the doctor.
- Not taken: the check at the first reply of every session, which costs a tool call each time, and the hooks for Codex themselves (ADR 0128).

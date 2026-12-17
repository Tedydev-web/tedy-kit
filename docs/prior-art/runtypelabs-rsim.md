---
name: runtypelabs/rsim
pinned: https://github.com/runtypelabs/rsim/tree/e48434cd25f99a1f406165ed4cb486acf06da27b
license: MIT
studied: 2026-12-17
channel: github
domains: evals, agent-skills
use-when: you evaluate agent prompt, skill, or tool-schema changes with offline trace replay instead of expensive synthetic end-to-end suites
---

# runtypelabs/rsim

Studied on 2026-12-17 at `e48434cd` (MIT). `rsim` is a Rust CLI that records real agent traffic into `.simpack.json` flight recorders and replays/regrades prompt, skill, or tool changes offline against deterministic checks and conservative statistical release rules, rendering a single self-contained HTML report.

## Evidence
- https://github.com/runtypelabs/rsim/blob/e48434cd25f99a1f406165ed4cb486acf06da27b/ARCHITECTURE.md#L12-L14 "`crates/rsim-core` | The engine as a library. Everything below the CLI and the HTTP runner lives here."
- https://github.com/runtypelabs/rsim/blob/e48434cd25f99a1f406165ed4cb486acf06da27b/ARCHITECTURE.md#L14 "Renders a finished run as one self-contained HTML file. Depends on `rsim-core` for data types only."

## Lessons
- Favor recorded real-failure trace replay and `$0` offline deterministic regression fixtures over broad saturated live LLM suites (confirmed by our `$132.79` Nov-2026 `dev-eval` postmortem where `no-plugin` already hit `30/30` outcome); prune dead offline rubric scaffolding (`16` zero-caller exports in `eval-rubric-harness.mjs`, ADR 0100) rather than maintaining unused eval frameworks.
- Keep report rendering decoupled from evaluation logic and emitted as a single self-contained HTML file (aligning with `studio-render.mjs`).

## Revisit trigger
Evaluate importing recorded JSONL trace replay (`step-replay`) only if live multi-turn skill regressions escape our Tier-0 deterministic fixture suite across two consecutive releases.

---
name: stevedcc/TokenSwap
pinned: https://github.com/stevedcc/TokenSwap/tree/cbcc4e2ce52ec5e3781b12e98da4e15d48241b40
license: MIT
studied: 2026-12-11
channel: github
domains: security, guardrails
use-when: designing blind secret execution wrappers for coding agents with exfiltrator blocklists and multi-encoding output scrubbing
---

# stevedcc/TokenSwap

TokenSwap (`tswap`) is a hardware-backed secret manager for AI coding agents that splits privilege between using secrets (`run`, `names`) and revealing them (`get` requires sudo), blocks trivial exfiltration commands under `run`, and explicitly documents that same-UID wrappers stop accidental leaks rather than hostile local actors.

## Evidence
- https://github.com/stevedcc/TokenSwap/blob/cbcc4e2ce52ec5e3781b12e98da4e15d48241b40/docs/security-model.md#L21-L26 "An AI agent (Claude Code, Copilot, etc.) can:"
- https://github.com/stevedcc/TokenSwap/blob/cbcc4e2ce52ec5e3781b12e98da4e15d48241b40/docs/security-model.md#L36-L39 "exfiltrate via `run` in the blocked ways: `echo`, `printf`, pipes, redirects, and inline"

## Issues and changelog
- https://github.com/stevedcc/TokenSwap/issues/553 "Several leaks this cycle came from spellings no example list had."
  - Broke: raw string replacement missed secrets re-encoded by real JSON/YAML serializers. Fixed: tracked with real-emitter masking tests.
- https://github.com/stevedcc/TokenSwap/issues/555 "T77's prompt-release clamp masks the rest of a value only when the rest arrives in the first window after the release"
  - Broke: chunked output could split an encoded secret across reads. Fixed: tracked for multi-window continuation state.

## Lessons
- Block trivial dump binaries (`echo`, `printf`, `env`, `printenv`, `base64`, `xxd`, inline interpreter `-e`/`-c`, shells) under blind `run` while documenting honestly that same-UID wrappers stop accidental leaks rather than adversarial OS compromise: touches plugin/lib/env-safe.mjs:1; gap; cost low.
- Scrub JSON-escaped secret forms alongside raw, base64, and URL-encoded variants so JSON error stacks never echo injected values: touches plugin/lib/env-safe.mjs:1; gap; cost low.

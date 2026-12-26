---
name: opentofu/opentofu
pinned: https://github.com/opentofu/opentofu/tree/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb
license: MPL-2.0
studied: 2026-12-26
channel: github
domains: guardrails, governance
use-when: a command plans a change to a shared record and another command applies it
---

# opentofu/opentofu

An infrastructure tool, the open fork of Terraform. Read for one path: what `tofu plan -out <file>` prints at its end, and what `tofu apply <file>` does when something changed in between.

## Evidence
- https://github.com/opentofu/opentofu/blob/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb/internal/command/views/operation.go#L379 "To perform exactly these actions, run the following command to apply:"
- https://github.com/opentofu/opentofu/blob/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb/internal/backend/local/backend_local.go#L393 "The given plan file can no longer be applied because the state was changed by another operation after the plan was created."
- https://github.com/opentofu/opentofu/blob/4a6a490e3ab964a68823cbfe683bc022bf2fbaeb/internal/command/views/operation.go#L373 "so OpenTofu can't guarantee to take exactly these actions"

## Lessons
- The plan is saved, and its output ends in the complete command that applies this very file. Touches `plugin/lib/op-status.mjs`; taken in ADR 0123.
- A saved plan is refused once the state has moved on, so a ready command is safe to leave lying. Touches the lock of a tracker item (`plugin/shared/tracker-contract.md`); overlap, the kit had it.
- Without a saved plan the output says that nothing guarantees the same actions. Touches `op-status.mjs plan --merging`, which prints no command; overlap.

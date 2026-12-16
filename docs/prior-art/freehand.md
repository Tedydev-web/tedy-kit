---
name: microsoft/FreeHand
pinned: https://github.com/microsoft/FreeHand/tree/31462c92fb9125e97dcdfd32da294c522831ac06
license: MIT
studied: 2026-12-16
channel: github
domains: cost, platform
use-when: a long session needs measured resource feedback
---

# microsoft/FreeHand

## Evidence
- https://github.com/microsoft/FreeHand/blob/31462c92fb9125e97dcdfd32da294c522831ac06/src/freehand/runtime/agent.py#L1705 "if m.get("cost_known", True) else """
- https://github.com/microsoft/FreeHand/blob/31462c92fb9125e97dcdfd32da294c522831ac06/src/freehand/runtime/agent.py#L1707 "used = m["last_context_tokens"]"
- https://github.com/microsoft/FreeHand/blob/31462c92fb9125e97dcdfd32da294c522831ac06/src/freehand/runtime/agent.py#L1988 "self.append_note(self.status_line())"
- https://github.com/microsoft/FreeHand/blob/31462c92fb9125e97dcdfd32da294c522831ac06/src/freehand/runtime/agent.py#L1652 "A stalled request must never delay killing the process."

## Issues and changelog

The sampled revision added cache refresh for long commands in change #715. A keep-alive adds network activity and cost. The kit keeps this experiment out of the runtime.

## Lessons
- Use a measured crossing in plugin/lib/context-pressure.mjs and keep missing cost unknown. A fixed 200K warning does not express the percentage remaining on a specific model.
- Keep cancellation independent of provider progress. Revisit per-turn prompts only if they reduce large requests at equal task success and lower total cost.

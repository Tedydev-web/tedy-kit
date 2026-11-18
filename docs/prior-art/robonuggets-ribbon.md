---
name: robonuggets/ribbon
pinned: https://github.com/robonuggets/ribbon/tree/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72
license: MIT
studied: 2026-11-18
channel: github
domains: cost, platform
use-when: Showing usage windows or prompt-cache state from inside Claude Code, or computing what a message costs from a hard-coded TTL or price table.
verdict: IMPLEMENTED
stars: 251 (created 2026-10-19)
---

# robonuggets/ribbon

A Claude Code mod (`hooks/hooks.json` loads `register.tsx` through the `claude-code` module API, not shell hooks). It draws a band with the 5-hour and 7-day windows left and reset times, read from the engine's `session.usage().rateLimits`, and a WARM/COLD cache card with the next message's price per model. All of the screen row is in code. Two weak spots: the TTL is a constant, and so is the price table.

## Evidence
- https://github.com/robonuggets/ribbon/blob/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72/hooks/register.tsx#L71-L74 "await update($, windows, () => clean(u.rateLimits))"
- https://github.com/robonuggets/ribbon/blob/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72/hooks/register.tsx#L123-L130 "Each main-thread request reads or writes the cache, so its start resets the hour."
  - note: subagent steps (`e.agentId` set) do not reset the clock.
- https://github.com/robonuggets/ribbon/blob/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72/hooks/register.tsx#L106-L121 "a band that fails to seed never holds up the session"
  - note: a resume or fork seeds the idle time from `seconds_since_last_response`; clear and compact reset the cache facts.
- https://github.com/robonuggets/ribbon/blob/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72/hooks/cache-art.ts#L25-L27 "export const TTL_MIN = 60"
- https://github.com/robonuggets/ribbon/blob/eecb8f9e384e8ae0ebbafb85f5c6490e8d561f72/hooks/cache-art.ts#L60 "export const coldCost = (m: Model, tokens: number): number => (tokens / 1e6) * m.input * 2"
  - note: the cold price always assumes the 1-hour write; the per-model rates are a literal table at lines 47-52.

## Issues and changelog
- https://github.com/robonuggets/ribbon/pull/6 "A session on the 5-minute cache (API keys and some plans) shows WARM with up to 55 minutes left after the cache has expired."
  - Broke: fixed 60-minute TTL and 2x write price on 5-minute-cache sessions. Fixed: proposed, not merged at pin; the PR reads the TTL from the transcript tail's `cache_creation.ephemeral_5m/1h_input_tokens`, falling back to one hour.
- https://github.com/robonuggets/ribbon/issues/8 "The 0.20 value is Sonnet 5's rate."
  - Broke: the hard-coded Sonnet cache-read rate showed the warm cost 2x too high. Fixed: open at pin.

## Lessons
- Never assume the cache TTL: read which TTL the last main-thread reply wrote from its usage (`ephemeral_5m` vs `ephemeral_1h`), because the user's setup changes it: touches docs/prior-art/private/notes/per-agent-cache-ttl-ignored-while-global-subagent-ttl-set.md:1; gap (kit has notes on TTL but no code that reads it); cost low.
- Take cost from the engine's own figure, not a local price table that goes stale: touches plugin/skills/devops/evals/harness/run-arm.mjs:60; overlap (kit evals record `total_cost_usd` from `claude -p`); cost low.
- A display or advisory hook catches its own failure and passes the event on, so it never blocks the session: touches plugin/lib/session-hooks.mjs:56; overlap (kit hooks log `pass-on-error` and pass); cost low.

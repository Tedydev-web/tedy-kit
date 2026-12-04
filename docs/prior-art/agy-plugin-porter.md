---
name: arthurcavallari/agy-plugin-porter
pinned: https://github.com/arthurcavallari/agy-plugin-porter/tree/4c798f0596f0dbc9841fdaefcbaf95050a90333e
license: MIT
studied: 2026-12-04
channel: github
domains: platform, guardrails, security
use-when: you write an Antigravity hook shim across CLI and Desktop IDE, handle stringified MCP arguments or Windows hook commands, or audit Stop hook loop guards
---

# arthurcavallari/agy-plugin-porter

Studied on 2026-12-04 at `4c798f05`. An Antigravity plugin converter and security auditor with live binary probe notes (`docs/agy-baseline.md`). Useful both for what its shim normalizes (`call_mcp_tool` stringified JSON `Arguments`, unquoted relative `node ./scripts/...` commands on Windows, empty `{}` acting as `deny` on `PreToolUse`) and for a bug in its `Stop` shim (`executionNum > 1` off-by-one on `0`-based `executionNum`).

## Evidence
- https://github.com/arthurcavallari/agy-plugin-porter/blob/4c798f0596f0dbc9841fdaefcbaf95050a90333e/docs/agy-baseline.md#L17 "- **`{}` from PreToolUse is a deny** with an empty reason."
  - On `agy 1.5.21+`, `google-antigravity/antigravity-cli#2136` further shows empty stdout on `PreToolUse` also acts as a silent `deny`, so explicit `{"decision":"allow"}` is required.
- https://github.com/arthurcavallari/agy-plugin-porter/blob/4c798f0596f0dbc9841fdaefcbaf95050a90333e/docs/agy-baseline.md#L20 "- **Quoted relative paths break too**, not only quoted absolute ones."
- https://github.com/arthurcavallari/agy-plugin-porter/blob/4c798f0596f0dbc9841fdaefcbaf95050a90333e/scripts/hook-shim.mjs#L67-L71 "tool_input: typeof rawArgs === 'string' ? (parseJson(rawArgs.trim()) ?? {}) : (rawArgs ?? {}),"
- https://github.com/arthurcavallari/agy-plugin-porter/blob/4c798f0596f0dbc9841fdaefcbaf95050a90333e/scripts/hook-shim.mjs#L119-L120 "return { ...base, stop_hook_active: Number(payload.executionNum ?? 1) > 1 };"
  - Off-by-one: `agy` sends `executionNum: 0` on the first `Stop` and `executionNum: 1` after one `continue` (`google-antigravity/antigravity-cli#1923`), so `> 0` is required to stop after one nudge.

## Issues and changelog
- https://github.com/google-antigravity/antigravity-cli/issues/1923 "If a hook instead guards on `continuationActive == true` as recommended in the docs, it will continue looping"
  - Broke: `continuationActive` remains `false` on `agy 1.5.18+` even when `executionNum` increments from `0` to `1`. Fixed in `tedy-kit` by guarding `handleStop` on `Number(raw?.executionNum ?? 0) > 0 || raw?.continuationActive === true`.
- https://github.com/google-antigravity/antigravity-cli/issues/2136 "Empty stdout on `PreToolUse` (exit code 0) acts as a silent `deny`"
  - Broke: returning `{}` or empty stdout on `PreToolUse` silently denies the tool call. Fixed in `tedy-kit` by always emitting `{"decision":"allow"}`, `{"decision":"force_ask",...}` or `{"decision":"deny",...}` on `PreToolUse`.

## Lessons
- Parse stringified JSON `Arguments` on `call_mcp_tool` and fail closed when malformed so deferred MCP tool calls cannot bypass `host-write-gate`: touches `plugin/lib/antigravity-hook.mjs:53` and `plugin/lib/hook-io.mjs:174`; gap closed in ADR 0066; low cost.
- Guard `Stop` continuation nudges with `Number(raw?.executionNum ?? 0) > 0` alongside `continuationActive === true`: touches `plugin/lib/antigravity-hook.mjs:391`; gap closed in ADR 0066; low cost.
- Keep `hooks.json` commands unquoted and relative (`node ./scripts/antigravity-hook.mjs <Event>`) and never emit `{}` on `PreToolUse`: touches `plugin/lib/antigravity-build.mjs:140` and `plugin/lib/antigravity-hook.mjs:412`; overlap and hardened in ADR 0066; low cost.

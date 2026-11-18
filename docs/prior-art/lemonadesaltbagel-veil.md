---
name: lemonadesaltbagel/veil
pinned: https://github.com/lemonadesaltbagel/veil/tree/d4476c4975b118a1c8f1c15610f109f9455f793b
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: security, guardrails
use-when: keeping personal data or secrets out of model requests while the agent still runs commands and edits against real values
verdict: IMPLEMENTED
stars: 239 (created 2026-10-21)
---

# lemonadesaltbagel/veil

A local proxy (Python, under `prototype/`) sits between Claude Code and the Messages API. It redacts every string in system and messages into stable HMAC pseudonyms. It rehydrates tool_use inputs on the way back, so commands run against real data. A Claude Code hook path does the same through PreToolUse `updatedInput` and PostToolUse `updatedToolOutput`. Rehydration into Bash escapes each value for its shell and embedded-language context. If a value cannot be escaped safely, the token stays in the command. The screen row holds. The code sits in a `prototype/` folder, and no failure reports exist yet (3 issues, all bot or provider PRs).

## Evidence
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/anthropic.py#L3-L10 "request  (machine -> model): every string in system/messages is redacted,"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/tokens.py#L3-L8 "Tokens are derived with HMAC-SHA256(secret, kind || value), so:"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/hooks.py#L11-L25 "return {"hookSpecificOutput": {"hookEventName": "PostToolUse", "updatedToolOutput": redacted}}"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/shell.py#L3-L21 "If a value cannot be represented safely (a quote inside a Python raw string, a"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/anthropic.py#L170-L177 "# data -> code boundary: escape each real value for its quoting context"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/anthropic.py#L179-L184 "# exists in the target file: edits keep existing data intact, but the"
- https://github.com/lemonadesaltbagel/veil/blob/d4476c4975b118a1c8f1c15610f109f9455f793b/prototype/veil/hooks.py#L28-L31 "The endpoint can turn tokens into real values, so a local web page or other"

## Issues and changelog
- none read (issues #1 to #3 are dependency bumps and one open provider PR)

## Lessons
- Rewriting what the model sees through PostToolUse `updatedToolOutput` works: touches docs/adr/0029-devops-role-boundary-is-credentials.md:26-28 (the kit's own probe proved the transcript stores the rewrite); overlap (the kit proved the mechanism, and :37 judged a rewrite "a backstop, not a way to keep a value off the machine"; plugin/hooks/hooks.json ships no redaction hook); cost medium.
- Turning a placeholder back into data inside a shell command turns data into code. Escape it for every quoting layer, and if escaping is impossible, leave the token so the command fails safe: touches plugin/lib/shell-segments.mjs:178 (`walkCommands`: the kit tokenizes shell to deny, never to rewrite); gap if the kit ever uses `updatedInput`; cost high.
- Edits may restore only values that already exist in the target file, so the agent can never introduce real data into source or fixtures: touches plugin/gates/no-comments-gate.mjs (the Edit and Write PreToolUse gate exists); gap; cost medium.
- Stable pseudonyms (HMAC with a local key) keep prompt-cache prefixes byte-stable across turns, where random masks would break the cache: touches docs/prior-art/private/index.md:455 (section "cost: tokens, prompt cache and quota"); overlap in concern; cost low.
- Byte-dump commands (`xxd`, `od`, `base64`, `cat -v`) are blocked because they bypass pseudonymisation: touches plugin/lib/infra-classify-tools.mjs:18 and :156 (`base64` and `strings` on a remote host are class R1, a sensitive read); partial overlap: remote infra commands only, local byte dumps are not classed; cost low.

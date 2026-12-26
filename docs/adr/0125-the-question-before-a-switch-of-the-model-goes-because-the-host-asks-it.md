# 0125: The question before a switch of the model goes, because the host asks it

Status: accepted 2026-12-26 (the maintainer decided it, knowing that the removal rule of ADR 0084 had not come true). Amends [ADR 0084](0084-dual-host-lifecycle-hooks-premodelswitch-precompact-user-markdown-and-telemetry-parity.md): its `PreModelSwitch` hook is removed, its `PreCompact` hook stays.

## Context

The hook asked before a switch of the model in a session that holds 50,000 tokens or more in a warm cache, and named what the next request costs without it.

- **It asked about two switches.** The gate log from 2026-12-16 to 2026-12-25 holds `12,511` rows and three of this hook, two of them for the same switch. The sessions held 326,130 and 199,686 tokens. In both the chosen model answered 24 and 10 seconds later, so the question changed nothing.
- **Claude Code asks by itself.** At the terminal it wants a confirmation while the cache is warm and the new model is another one than the last to answer. That is the condition of the hook without its limit of 50,000 tokens. In T3 Code the user picks the model from a list, which is a choice made on purpose.
- **The kill criterion of ADR 0084 has not come true.** It asked for `90` days without a warm switch. So this is a decision of the maintainer, not the result of that rule.

## Decision

1. **The hook goes:** its entry in `plugin/hooks/hooks.json`, its code in `plugin/lib/session-hooks.mjs`, its row in `plugin/lib/kit-invariants-registry.mjs` and its tests; `173` lines out, `9` in.
2. **`PreCompact` stays.**
3. **The cost stays visible.** `plugin/lib/kit-digest.mjs` counts the loss of the cache after a switch as before.

Rejected:

- A higher limit. Both switches were far above the old one.
- One line without a question. It arrives when the choice is made and costs the start of a process each time.

## Prior art

- Claude Code, how prompt caching works (docs, studied 2026-12-26, via web)
  - https://code.claude.com/docs/en/prompt-caching.md "Claude Code asks you to confirm the switch only while the cache is still warm and the new model isn't the one that produced the last response."
  - Lesson: the host has the question, with the condition the kit wrote for itself.
  - Taken: the question is left to the host.
- yonatangross/orchestkit at `22dfd988` (MIT, studied 2026-12-26, via github)
  - card: orchestkit
  - https://github.com/yonatangross/orchestkit/blob/22dfd9883087a6574174cec33ffb1e6b11aa6f60/src/hooks/src/lifecycle/model-switch-consent.ts#L36 "It never asks or denies."
  - Lesson: another kit prints one line with the price for most switches and asks only before one to its dearest models; its author switched `113` times in a month.
  - Not taken: the line and the question for the dearest models, for two switches in ten days.
- Anthropic, unhobbling agent harnesses (engineering post, studied 2026-12-26, via web)
  - https://claude.dev/blog/unhobbling-agent-harnesses "removing structure that is no longer helpful"
  - Lesson: with a new model or a new host the first question is what can go.
  - Taken: a part the host has taken over is removed.

no social prior art: 2026-12-26 x: "coding agent hook asks before a mid-session model switch drops the prompt cache"; reddit: "coding agent hook asks before a mid-session model switch drops the prompt cache"
sweep-receipt: sha256:b934b6de57b801c01d73f4d26efe5596a5e23e90a4b02b37833b8fd131c907bd (github, x:need_login, reddit:timeout, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, 57 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A switch in T3 Code comes without a question of the kit. The next answer is slower and costs the whole context once.
- The gate log no longer records switches. The digest finds them in the transcripts.

**Kill criterion.** When the digest of any month shows more than five switches that lost the cache (`modelSwitches=… (drops=N)`), look up their sizes in the transcripts. If more than five were above 200,000 tokens, the question or a line comes back.

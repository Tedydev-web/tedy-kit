---
name: codingcoffee/pi-readonly-ssh
pinned: https://github.com/codingcoffee/pi-readonly-ssh/tree/f019f21830eae3cac9f5a51fc41ba5eae9ecd962
license: MIT
studied: 2026-12-27
channel: github
domains: guardrails, infra
use-when: you want a ready list of programs that only read on a server, with the arguments that must stay out
verdict: REFERENCE
stars: 2 (created 2026-04-19)
---

# codingcoffee/pi-readonly-ssh

An extension for the agent pi that runs only commands from a list on a server. Read on 2026-12-27: the list and the code that checks a command against it.

## Evidence
- https://github.com/codingcoffee/pi-readonly-ssh/blob/f019f21830eae3cac9f5a51fc41ba5eae9ecd962/commands.yaml#L161 "Block mutating sub-sub-commands"
- https://github.com/codingcoffee/pi-readonly-ssh/blob/f019f21830eae3cac9f5a51fc41ba5eae9ecd962/commands.yaml#L163 "add|del|delete|set|flush|change|replace|append|prepend"
- https://github.com/codingcoffee/pi-readonly-ssh/blob/f019f21830eae3cac9f5a51fc41ba5eae9ecd962/commands.yaml#L126 "banned_flags: ["-s", "--set"]"
- https://github.com/codingcoffee/pi-readonly-ssh/blob/f019f21830eae3cac9f5a51fc41ba5eae9ecd962/src/validator.ts#L15 "Metacharacters that must never appear unescaped in the input string."

## Issues and changelog
- none (no issue and no pull request on 2026-12-27)

## Lessons
- A list of forbidden words misses the short forms. By the text of its rules `ip link s eth0 down`, `hostname <name>`, `date 010100002020` and `ss -K` go through; the first is `set`, because `ip` takes any beginning of a word. Touches plugin/lib/infra-classify-host-forms.mjs; gap closed by naming the verbs that read and counting every other as a change; cost: one line.
- Not taken: refusing every `|`, `;` and `&`. The kit reads each part of a line by itself, and most real reads are pipes.

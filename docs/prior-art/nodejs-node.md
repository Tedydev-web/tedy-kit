---
name: nodejs/node
pinned: https://github.com/nodejs/node/tree/20da4aeadabc5b0a01e3fcf520f91df8285c68a2
license: MIT
studied: 2026-11-26
channel: github
domains: platform, testing
use-when: a script reads JSON Lines files, such as agent transcripts, line by line
---

# nodejs/node

The Node.js runtime, read at the v24.18.0 tag for one fact: what `node:readline` treats as the end of a line.

## Evidence
- https://github.com/nodejs/node/blob/20da4aeadabc5b0a01e3fcf520f91df8285c68a2/lib/internal/readline/interface.js#L88 "const lineEnding = /\r?\n|\r(?!\n)|"

## Lessons
- The pattern goes on to name U+2028 and U+2029. `JSON.stringify` leaves both unescaped inside a string, so readline cuts a JSON Lines record in two wherever a value holds one, and both halves fail to parse. Touches `plugin/lib/research-repeat-count.mjs` and `plugin/lib/kit-digest.mjs`; taken: transcripts are split on the newline character only (ADR 0032, counter method 2).

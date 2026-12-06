---
name: tt-a1i/archify
pinned: https://github.com/tt-a1i/archify/tree/98162e502eb4926752fe4f761206ade6ef80bbd5
license: Apache-2.0
studied: 2026-12-06
channel: github
domains: governance, security, backend
use-when: you detect cyclic module dependencies without call-stack recursion, batch git blob reads in a single subprocess, or scrub secrets before emitting standalone HTML
---

# tt-a1i/archify

Studied on 2026-12-06 at `98162e50` (root `Apache-2.0`, `archify/modules/code-analysis/` `MIT`). Zero-dependency Node ESM codebase analyzer implementing iterative `Uint32Array` CSR Tarjan strongly-connected-component cycle detection (`scc.mjs`), batched `git --no-replace-objects cat-file --batch` blob reading, and secret scrubbing before writing self-contained HTML artifacts.

## Evidence
- https://github.com/tt-a1i/archify/blob/98162e502eb4926752fe4f761206ade6ef80bbd5/archify/modules/code-analysis/evaluate/rules/coupling/scc.mjs#L3 "export function cyclicComponents(nodes, edges, includeSelf = false) {"
- https://github.com/tt-a1i/archify/blob/98162e502eb4926752fe4f761206ade6ef80bbd5/archify/modules/code-analysis/evaluate/rules/coupling/scc.mjs#L18-L20 "const indices = new Uint32Array(nodes.length), low = new Uint32Array(nodes.length);"

## Issues and changelog
- Recursive Tarjan traversals allocate per-node JS call frames and overflow deep dependency chains; integer-indexed CSR arrays (`rowPtr`, `colIdx`, `frames`) eliminate recursion and heap churn in ~60 lines.

## Lessons
- Detect strongly connected module cycles iteratively over `Uint32Array` CSR adjacency arrays in `kit-graph.mjs` and fail `kit-ctl.mjs check` on new cycles: touches `plugin/lib/kit-graph.mjs:260` and `plugin/lib/kit-ctl.mjs:238`; gap closed in ADR 0076; low cost.
- Batch historical blob reads through one `git --no-replace-objects cat-file --batch` subprocess instead of `O(N)` `git show` spawns: touches `plugin/lib/domain-context.mjs:41`; gap closed in ADR 0076; low cost.
- Refuse standalone HTML canvas generation when input Markdown contains secret-shaped credentials: touches `plugin/lib/studio.mjs:40`; gap closed in ADR 0076; low cost.

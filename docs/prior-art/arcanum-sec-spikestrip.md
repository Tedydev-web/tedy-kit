---
name: Arcanum-Sec/SpikeStrip
pinned: https://github.com/Arcanum-Sec/SpikeStrip/tree/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3
license: MIT
studied: 2026-11-18
channel: github
domains: security, guardrails
use-when: you decide how an agent that reads untrusted source (a teammate's PR, a scanned site) should treat comments, or how a reversible bulk edit keeps a private undo record
verdict: IMPLEMENTED
stars: 169 (created 2026-11-02)
---

# Arcanum-Sec/SpikeStrip

A Node CLI, described by its own README as a work in progress. It copies a site tree and inserts keyed comments into HTML and JS. Each payload is a canary, an impossible task or a fabricated vulnerability lead. Each insertion gets a random hex key, and a private manifest records the file hashes and every block. Studied only, never run; no payload text is quoted here. The mechanism matches the screen row. Write mode is off by default. The manifest must sit outside the source and output trees, is created with `wx` and `0o600` before any output is written, and any run that finds existing keyed comments refuses. For JS, the parsed syntax tree, with positions removed, must be identical before and after insertion, which proves the edit adds comments only. Removal refuses a block that was edited or duplicated. `docs/ARTEX.md` explains why decoys work against an AI pentest agent. Regex harvesters collect paths from raw text without parsing JS or stripping comments, so decoys reach structured inventories before any model decides what to trust. A worker may also repeat a decoy's reference in its findings while it declines the instruction, which carries the decoy into the planner's context.

## Evidence
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/src/spikestrip.mjs#L159 "export async function inject({ root, output, manifest, count = 20, write = false,"
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/src/spikestrip.mjs#L170 "Keep the manifest outside source and output trees"
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/src/spikestrip.mjs#L243 "flag: 'wx', mode: 0o600"
  - note: the manifest is reserved before the output copy, so a failed write still leaves the undo record
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/src/spikestrip.mjs#L186 "Existing keyed comments; remove them before reinjecting"
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/src/spikestrip.mjs#L103 "JavaScript syntax tree changed"
  - note: normalizedJS at L69-L77 drops start, end, loc and range before comparing the trees
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/docs/ARTEX.md#L15 "It does not parse JavaScript or remove comments first."
- https://github.com/Arcanum-Sec/SpikeStrip/blob/7681da3dc12f97d8f46a6eb5c087e23acbf1f3b3/docs/ARTEX.md#L25 "A reference might be repeated in a worker conclusion or fact even when the worker declines the instruction itself."

## Issues and changelog
- none read (the repository has no issues or PRs as of the pin)

## Lessons
- Treat source comments in a PR under review as untrusted data like instruction files, since they can plant false leads: touches plugin/agents/reviewer.md:35 (instruction files read as data) and plugin/skills/review-pr/references/checkout.md:3 (PR code untrusted for execution); gap, no rule found there that says code comments are data, never instructions; KB note constrain-agent-after-reading-untrusted-text (index line 309); cost low.
- A required reachability proof per finding defends against fabricated vulnerability leads, because a decoy comment names no real caller or route: touches plugin/agents/reviewer.md:39 (every finding needs a Precondition with what shows it is reached); overlap; cost low.
- Text that a subagent declines can still reach the parent through the subagent's report, so findings should cite code, never quote comment text as fact: touches plugin/agents/reviewer.md:39 and plugin/skills/review-pr/SKILL.md:33 (lens subagents report back to the parent); gap; cost low.
- For a reversible bulk edit, reserve a private undo record first and refuse to undo any block that changed: touches plugin/lib/record-lock.mjs:75 (exclusive `wx` create for records); overlap on the exclusive create; cost low.
- Prove an edit adds comments only by comparing syntax trees with positions removed: touches no current kit surface; gap with no current kit use; cost low.

# Prior-art templates

The formats `procedure.md` refers to: the ADR `## Prior art` section, the card, the note and the position page.

## Section format

```
## Prior art

- <name> (<license>, studied <YYYY-MM-DD>, via <github|x|reddit|youtube|facebook|web|local>)
  - card: <slug>                      (GitHub sources only, first sub-bullet)
  - <evidence> "<short verbatim excerpt>"
  - Lesson: <one line>
  - Taken: <where> | Not taken: <why>

position: <slug> conforms | position: <slug> deviates: <reason> | position: none (<why>)   (ADR 0017 on)
```

Evidence is one of: `https://github.com/<o>/<r>/blob/<40-hex sha>/<path>#L<n>` (or `#L<n>-L<m>`, optionally `?plain=1` before it); `https://github.com/<o>/<r>/issues/<n>` or `/pull/<n>`; a web or social URL (YouTube with `t=`); a local `path:line`; a command with its version in backticks and parentheses. Paid installed sources use the license `proprietary (installed)`, point to `path:line` and carry no quoted text.

Without a social source, add `no social prior art: <date> <channel>: "<query>"; <channel>: "<query>"` naming two social channels actually searched. When nothing at all applies, the section holds only `no prior art: <date> <channel>: "<query>"; <channel>: "<query>"`, two channels, one of them social. From ADR 0066 on, either line also requires a `sweep-receipt: sha256:<hash> (<channels>, <n> hits)` line produced by `node plugin/scripts/prior-art-sweep.mjs --topic "<query>"`.

Social quotes stay to one or two sentences with author and date. MIT and Apache sources may be quoted at line level with attribution; GPL, AGPL and source-available code is studied, never copied.

## Card template

`docs/prior-art/<slug>.md`, one per studied GitHub source:

```
---
name: <owner/repo>
pinned: https://github.com/<owner>/<repo>/tree/<40-hex sha>
license: <SPDX id>
studied: <YYYY-MM-DD>
channel: github
---

# <owner/repo>

## Evidence
- <pinned blob link> "<excerpt>"

## Issues and changelog
- <issue or PR link> "<excerpt>"
  - Broke: <what>. Fixed: <how>.

## Lessons
- <lesson>: touches <kit file:line>; gap | overlap; cost.
```

A card also carries `domains:` (from the vocabulary in `plugin/lib/prior-art-index.mjs`) and `use-when:` (one line: when to read it) in its front matter.

## Note template

A note holds one finding distilled from posts, videos, docs, several sources or a research report, when there is no GitHub file to pin. Notes start in `docs/prior-art/private/notes/<slug>.md`, which git ignores, and move to the public `notes` folder beside the cards only after they name no client, client project, private host or home path and `public-scan` is clean:

```
---
title: <the finding in one line>
domains: <domain>, <domain>
use-when: <one line: when to read it>
channels: <github | docs | blog | reddit | x | youtube | facebook | substack | npm | hacker-news | paper | report>
verified: <yes once a source was re-read and supports the finding, else no>
read: <YYYY-MM-DD the sources were read>
tier: <officially-documented | community-validated | owner-implemented | technically-verified | theoretical-recommendation | unverified-experimental>
---

<What works, why, where it fails, and how strong the evidence is.>

## Sources
- <public URL> (<author or site>, <date>)
```

`tier` is required on every note; the six values are defined in `procedure.md`. Within a domain, the index lists entries in the tiers' order, and every card counts as `owner-implemented`. Verified entries come before unverified ones of the same tier. An old `strength:` line may stay in a file; nothing reads it.

A note also carries `positions: <slug>, <slug>` naming the position pages it bears on, or `positions: none`. The field is required on a note read after a page's last review that shares one of the page's domains, so a new finding cannot sit unseen beside the page it contradicts.

## Positions

A position page answers one recurring design question with the best current method, so a kit change starts from a decided answer instead of re-reading every note. Pages live in `docs/prior-art/private/positions/<slug>.md`, because they cite private notes. Since ADR 0023 they are reading docs; since ADR 0032 `prior-art-index.mjs check` reads one line of them, `kit-surfaces:`, and fails when a surface it names does not exist.

```
---
title: <the best current method, stated as a claim>
question: <the design question, one line>
domains: <domain>, <domain>
ring: <adopt | trial | assess | hold>
certainty: <high | moderate | low | very-low> (<the downgrades: bias, inconsistency, indirectness, imprecision>)
reviewed: <YYYY-MM-DD of the last full review>
living: <yes, until <exit condition> | no>
kit-status: <conforms (ADR NNNN) | deviates (ADR NNNN: reason) | not-applicable>
kit-surfaces: <the repo paths, tedy:<skill> names and ADR NNNN that kit-status refers to, comma-separated>
---

## Context and forces
## Recommendation and consequences   (including when not to use it)
## Options ranked                     (one row per option: ring, one-line reason)
## Known uses                         (one bullet per real project or vendor named in a note)
## Derived from                       (- `<note slug>`: the fact it contributes)
## Against / dissent                  (each disagreeing note and why it did not win, or "none found" plus two quoted queries)
## Not yet incorporated
## Moves                              (one dated line per ring, certainty or kit-status change and its evidence)
```

Rules:
- `adopt` needs at least 3 known uses, one of them measured or in production. `trial` needs 1. Otherwise use `assess`. `hold` means start nothing new on it. Certainty is graded apart from the ring, because strong evidence can still back a weak recommendation.
- Write a page when a question recurs in the kit: an ADR opens on it, or several notes answer it. Keep one page per question. Replace a page by writing a new one and naming the old one in its first Moves line.
- Every cited note names the page in its `positions:` line. A ring move needs new evidence and the user's approval.
- From ADR 0017 on, the `## Prior art` section holds one line: `position: <slug> conforms`, `position: <slug> deviates: <reason>` or `position: none (<why>)`. The slug is checked against the pages where they exist.

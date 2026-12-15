# Studying prior art for a kit change

Every ADR from 0009 on has a `## Prior art` section, and every `feat`/`fix` commit carries an `ADR:` or `Prior-art:` trailer. `plugin/tests/adr-prior-art.test.mjs` and `plugin/tests/commit-prior-art.test.mjs` check the shape; `plugin/scripts/prior-art-verify.mjs <file>` checks pinned lines and issue states against GitHub; depth is checked by review and by the user's spot-check. The section, card, note and position formats are in `templates.md`.

The sweep toolchain (topic configs, screening, the v4 sweep records and their gates) was archived on 2026-11-13 and lives at tag `archive/governance-v0.3.4`. ADR 0032 replaced it with the agenda below.

## Start from the agenda

`docs/prior-art/private/agenda.md` holds every standing question the user has asked about the kit, one table row each, at most 40 rows. The columns are `id`, `question` (the user's words), `asked`, `surface`, `status` (`open`, `answered`, `rejected`, `parked`, `unmeasured`), `tier` (`-` while open), `answer` (required for answered and rejected rows), `next` (a `yymmdd` date or `release`, `model`, `failure`) and `keywords` (2 to 6 terms). The compat-check stub for a Claude Code version move names the `release` rows, and its stub for a model alias change names the `model` rows.

- Research starts from a row. Before searching, read the agenda: an answered row with no new information is answered from its links; otherwise open or reopen the row and work from it.
- A new question merges with or displaces a row; the cap holds.
- A row that is not `answered` or `rejected` is due when its `next` date has passed. SessionStart prints `Agenda: N open, M due` in every session outside a client project.
- `node plugin/scripts/prior-art-index.mjs check` fails on a malformed row, a 41st row, a note without `tier:` or a position whose `kit-surfaces:` names something missing. From a worktree, pass `--private <main checkout>/docs/prior-art/private`, because the private folder is gitignored and exists only there.

## Evidence tiers

Every note carries one `tier:`, and the user's six levels are never merged:

1. `officially-documented`: the official documentation says so.
2. `community-validated`: used by the community, with real feedback.
3. `owner-implemented`: the owner built it in their own project; every card counts as this.
4. `technically-verified`: we tested or ran it ourselves.
5. `theoretical-recommendation`: proposed from technical analysis, not yet tested.
6. `unverified-experimental`: promising, with too little evidence.

The tier comes from the evidence, not from the outlet's fame.

## Steps

The method follows the multivocal literature review guidelines for software engineering (Garousi, Felderer and Mäntylä, https://arxiv.org/abs/1707.02553); grey literature is screened with the AACODS checklist (Tyndall, Flinders University, http://dspace.flinders.edu.au/dspace/).

1. **Question first.** Name the agenda row, or write the new row, before searching.
2. **Search each channel with saved queries**, recording every query with its date:
   - GitHub: `gh search repos` and `gh search code`, awesome lists, and the repositories of the people the field cites;
   - official docs and vendor engineering blogs;
   - papers: arXiv and Google Scholar;
   - X, Reddit, YouTube, Hacker News, Digg and Techmeme through `~/.local/bin/last30days --plan <file>` (default depth, never bare and never `--quick`, because bare runs query Hacker News, Reddit and web grounding only while `--quick` strips GitHub, arXiv, Digg and Techmeme) or agent-reach, plus dev.to;
   - npm.
3. **Rank and screen.** Outlet tier 1 is official docs, papers, books and white papers; tier 2 talks, videos, Q&A answers and wiki articles; tier 3 blog posts, threads and tweets. Code at a pinned SHA stands as its own evidence. Ask of each source who wrote it (authority), what backs its claims (accuracy), what it leaves out (coverage), what it sells (objectivity) and how old it is (date). Keep it when authority and accuracy hold, or when several tier-3 sources agree; record why each dropped source was dropped.
4. **Dissect within the budget.** Shallow clone at a tag or commit into `/tmp`; read at most 8 files (3 per skill in a multi-skill repo); at most 10 closed issues or merged PRs, sorted by reactions or comments; the changelog. Delete the clone after. Study rejected projects too, and record the rejection with its reason. A source tied to an open agenda row has no file cap: list its mechanisms one by one, look each up in the kit (same, partial, opposite, absent) and say what was left unread.
5. **Write lessons.** For each pattern worth learning: the pinned link with a short verbatim excerpt, what broke for its users and how it was fixed, the kit file it would touch (`plugin/skills/dev/SKILL.md:<n>`), gap or overlap, cost to adopt.
6. **Compare and propose.** Name the kit file and line each lesson changes; propose the strongest form (gate or test, then skill line, then rule). A change that claims to alter agent behaviour carries an eval that is red before and green after (ADR 0009, ADR 0032).
7. **Stop on purpose** with one rule, recorded: the top N hits per query, two rounds in a row with no new finding, or the whole source pool read.
8. **Record.** A GitHub source becomes a card in this folder, anything else a note in `private/notes/`, each with its tier; the ADR's `## Prior art` section cites them; the agenda row gets its status, tier, answer and next trigger.

Every evidence line holds only the link and its quoted excerpt; notes go on the next sub-bullet. `prior-art-verify.mjs` reports any other line holding a GitHub blob, issue or PR link as `unparsed`. Find the ADRs that cite a card with `git grep -n 'card: <slug>'`.

## Weekly run

A schedule starts one research run a week with nobody watching (ADR 0049). It works one agenda row, writes notes, that row, a one-page summary and a receipt of its sources, and changes nothing else. Every fourth run is a breadth run. Its steps are in `docs/prior-art/weekly-run.md`.

## Trial lane

At most two outside ideas a month may enter the kit on trial without a measured local need (ADR 0049). The idea must be in real use elsewhere (`community-validated` or stronger). Each trial is its own approved plan and its own ADR, whose status reads `trial until <date>` and which fixes the removal criterion before the change. A pending stub carries the date; on it the trial is kept with its evidence or removed. The weekly run names candidates and starts none.

## Monthly breadth run

Every fourth weekly run is a breadth run, and the user can start one at any time. First send one canary query per lane (arXiv, X, HN, dev.to, Reddit, GitHub repository search, `~/.local/bin/last30days --diagnose`, agent-reach) and report any dead lane: `~/.local/bin/last30days` points `PASSWORD_STORE_DIR` at an empty folder outside `/tmp` so reboots keep the clone and never touch the password store. Started by the user, its output is new or reopened agenda rows, not bulk notes. Started by the schedule, it lists row candidates in its summary and changes no row.

## Re-sweep cadence

Compare repeated observations with `prior-art-verify.mjs --compare before.json after.json` as described in `docs/specs/research-governance.md`.

`prior-art-index.mjs` prints `re-sweep due` for every note read more than 180 days ago; re-read those sources or mark the note as superseded, and re-read the sources of any note a new finding contradicts. `node plugin/scripts/prior-art-index.mjs write` regenerates `docs/prior-art/index.md` from the public cards and the private index from everything on this machine; `npm test` fails when the public index is stale or an entry misses a field.

## Commit trailers

- `ADR: NNNN` naming an existing ADR; or
- `Prior-art: <card slug or https URL>`; or
- `Prior-art: none (<channel>: "<query>"; <channel>: "<query>")`, two channels searched; or
- for `fix` only, `Prior-art: n/a (<reason>)` when outside work cannot apply.

Run `npm test` before every push: a pushed commit without its trailer can only be fixed by a force-push.

# 0031: Settled decisions and dismissals join the calibration ledger on one answer, every role reads it, and a changed source reopens them

Status: accepted 2026-11-17 (user decision); amends decision 4 of [ADR 0027](0027-dev-runs-the-app-review-converges-and-gates-may-observe.md) ("Calibration fires on the diff": items gain a kind, PRD and Figma trigger terms, a pin and a revisit date, and the 90-day age rule now applies to lessons only) and the "two real occurrences" rule of `plugin/skills/review-pr/references/stack-checks.md`, which now holds for lessons only.

## Context

- A decision the user settled in one role came back as a new question in another. The kill-test of 2026-11-17 over 30 days of transcripts and drafts counted 5 recurrences (2 certain, 3 likely) against a build threshold of 3, plus 5 questions where a role cited an earlier PM decision and still asked, and 3 on the kit itself.
- `review-calibration.md` was the only per-project ledger. Its items fired on a diff only, so pm and reconcile, which compare the PRD with Figma and have no diff, never read it, and dev's rebut never wrote to it.
- A new item needed two real occurrences and the user's yes. That fits a lesson the agent derives; a decision or a dismissal is the user's own answer, and asking for it twice is the failure being fixed.
- A decision taken against one version of a PRD section or a Figma frame may no longer hold once that source changes.

## Decision

1. **One ledger, three kinds.** `<profile>/projects/<map>/review-calibration.md` stays the one ledger per project. An item takes `- Kind: decision`, `dismissal` or `lesson`; an item without the line is a lesson, so every older file parses and matches unchanged. A decision or a dismissal carries `- Decision:` with the user's answer, quoted, and needs a Trigger.
2. **One answer records a decision or a dismissal.** The role records it right after the user settles it: a source conflict resolved, a review comment cut, a rebut claim rejected, a reconcile gap dismissed. A lesson the agent derives still needs two real occurrences, a trigger and the user's yes, and the writer refuses the lesson kind.
3. **PRD and Figma trigger terms, each pinned.** A trigger term may be `` `prd:<use case id> [locator]` `` or `` `figma:<node id>` ``. Each such term needs a `- Pin:` entry, `` `<term>` <12 hex> ``: for a PRD term, the first 12 hex characters of the sha256 of the section text (whitespace collapsed) as `prd-section.mjs find` reads it; for a Figma term, the first 12 hex characters of the node's content hash as `figma-read.mjs snapshot` takes it (name and canvas position left out), read for the one node so a frame deeper than the snapshot's depth is covered too. A source term without a pin, a pin for no term, a bad kind and a bad `- Revisit:` date fail loudly and name the item. A PRD section `find` cuts at 400 words is not pinned; the role narrows the locator, because a hash of cut text would miss edits past the cut.
4. **Every role reads before it asks.** `review-calibration.mjs match --source "<term>[; <term>]"` prints the current pin of each term and every item whose source term equals it or is nested in it. A `live:` item is applied and cited with its date, never asked again; a `reopen:` item, whose pin no longer matches, is shown with the old decision beside the new source text and the user picks; an `unverified:` item, whose source could not be read, is asked too. dev, rebut, pm, reconcile and review-pr run it before they raise a finding or ask. The diff path is unchanged, except that a fired item carrying a pin adds one line telling the role to run `match --source` before applying it. A fired dismissal means "do not raise it; cite it", because the user may still overturn one.
5. **One writer.** `review-calibration.mjs record --kind decision|dismissal --title … --trigger … --decision … --source … [--pin …] [--revisit <date>]` appends under `## Settled decisions` through a temporary file and a rename, because the profile syncs across machines. It takes the pins `match --source` printed, refuses a trigger an item already has, and collapses every value to one line so a pasted answer cannot start a new item. The reply names the item, so the user can undo it.
6. **Stale and reopen.** `stale` keeps listing lessons quiet for more than 90 days, adds decisions and dismissals past their `- Revisit:` date and every pinned item whose source no longer matches its pin, and reads the sources only when a pinned item exists. A decision is never listed for age alone, because `stamp` dates diff matches only. The user decides each one; nothing is deleted without their yes.

Rejected: a separate `decisions.json` store with its own script (a second ledger for one fact per project), AgentKit's session-end signal recorder and session-start nudge (the pull-pass shape that got zero runs as `/tedy:learn`), model-written skill candidates, a second overlay layer, and computing pins inside `record` (the plan names `--pin`, and the role has the hash from the `match --source` it ran before asking).

## Consequences

- The kill-test rests on likely rows: certain-only, the count is 2, below the threshold. The ledger is cheap to remove if the next count shows no drop.
- A renamed PRD section or a restyled frame reads as changed and reopens its decisions; this fails toward asking, never toward silence.
- `match --source` and `stale` read the PRD and Figma over the network when pinned items exist. An unreadable source is reported as unverified, never as live.
- Seeding a project's ledger with the kill-test's settled items waits for the user's yes on each item, after release.

## Prior art

- The kit's research on AgentKit v3 self-evolution (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-1425-agentkit-v3-self-evolution-for-tedy-kit.md:7 "AgentKit v3's self-evolution only improves skill text. It does not store a project decision, an accepted finding or a client lesson, and it does not read one back."
  - ~/Documents/workspace/plans/reports/research-261117-1425-agentkit-v3-self-evolution-for-tedy-kit.md:97 "A settled \"do not raise this\" is a record, never a deletion. It is keyed by a stable fingerprint and carries a reason, an author and date, an optional expiry, and a reopen path."
  - Lesson: the code-scanning suppression systems the report read (Snyk ignore, GitHub code scanning dismissal, SonarQube Accepted) agree on a keyed record with a reason, a date, an expiry and a reopen path; AgentKit keeps none.
  - Taken: the trigger as the key, the quoted answer as the reason, the source date, `- Revisit:` as the expiry and the pin as the reopen path. Not taken: AgentKit's recorder and nudge.
- The kit's settled-decision kill-test (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/killtest-261117-1500-settled-decision-recurrence.md:3 "RECURRENCES=5 (2026-10-18..2026-11-17), threshold 3, BUILD (marginal)."
  - ~/Documents/workspace/plans/reports/killtest-261117-1500-settled-decision-recurrence.md:11 "In bucket B the role cites the earlier PM decision in its own question and still asks the user."
  - Lesson: the re-asks cross roles (dev, pm, review-pr) and most concern PRD or Figma points, not code.
  - Taken: readers in every role and PRD and Figma terms in the first cut.
- MemoraX AI on X, post of 2026-08-07 (public post, studied 2026-11-17, via x)
  - https://x.com/MemoraX_AI/status/2085639869884150148 "Every new session often starts from zero. They forget: • why a decision was made"
  - Lesson: practitioners name the lost reason for a decision as the gap between agent sessions.
  - Taken: the user's answer is stored quoted with its date. Not taken: a separate memory service.

position: learning-loop deviates: a decision or dismissal the user states is recorded on one occurrence at the moment it is settled, while lessons keep two occurrences and the user's yes (user decision 2026-11-17)

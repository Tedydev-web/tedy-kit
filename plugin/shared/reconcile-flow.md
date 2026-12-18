# Reconcile flow

How to cross-check one scope across the PRD, Figma, the backend and contract, the frontend and the PM demo, and raise every mismatch. Read `<plugin>/shared/source-access.md` for how to read each source and `<plugin>/shared/decision-points.md` for questions. Reconcile only reads; it changes no code, map aside.

## Truth ladder

- In form (fields, endpoints, states, errors), the frontend follows the backend and contract.
- In behaviour and copy, the backend and contract follow the PRD and Figma.
- A project the map gives no PRD or Figma (absent or `false`) falls back, for behaviour and copy, to the written spec in `prd.files` (ADRs and architecture docs, where an accepted decision beats a proposed one), then the work item's checklist and acceptance criteria or the user's words, then the code as it stands. Name the rung each conclusion rests on.
- The map's `truth_overrides` adjust this per project; cite the override a conclusion relies on.
- PRD against Figma is never settled by guessing which is newer. Put both sides in the table, quoted, with any override that applies, and raise it; the user picks.

## Evidence labels

Evidence and conclusion words are label keys; write them in the chat language as `node <plugin>/scripts/labels.mjs` prints them.

| Label | Meaning | Reviewer agent label |
|---|---|---|
| `evidence.seen` | Read this run; the cell cites a re-checkable `path:line@branch`, a PRD locator from `prd-section.mjs find`, or a Figma node and label | CONFIRMED |
| `evidence.derived` | Follows from lines read this run through a chain the cell states | PLAUSIBLE |
| `evidence.guess` | Not checked | none; goes only to the raise list, never into a conclusion |

A statement taken from prose (README, AGENTS.md, a PR description, a memory note) is a `[docs-claim]` until code confirms it. When code contradicts it, code wins on behaviour and the contradiction is a row of its own.

## Steps

1. **Map.** `node <plugin>/scripts/project-map.mjs resolve` and read the map; on exit 1 follow "No map when a role starts" in `<plugin>/shared/setup-flow.md`, then continue. A field the scope needs and the map lacks (a tab for the epic on a map with `prd.tabs`, a Figma node; a `prd.doc` without tabs needs none) goes through "Filling a gap mid-task" in `setup-flow.md`. Do not ask again for a link or id the map holds. Ask only when reading it fails or the user wants it changed, through "Filling a gap mid-task" in `setup-flow.md` or `/tedy:setup update`.
2. **Items.** Turn the scope (an epic, a use case, a rule in words, or a PR) into items: one behaviour each, with its PRD locator. Find the locators with `prd-section.mjs index` and `find`; with `prd.files`, the `path:line` of the rule. Without a PRD, items come from the work item's checklist and acceptance criteria, else from the user's words, each with that source. Write the item list into the report before reading code.
3. **Read, per item and per source.**
   - PRD: the `find` output for the locator, quoted as printed; with `prd.files`, the line quoted with its `path:line`.
   - Figma: the epic's node from the map. First, once for the node in a run, `node <plugin>/scripts/figma-read.mjs changes <node>` (`source-access.md`): a frame it prints as changed, touched, gone, differing or added is read again before it is cited, and one that an item, a work item or a settled point rests on becomes a table row of its own, naming the drafts it is stale for and what changed. Then the frame and the exact copy on it.
   - Backend and contract: when this run's draft or ledger was pinned, read by the pinned sha and do not fetch (`source-access.md`); otherwise `git -C <repo> fetch -q origin` once and read by the sha `git -C <repo> rev-parse origin/<branch>` prints then; either way `git grep` and `git show <sha>:<path>`, the writer that saves the field, not only its schema.
   - Frontend: the integration branch, or the current checkout when the user names one; say which.
   - Demo: when the map lists one.
   - Running app: when code reading cannot settle an item (a value computed at run time, a flow across screens) and the frontend repository has a verify recipe, have the `tedy:test-runner` agent run it on `origin/<integration branch>` in a worktree as `<plugin>/shared/app-run.md` says (Who runs it), and cite what was seen as `evidence.seen`, with the path of the evidence report the run ends in (same file, Evidence report), or `none: <reason>`. Never a PR head here; that is review-pr's `run.app`.
   - A source that does not exist or cannot be read is written down as skipped, with the reason. A source the project does not have (missing from the map or set to `false`) fills its column with `match.nosource` and never stops the run.
4. **Compare** along the truth ladder, item by item. For every persisted or contract-exposed `Entity.field`, compare constraints explicitly across all present layers (`nullable` / optionality, `min`/`max` length or range, `enum` variants, and delete/update `cascade` behaviour), because matching field names still hide boundary drift. Also apply three precision checks:
   - **Converse-Check:** For every rule stated as "when X, allow or do Y", verify the converse ("when NOT X, does the system reject Y or enforce fallback Z?") so missing negative branches, authorization bypasses, and unhandled disabled states surface before coding.
   - **Unit Tests for English (Executable Acceptance Criteria):** Flag vague qualifiers ("fast", "clean", "properly", "handle errors", "intuitive") as ambiguous unless bounded by observable inputs, states, thresholds, or exact copy; raise them for `/tedy:pm` rather than inventing silent assumptions.
   - **Five-Way Candidate Triage & Silent-Corruption Priority:** Classify each defect candidate as `real-bug`, `spec-gap`, `caller-bug`, `unreachable`, or `inconclusive`; rank silent data or money corruption above visible crashes at equal reachability, and refuse precondition-laundering (narrowing an assumed caller contract to hide a reachable defect).
5. **Table.** One row per item and side that disagrees, in this shape:

   | Item | PRD (locator: quote) | Figma (frame link: label or copy) | Backend / contract (`path:line@branch`) | Frontend (`path:line`) | Work item (`#id status`, or `wp.none`) | Conclusion | Label | Owner of the fix |
   |---|---|---|---|---|---|---|---|---|

   Conclusion is `match.ok`, `match.diff`, or `match.nosource`. Keep **`Not applicable` (`match.nosource`) strictly distinct from `Not verified` (skipped)**: use `match.nosource` only when the project genuinely has no such source (absent or `false` in the map), and use `skipped / not verified (<reason>)` with `evidence.guess` whenever a source exists but could not be read — never roll an unreadable source into `match.ok` or `match.nosource`. Each `match.diff` row also names its drift kind in parentheses — `missing` (absent in code or work item), `partial` (implemented incompletely), `contradicts` (opposes the higher-truth rung), or `unrequested` (built with no spec, task or bug backing) — so `/tedy:pm` and `/tedy:dev` act without re-diagnosing. Owner is the PM, the designer, the backend team, the blockchain team or the frontend. When the map has a tracker, the work item column names the work item that carries the item, found with the read command of the tracker reference (`<plugin>/trackers/<tracker.type>/reference.md`) for the ids the task or PR names, otherwise by subject or use-case id among the project's work items; a work item whose text disagrees with the PRD or Figma is itself a `match.diff` row with the PM as owner.
6. **Raise list.** First, for each `match.diff` row, run `review-calibration.mjs match --source` on its PRD locator and Figma node as `<plugin>/shared/standing-decisions.md` says: a `live:` decision or dismissal is the row's documented reason, cited with its date; a `reopen:`, `unverified:` or `unsettled:` row is raised with the old decision quoted beside the new source text or its unsettled trust state. When the user rules on a raised row or dismisses it, `review-calibration.mjs record` it right after, as that file says. Then every `match.diff` without a documented reason and every `evidence.guess` row, each with both sides quoted and the owner named; a row owned by the PM names the work item to fix or says a new one is needed. Name the side the truth ladder favours when it does; when it does not (PRD against Figma), say so. When three or more stakeholder ambiguities remain open across the scope, group them for `/tedy:pm`'s structured `to-questionnaire` (`<plugin>/skills/pm/references/discovery-and-issue-hygiene.md`) instead of asking scattered follow-ups.
7. **Independent lens.** When the scope has more than 8 items, spawn the `tedy:reviewer` agent in the foreground with lens `spec` on the frontend repository, its prompt and reply per `<plugin>/shared/reviewer-reply.md`, and add its findings to the table and the raise list before writing the report. One rule or one use case needs no lens.
8. **Report.** `<paths[0]>/plans/reports/reconcile-<yymmdd-hhmm>-<slug>.md`: scope, item list, coverage (how many of the requirements in the scoped PRD sections, counting steps, BRs, AFs, EFs and UI rules, or, without a PRD, of the items from step 2, have a row or a stated reason to skip), sources read and skipped, the table, the raise list. Quote the coverage, the table and the raise list in the reply.

## Done

Every item has a conclusion from every source that exists, every `evidence.seen` cell can be re-checked from its citation, and every unexplained `match.diff` is in the raise list with an owner.

Drafting Doc or Figma comments and tracker tasks from the raise list belongs to `/tedy:pm`; building the frontend side of a fix belongs to `/tedy:dev`.

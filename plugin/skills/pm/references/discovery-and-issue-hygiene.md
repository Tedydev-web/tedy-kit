# Discovery Questionnaires & Duplicate-Proof Issue Hygiene

Load on demand in `/tedy:pm` when turning a gaps ledger into stakeholder questions or creating new tracker items / GitHub issues (`0` idle tokens otherwise).

## 1. Structured Clarification Questionnaire (`to-questionnaire`)

When a gaps ledger holds 3+ unresolved business or UX ambiguities for a PM or designer, bundle them into one scannable decision sheet instead of scattered chat messages:

| # | Scope (`UC` / `BR` / Figma frame) | Decision needed (business words only) | Options (`A` default vs `B` alternative) | Impact if unresolved |
|---|---|---|---|---|

Rules:
- Keep every question strictly at user-visible altitude (copy, rules, states, edge cases); place technical context only in the user's private note.
- Apply **Unit Tests for English** (`<plugin>/shared/reconcile-flow.md`): every option names a measurable threshold, visible state, or exact rule rather than vague phrasing ("handle nicely").
- Apply **Converse-Check**: if a rule specifies what happens on valid input, ask explicitly what the user sees on invalid, expired, empty, or unauthorized states.
- Route each confirmed answer into a Group B PRD card (`comment-channels.md`) so the written PRD captures the settled rule.

## 2. Two-Phase Duplicate-Proof Issue & Work-Item Creation

Never draft a brand-new tracker item or GitHub issue without running Phase 1 first:

1. **Phase 1 — Duplicate search before drafting:** Search existing open AND recently closed items in the project's tracker (or `gh issue list --state all --search "<normalized keywords>"`) using both the feature/error keywords and the PRD `UC_...` / `BR` code. Classify every candidate gap into:
   - *Covered by open item `#id`:* do not create a duplicate; draft a targeted comment or field update only if the existing item drifted from PRD/Figma.
   - *Recently closed / rejected item `#id`:* quote why it closed and confirm with the user before reopening or filing a successor.
   - *Net-new gap:* proceed to Phase 2.
2. **Phase 2 — Scoped draft & preview:** Draft only the net-new items following the map's `tracker.rules` (estimate, dates, assignee, business-only description, verifiable acceptance criteria), preview with the tracker's dry-run validator, quote verbatim, and wait for `[AP-<8hex>]` human approval before creating anything.

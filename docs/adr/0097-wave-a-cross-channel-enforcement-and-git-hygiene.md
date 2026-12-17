# ADR 0097: Wave A Cross-Channel Rule Enforcement, Reply Target Guards, and Git Hygiene Gates

Status: accepted 2026-12-17 (user approved 5-line Wave A plan after systemic Two-Strike audit of `v0.76.2`). Amends [ADR 0002](0002-publishing-and-push-approval.md); extends [ADR 0005](0005-comments-for-non-developers.md) and [ADR 0096](0096-figma-element-targeted-pinning-wireframe-preview-and-bare-id-lint.md). Extended by [ADR 0098](0098-wave-b-figma-quote-verify-stale-checkout-reviewer-hints-and-style-registry.md) (locks Two-Strike rules in `STYLE_ENFORCEMENT_REGISTRY`, adds Figma quoted-copy verification in `github-write.mjs`, and surfaces local stale-checkout notices on `SessionStart`).

## Context

A systemic audit of `tedy-kit v0.76.2` (`b102d957`) and PR #65 (`72a3cccf`) showed that repeating user-corrected rules as skill prose fails once the three highest-traffic skills hit their `SKILL.md` budget ceilings (`dev` 10 chars left, `review-pr` 14 chars left, `pm` 44 chars left), and that several long-standing dated user rules were still prose-only or `WARN`-only across non-Figma channels:

1. Bare Figma node IDs (banned 2026-10-07) were blocked only for Figma comments in PR #65, leaving Google Doc comments, GitHub PR reviews/replies, OpenProject tracker tasks (`WARN`-only), and OpenProject activity comments unblocked.
2. Vietnamese voice rules banning `"e"` as a reader address for PMs/designers (2026-11-16), draft slug leaks (`task-fe-...`, 2026-10-14), closing `"Raised with the backend team."` checklist lines (2026-10-15), and implementation-detail leaks on tasks (`WARN`-only, 2026-09-22) were not enforced as blocks.
3. `github-write.mjs reply` only rejected exact-text duplicates, allowing back-to-back stacked replies on the same thread (banned 2026-10-07), and `gdoc-comments.mjs reply` did not refuse missing or already-resolved Doc threads.
4. `git-gate.mjs` parsed `git commit` without rejecting `Co-Authored-By:` or AI attribution trailers, and omitted the pre-push tracked dirty-tree guard specified in [ADR 0002](0002-publishing-and-push-approval.md) (relying on post-push `push-report.mjs` alerts, which fired 24 times in 14 days).

## Decision

1. **Cross-channel bare Figma node ID & Vietnamese reader-address blocks (`plugin/lib/draft-prose-lint.mjs`, `plugin/trackers/openproject/cli.mjs`, `plugin/trackers/github/cli.mjs`).**
   - Extract shared `findBareFigmaNodeIds(text, { stripCode })` and apply it across `figma`, `doc`, `pr-comment`/`pr-reply` (`stripCode: true`), `plugin/lib/task-lint.mjs`, `plugin/trackers/openproject/cli.mjs` (`comment` and `comment-edit`, `stripCode: true`), and `plugin/trackers/github/cli.mjs` (`comment`, `stripCode: true`), adding `figma <id>` to `NAMED_FIGMA_NODE_ID` while excluding colon/dot chains and 1–2 digit hyphen ranges (`Node 18-20`, `frame 1-5`).
   - Reject Vietnamese reader-addressing `"e"` patterns (`nha e`, `đúng ko e?`, `đúng ko e ạ`, `chưa e nhé?`, `ơi e`) in `lintChatComment` (`lang === "vi"`) using Unicode-safe boundaries while preserving writer self-references (`giúp e`, `cho e`, `e thấy`, `ko e sợ ...`).
2. **High-precision `plugin/lib/task-lint.mjs` escalations.**
   - Upgrade `design-ref-bare` and `desc-impl-leak` (on `task`, `user story`, `epic`; `bug` stays exempt) from `WARN` to `BLOCK`, requiring alphabetic file extensions in `PATHY` and stripping quoted copy while keeping backticked leaks visible.
   - Add `BLOCK` rules `draft-slug-leak` and `checklist-backend-closing`.
3. **Target-safety guards on replies (`plugin/lib/github-write.mjs`, `plugin/lib/gdoc-comments.mjs`).**
   - `github-write.mjs reply` refuses stacking a consecutive comment/reply by the same authenticated user on a thread (including replying to one's own unanswered root comment, sorted chronologically across the root and all replies via `stackedOwnReply`), pointing to `github-write.mjs edit <id>` while allowing replies after another author responds.
   - `gdoc-comments.mjs reply` refuses resolved threads immediately before `recheckDocTarget` and refuses missing threads via `replyTarget()` before any write.
4. **Git commit attribution and pre-push tracked dirty-tree guards (`plugin/gates/git-gate.mjs`).**
   - `commitAttributionRefusal()` denies `git commit` when inline `-m`/`--message`, `--trailer`, `-F`/`--file` (bounded regular-file read via `openRegularFileReadOnly`), `<<<` here-string, `< file` / piped stdin, or commit-scoped POSIX heredoc text contains `Co-Authored-By:` or an AI attribution trailer line.
   - `dirtyTreePush()` denies `git push` (excluding `--dry-run` and pushes whose canonical repository root received a non-dry-run, non-comment `git commit` earlier in the same command) when tracked files have uncommitted edits (`git status --porcelain --untracked-files=no`), leaving untracked draft folders unaffected.
5. **Zero `SKILL.md` budget impact.** All rules are enforced deterministically in linters, CLIs, and gates with `+0` characters added to `SKILL.md`.

## Prior art

- Internal audit of `tedy-kit v0.76.2` linters and gates (internal codebase, studied 2026-12-17, via local)
  - plugin/lib/task-lint.mjs:138-160 "if (bare.length) warn(\"design-ref-bare\", ...)"
  - Lesson: Long-standing dated user rules (bare Figma node IDs, implementation leaks, draft slug leaks, backend closing lines, reader `"e"` address, stacked PR replies, resolved Doc threads, commit AI trailers, and pre-push tracked dirty trees) stayed prose-only or `WARN`-only across non-Figma channels while `dev`/`review-pr`/`pm` `SKILL.md` had only 10–44 chars of budget headroom.
  - Taken: Deterministic `BLOCK`/refusal checks across `plugin/lib/draft-prose-lint.mjs`, `plugin/lib/task-lint.mjs`, `plugin/trackers/openproject/cli.mjs`, `plugin/lib/github-write.mjs`, `plugin/lib/gdoc-comments.mjs`, and `plugin/gates/git-gate.mjs` with `+0` chars added to `SKILL.md`. Not taken: upgrading subjective heuristics (`ac-vague`, `line-oversize`, `subject-tag`) to `BLOCK` before measuring false-positive rates.
- Git Documentation — `git-status` porcelain format (official docs, studied 2026-12-17, via web)
  - https://git-scm.com/docs/git-status "Give the output in an easy-to-parse format for scripts."
  - Lesson: `git status --porcelain --untracked-files=no` isolates tracked working-tree and index changes deterministically without flagging untracked local draft directories (`plans/`).
  - Taken: `dirtyTreePush()` in `plugin/gates/git-gate.mjs` runs `git status --porcelain --untracked-files=no` before standalone `git push` (skipping `--dry-run` and pushes chained after `git commit`), restoring the pre-push guard specified in ADR 0002. Not taken: blocking untracked files, which would disrupt local drafts and notes.
no social prior art: 2026-12-17 x: "agent harness deterministic lint pre-push dirty tree co-authored-by"; reddit: "agent harness deterministic lint pre-push dirty tree co-authored-by"
sweep-receipt: sha256:36f30d4647e31b11edfe8ea10b6b4505ba44a4c3edc10933dd18d26420af9828 (github, x, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 60 hits)

position: enforcement-gates conforms

## Consequences

- Agents receive immediate, actionable refusals before publishing bare node IDs, leaking draft slugs/impl details, stacking PR replies, replying to resolved Docs threads, committing AI trailers, or pushing dirty tracked trees.
- Kill/tuning criterion: if any newly promoted block triggers a verified false positive in real sessions within 30 days, narrow the specific regex or carve out the verified exception with a regression test rather than reverting to prose-only guidance.

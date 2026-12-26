# Opening the PR

How dev step 8 writes the PR body, opens a PR when the work has no work item, and which language the PR's own prose takes.

- **No work item yet.** Stop before the PR and ask: run `/tedy:pm` for one now, or open the PR without one, its body's first line the tracker reference's no-item line with the user's reason. git-gate denies a PR with neither in a project with a tracker.
- **No tracker.** In a project whose map has no `tracker`, skip `pr-body`; the body file holds only the summary and notes below.
- **Language.** Prose you write into a PR body follows the map's `language.pr_body` (English when unset), such as the reason on the no-item line, applying `<plugin>/shared/writing-craft.md` (with `<profile>/style/commit-pr.md` outranking generic rules); the tracker's PR-body output stays as printed, because git-gate and the status sweep read its header.

## Body

The body is written for the reviewer, short enough to read before the diff:

1. The tracker reference's PR-body output, unedited: the reference line and `<!-- task read at <time> -->`, which GitHub does not show. The task itself stays in the tracker; the reviewer opens it from the reference.
2. Two to four sentences, after a blank line, on what the change does and why, in the reviewer's terms: what moved, what stays the same, and a decision the reviewer may question. No command output, counts or baselines. When architecture, data flow, or state transitions changed, add one optional compact **ASCII diff-sketch** (`<= 6` lines showing `Before -> After`) so the reviewer grasps the structural move before opening files.
3. A notes heading (`Needs attention`, or its `language.pr_body` form such as `Cần chú ý`) only when there is something a reviewer or the merger must act on, one line each:
   - **`Merge Danger`** (whenever the change touches schemas, migrations, auth, money, public contracts, or multi-file blast radius): `Merge Danger: Door: one-way | two-way · Blast radius: <scope> · Rollback: <revert step>`.
   - A flow not run in the app or on a device, a known gap or shortcoming, an env name an environment's store needs before the merge, or a decision taken without a source.

Nothing else goes in the body. The typecheck, lint and test commands with their counts, the app run (`<plugin>/shared/app-run.md`), flaky or deleted tests (`flaky-and-property-tests.md`) and every `none: <reason>` stay in the dev report of step 8. Open and update a PR, comment on it and read its checks with the commands these pages name (`gh`, `github-write.mjs`), also where the host offers tools of its own for it: the gate refuses their writes. When the host exposes `link_pull_request`, call it with the full PR URL immediately after opening, taking over, or pushing to a PR so the host sidebar stays synced.

## Optional On-Demand Commit Tidy (`5-Tier Ordering`, Local Unpushed Branch Only)

Only when the user explicitly asks to tidy commit history before opening the PR — and never on a pushed or shared branch, and never by splitting into stacked PRs (`1 task = 1 branch = 1 PR` stays fixed) — reorganize local commits into five review-friendly tiers:

1. **Tier 1 — Schema, Types & Contracts:** migrations, schemas, interfaces, public type exports.
2. **Tier 2 — Core Logic & Domain Engine:** pure business logic, analyzers, state machines.
3. **Tier 3 — Wiring, CLI & Integration:** route handlers, CLI subcommands, gate registration, adapters.
4. **Tier 4 — UI, Skills & Presentation Surface:** components, HTML renderers, skills, shared docs.
5. **Tier 5 — Tests & Living Docs:** unit/integration tests, living specs, ADRs.

**Mandatory tree-equivalence invariant:** before rewriting local commits, pin `ORIGINAL_TREE=$(git rev-parse HEAD^{tree})`; after re-committing along the 5 tiers, verify `[ "$(git rev-parse HEAD^{tree})" = "$ORIGINAL_TREE" ]` so tidying proves zero byte-level code drift, then re-run the test suite before pushing.

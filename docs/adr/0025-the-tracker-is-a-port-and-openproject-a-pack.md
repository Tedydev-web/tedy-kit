# 0025: The tracker is a port, OpenProject is one pack, and "no tracker" is an adapter

Status: accepted 2026-11-16 (user decision); amends the tracker parts of [ADR 0004](0004-pull-requests-follow-work-packages.md), [ADR 0012](0012-work-package-status-follows-pull-requests.md) and [ADR 0024](0024-the-map-fits-projects-without-a-prd-figma-or-a-work-package-per-pr.md). The kit freeze to 2026-11-26 is lifted for this work by the user's choice. Amended by [ADR 0123](0123-a-status-plan-ends-in-the-one-command-that-makes-the-move.md) (`statusPreview` leaves the runtime).

## Context
- The user wants the kit to work with OpenProject or with no tracker, wants OpenProject's process and rules kept apart so they are easy to maintain and upgrade, and wants a new tracker to be easy to add later.
- On 2026-11-16 about ten code files named OpenProject directly:
  - `OP#` regexes in `status-flow.mjs`, `github-write.mjs` and `git-gate.mjs`;
  - API calls in `op-status.mjs`, `merged-sweep.mjs` and `work-package-refs.mjs`;
  - the fixed `~/.config/op` path in `tracker-token-gate.mjs`;
  - approval rules keyed to `openproject.mjs` in `publish-approval-settings.mjs` and `publish-batch.mjs`;
  - `SUPPORTED_TRACKERS` in `project-map.mjs`.
- Skill prose and the user's rules 19-25 also named OpenProject.
- A map could not say `tracker: false`, so `doctor` reported the tracker as unset on a project that has none on purpose.
- `plugin/shared/tracker-contract.md` said a new adapter "implements every command", 11 of them.

## Decision
- **Three layers, each OpenProject fact in exactly one.**
  - The pack `plugin/trackers/<type>/` holds facts about the tracker product: the `OP#<id>` reference and its `OP#none: <reason>` form, bare `#N` auto-links, the form check and `lockVersion`, the token path, and the write verbs that need approval.
  - The map's `tracker.flow` and `tracker.rules` hold one project's process on that instance.
  - The profile's `rules.md` holds the user's policy, in words that name no tracker.
- **The port is what the core calls.** It has two parts:
  - The data module `adapter.mjs` has no I/O, so gates can import it statically: `type`, `label`, `cli`, `writeVerbs`, `applyVerbs`, `ref` (`example`, `noneExample`, `hasRef`, `hasNone`, `first`), `linkedIds` and `token`.
  - The runtime part is imported only by the status scripts and `github-write.mjs pr-body`: `connect`, `gatherFacts` (a neutral item `{ id, subject, lock, author, assigneeId }` plus the status facts), `statusPreview`, `statusItem` and `generatedFor`. Lock handling stays in the pack.
  - The policy stays in core: `plugin/lib/status-plan.mjs` (`planLines`, `sweepPlan` with its "assigned to someone else" rule, `batchItems`) and `plugin/lib/status-flow.mjs` (`planStatus`) serve every pack.
- **The registry is `plugin/lib/tracker.mjs`.**
  - It maps a type to its pack.
  - `trackerOf(map)` returns the `none` adapter for a missing `tracker` or `tracker: false`.
  - It refuses an unknown or missing type, naming the registered ones, so gates ask instead of guessing.
- **Required and optional commands.**
  - Required: reading a work item, and the PR body.
  - Optional, each checked where it is called: drafts, status, comments, relations and rollback.
- **The proof is a test-only fake tracker.** Its reference is `GH-<n>` and it has no lock. It runs through the registry, the gate and the status flow with no change to core files. A test also checks that no core file names OpenProject.
- **Kept as they are:**
  - CLI names (`openproject.mjs`, `op-status.mjs`, `merged-sweep.mjs`), because settings ask rules and batch files name them.
  - task-lint's content rules, because they are the user's style for any tracker.
- **Not now:**
  - A second real adapter, which waits for a mapped project that needs it. (Superseded 2026-11-17 by the GitHub amendment below.)
  - Writes through MCP.
- **Amended 2026-11-16 (user decision): a project's process lives in its map's `tracker.rules`.** The shared skills and the OpenProject reference no longer carry one project's branch names, task split, estimate factor or token status limits; `/tedy:dev` and `/tedy:pm` read `tracker.rules` and `truth_overrides` and fall back to generic defaults (`fix/<slug>`, `feat/<slug>`). A test fails when a shared skill, reference, agent or tracker reference names such a rule again.
- **Amended 2026-11-17 (user decision, plan `261117-1205-kit-devops-role` item 5b): GitHub Issues is the second real pack, so a project without OpenProject still gets a tracker in dev, pm, review-pr and the merged sweep.**
  - `plugin/trackers/github/` keeps work items as issues of the map's `tracker.repo` and calls only `gh`, which holds its own login, so the pack has no `token`.
  - The reference is `owner/name#<n>`, which `pr-body` always writes, or a bare `#<n>` in a PR of the tracker repo itself; the no-item line is `#none: <reason>`. PR bodies carry no closing keyword, because a default-branch merge would move the status without the user's approval.
  - Status is labels plus open and closed: every flow status other than `open` and `closed` is a label. `set` locks on the status the preview read, because GitHub has no version and `updated_at` also moves on a comment; `apply` locks on `updated_at`. Labels are added and removed one at a time, so a label someone else set survives.
  - The port gains three optional members, each checked where it is called: the runtime's `doctor(tracker)`, the adapter's `ownsGhWrite(args)` with `rawWriteReason`, and the map's `tracker` block passed to `gatherFacts`. Through the second, git-gate denies a raw `gh` issue write in a project whose pack owns it whatever `gates.ghWrites` says, and asks when the map cannot be read.
  - Not now: Projects v2 fields, merge drafts, the closest-item search, delete, `comment-edit` and `relation-delete` (`plugin/trackers/github/reference.md`, "What this pack cannot do").

## Prior art

- renovatebot/renovate (AGPL-3.0, studied 2026-11-16, via github)
  - card: renovatebot-renovate
  - https://github.com/renovatebot/renovate/blob/2fc142d54ed67c75f1ae6515400f48ecc5ee8d34/lib/modules/platform/types.ts#L257 "getVulnerabilityAlerts?(): Promise<VulnerabilityAlert[]>;"
  - Lesson: one interface per kind of host, with optional members for what not every host supports.
  - Taken: one tracker port with optional runtime functions, and a registry from type to pack.
- git-bug/git-bug (GPL-3.0, studied 2026-11-16, via github)
  - card: git-bug
  - https://github.com/git-bug/git-bug/blob/f48b4e439c39189b30c5772fda93b3bf9fa4198d/bridge/core/bridge.go#L419 "return nil, ErrExportNotSupported"
  - Lesson: a missing capability is an absent member plus one named refusal at the call site, not a separate manifest.
  - Taken: no capability manifest; the `none` adapter has no runtime, and the status scripts say so in one line.
- openai/symphony (Apache-2.0, studied 2026-11-16, via github)
  - card: openai-symphony
  - https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md#L1181 "The issue tracker boundary is deliberately small: a portable read kernel for scheduling plus"
  - https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/tracker/memory.ex#L3 "In-memory tracker adapter used for tests and local development."
  - Lesson: keep the shared boundary to what the core calls and let each adapter own its writes; an in-memory adapter proves the seam.
  - Taken: required and optional commands, and the fake tracker in tests.
- github/spec-kit (MIT, studied 2026-11-16, via github)
  - card: github-spec-kit
  - https://github.com/github/spec-kit/blob/2ee2b1e8005905db05f5717300a469b3068b908f/docs/presets/overview.md#L6 "Extensions add capabilities; presets change how existing"
  - Lesson: capability and process are separate layers.
  - Taken: the pack, the map's flow and the profile rules as three layers.
- @openproject on X (public post, studied 2026-11-16, via x)
  - https://x.com/openproject/status/2033488106544877978 "AI workflows with a secure MCP server"
  - Lesson: OpenProject ships its own MCP server, which the researcher found is a plan-gated add-on.
  - Not taken: tracker writes stay in the pack's script, because MCP writes would lose the kit's lint, lock, read-back and rollback.

Not cited as a source, because the lint takes only pinned GitHub blobs: Taskmaster's maintainer declined a 12,075-line Jira provider (pull request 202, comment of 2025-05-01) as expanding "the scope of the entire project a little too early", the reason this ADR builds no second real adapter yet.

position: none (no position page covers the tracker port; `tracker-status` covers status moves, which this ADR leaves unchanged)

## Consequences
- **Adding a tracker** means adding a pack folder (`adapter.mjs`, its runtime and its `reference.md`) and one registry line. The tests decide whether it fits: the contract test and the PR reference test run on every registered pack, and a test-only fake tracker (`GH-<n>`, no lock) runs through the gate, `planLines`, `sweepPlan` and `batchItems`.
- **A project without a tracker** writes `tracker: false`:
  - `doctor` stops reporting the tracker as unset;
  - PRs need no reference;
  - the status scripts exit with one line.
- **Weakest link.**
  - The port was shaped by one real tracker and one fake one. The first real second tracker may still reshape it, as happens to most interfaces built from one implementation.
  - Whether GitHub Issues or Linear can keep the kit's lock guarantee is not known.

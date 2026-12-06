# Living specification: Inline roles, verification subagents, and shared capabilities

This page states how user-facing skills, verification subagents and shared capability modules are structured and bounded. Historical rationale lives in [ADR 0023](../adr/0023-roles-run-inline-and-the-job-layer-is-removed.md), [ADR 0054](../adr/0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md), [ADR 0055](../adr/0055-dev-settles-a-plausible-reviewer-finding-by-one-check-and-shows-an-open-finding-by-its-consequence.md), [ADR 0057](../adr/0057-the-spec-lens-is-handed-the-work-item-text-and-a-lens-that-did-not-run-is-reported-as-not-run.md) and [ADR 0061](../adr/0061-each-capability-the-roles-share-has-one-owner-page.md).

## Inline role skills (`plugin/skills/`)

Every shipped skill runs inline in the user's main session so the user sees its work, answers `AskUserQuestion` / `ask_question` cards directly, and retains control over external writes:

- **Five role skills:** `plugin/skills/dev/SKILL.md` (`/tedy:dev`), `plugin/skills/review-pr/SKILL.md` (`/tedy:review-pr`), `plugin/skills/pm/SKILL.md` (`/tedy:pm`), `plugin/skills/tester/SKILL.md` (`/tedy:tester`), and `plugin/skills/devops/SKILL.md` (`/tedy:devops`).
- **Four utility and advisory skills:** `plugin/skills/advisor/SKILL.md` (`/tedy:advisor` — multi-channel deep research, cross-ecosystem dissection, greenfield platform/role architecture with domain/topology overlays, and kit/harness evolution), `plugin/skills/reconcile/SKILL.md` (`/tedy:reconcile`), `plugin/skills/setup/SKILL.md` (`/tedy:setup`), and `plugin/skills/pending/SKILL.md` (`/tedy:pending`).
- **Cross-role boundary:** Roles compose only through shared capability modules under `plugin/shared/`, never by invoking another role skill unasked; work belonging to another role is named and asked about.

## Structural and budget invariants (`plugin/lib/kit-checks.mjs`)

- Every `plugin/skills/*/SKILL.md` stays at or below **9,000 characters** (`plugin/tests/skill-size.test.mjs`), sets no `model:` key in frontmatter, keeps its single-line `description` under 1,024 characters without YAML comment/mapping traps (` #` or `: `), and opens with a `"You ..."` persona paragraph followed by `## Iron laws` and `## Not this skill`.
- Pairwise skill description word overlap stays below 50% (`similarDescriptionErrors`) so user prompts do not misfire between sibling skills, unescaped `` !`cmd` `` load-time shell placeholders are rejected (`skillShellInjectionErrors`), and `npm run <script>` references are checked against `package.json` (`packageScriptReferenceErrors`).

## Isolated verification subagents (`plugin/agents/`)

Subagents are used exclusively for fresh-context verification, never for user-facing orchestration or external publishing:

1. `plugin/agents/reviewer.md` (`tedy-reviewer` on Antigravity) — read-only reviewer spawned for one lens (`spec`, `bugs`, `standards`, or `infra`), omitting user `CLAUDE.md` on Claude (`omitClaudeMd: true`) and inheriting the parent model on Antigravity (`model: inherit`), enforced by `plugin/gates/reviewer-gate.mjs`. Its completion state is judged through `plugin/shared/reviewer-reply.md`, and `/tedy:dev` settles each plausible finding with one concrete check rather than running open-ended re-review rounds.
2. `plugin/agents/test-runner.md` (`tedy-test-runner` on Antigravity) — executes a repository's verify recipe (`.claude/skills/verify/SKILL.md` or `.agents/skills/verify/SKILL.md`) in an isolated context and writes structured evidence via `plugin/scripts/evidence.mjs`, enforced by `plugin/gates/tester-gate.mjs`.

## Single-owner shared capabilities (`plugin/shared/`)

Enforced mechanically by `plugin/tests/capability-owners.test.mjs` and listed in `README.md`:

- `plugin/shared/setup-flow.md` — first-use profile and project-map creation/repair.
- `plugin/shared/source-access.md` — reading PRD Google Docs, Figma nodes (`plugin/scripts/figma-read.mjs`), trackers and sibling-sweep bug searches.
- `plugin/shared/reconcile-flow.md` — truth-ladder comparison (`frontend -> backend/contract -> PRD/Figma`, respecting `truth_overrides`).
- `plugin/shared/app-run.md` — worktree-safe app execution, headless Chrome CDP layout/contrast verification (`plugin/scripts/ui-layout-check.mjs`), and `evidence.mjs` recording.
- `plugin/shared/scripted-checks.md` — formatter, linter, typecheck, test, weakened-test (`plugin/scripts/weakened-tests.mjs`), and domain/topology diff hazard (`plugin/scripts/domain-check.mjs`) verification.
- `plugin/shared/reviewer-reply.md` — verifying that every spawned reviewer lens actually ran, what it left unread, and deduplicating/verifying multi-lens findings via `plugin/lib/review-precision.mjs` (`domain-check.mjs verify-findings`).
- `plugin/shared/standing-decisions.md` — reading and recording per-project calibration ledgers (`plugin/scripts/review-calibration.mjs`).
- `plugin/shared/status-flow.md` — tracker status and assignee transitions across roles and `plugin/scripts/merged-sweep.mjs`.
- `plugin/shared/decision-points.md` — approval modes (`strict`, `standard`, `light`), draft presentation and `[AP-<8hex>]` cards.

On-demand craft and domain overlays (`0` idle tokens until loaded by the matching task):
- `plugin/shared/domain-overlays.md` — engineering invariants for `domain_profile` (`fintech-ledger`, `cex-dex`, `security-critical`) and `topology` (`solo`, `feature-owner`, `multi-team`), paired with `plugin/lib/domain-check.mjs` (lexical string/comment masking, 2-step float taint, optional standalone `ast-grep` execution on `plugin/shared/ast-rules/domain-hazards.yml`, and `verify-findings` via `plugin/lib/review-precision.mjs`) and `plugin/lib/domain-context.mjs` (URL-safe `fingerprintFinding`, `tsconfig` `paths` + workspace `exports` + `base`-symbol 2-hop feeder/caller `buildDiffContextPack`, and strict in-bounds `±2`-line `verifyFindingQuotes`).
- `plugin/shared/ui-craft.md` — optical typography, anti-slop restraint, interruptible `transform`/`opacity` motion, `@media (prefers-reduced-motion: reduce)`, and `plugin/lib/ui-layout-check.mjs` CDP checks.
- `plugin/shared/root-cause-debug.md` — two-hypothesis falsification, boundary bisection, synchronized race barriers, two-strike escalation, and red-green-revert proof.

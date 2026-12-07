# Playbook 2 — Designing New Platforms, Super-Systems & Roles from First Principles

Use this playbook when advising on or architecting a brand-new software platform, an agentic "Super" workflow, a new team Role, or a major cross-cutting subsystem outside routine ticket execution.

## 1. Phase 0 — Hard Non-Code Gate, Premise Challenge & Posture Lock

Write **zero** production code during Phase 0. Walk these seven checks first:

1. **Premise Challenge:** State what happens if we build *nothing*, whether an existing host feature or local module already covers 80% of the outcome (`USE / IMPROVE / CREATE / REJECT`), and which load-bearing assumption would be costliest if wrong.
2. **Wedge vs 12-Month Trajectory:** Map `Current Reality -> Narrowest Verifiable Wedge (shippable in days) -> 12-Month Target Architecture` so immediate interfaces do not paint future scale into a corner while avoiding speculative over-building today.
3. **Scope Posture Selection:** Frame options under four explicit postures when trade-offs are material:
   - `EXPANSION` — Platonic ideal where 2x effort unlocks 10x leverage.
   - `SELECTIVE` — Keep current scope and harden critical failure modes, observability, and invariants.
   - `HOLD` — Minimum surface change preserving exact behavioral contracts.
   - `REDUCTION` — Strip to the smallest falsifiable core (any cut to user-requested scope requires explicit user approval).
4. **Falsifiable Kill / Continue Line:** Every new Role, Super-system, or architectural bet carries one measurable `KILL / CONTINUE` criterion fixed in advance (date or N-run count + deterministic pass threshold). Ask at most 3 high-impact clarifications (`scope > security/custody > UX > technical detail`) in a single `AskUserQuestion` (`<plugin>/shared/decision-points.md`).
5. **Deepening, Design It Twice & Expand–Contract:** Before locking a non-trivial subsystem interface, sketch **two genuinely distinct architectures** (for example stateless CLI vs stateful store, pull vs push) and compare failure modes, blast radius, and maintenance burden rather than polishing the first idea. Every breaking schema, API, or wire-format evolution uses **Expand–Contract** (add new field/path alongside old -> dual-read/backfill -> cut over callers -> remove old in a later release) instead of big-bang cutovers.
6. **Three Software-Factory Brakes:** High-autonomy workflows require three mechanical brakes before scaling: (1) explicit human capability grants (`[AP-<8hex>]`) on one-way, custody, or production doors, (2) a deterministic verification oracle that fails loudly on regressions, and (3) an advance kill/rollback criterion recorded before activation.
7. **Anti-Anchoring, Blind Cold-Reader Brief & 6-Axis Clean-Room Council:** Filter out `hollow-yes` agreement (consensus with zero concrete counter-evidence). On high-stakes designs, feed independent reviewers a **Blind Cold-Reader Brief** containing facts, constraints, and candidate specs without naming the author's preferred choice, evaluate across **six orthogonal axes** (`correctness/invariants`, `failure/blast-radius`, `security/authority`, `cost/operational envelope`, `evolvability/coupling`, and `human UX/approval friction`), and combine verdicts with **Strong Kleene 3-value logic** (`TRUE | FALSE | UNKNOWN` — missing evidence propagates `UNKNOWN`, never defaults to `TRUE`).

## 2. Phase 1 — Invariants, Unrepresentable States & Authority Tiers

Before picking frameworks, folder layouts, or prompts:

1. **State 2–5 checkable system invariants** (conservation laws, idempotency keys, ordering guarantees, latency/memory bounds, data-ownership boundaries) and shape types/schemas/state machines so invalid states are **unrepresentable at the boundary** rather than policed by scattered defensive checks.
2. **Partition paths by Authority & Risk Tier:**
   - `Tier R0/R1 (Read / Preview)`: Safe deterministic inspection, auto-allowed.
   - `Tier M (Reversible Two-Way Doors)`: Local branches, draft artifacts, non-prod reversible moves with recorded rollback (`undo` snapshots).
   - `Tier P/D (One-Way / High-Blast-Radius Doors)`: Money movement, signing/custody, auth/permissions, production infra, database migrations, external publishing under a human's identity -> enforce explicit human capability grants (`[AP-<8hex>]` or non-author `CODEOWNERS` review) + credential isolation (secrets never sit in agent-readable env/files).
3. **Complexity Tracking Table:** Justify every new service, database, daemon, or agent hop in three columns: `Addition | Concrete Failure It Prevents | Why a Simpler Stateless Script/Module Failed`.
4. **Design for Verification First:** Pair each module with a deterministic oracle (differential reference model, property/stateful simulation seed, SQL/API contract check, or instruction/query-count ratchet) — *"hard to verify is an architecture smell."*

## 3. Phase 2 — Blueprinting New Roles & Agentic Harnesses (12-Factor + 2026 Rules)

When the deliverable itself is a new AI Role, Skill, Multi-Agent Pipeline, or Agentic Platform:

1. **Mostly Deterministic Software (`12-Factor Agents`):** Keep deterministic data fetching, schema validation, state transitions, locking, and URL/citation assembly in tested scripts/CLIs; sprinkle LLM calls only where judgment, synthesis, or code generation is irreducible.
2. **Structure Over Persona:** Personas alone yield 0% accuracy gain. Define every new Role by **seven structural contracts**:
   - *Topology:* **Inline human-steered skill** (default for judgment/authoring roles where the human answers questions and owns external writes) vs **Fresh-context read-only subagent** (`omitClaudeMd: true`, read-only tool allowlist + `PreToolUse` gate, for black-box verification or untrusted-input quarantine) vs **Isolated test-runner** (confined to evidence/worktree outputs).
   - *Single-Owner Composition (`ADR 0061`):* Roles share capabilities via single-owner reference/CLI modules — never by chaining role-to-role skills unasked or passing mutable shared-file mailboxes without atomic CAS locks (`--if-status` / `O_EXCL`).
   - *Append-Only Native History:* On modern reasoning models (`Opus 5.5`, `Fable 5.2`, `Gemini`), never rewrite or pack prior turns into a synthetic single XML message — mutating history before preserved thinking blocks triggers HTTP 400 and destroys prompt-cache prefixes. Cap consecutive tool-error retries at 3.
   - *Untrusted Input Quarantine & Datamarking:* Any agent reading external PRs, issues, web pages, or webhooks runs without write/publish authority and datamarks untrusted role-like headers (`Human:` / `System:` / fences) before passing structured JSON downstream.
   - *Top-of-Skill Anti-Prior Table:* Include a 3–6 row `Pretraining Default -> Required Local Contract` table for non-standard APIs or repo rules so the model does not fall back to stale training priors.
   - *Five Distributed Coordination Primitives (`paperclip-lite`):* Whenever multiple workers, cron runs, or background tasks touch shared state, build only on five primitives instead of ad-hoc polling loops: (1) idempotent command keys, (2) atomic compare-and-swap / `O_EXCL` leases with liveness reclamation, (3) append-only event/receipt logs, (4) bounded retries with visible dead-letter state, and (5) explicit ownership heartbeats.
   - *Three-Layer Prompt Caching & Anti-Privilege-Laundering Compaction:* Keep static layers immutable (`system + tools -> project rules -> append-only turns`), quarantine untrusted external content from executable instructions, and preserve user-vs-tool provenance across compaction summaries (`arXiv:2610.29869`) so compacted tool output can never launder itself into a user approval or instruction.

## 4. Phase 3 — Deliverables (Living Spec + Self-Contained HTML Canvas)

1. Write a concise, citation-backed specification (`docs/specs/<domain>.md` or `plans/reports/<slug>/architecture-spec.md`) naming invariants, interfaces, authority tiers, verification oracles, and the advance kill criterion.
2. Whenever an architectural comparison or system blueprint exceeds **100 lines**, also generate a **self-contained local HTML Decision Canvas** (`plans/reports/<slug>/decision-canvas.html`, zero external CDN dependencies) displaying side-by-side option trade-offs, data/authority flow diagrams, risk-tier matrices, and a one-click **"Copy Approved Spec JSON/Markdown"** button for seamless handoff into implementation (`/tedy:dev`).

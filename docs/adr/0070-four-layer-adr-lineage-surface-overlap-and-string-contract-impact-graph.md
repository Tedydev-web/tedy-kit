# 0070: Four-layer ADR lineage, surface-overlap, and string-contract impact graph (`docs/kit-graph.json`, symmetric `Status:` gate, and `kit-ctl adr|impact|map-html`)

Status: accepted 2026-12-05 (user decisions: approve the 5-step `v0.45.0` plan including `kit-ctl.mjs adr`, `impact`, `graph-write`, and self-contained interactive `map-html` explorer, reciprocal two-way `Status:` normalization across 69 ADRs, and 15 historical-trap retrieval probes). Extends [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md). Extended by [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md) (dynamic `await import` and script-array edge indexing in `kit-graph.mjs`), [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (iterative `Uint32Array` CSR Tarjan SCC cycle detection in `kit-graph.mjs`), and [ADR 0088](0088-guided-pr-chapters-zero-drop-dto-parity-decision-canvas-and-fe-craft.md) (adding deterministic `health` to `docs/kit-graph.json`, render-time 4-state `collectGitFreshness`, and the 5th `Health & Hotspots` tab + Architecture Health Scorecard in `kit-graph-html.mjs`).

## Context

By `v0.44.0`, `kit.manifest.json` and `docs/specs/*.md` tracked current component inventories, yet a live audit of all 69 ADRs (`0001`–`0069`) and internal cross-surface references exposed four blind spots whenever `/tedy:advisor` (or a maintainer) reasoned about kit architecture:

1. **Dense multi-ADR surface overlap without authority separation.** Combining Git `ADR:` commit trailers with ADR path references showed `plugin/gates/git-gate.mjs` governed or touched by **24 ADRs**, `plugin/skills/review-pr/SKILL.md` and `plugin/skills/dev/SKILL.md` by **18 ADRs** each, `plugin/shared/project-map-schema.md` by **16 ADRs**, and `plugin/shared/decision-points.md`, `plugin/gates/profile-guard-gate.mjs`, and `plugin/skills/pm/SKILL.md` by **15 ADRs** each — mixing active `governing` decisions with `partially-amended` and `superseded`/`archived` ones.
2. **Asymmetric one-way `Status:` headers across 25 older ADRs.** Newer ADRs (`0025`, `0027`, `0034`, `0037`, `0049`, `0054`, `0059`, `0061`, `0062`, `0063`, `0064`, `0067`, `0068`, `0069`) amended, extended, or reversed parts of older ADRs (`0002`, `0004`, `0007`, `0010`, `0012`, `0022`, `0023`, `0024`, `0027`, `0032`, `0033`, `0035`, `0036`, `0038`, `0042`, `0044`, `0052`, `0054`, `0056`, `0060`, `0062`, `0065`, `0066`, `0067`, `0068`), while the older ADRs' `Status:` headers omitted the successor — risking an agent reading an older ADR first and acting on a superseded rule (such as `ADR 0022`'s shell permission prompt replaced by `ADR 0067`).
3. **22 moved, retired, or archived file paths inside ADRs.** Paths such as `plugin/skills/dev/references/running-the-app.md` (`ADR 0027`) and `plugin/skills/dev/references/browser-driver.md` (`ADR 0054`) moved to `plugin/shared/` (`ADR 0061`), while 16 job-layer paths moved to `archive/jobs-v0.4.2` (`ADR 0023`), with no machine-readable `old_path -> current_path` resolution table.
4. **String-contract edges invisible to AST tools.** In `tedy-kit`, skills, agents, `shared/*.md` capability pages, `hooks.json`, and `docs/specs/*.md` connect to gates and CLIs through Markdown path literals (`${CLAUDE_PLUGIN_ROOT}/...`), CLI invocations, and cross-host compilers rather than ESM `import` statements alone.

## Decision

1. **Reciprocal two-way `Status:` headers and mechanical symmetry gate (`plugin/lib/kit-graph.mjs` `checkAdrSymmetry`).**
   - All 25 older ADRs whose clauses were modified or extended by later ADRs carry explicit reciprocal links (`Amended by`, `Superseded in part by`, `Reversed in ... by`, `Refined by`, `Extended by`) on their top `Status:` line while preserving historical acceptance dates and transition notes.
   - `checkAdrSymmetry` (enforced inside `plugin/lib/kit-ctl.mjs` `checkKit` on every `npm test` run) fails whenever any ADR's `Status:` line declares an outbound `supersedes`, `amends`, `reverses`, `refines`, `extends`, or `archives` relation to an older ADR whose `Status:` line does not reference the newer ADR.
2. **Four-layer deterministic knowledge graph (`plugin/lib/kit-graph.mjs`, `plugin/lib/kit-graph-html.mjs`, and `docs/kit-graph.json`).**
   - `plugin/lib/kit-graph.mjs` (zero external dependencies) builds `docs/kit-graph.json` (`kit.manifest.json` `graph`), checked for 1:1 disk/ADR sync by `kit-ctl.mjs check` and automatically updated by `kit-ctl.mjs scaffold|delete|graph-write`:
     1. **ADR Lineage & Authority Layer:** Classifies every ADR into `governing`, `partially-amended`, `superseded`, or `archived`, extracts `decisionBullets`, computes `predecessors`, `successors`, and `governingHeads`, and resolves `MOVED_ADR_PATHS` (`moved`, `archived`, `retired`) to live files.
     2. **Surface Overlap Layer (`surfaceOverlaps`):** Combines pre-graph Git `ADR:` commit trailers (`v0.44.0` boundary, preserving committed history on shallow/single-commit forks) with ADR `## Decision` path references per file, partitioning overlapping ADRs into `governingAdrs` (with `headAdr`), `partiallyAmendedAdrs` (with `overriddenOrAmendedBy` successor tags), and `historicalAdrs`.
     3. **Code & String-Contract Layer (`moduleEdges`):** Extracts ESM `imports`, Markdown `${CLAUDE_PLUGIN_ROOT}/...` and `references/...` `markdown-ref` edges, `cli-call` script edges, `specifies` edges from `docs/specs/*.md`, and `tests` edges from `plugin/tests/*.test.mjs`.
     4. **Interactive Visual Layer (`plugin/lib/kit-graph-html.mjs`):** Renders a self-contained zero-CDN HTML explorer (`kit-ctl.mjs map-html <out.html>`) across 4 tabs (`ADR Lineage & Authority`, `Surface Overlap Matrix`, `Cross-Layer Blast Radius`, `Dual-Host Parity`).
3. **Query CLIs (`kit-ctl.mjs adr` and `kit-ctl.mjs impact`) and `/tedy:advisor` integration.**
   - `plugin/lib/kit-ctl.mjs` (`scripts/kit-ctl.mjs`) adds `adr <id|path|topic> [--json]`, `impact <path|id> [--json]`, `graph-write`, and `map-html <out.html>`; read-only `adr` and `impact` (without `--repo`) are auto-allowed in `plugin/lib/script-contracts.mjs` and `plugin/gates/profile-guard-gate.mjs`, while file-writing `graph-write` and `map-html` remain non-auto-allowed.
   - `plugin/skills/advisor/SKILL.md`, `plugin/skills/advisor/references/kit-and-model-evolution.md`, `docs/specs/extensibility.md`, and `docs/specs/research-governance.md` mandate running `kit-ctl.mjs adr` and `kit-ctl.mjs impact` before proposing kit edits.
4. **Fifteen historical-trap retrieval and blast-radius probes (`plugin/tests/kit-graph.test.mjs`).**
   - `plugin/tests/kit-graph.test.mjs` enforces 15 deterministic probes covering `0016/0020/0021/0022 -> 0067` approval supersession, `git-gate.mjs` 24-ADR overlap partitioning, `0061` moved-path resolution (`browser-driver.md`, `running-the-app.md`), string-contract blast radius on `decision-points.md`, gate blast radius on `plugin/lib/script-contracts.mjs`, bidirectional `checkAdrSymmetry` failure on one-way edits, and zero-external-URL `map-html` output.
   - **Kill criterion:** If `kit-ctl.mjs adr|impact` or `docs/kit-graph.json` fails to surface an overlapping ADR or cross-layer caller across 10 consecutive kit changes within 90 days, collapse `docs/kit-graph.json` into on-demand in-memory scanning only.

## Consequences

- Both `/tedy:advisor` (`/tedy-advisor` on Antigravity) and human maintainers can inspect any ADR number, file path, moved historical path, or topic in <50ms, seeing immediately which ADRs overlap, which clauses are superseded vs governing, and which skills, gates, hooks, specs, and tests sit in the blast radius.
- Future ADRs can never silently amend or supersede an older ADR without updating the older ADR's `Status:` header and regenerating `docs/kit-graph.json`.

## Prior art

- rvdbreemen/adr-kit (MIT, studied 2026-12-05, via github)
  - card: rvdbreemen-adr-kit
  - https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_query.py#L48-L50 "Raised when strict index retrieval cannot use the generated graph."
  - https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_catalog.py#L481-L488 "A Superseded record stops governing, and authority is joined from"
  - https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_retrieval_health.py#L90-L106 "include and exclude overlap"
  - https://github.com/rvdbreemen/adr-kit/issues/120 "replaces the **entire** Status line, and any transition recorded only there is lost"
  - Lesson: projecting Markdown ADRs into a committed graph that separates governing vs historical authority, enforces reciprocal supersession links without overwriting transition history, and tests retrieval against deterministic include/exclude probes prevents agents from acting on superseded ADRs.
  - Taken: `plugin/lib/kit-graph.mjs`, `docs/kit-graph.json`, `checkAdrSymmetry`, `kit-ctl.mjs adr`, and the 15 historical-trap probes in `plugin/tests/kit-graph.test.mjs`.
- Fission-AI/OpenSpec (MIT, studied 2026-12-04, via github)
  - card: openspec
  - https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L12-L14 "you will read delta specs and directly edit main specs to apply the changes."
  - https://github.com/Fission-AI/OpenSpec/issues/557 "found supporting architecture decision records has been very beneficial."
  - Lesson: living domain specs state current behavior while ADRs preserve rationale; linking every file in `surfaceOverlaps` to both its owning `docs/specs/*.md` page (`specifies` edge) and its partitioned ADR lineage unifies current contract with historical why.
  - Taken: `specifies` edges and `livingSpecs` resolution in `queryImpact` and `queryAdrGraph`.
- RepoGraph arXiv:2410.14684 (CC-BY-4.0, studied 2026-12-05, via web)
  - https://arxiv.org/abs/2410.14684 "RepoGraph, a plug-in module that manages a repository-level structure"
  - Lesson: exposing a queryable repository reference graph under a tight output budget outperforms static prose architecture summaries, provided string-contract references are indexed alongside code imports.
  - Taken: `scanModuleAndContractEdges` indexing ESM imports, `${CLAUDE_PLUGIN_ROOT}/...` Markdown/CLI string contracts, and test edges in `plugin/lib/kit-graph.mjs`.
no social prior art: 2026-12-05 reddit: "architecture decision record graph supersession blast radius"; youtube: "architecture decision record graph supersession blast radius"
sweep-receipt: sha256:898cf0b7401ef1fd415172ac289a152f1b630b393455d1133e1ba5b48796f676 (github, x:need_login, reddit, web, youtube, last30days, hn, arxiv, openalex, feeds, 70 hits)

position: standard-governance conforms

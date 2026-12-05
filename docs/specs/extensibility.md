# Living specification: Profile, project maps, and tracker/deployer packs

This page states how `tedy-kit` separates engine code from personal configuration and how adopters extend or prune tracker and deployer packs. Historical rationale lives in [ADR 0024](../adr/0024-the-map-fits-projects-without-a-prd-figma-or-a-work-package-per-pr.md), [ADR 0025](../adr/0025-the-tracker-is-a-port-and-openproject-a-pack.md), [ADR 0026](../adr/0026-maps-are-plain-json-edited-by-hand-and-overrides-pin-their-base.md), [ADR 0028](../adr/0028-lint-rules-read-the-map-and-install-state-leaves-the-profile.md), [ADR 0029](../adr/0029-devops-role-boundary-is-credentials.md) and [ADR 0037](../adr/0037-maps-stay-central-with-a-folder-marker-and-roles-build-a-missing-map-in-the-task.md).

## Central profile and workspace markers

- **Profile directory (`plugin/lib/profile.mjs`):** Resolved from `TEDY_PROFILE_DIR`, then absolute `XDG_CONFIG_HOME/tedy`, defaulting to `~/.config/tedy`. Holds `config.json` (personal gate switches and chat language), `rules.md` (<= 6,400 bytes), `projects/<name>.json` (validated against `plugin/shared/project-map.schema.json`, including `domain_profile` and `topology`), optional `infra.json` (validated against `plugin/shared/infra.schema.json`), optional `style/*.md` overrides (`resolveShared`), and optional `public-denylist.txt`.
- **State directory (`plugin/lib/state-dir.mjs`):** Resolved from `TEDY_STATE_DIR`, then absolute `XDG_STATE_HOME/tedy`, defaulting to `~/.local/state/tedy`. Holds `gate-log.jsonl`, `grants/` (`0700`, hard-denied to agent tools), `undo/`, `review-runs/`, `agy-subagents/`, `agy-compactions/`, `deploy-tiers/`, and `release-tag`.
- **Project resolution (`plugin/lib/project-map.mjs`):** Maps stay central in `<profile>/projects/` while workspace roots carry a gitignored `.tedy.json` marker (`{"project": "<name>"}`), preventing untrusted repository files from supplying gate or tier configuration.

## Tracker port and packs (`plugin/trackers/`)

- **Port contract (`plugin/lib/tracker.mjs` and `plugin/shared/tracker-contract.md`):** Core code (`plugin/lib/`, `plugin/gates/`, `plugin/skills/`, `plugin/shared/`) never hardcodes product-specific tracker terms ("work item", never "work package"), verified by `plugin/tests/tracker-structure.test.mjs` and `plugin/tests/tracker-contract.test.mjs`.
- **Registered packs (`kit.manifest.json` `trackers`):**
  - `plugin/trackers/openproject/` (`plugin/scripts/openproject.mjs`)
  - `plugin/trackers/github/` (`plugin/scripts/github-issues.mjs`)
  - `plugin/trackers/none/` (projects with `tracker: false` or omitted)
- Adding or removing a tracker pack updates `plugin/lib/tracker.mjs`, `kit.manifest.json` (`trackers` and `clis`), and passes `plugin/tests/tracker-contract.test.mjs` + `scripts/kit-ctl.mjs check`.

## Deployer packs and infrastructure runner (`plugin/deployers/`)

- **Execution boundary (`plugin/lib/infra-run.mjs` and `plugin/gates/infra-gate.mjs`):** Read/preview probes (`R0`/`R1`) pass automatically; mutating operations (`infra-run.mjs run`) verify environment tier (`dev`, `staging`, `prod`), operating hours, freeze windows, `confirm_param`, and `[AP-<8hex>]` grant or non-prod lease (`plugin/gates/infra-gate.mjs` + `plugin/lib/action-grant.mjs`).
- **Registered deployer packs (`kit.manifest.json` `deployers`):**
  - `plugin/deployers/amplify-pointer/`
  - `plugin/deployers/jenkins-promote/` (backed by `plugin/deployers/jenkins-job.mjs` and `plugin/deployers/jenkins-rest-client.mjs`)

## Component lifecycle and 4-layer graph via `kit.manifest.json`, `docs/kit-graph.json`, and `scripts/kit-ctl.mjs`

- `kit.manifest.json` is the single machine-readable inventory of all skills, agents, gates, hooks, CLIs, trackers, deployers, living specs, maintainer files and retired identifiers; `docs/kit-graph.json` (`plugin/lib/kit-graph.mjs`) maps ADR lineage/authority (`governing`, `partially-amended`, `superseded`, `archived`), multi-ADR surface overlaps, moved historical paths, and ESM + Markdown/CLI string-contract blast radius.
- **Unified control plane (`bin/tedy.mjs`, `plugin/lib/tedy-cli.mjs`, and `plugin/lib/cli-registry.mjs`):** Exposes 1-command zero-to-live bootstrap (`tedy init` with `plugin/shared/agent-core.md` fallback), 3-way SHA256 target-state drift checks (`plugin/lib/host-sync.mjs` `tedy sync --check`), dual-host runtime compatibility verification (`plugin/lib/compat-check.mjs` `tedy compat --check --all`), deterministic fuzzing, coding-agent red-team replay, gate boundary mutation checks, and 20-rule ADR kill-criteria telemetry (`plugin/lib/kit-audit.mjs` and `plugin/lib/kit-telemetry.mjs` `tedy audit`), zero-daemon static HTML observability and interactive plan annotation (`plugin/lib/studio.mjs` and `plugin/lib/studio-render.mjs` `tedy studio cockpit|canvas`), AST-lite domain/topology diff scanning with 2-hop feeder/caller context packs and quote verification (`plugin/lib/domain-check.mjs` and `plugin/lib/domain-context.mjs` `tedy domain-check`), headless Chrome CDP DOM layout and WCAG `oklch` contrast verification (`plugin/lib/ui-layout-check.mjs` `tedy ui-check`), host clutter and dead Windows hook quarantine (`tedy clean-host`), clean host target removal (`tedy uninstall`), due-filtered status (`plugin/lib/pending.mjs` `tedy status`), and 5-section validated session handoffs (`plugin/lib/handoff.mjs` `tedy handoff`). CLI read permissions across `plugin/lib/script-contracts.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/gates/reviewer-gate.mjs`, and `plugin/gates/review-run-gate.mjs` derive from a single declarative capability table in `plugin/lib/cli-registry.mjs`.
- `node scripts/kit-ctl.mjs check` (`tedy check`) runs inside `npm test` (`plugin/tests/kit-ctl.test.mjs`), enforcing manifest parity, `docs/kit-graph.json` sync, and reciprocal two-way ADR `Status:` symmetry; `adr` and `impact` query ADR overlaps and cross-layer blast radius (including dynamic `await import(...)` and script-array dispatch); `map-html` exports a self-contained HTML explorer (`plugin/lib/kit-graph-html.mjs`); `scaffold` and `delete` keep `kit.manifest.json` and `docs/kit-graph.json` synchronized.

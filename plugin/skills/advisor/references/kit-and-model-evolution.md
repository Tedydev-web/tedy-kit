# Playbook 4 — Evolving `tedy-kit`, Harness Optimization & Model Calibration

Use this playbook when maintaining `tedy-kit` (or a fork), optimizing skills/gates/evals from execution traces, or adapting harnesses across Claude Code, Google Antigravity, and new AI model generations.

## 1. `tedy-kit` Lifecycle Routes via `scripts/kit-ctl.mjs`

Always start with live introspection (`node scripts/kit-ctl.mjs inspect --topic "<keywords>"` and `node scripts/kit-ctl.mjs trace-slice --days 7`), get agreement on a ~5-line plan for multi-file edits, and execute the matching route:

1. **`triage`:** Classify requests into `USE | IMPROVE | CREATE | DELETE | REJECT` against `kit.manifest.json`, `docs/specs/*.md`, and `docs/adr/0007-considered-and-rejected.md`. Check `skillBudgets` headroom (`9,000` char cap) before proposing skill prose additions.
2. **`new`:** Write the failing **RED test** (or discriminating no-skill pressure scenario) first -> run `node scripts/kit-ctl.mjs scaffold <cli|skill> <id>` (which preserves pre-written `plugin/tests/<id>.test.mjs`!) -> implement zero-comment logic in `plugin/lib/` or `plugin/gates/` -> wire safe read subcommands in `plugin/lib/script-contracts.mjs` -> update the owning `docs/specs/<domain>.md` (`ADDED`) + `docs/adr/NNNN-*.md`.
3. **`update`:** Run **Sediment Provenance** (`git log -S "<symbol>" -p` + linked ADR) before changing existing branches -> add a RED regression test -> check dual-host impact (`antigravity-build.mjs`, `antigravity-hook.mjs`, `session-hooks.mjs`) -> update `docs/specs/<domain>.md` (`MODIFIED`).
4. **`cut` (Skill Diet & Rule Pruning):** Triggered when a skill nears `9,000` chars, grows `>10%` without new capability, or `kit-ctl.mjs inspect` flags `ruleOverlaps`. Build a Sediment Provenance table naming what replaces every removed mandate (a gate, CLI, schema, test, or verified model baseline); move reference tables to `references/` rather than compressing sentences into cryptic fragments.
5. **`delete`:** Run `node scripts/kit-ctl.mjs delete <cli|skill> <id> --dry-run` -> clear all listed dependents across `plugin/`, `docs/specs/`, `README.md`, `AGENTS.md`, and `CLAUDE.md` -> run `delete` (which appends the retired token to `kit.manifest.json` `retired` so future commits cannot reintroduce dangling references) -> update `docs/specs/<domain>.md` (`REMOVED`).
6. **`upgrade` (Host & Runtime Compatibility):** Run `node plugin/scripts/compat-check.mjs` and `node plugin/scripts/compat-check.mjs --agy`, probe installed `claude` and `agy` binaries empirically on `/tmp` fixtures (never guess flag/hook schemas from stale docs), run `node plugin/scripts/dual-host-smoke.mjs check` and `live`, and update `hosts.*.minVersion` in `kit.manifest.json`.
7. **`audit` & `release`:** Run `git add` first (repo linters inspect `git ls-files`), then run `node scripts/kit-ctl.mjs check`, `npm test`, `node plugin/scripts/dual-host-smoke.mjs check`, and `public-scan.mjs` (`release.mjs --check vX.Y.Z` on maintainer machine, or `release.mjs --check --no-denylist vX.Y.Z` on clean forks without `<profile>/public-denylist.txt`). Release only when the maintainer explicitly says go.

## 2. Empirical Harness Evolution Laws (`Meta-Harness` + `NexAU-AHE` + `Lopopolo`)

1. **Raw Traces Over LLM Summaries (`Meta-Harness` Table 3):** Never optimize a gate, skill, or prompt from compressed LLM summaries of past sessions (which lose diagnostic detail and degrade scores). Read raw slices via `kit-ctl.mjs trace-slice`, `approval-load.mjs`, and raw session transcripts.
2. **Confound Isolation (`Meta-Harness` App. A.2):** Never mix prompt/skill wording changes with structural gate/CLI code changes in the same experimental arm; each trial records a falsifiable `change_manifest` (`component_level`, `failure_evidence`, `predicted_fixes`, `risk_regressions`, `kill_criterion`).
3. **Two-Strike Component Escalation (`NexAU-AHE`):** Across the 7 harness layers (`Always-on Rules`, `Skill Body`, `Tool Description`, `CLI Contract`, `Schema`, `PreToolUse Gate`, `Isolated Subagent`), if the same failure class recurs twice after prose edits (`Rules`/`Skill`), **stop editing prose** — revert the ineffective text and enforce the boundary in a CLI, Schema, or Gate.
4. **Invocation-Causality & Saturation Pivot (`Lopopolo` + `claude.dev`):**
   - An evaluation pass where the modified skill, reference, or CLI was never read/invoked in the transcript is **`UNINFORMATIVE`**, never evidence of improvement.
   - When a benchmark's baseline pass rate reaches `>=95%`, stop hillclimbing quality on that set; either build an intrinsically hard human-curated set (`<80%` baseline) or optimize **token cost, turn count, and approval friction** at equal pass rate.

## 3. Cross-Generation Model & Cost Calibration Matrix

Prompts that compensated for older models (`be thorough`, `verify twice`, `NEVER` without stated exceptions, mandatory scratchpads) cause over-triggering and wasted spend on frontier models. Tag model-compensating rules as `model-gap` (ablate on each new generation via replay) and never auto-retire `user-policy` or `domain-invariant` rules.

| Tier / Generation | Strengths & Cost Profile | Optimal Assignment & Harness Rules |
|---|---|---|
| **Fast / Lightweight** (`Haiku 5.5` <=100K, `Gemini Flash`) | Lowest latency & ~10x-20x cheaper input/cache | High-volume log/file triage, custom `Explore` subagent (`model: haiku` avoids inheriting Opus cost), mechanical format checks. Pair with strict schemas; avoid deep architectural ambiguity. |
| **Balanced Workhorse** (`Sonnet 5.5` `medium`, `Gemini Pro`) | Half the token & cache cost of Opus; strong bounded code reading | Independent single-lens `reviewer` (`claude-sonnet-5-5`, `omitClaudeMd: true` on Claude; `model: inherit` on Antigravity to avoid tier lockouts) and well-specified implementation tasks. |
| **Frontier Executor** (`Opus 5.5` `medium -> high`) | Multi-file engineering, debugging, vision/UI verification | Default interactive session for `/tedy:dev`, `/tedy:devops`, `/tedy:tester`. Escalate `low -> medium -> high` via a deterministic test failure before jumping to `xhigh`. |
| **Deep Architect / Reasoner** (`Fable 5.2` `medium -> high`, `GPT-6` / `Gemini 4` class) | Highest architectural & cross-system reasoning (`Fable 5.2` matches `Opus 5.5 max` at ~0.5x cost with identical `$0.20/MTok` cache read) | `/tedy:advisor` greenfield platform design, hard migrations, and escalation after 2 consecutive `Opus` stalls. Compact context before switching model families (prompt cache is model-bound), keep history strictly append-only, and use `tool_choice: auto` with strict schemas. |

To certify that a harness change helps a new model rather than riding raw model gains, compare a **2x2 cell** (`old/new model` x `baseline/candidate harness`) on the same task set (`arXiv:2612.00693`).

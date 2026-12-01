---
name: mokevnin/dev-quality-gates
pinned: https://github.com/mokevnin/dev-quality-gates/tree/917b9779b6d0f6acd44804eb837ea07b64ccb5e8
license: CC0-1.0
studied: 2026-11-18
channel: github
domains: guardrails, qa
use-when: choosing lint, format, security or dependency gates for a project an agent works in, and proving each one can fail before trusting it
verdict: PARTIAL
stars: 385 (created 2026-10-23)
---

# mokevnin/dev-quality-gates

Curated registry (`tools.json`, ~50 KB) rendered into the README, plus an agent-facing adoption guide and per-tool research with runnable fixtures. CC0: described, not quoted. PARTIAL against the screen row: the inclusion rule (fails the build, machine-readable output, one tool per job) is stated in CONTRIBUTING and applied by review, not checked by any script. What code does enforce: the registry schema (rationale, limitations, sources, last_reviewed required), README generated from the registry, a freshness script flagging stale tools, and research fixtures that assert each studied tool's exit code on bad and clean inputs. "Prove each check can fail" is a step in the agent guide, not tooling.

## Evidence
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/tools.schema.json#L13 ""rationale", "limitations"]"
  - note: each registry entry must carry id, name, repo, category, a last_reviewed date, at least one source, a rationale and a limitations text; optional `stable_exception` mutes the age flags (L13-L24).
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/scripts/check-registry.ts#L29 "README.md is out of date"
  - note: the script validates the registry with Ajv, rejects duplicate ids and repos, and exits 1 when the README differs from what the registry renders (L13-L35).
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/scripts/freshness.ts#L8 "const PUSH_DAYS = 90"
  - note: L9-L10 set release age 365 days and review age 180 days.
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/research/fixtures/bandit/run.py#L40 "assert result.returncode == int(bool(expected))"
  - note: pinned Bandit and Ruff run on unsafe, safe and overlap fixtures; the script asserts a non-zero exit exactly when findings are expected and that the rule ids match (L24-L47).
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/CONTRIBUTING.md#L19 "cannot fail a build"
  - note: tools that only advise are excluded, and L22 allows one tool per PR; L68-L70 list a non-interactive CLI, a non-zero exit on violation and JSON/SARIF output as preferences, applied by review.
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/docs/adopt.md#L69 "One aggregate command"
  - note: one toolchain file, one `check` command shared by hook and CI, three tiers (staged files on commit, project on push, all in CI), CI is the gate (L68-L71).
- https://github.com/mokevnin/dev-quality-gates/blob/917b9779b6d0f6acd44804eb837ea07b64ccb5e8/docs/adopt.md#L85 "Prove it works"
  - note: for every added tool, introduce one real violation on a scratch branch, confirm a non-zero exit, revert; L93 says a check never seen failing is not known to work.

## Issues and changelog
- https://github.com/mokevnin/dev-quality-gates/pull/22 "Push threshold 30 → 90 days"
  - Broke: after #21 the nightly freshness run still flagged five healthy tools, because a 30-day push threshold meant for admitting a tool was applied to listed ones and `releases/latest` ignored pre-releases. Fixed: listed tools are flagged at 90 days, pre-releases count and are labelled, and CONTRIBUTING says so.

## Lessons
- A check never seen failing is not known to work; introduce a real violation, see non-zero, revert: touches plugin/skills/dev/SKILL.md:38 (break the change, see the new test fail, restore) and plugin/shared/scripted-checks.md:16 (0 tests run is not green); overlap for tests, gap for lint and format gates the kit relies on; cost low.
- One aggregate command shared by hook and CI so the two cannot drift: touches plugin/shared/scripted-checks.md:10-11 (verify runs the repo's typecheck, lint, test and format scripts from package.json); overlap (kit runs the project's scripts, does not add hooks to client repos); cost low.
- Registry entries require rationale, limitations, sources and a review date, with a freshness job: touches docs/prior-art/procedure.md and plugin/lib/prior-art-verify.mjs (cards pinned to SHAs and verified); overlap; a staleness threshold for cards is a gap; cost low.
- A stated inclusion rule that only reviewers apply is a claim, not a gate; record which rules are scripted: touches docs/adr/0011-kit-development-standard-canon.md:9; overlap; cost low.

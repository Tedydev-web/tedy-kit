---
name: google-gemini/gemini-skills
pinned: https://github.com/google-gemini/gemini-skills/tree/657b8b7c87e35185b170bea202d531c4d46d7e64
license: Apache-2.0
studied: 2026-12-17
channel: github
domains: agent-skills, security, ai-models, platform
use-when: you check Google/Gemini API key redaction shapes, live-docs-first skill patterns, CLI-for-agent ergonomics, or Gemini 4 model/API migration constraints
---

# google-gemini/gemini-skills

Studied on 2026-12-17 at `657b8b7c` (`v2.14.0`, 20 files, 4,825 lines, 0 hooks, 0 gates, 0 automated tests). Official Google skill library for Gemini API, Interactions API, Live API, Omni Flash, and Genie 4. Content is SDK-specific, but its helper scripts, migration reference, CLI skill, and issue history surface concrete security and authoring lessons.

## Evidence
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-omni-flash-api/scripts/upload_file.py#L56-L57 "err_str = re.sub(r'AQ\.[0-9A-Za-z_\-]{20,}', '[REDACTED_KEY]', err_str)"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-omni-flash-api/scripts/upload_file.py#L277-L282 "class SanitizedArgumentParser(argparse.ArgumentParser):"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-api-dev/references/migration.md#L18-L24 "Present the breakdown in your question"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-api-dev/references/migration.md#L96 "Every item is tagged: **`[BLOCKS]`** items cause errors or broken behavior if missed. **`[TUNE]`** items are quality/performance adjustments."
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-api-dev/references/migration.md#L153 "Do not use `total_input_tokens` for context compaction, as it sums input tokens across all continuation hops"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-api-cli/SKILL.md#L25 "Check `gemini-api whoami` to see which source won"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-api-cli/SKILL.md#L64 "Exit codes: 0 ok, 1 runtime or API error"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/gemini-live-api-dev/SKILL.md#L429-L435 "### When MCP is Installed (Preferred)"
- https://github.com/google-gemini/gemini-skills/blob/657b8b7c87e35185b170bea202d531c4d46d7e64/skills/genie-4-live-world/SKILL.md#L57-L59 "timeout: 30_000"

## Issues and changelog
- https://github.com/google-gemini/gemini-skills/pull/95 "Verified statically against `google-gemini/gemini-api-cli` at tag `v0.4.5`"
  - Broke: CLI skill flags, exit codes, `--stdin`, and `-o json` envelopes drifted from the actual `gemini-api` binary. Fixed: verified the skill dynamically against a compiled binary using `--dry-run` and a local mock HTTP server.
- https://github.com/google-gemini/gemini-skills/issues/113 "when many skills are installed, Claude Code shortens every skill description to fit"
  - Broke: Static skill-budget estimates assumed Claude Code 2.1.347 drops descriptions at ~2,000 tokens. Fixed: live check on 2.1.347 showed Claude Code truncates descriptions proportionally under a larger budget.
- https://github.com/google-gemini/gemini-skills/issues/21 "it creates 2 folders, .agent/ and .agents/"
  - Broke: Flat multi-host skill installers (`npx skills`) duplicated `.agent/` vs `.agents/` on Antigravity and mismatched Claude Code paths (`issues/26`). Fixed: not fixed in flat manifests; confirms why compiled host bundles (`antigravity-build.mjs`) beat flat manifest sharing whenever hooks or agents exist.

## Lessons
- Redact Google's newer `AQ.` API key format (`AQ\.[0-9A-Za-z_-]{30,}`, raised from upstream's `{20,}` floor to avoid 20–29 char uppercase namespace/SQL identifier false positives while matching `AIza`'s `{30,}` floor) alongside `AIza` and `ya29.` in `SECRET_SHAPE` so redaction, pushed-secret checks, evidence checks, and `public-scan` all catch it: touches `plugin/lib/api-request.mjs:44`; gap closed; low cost.
- Measure migration scope by directory with `rg -l ... | cut -d/ -f1 | sort | uniq -c` before asking the user where to edit, and tag checklist items `[BLOCKS]` vs `[TUNE]`: touches `plugin/skills/advisor/references/research-and-distill.md:1`; overlap with discovery checklists; low cost.
- Enforce mechanical skill size budgets and syntax checks rather than relying on prose discipline alone — without them `gemini-api-dev/SKILL.md` bloated to 43.2 KB (past Antigravity's 24 KB inline cap) and `genie-4-live-world/SKILL.md` shipped duplicate `);` syntax errors: touches `plugin/lib/kit-checks.mjs:1`; overlap (already enforced in `tedy-kit`); zero cost.
- Treat Gemini 4 `total_input_tokens` as cumulative across long-decode continuation hops rather than current context occupancy, and track `gemini-decision-2` (`v1beta`, `$0.10/1M` input, 0 output tokens, up to 1,000 calibrated rubric questions/call) as a future low-cost eval/triage option: touches `plugin/skills/advisor/references/kit-and-model-evolution.md:35`; gap (future Wave 2/eval note); low cost.

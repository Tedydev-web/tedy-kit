---
name: michael-denyer/pstack-claude
pinned: https://github.com/michael-denyer/pstack-claude/tree/46aeee2de99972fe3ca6b977f9804c648e40d2e3
license: MIT
studied: 2026-12-18
channel: github
domains: guardrails, platform, governance, cost, agent-skills
use-when: you design a PreToolUse hook that auto-allows canonical plugin script calls with binary allow/deny decisions, enforce mechanical cross-host obligations, or choose Antigravity subagent model settings
---

# michael-denyer/pstack-claude

Studied on 2026-12-04 at `46aeee2d`. Multi-harness engineering plugin (`pstack`) targeting Claude Code, Antigravity, Codex, OpenCode and Copilot. Its `PreToolUse` hook emits only `allow` or `deny` (never `ask`) and auto-approves canonical invocations of registered plugin scripts through a strict `script_contract` table over safe path operands, backed by a static obligation table (`tools/runtimes.mjs`) and Antigravity subagent model rules (`agy-tools.md`).

## Evidence
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/hooks/pre-tool-use.awk#L23-L24 "function allow()"
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/hooks/pre-tool-use.awk#L83 "if (script_contract(rel, runner, T, first + 1, n)) allow()"
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/hooks/script-contracts.awk#L1-L2 "# Approved entry points and their argument shapes. Adding a script under"
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/tools/runtimes.mjs#L47-L48 "// A fact this repository does not establish is declared as unknown, with the"
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/skills/poteto-mode/references/agy-tools.md#L42 "Passing `pro`, `flash`, or `flash_lite` routes subagents to fixed tier models instead of the parent session's active model."
- https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/skills/poteto-mode/references/agy-tools.md#L45 "omit `Model` (equivalent to `inherit`) so subagents run on the parent session's active model."
- https://github.com/michael-denyer/pstack-claude/blob/12c312016126ccb7243fb2e8103580ffbb1e0dde/tools/runtime-schema-probe.mjs#L10-L12 "// The stub answers each request with "DONE", so no model call is made and no"

## Issues and changelog
- https://github.com/michael-denyer/pstack-claude/pull/643 "dropped any line with one unusable entry without telling anyone"
  - Broke: Antigravity subagent role lines in the model sheet appeared enforced when the hook ignored them. Closed upstream by naming those roles explicitly in the session sheet output.
- https://github.com/google-antigravity/antigravity-cli/issues/1856 "Define a custom subagent in `.agents/agents/builder.md` with a pinned `model:` in YAML frontmatter"
  - Broke: pinning `model:` in Antigravity subagent frontmatter caused unoverridable HTTP `429 RESOURCE_EXHAUSTED` lockouts even when `invoke_subagent` passed `Model="inherit"`. Fixed in `tedy-kit` by compiling `tedy-reviewer` and `tedy-test-runner` with `model: inherit`.
- https://github.com/google-antigravity/antigravity-cli/issues/2194 "still lock users into four opaque tier tags (`inherit`, `pro`, `flash`, `flash_lite`)"
  - Broke: pinning `model: pro` downgraded subagents from stronger parent models (`Claude Opus` or `Gemini Neon`) to the fixed `pro` tier (`Hydrogen`). Fixed in `tedy-kit` by setting `model: inherit`.

## Lessons
- Auto-allow canonical read and preview invocations of registered plugin scripts through a strict argument-shape contract, with binary `allow` or `deny` decisions and zero `ask` outputs: touches `plugin/lib/script-contracts.mjs:1` and `plugin/lib/gate-dispatch.mjs:1`; gap closed in ADR 0067; low cost.
- Set `model: inherit` (never `model: pro`) in compiled Antigravity subagent frontmatter so `tedy-reviewer` and `tedy-test-runner` inherit the active parent model without tier downgrade or pinned-tier `429` lockouts: touches `plugin/lib/antigravity-build.mjs:89`; gap closed in ADR 0066; low cost.
- Replace unverified prose claims in ADRs with mechanical checks (`prior-art-sweep.mjs` receipts on `no social prior art:` / `no prior art:` lines and `## Decision` `plugin/...` path existence verification): touches `plugin/lib/prior-art.mjs:136` and `plugin/lib/prior-art-sweep.mjs:11`; gap closed in ADR 0066; low cost.
- Probe local CLI tool wire schemas against a `$0` loopback `127.0.0.1:0` `node:http` stub server (`compat-check.mjs --wire-probe`) with zero API credentials or token spend: touches `plugin/lib/compat-check.mjs:215`; gap closed in ADR 0076; zero API cost.
- Not taken: leaving Claude tool names uncompiled in `SKILL.md` and asking the model to load a runtime translation table at turn start (`agy-tools.md`); `antigravity-build.mjs` compiles native Antigravity tool names directly at zero session token cost.

## Follow-up on 2026-12-16

- https://github.com/michael-denyer/pstack-claude/blob/843f044e93e711ab78a4dbbf617570ca0873f676/plugins/pstack/pi/child.ts#L313 "process.kill(-pid, signal)"

Use the existing group termination helper on cancellation as well as timeout. The fixture uses a grandchild that ignores the first signal. Test for a late write after the parent exits.

## Follow-up on 2026-12-18 (`v1.0.0`, `e7a33843`)

- https://github.com/michael-denyer/pstack-claude/pull/697 "OMP refuses a `task` item for `poteto-agent` that has no `model` when the model sheet saves concrete role models."
  - Enforced fail-closed subagent model selection when a concrete model sheet is configured instead of silently falling back to the parent model.
- https://github.com/michael-denyer/pstack-claude/pull/764 "The eval set is maintainer tooling that nobody else runs, so it doesn't fit in the published repo."
  - Kept maintainer-only evals out of shipped plugin installs (matches `tedy-kit`'s `bundleCleanPluginDir` exclusion of `evals/` and `tests/`).

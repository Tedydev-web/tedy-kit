---
name: EveryInc/compound-engineering-plugin
pinned: https://github.com/EveryInc/compound-engineering-plugin/tree/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13
license: MIT
studied: 2026-12-04
channel: github
domains: platform, agent-skills, release
use-when: you package one agent plugin across Claude Code and Google Antigravity, or verify a new host's manifest, hook and tool contracts against its live binary
---

# EveryInc/compound-engineering-plugin

Studied on 2026-12-04 at `fc5b828b` while designing Google Antigravity (`agy` and `agy acp`) support for `tedy-kit`. The repository maintains a canonical Claude Code plugin and compiles or stages native bundles for Antigravity, Codex, Cursor, OpenCode and Copilot, backed by a written empirical-probing rule after client-rendered or lagging docs misled two research passes.

## Evidence
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/solutions/conventions/antigravity-target-empirical-format-verification.md#L37-L38 "treat the installed binary as the authoritative format spec and probe it empirically before writing converter code."
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/solutions/conventions/antigravity-target-empirical-format-verification.md#L63 "Defer, don't guess, on anything the probe can't confirm."
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/specs/antigravity.md#L27 "Antigravity checks `.antigravity-plugin/plugin.json` first, falling back to root `plugin.json`."
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/specs/antigravity.md#L99 "`PreToolUse` and `PostToolUse` wrap handlers in `{ matcher, hooks }`; `SessionStart`, `PreInvocation`, `PostInvocation`, and `Stop` take flat handler arrays."
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/specs/antigravity.md#L100 "Native plugins do **not** stage `hooks/hooks.json` or load `commands/`."
- https://github.com/EveryInc/compound-engineering-plugin/blob/fc5b828b43fbed47dc05e07dd9d1967b0b1bce13/docs/specs/antigravity.md#L104 "The interactive blocking-question tool exposed to agents is **`ask_question`**."

## Issues and changelog
- https://github.com/EveryInc/compound-engineering-plugin/issues/1672 "converting commands named `review.docs` and `review-docs` emits two commands named `review-docs`"
  - Broke: flattening namespaced commands into a single `skills/` folder collided when two sources normalized to the same kebab-case directory name. Open upstream; avoided in `tedy-kit` by prefixing every generated skill and agent with `tedy-` (`tedy-dev`, `tedy-reviewer`) and asserting unique names in tests.
- https://github.com/EveryInc/compound-engineering-plugin/issues/1879 "The `antigravity` cross-model route never completes on a signed-in machine."
  - Broke: launching `agy acp` against an isolated `--gemini-dir` (`GEMINI_HOME`) missed customizations and state stored only under `~/.gemini`. Closed upstream; handled in `tedy-kit` by syncing `~/.gemini/config/plugins/tedy` and linking T3 Code's `--gemini-dir` `config/plugins` and `GEMINI.md` in `profile.mjs` and `release.mjs`.

## Lessons
- Probe the installed `agy` and `agy acp` binary on throwaway fixtures before writing converter or adapter code, because static docs lagged on `PostToolUse` `result` and hook exit codes: touches `plugin/lib/antigravity-hook.mjs:1` and `plugin/lib/antigravity-build.mjs:1`; gap closed in ADR 0065; low cost.
- Native Antigravity plugins read `<plugin-root>/hooks.json` (named-group format, flat arrays on `SessionStart` and `Stop`) and never stage `hooks/hooks.json`: touches `plugin/lib/antigravity-build.mjs:1`; gap closed in ADR 0065; low cost.
- Prefix generated skill and agent names (`tedy-*`) so kebab-case skill folders never collide with user or third-party skills in `~/.gemini/config/`: touches `plugin/lib/antigravity-build.mjs:1`; gap closed in ADR 0065; low cost.

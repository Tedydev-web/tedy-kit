---
name: flavien-ia/claude-plugin-port
pinned: https://github.com/flavien-ia/claude-plugin-port/tree/62b28d0acd40493fb50dea3b8810b88c34acdcd7
license: MIT
studied: 2026-12-04
channel: github
domains: platform, guardrails, release
use-when: you compile a Claude Code plugin into a native Google Antigravity bundle, pass hook event names via argv, or swap installed plugin directories without duplicate discovery
---

# flavien-ia/claude-plugin-port

Studied on 2026-12-04 at `62b28d0a` (`v0.6.0`). A multi-target converter that compiles Claude Code plugins into native bundles for Google Antigravity, Codex and OpenCode. Its commit history (`bdf056f`) and tests (`test/converter.test.mjs`) surface three operational traps in Antigravity plugin packaging: self-inspecting scripts that crash when `.claude-plugin/plugin.json` is absent from the built bundle, hook payloads that omit `hookEventName` unless passed on `process.argv[2]`, and backup folders inside `~/.gemini` that Antigravity scans as duplicate plugins.

## Evidence
- https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/antigravity.mjs#L81-L84 "command: `node ${GUARD_FILE} ${event}`,"
- https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/antigravity.mjs#L189 "const event = process.argv[2] || input?.hookEventName"
- https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/antigravity.mjs#L191 "const cwd = input.toolCall?.args?.Cwd || input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) || process.cwd();"
- https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/test/converter.test.mjs#L607 "Antigravity never loads the backup"
- https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/targets/antigravity.mjs#L75-L76 "If the plugin was switched off before, turn it back on in Antigravity (Customizations, Plugins, ${src.name})."

## Issues and changelog
- Changelog `0.5.1` (`bdf056f`): scripts copied into a compiled Antigravity bundle crashed at runtime when reading `.claude-plugin/plugin.json` relative to their own folder because native Antigravity bundles use root `plugin.json` (`agy plugin validate` warns on `.claude-plugin/`). `tedy-kit` hit the exact crash in `profile.mjs doctor` (`v0.40.0`) and resolves the canonical Claude source via `known_marketplaces.json` or `TEDY_RELEASE_DIR`.
- Changelog `0.6.0` (`62b28d0a`): added explicit `${event}` argv passing in `hooks.json` and `args.Cwd` precedence on `run_command` calls.

## Lessons
- Self-checking scripts inside a compiled Antigravity bundle must resolve the canonical Claude source outside the bundle instead of assuming `.claude-plugin/plugin.json` and `hooks/hooks.json` sit beside them: touches `plugin/lib/antigravity-build.mjs:216`, `plugin/lib/profile.mjs:162` and `plugin/lib/host-tools-check.mjs:44`; gap closed in ADR 0066; low cost.
- Pass the hook event name on `argv[2]` in `hooks.json` and prefer `toolCall.args.Cwd` for `run_command` working directory resolution: touches `plugin/lib/antigravity-build.mjs:140` and `plugin/lib/antigravity-hook.mjs:65`; gap closed in ADR 0066; low cost.
- Keep temporary stage and backup directories out of `~/.gemini/config/plugins/` during bundle swaps so concurrent `agy` startups never scan duplicate plugins: touches `plugin/lib/antigravity-build.mjs:182`; gap closed in ADR 0066; low cost.

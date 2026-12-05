# 0066: Cross-host Antigravity hardening and mechanical prior-art sweep receipts close ten runtime gaps and prevent unbacked ADR claims

Status: accepted 2026-12-04 (user decisions: execute all ten community-dissected fixes across `v0.41.0`; enforce mechanical `sweep-receipt:` and `## Decision` `plugin/...` path checks from ADR 0066 onward). Refines [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md). Amended and extended by [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md), [ADR 0068](0068-semantic-antigravity-compilation-compaction-role-recovery-dual-host-metrics-and-live-contract-smoke.md), and [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md) (`prior-art-sweep.mjs` v2 honest channel health and SSRF protection).

## Context

After `v0.40.0` shipped initial Antigravity (`agy` and T3 Code `antigravity-acp`) support in ADR 0065, a multi-channel community and open-source audit across `flavien-ia/claude-plugin-port`, `arthurcavallari/agy-plugin-porter`, `vshulcz/deja-vu`, `agent-sh/agnix`, `michael-denyer/pstack-claude`, `grafana/agento11y` PR `#1176`, 25 `google-antigravity/antigravity-cli` issues, X, Reddit and local `AgentKit` exposed ten concrete defects in `v0.40.0` plus two governance loopholes in `prior-art.mjs`:

1. **Bundled self-check crash (`claude-plugin-port` `bdf056f`).** Running `profile.mjs doctor` from `~/.gemini/config/plugins/tedy/scripts/profile.mjs` threw `ENOENT` on `.claude-plugin/plugin.json` and `hooks/hooks.json`, and `review-run-gate` pointed at `skills/review-pr/` instead of `skills/tedy-review-pr/`.
2. **Untrusted workspace hook aliases and CLI settings paths (`agnix` + `antigravity-cli#1400`).** Antigravity discovers workspace customizations under `.agents/`, `.agent/`, `_agents/`, `_agent/` and `.antigravity-plugin/`, running `.agents/hooks.json` in `agy -p` and `agy acp` without a trust prompt, and stores CLI permissions under `~/.gemini/antigravity-cli/settings.json`.
3. **Subagent model pinning, O(1) descriptors, compact transcripts, Desktop IDE tools and `Stop` loop guards.** Pinning `model: pro` caused tier downgrades (`#2194`) and unoverridable `429 RESOURCE_EXHAUSTED` lockouts (`#1856`) while omitting `grep_search`/`find_by_name`/`list_dir` triggered anxious whole-file reads (`leoshen0`); `deja-vu` proved Antigravity writes O(1) `<brain>/<parentId>/.system_generated/subagents/<subId>.json` descriptors, double-encodes compact `transcript.jsonl` `args` strings, and emits Desktop IDE tool names (`view_file`, `read_many_files`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`) and `file://` URIs; and `#1923` proved `continuationActive` stays `false` when `executionNum` reaches `1`.
4. **Unbacked `no social prior art:` lines and unchecked `## Decision` file claims.** `prior-art.mjs` accepted any hand-typed `no social prior art:` string without verifying that discovery tools ran, and `kit-checks.mjs` skipped `docs/adr/` so ADR 0065 could name unimplemented guard paths without failing `npm test`.

## Decision

1. **Compiled Antigravity scripts resolve canonical Claude source cleanly and stage outside `config/plugins/`.** `plugin/lib/antigravity-build.mjs` exports `resolveClaudeSource` (checking `known_marketplaces.json` and `TEDY_RELEASE_DIR`), stages swaps under `.tedy-staging` outside `~/.gemini/config/plugins/`, strips `argument-hint:` in compiled skills, quotes agent `description` YAML strings, sets `model: inherit` on `tedy-reviewer` and `tedy-test-runner` (adding `grep_search`, `find_by_name`, `list_dir` and `call_mcp_tool` to `tedy-reviewer` while `reviewerAllowsTool` blocks non-Figma MCP calls), writes `~/` portable paths in `~/.gemini/GEMINI.md`, and recursively measures `@[label](path)` imports. `plugin/lib/profile.mjs`, `plugin/lib/host-tools-check.mjs`, `plugin/lib/session-hooks.mjs` and `plugin/gates/review-run-gate.mjs` fall back cleanly to bundled Antigravity paths (`hooks.json` and `skills/tedy-review-pr/references/checkout.md`).
2. **Guard paths and sparse PR checkouts cover `antigravity-cli` and all four workspace customization aliases.** `plugin/gates/profile-guard-gate.mjs` guards `~/.gemini/antigravity-cli/{settings.json,settings.local.json,keybindings.json,plugins,skills}`, `~/.gemini/config/{skills,agents}`, and workspace `{.agents,.agent,_agents,_agent}/{hooks.json,mcp_config.json,plugins.json,skills.json,rules.json,hooks/,plugins/}` plus `.antigravity-plugin/`. `plugin/lib/review-worktree.mjs`, `plugin/skills/review-pr/references/checkout.md`, `plugin/lib/pushed-claude-settings.mjs` and `plugin/lib/project-discover.mjs` cover `.mcp.json`, `mcp_config.json`, `.agent/`, `_agents/`, `_agent/` and `.antigravity-plugin/`.
3. **`antigravity-hook.mjs` and `hook-io.mjs` normalize CLI, ACP and Desktop IDE contracts and fail closed.** `hooks.json` passes the event name on `argv[2]`; `plugin/lib/antigravity-hook.mjs` strips UTF-8 BOM, catches uncaught exceptions to emit JSON `deny` at exit `0`, denies blank tool names, reads O(1) `.system_generated/subagents/<subId>.json` descriptors before `<state>/agy-subagents/` and bounded parent-transcript tails, checks every path in `read_many_files`, normalizes Desktop IDE edit/write/read tools, `file://` URIs, stringified `call_mcp_tool` `Arguments`, `args.Cwd` and `.git` `workspacePaths`, rewrites `PreToolUse` reasons for Antigravity, and skips `Stop` nudges when `Number(raw?.executionNum ?? 0) > 0`. `plugin/lib/hook-io.mjs` unwraps double-encoded compact `transcript.jsonl` arguments and accepts IDE tool-result step types.
4. **`prior-art.mjs` and `prior-art-sweep.mjs` enforce multi-channel receipts and existing `## Decision` `plugin/...` paths.** `plugin/lib/prior-art-sweep.mjs` (`plugin/scripts/prior-art-sweep.mjs`) runs multi-channel probes (`gh search`, `agent-reach`/`opencli`, `last30days --plan`) and emits a deterministic `sweep-receipt: sha256:<hash> (<channels>, <n> hits)` token. From ADR `0066` onward (`FIRST_SWEEP_ADR`), `plugin/lib/prior-art.mjs` rejects `no prior art:` or `no social prior art:` lines lacking a `sweep-receipt:` line, requires at least two channels when sources are listed, and from ADR `0065` onward (`FIRST_SURFACE_ADR`) verifies that every concrete backticked `plugin/...` path in `## Decision` exists in the repository.

## Consequences

- `node ~/.gemini/config/plugins/tedy/scripts/profile.mjs doctor` passes `0` errors alongside the canonical checkout, `agy plugin validate --strict --json` reports `0` findings, and CLI, Desktop IDE and T3 Code ACP share identical fail-closed enforcement.
- Future ADRs cannot bypass multi-channel discovery with hand-typed `no social prior art:` lines or claim unimplemented `plugin/...` files in `## Decision` without failing `npm test`.

## Prior art

- flavien-ia/claude-plugin-port (MIT, studied 2026-12-04, via github)
  - card: claude-plugin-port
  - https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/antigravity.mjs#L189 "const event = process.argv[2] || input?.hookEventName"
  - Lesson: compiled Antigravity bundles crash if runtime scripts assume `.claude-plugin/plugin.json` sits beside them (`bdf056f`), drop `PreToolUse` when `hookEventName` is omitted unless passed on `argv[2]`, and load duplicate plugins if backup directories sit inside `~/.gemini/config/plugins/`.
  - Taken: `resolveClaudeSource`, `argv[2]` event names in `hooks.json`, `args.Cwd` precedence, and `.tedy-staging` outside `config/plugins/`.
- arthurcavallari/agy-plugin-porter (MIT, studied 2026-12-04, via github)
  - card: agy-plugin-porter
  - https://github.com/arthurcavallari/agy-plugin-porter/blob/4c798f0596f0dbc9841fdaefcbaf95050a90333e/scripts/hook-shim.mjs#L67-L71 "tool_input: typeof rawArgs === 'string' ? (parseJson(rawArgs.trim()) ?? {}) : (rawArgs ?? {}),"
  - Lesson: `call_mcp_tool` can pass stringified JSON `Arguments`, `{}` or empty stdout on `PreToolUse` acts as a silent `deny` (#2136), and `Stop` hooks loop on `agy 1.5.18+` unless guarded on `0`-based `executionNum > 0` (#1923).
  - Taken: JSON `Arguments` parsing (failing closed on invalid JSON), explicit `PreToolUse` decisions, UTF-8 BOM stripping, and `Number(raw?.executionNum ?? 0) > 0` in `handleStop`.
- vshulcz/deja-vu (MIT, studied 2026-12-04, via github)
  - card: deja-vu
  - https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L1473-L1480 "antigravityArg reads one call argument. On disk each value is JSON"
  - Lesson: Antigravity writes O(1) `.system_generated/subagents/<id>.json` descriptors, double-JSON-encodes compact `transcript.jsonl` `args` values, and emits Desktop IDE legacy tool names and `file://` URIs.
  - Taken: O(1) descriptor lookup, compact `transcript.jsonl` string unwrapping, non-`GENERIC` result step support, and Desktop IDE tool/`file://` normalization.
- agent-sh/agnix (MIT OR Apache-2.0, studied 2026-12-04, via github)
  - card: agnix
  - https://github.com/agent-sh/agnix/blob/5b6ae3aafccb1158cd91f2c4eb83d394e45ab587/crates/agnix-core/src/file_types/native.rs#L406 "pub(crate) const AGY_PROJECT_FOLDERS: &[&str] ="
  - Lesson: Antigravity loads workspace hooks and configs from four folder aliases (`.agents`, `.agent`, `_agents`, `_agent`) and executes `.agents/hooks.json` in headless `-p` and `agy acp` without a trust prompt (#1400), while CLI permissions live under `~/.gemini/antigravity-cli/settings.json`.
  - Taken: guard and sparse-exclude all four aliases plus `.antigravity-plugin/`, guard `~/.gemini/antigravity-cli/`, strip `argument-hint:`, quote agent `description`, and recursively measure `~/...` `@[label](path)` imports.
- michael-denyer/pstack-claude (MIT, studied 2026-12-04, via github)
  - card: pstack-claude
  - https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/plugins/pstack/skills/poteto-mode/references/agy-tools.md#L42 "Passing `pro`, `flash`, or `flash_lite` routes subagents to fixed tier models instead of the parent session's active model."
  - Lesson: pinning `model: pro` downgrades subagents (#2194) and risks unoverridable tier `429` lockouts (#1856), and prose obligations rot unless checked mechanically (`tools/runtimes.mjs`).
  - Taken: `model: inherit` on compiled subagents, plus mechanical `sweep-receipt:` and `## Decision` `plugin/...` path checks in `prior-art.mjs`.
- leoshen0 (public post, studied 2026-12-04, via x)
  - https://x.com/i/status/2123861275486945745 "31 个会话里，首次编辑前的平均上下文就有 124.7k"
  - Lesson: Antigravity's built-in prompt drives parallel whole-file pre-reads (124.7k average tokens before first edit across 31 sessions) when narrow search tools are missing or unused.
  - Taken: expose `grep_search`, `find_by_name` and `list_dir` in `tedy-reviewer.md` alongside `rg`/`fd` rules in `shared-core.md`.
- u/Sim_Check on r/GoogleAntigravityCLI (public post, studied 2026-12-04, via reddit)
  - https://www.reddit.com/r/GoogleAntigravityCLI/comments/1xeci59/i_built_agentbridge_lossless_session_handoff/ "Claude knew nothing about what Antigravity had just planned or modified, and Antigravity had no awareness of what Claude had touched."
  - Lesson: engineers alternating between Claude Code and Antigravity lose pending state and conventions when each host keeps a separate rule and draft store.
  - Taken: share one `~/.config/tedy` profile, `plans/drafts/` pending queue (`SessionStart`), and `tedy-kit-release` tag across both hosts.

position: enforcement-gates conforms

---
name: thedotmack/claude-mem
pinned: https://github.com/thedotmack/claude-mem/tree/e22c58353b950b15e6e16d98719801224840f046
license: Apache-2.0
studied: 2026-12-18
channel: github
domains: agent-skills, platform, security, cost
use-when: you design a hook that injects context at SessionStart, a hook that must never break the session, or a redactor for hook logs
---

# thedotmack/claude-mem

Code-level dissection for agenda row Q24 (memory plugin, hook output), with one claim for Q07 (cache prefix). It complements the private note `observer-memory-plugins-cost-ops-privacy-failures.md`, which covers cost and ops failures from the tracker; this card does not repeat that. Pinned at tag v16.0.1 (published 2026-11-19), commit e22c583, Apache-2.0. `NOTICE`, `docs/license.md` and `docs/ip-boundary.md`, fetched at the pin, put the core, CLI, Claude Code adapter, tests and public docs under Apache-2.0. Only hosted and team features are reserved, and none of them is quoted here, so line-level quotes with attribution are allowed. claude-mem is a hook set plus a local Bun HTTP worker. Hooks hand every tool call to the worker. An observer LLM turns the calls into observations stored in SQLite with FTS5, and Chroma adds vector search. SessionStart injects a timeline index of at most 10,000 characters, and a three-step MCP search (index, timeline, details) fetches the rest on demand. The owner's stated reason is "progressive disclosure": an index first, because the agent knows better than the plugin what is relevant. Two defaults matter more than the README suggests. Secret redaction is opt-in and off by default, so only `<private>`-style tag stripping is always on. A PreToolUse gate, on by default, can deny a whole-file Read of a file that has memory. The conditions include the file being inside the workspace and the tree-sitter CLI being loadable.

Budget, stated plainly: 8 files read in full or in large ranges (`plugin/hooks/hooks.json`, `src/cli/hook-command.ts`, `src/cli/handlers/context.ts` lines 118-415, `src/cli/handlers/observation.ts`, `src/cli/spool-hook-event.ts`, `src/utils/tag-stripping.ts` lines 1-219, `src/utils/redaction.ts` lines 1-60 and 296-319, `plugin/skills/handoff/SKILL.md`). About 12 more files were sampled only by `rg` or `sed` ranges: README, progressive-disclosure.mdx, CHANGELOG, SettingsDefaultsManager, ContextBudget, hook-constants, live-observer-event, session-init, file-context, post-compact, preload.ts, bunfig.toml and mem-search SKILL.md. Claims from sampled files are marked "sampled". 10 closed issues were read: 9 are the top closed issues by comments that bear on hooks, and #3161 was picked because the code cites it. The bodies of 2 merged PRs (#3878, #3168) were read to confirm fixes.

## Evidence

Problem and architecture (Q1)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/public/progressive-disclosure.mdx#L20 "The Problem: Context Pollution"
  - Sampled. The doc contrasts a 35,000-token upfront dump, about 6% of it relevant, with an index-first approach.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/public/progressive-disclosure.mdx#L579-L586 "We can't know what's relevant better than the agent"
  - The owner's stated reason for an index first and no smart pre-fetch.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/README.md#L286 "each agent event runs one shell-free command, such as `claude-mem hook claude-code <event>`"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/README.md#L287 "a local HTTP service managed by Bun. It takes tool activity from the hooks, runs the observer"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/README.md#L314 "The ratio is not a measured recall or end-to-end saving"
  - The owner now concedes the "~10x" claim is a size ratio, not a measured saving (#4138).

Lifecycle wiring (Q2)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L3-L5 "./hooks-module.js"
  - The `modules` key loads a built `hooks-module.js` (an auto-clear controller, among others); that module was not read. A second manifest, `plugin/hooks.json`, launches the worker with Bun; which host reads it was not determined.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L7-L16 ""shell": "bash","
  - The Setup hook (`claude --init` or `--maintenance`) runs a bash version check with a 300 s timeout. It is the only hook that still uses a shell.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L51-L59 ""${CLAUDE_PLUGIN_ROOT}/scripts/ensure-launcher.cjs""
  - The third SessionStart hook runs on startup only. It is synchronous, with a 180 s timeout, the largest blocking budget in the file. `ensure-launcher.cjs` was not read.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L20-L33 ""matcher": "startup|resume|clear|compact","
  - Worker start: async, timeout 60 s. It runs on every source, resume included.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L36 ""matcher": "startup|clear|compact","
  - Context injection: synchronous, timeout 60 s. It runs on clear and compact, and deliberately not on resume.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L64-L75 ""session-init""
  - UserPromptSubmit: synchronous, timeout 15 s. It records the prompt. Per-prompt semantic injection exists but is off by default (see below).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L80-L93 ""async": true"
  - PostToolUse and PostToolUseFailure, matcher `*`, timeout 120 s, async. This is the capture path.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L118 ""matcher": "Read|^read_file$|^Bash$|^Grep$|^Glob$|^memory_search$|^memory$|^mcp__.+__memory_search$","
  - PreToolUse file-context: synchronous, timeout 15 s. It adds a file's observation timeline as context, or denies the Read (see Q5).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L142-L145 ""summarize""
  - Stop summarize, SubagentStop and SessionEnd are all async. The Stop hook never returns context to the model.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/live-observer-event.ts#L16-L18 "it keeps a process-exit margin under Claude Code's 15 s hook timeout"
  - Sampled. Each internal timeout is clamped under the shortest host timeout.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/observation.ts#L21-L28 "const SERVER_OBSERVATION_TIMEOUT_MS = 2_000;"
  - The comment above it derives the value from Codex's 5 s wire timeout and measured startup costs.

Context injected, when, and the size bound (Q3)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/services/context/ContextBudget.ts#L9 "export const CONTEXT_OUTPUT_LIMIT = 10_000;"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L201-L202 "one character over and the host replaces all of it with a stub."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L236-L238 "return Math.max(0, limit - notices.length - (notices ? 2 : 0));"
  - The body's room subtracts every notice and the blank line that joins them, so the whole field is measured, not each part.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L259-L266 "Recent context omitted because it exceeds the session output limit. Use memory search to retrieve it."
  - An oversize body is replaced whole by a notice that names what to do. It is never cut inside an entry.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L148-L152 "The kept text starts after the first line break"
  - The user-visible `systemMessage` drops whole lines from the oldest end, so it still ends on the newest entry.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L357-L362 "A fresh timeline would change its prompt prefix and invalidate the cache."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/context.ts#L366-L372 "Honor CLAUDE_MEM_EXCLUDED_PROJECTS on the inject/read path too."
  - The exclusion list was first honoured only on write, so an excluded `~` still got a dump on every session.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/shared/SettingsDefaultsManager.ts#L690 "CLAUDE_MEM_SEMANTIC_INJECT: 'false',"
  - Sampled. Its comment calls per-prompt injection "experimental, disabled by default"; the gate is at `src/cli/handlers/session-init.ts` line 368.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/post-compact.ts#L5-L8 "PostCompact output cannot carry additionalContext, so the"
  - Codex only: PostCompact marks the thread, and the next eligible hook re-injects the timeline.

Edge cases (Q4)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L6-L7 "stall or break the agent's session, so every failure path exits gracefully."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L178-L182 "This path used to exit 2, which Claude Code reads as "block":"
  - Every unexpected error now yields a no-op envelope and exit 0, plus one stderr diagnostic line and telemetry.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L164-L167 "transient worker errors exit 0 to avoid"
  - Missing worker: exit 0. A consecutive-failure counter emits one notice only after a threshold, default 3 (CHANGELOG line 2172).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L136-L139 "We BUFFER stderr during handler execution so that unsolicited writes from"
  - Third-party stderr cannot leak into model context or flag the hook as an error (#2292, #611).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L109-L111 "#3106: env opt-out for the high-frequency tool hooks."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L44-L52 "Codex's strict SessionStart validator rejects as "invalid session start"
  - Even the no-op reply carries a minimal valid `hookSpecificOutput`, because one host rejects a bare `{continue:true}`.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/hook-command.ts#L90-L92 "land (≤ 250 ms) so the drain starts now — process.exit would kill it."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/spool-hook-event.ts#L168-L174 "Never spawns a worker, never rejects, and its outcome"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/spool-hook-event.ts#L175-L178 "A nudge still in flight is shared"
  - Concurrency: one shared in-flight nudge per process. Burst events do not fan out HTTP calls.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/spool-hook-event.ts#L219-L223 "live handoff; only non-inference metadata goes to disk."
  - Derived, not traced: observations go over a live HTTP handoff and are not spooled, so a tool call made while the worker is down is probably not captured. The worker-side drain was not read.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/observation.ts#L61-L63 "if (isRecursiveMemoryTool(toolName)) {"
  - The plugin does not observe its own memory tools, so no feedback loop forms.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/observation.ts#L79-L82 "drop subagent observations BEFORE any worker HTTP call or provider"
  - Large fan-out: subagent tool calls are dropped before any spend (#2736).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/hooks/hooks.json#L14 "command -v cygpath >/dev/null 2>&1"
  - Windows: Git Bash paths are converted with cygpath. Timeouts are multiplied by 1.5 on win32 (`src/shared/hook-constants.ts` line 19, sampled).
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/tests/preload.ts#L8-L12 "Data-dir tripwire (Phase 6, worker-restart plan): no test may ever touch the"
  - Sampled. It is registered globally through `bunfig.toml` line 7, so no test file can skip it. It pins `CLAUDE_MEM_DATA_DIR` to a temp directory before any module freezes its paths.

Privacy and redaction (Q5)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/tag-stripping.ts#L5-L12 "'system-reminder',"
  - Always on: it strips `private`, its own `claude-mem-context` and host `system-reminder` and `persisted-output` blocks. Re-injected context is therefore never stored again. Derived: the read covered the stripper, not every ingest call site; the comment at lines 177-180 claims it is "the single choke point".
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/tag-stripping.ts#L37-L39 "A tag is removed only when a real close exists, so an unclosed"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/tag-stripping.ts#L177-L181 "The single choke point for opt-in secret redaction (CLAUDE_MEM_REDACT_*):"
- https://github.com/thedotmack/claude-mem/blob/b1887292f0eb8026d74f7c23f32c1ca879291e70/src/utils/redaction.ts#L106 "const ESCAPED_WHITESPACE_OR_WORD_BOUNDARY ="
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/shared/SettingsDefaultsManager.ts#L681 "CLAUDE_MEM_REDACT_ENABLED: 'false',"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/redaction.ts#L307-L309 "if (!config.enabled || input.length === 0) {"
  - Derived from the two lines above: with the default settings, vendor-key redaction, including `redactForLog` on hook logs (observation.ts lines 65-66), returns its input unchanged. CHANGELOG entries such as "removed before storage" (line 423) describe the behaviour only when the opt-in is on.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/redaction.ts#L140 "{ name: 'url_credentials',"
  - The full pattern list runs from line 116: URL userinfo passwords first, then AWS, GitHub, OpenAI and Anthropic, Slack, JWT, PEM, Stripe, Google, GitLab, npm and about 30 more vendors.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/redaction.ts#L42-L45 "stalled the synchronous capture path for seconds on padded output."
  - Whitespace inside lookbehinds is bounded to `\s{0,8}` to avoid quadratic scans.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/utils/redaction.ts#L299-L316 "Redaction fails closed: a field over the cap is replaced whole by an"
  - A field over 1M chars becomes `<redacted type='oversize'/>` and is not stored unscanned.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/shared/SettingsDefaultsManager.ts#L659 "CLAUDE_MEM_FILE_READ_GATE_ENABLED: 'true',"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/cli/handlers/file-context.ts#L446-L453 "permissionDecision: 'deny',"
  - Sampled. A memory plugin denies the host's whole-file Read and routes to its own `smart_outline`. CHANGELOG line 1987 says the gate fails open when the worker is slow.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/src/shared/SettingsDefaultsManager.ts#L570 "CLAUDE_MEM_SKIP_TOOLS: 'ListMcpResourcesTool,SlashCommand,Skill,TodoWrite,AskUserQuestion',"

Skills and markdown (Q7)
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/handoff/SKILL.md#L10 "The handoff adds what that timeline cannot"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/handoff/SKILL.md#L32 "A fresh agent that skips this section will repeat the same mistakes."
  - The section is "What Has Been Tried (and Why It Failed)", which the skill marks as the most important.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/handoff/SKILL.md#L44 "Write the handoff for a fresh Claude, not for the user."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/handoff/SKILL.md#L119 "is a scratch file: don't commit it"
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/mem-search/SKILL.md#L37 "NEVER fetch full details without filtering first"
  - Sampled. The cost of each step is stated in tokens inside the instruction, so the agent can weigh it.

## Issues and changelog
- https://github.com/thedotmack/claude-mem/issues/3161 "exit 2 from a Stop hook blocks the stop"
  - Broke: once the worker was unreachable N times, the fail-loud path exited 2 on Stop, and the agent re-woke in an endless loop that burned tokens. Fixed: PR #3168, merged 2026-09-30, then CHANGELOG 13.29.0 "Hooks never block a session". The issue itself was closed as not planned and consolidated into #3605, which is still open.
- https://github.com/thedotmack/claude-mem/pull/3168 "the summarize handler never exits 2."
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/CHANGELOG.md#L2172 "No claude-mem hook exits 2 any more"
- https://github.com/thedotmack/claude-mem/issues/3857 "kills the worker, respawns it from the very same file"
  - Broke: v13.24.0 bumped the manifest but shipped the 13.23.1 bundle. The hook's version check then killed the worker on every event, and nothing was stored. Fixed: PR #3878, merged 2026-09-05, rebuilt and committed the bundles.
- https://github.com/thedotmack/claude-mem/pull/3878 "Commits rebuilt bundles so marketplace/git match the manifest"
- https://github.com/thedotmack/claude-mem/issues/611 "removed user facing message until they address it officially"
  - Broke: an informational `console.error` banner with exit code 3 made Claude Code v2.1.1 show the SessionStart hook as "error". Fixed: in 9.0.2 the banner was removed (owner comment). The stderr buffer in hook-command.ts lines 136-142 is the later general fix.
- https://github.com/thedotmack/claude-mem/issues/692 "Resolved in v9.0.17 — bun-runner.js discovers Bun across all platforms (PR #827)."
  - Broke: hooks silently did nothing while the worker looked healthy, because hooks could not find Bun. Fixed: the owner says v9.0.17, but PR #827 shows no merge, so the landing commit was not identified. A user reported the summary still missing on v9.1.1.
- https://github.com/thedotmack/claude-mem/issues/609 "The root cause is isProjectRoot() not properly detecting subdirectories within git repos."
  - Broke: the plugin wrote CLAUDE.md files into every directory it touched. Fixed: closed as a duplicate of #793 (closed completed 2026-02-24). PR #834 is not merged, so the landing commit was not identified.
- https://github.com/thedotmack/claude-mem/issues/697 "causing Python's import system to find the empty local folder instead of the real package."
  - Broke: the same writer recreated parent directories relative to cwd and shadowed an editable Python package. Fixed: closed as a duplicate of #793.
- https://github.com/thedotmack/claude-mem/issues/681 "Windows Terminal popup regression is tracked in #997."
  - Broke: blank console windows flashed on every hook. Fixed: closed as a duplicate of #997; nothing read ties #1057 to it.
- https://github.com/thedotmack/claude-mem/issues/2869 "added `windowsHide` to every remaining live Windows spawn path"
  - Broke: `"shell": "bash"` hooks under VS Code on Windows flashed a console on every tool use. Fixed: the v13.12.2 sweep added windowsHide to every remaining spawn (tracked in #2965), and the per-event hooks now run the `claude-mem` launcher with no shell (README line 357). The Setup hook still uses bash.
- https://github.com/thedotmack/claude-mem/issues/380 "The worker is now started directly from hooks.json instead of through PowerShell spawn"
  - Broke: on Windows 11 the worker failed to start on port 37777. Fixed per the owner in 8.1.0; a user still saw it on 8.2.2.
- https://github.com/thedotmack/claude-mem/issues/701 "Process leak regression is tracked in #1010."
  - Broke: 209 orphaned `claude` processes in 29 hours, using 2.5-3.5 GB of RAM. Fixed: closed as a duplicate of #1010.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/CHANGELOG.md#L2096 "Reinjecting newly rendered startup context changed the conversation's prompt prefix and disrupted prompt-cache reuse."
  - 13.30.1 (#4423): no context injection on resume. This is the owner's claim. No measurement was cited in the lines read.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/CHANGELOG.md#L897 "so SessionStart context stays under Claude Code's 10,000-character limit (#5441"
  - Broke: notices added after the body was fitted pushed the field over the cap, and the host replaced the whole field with a saved-to-disk stub (#5079, cited at context.ts line 127). Fixed: notices are now reserved before fitting.
- https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/docs/CHANGELOG.md#L1987 "It fails open: a slow or missing worker never blocks a Read."

## Lessons
- Redact the secret shapes the kit misses before they reach the gate log: touches plugin/lib/api-request.mjs:13-16; gap; low cost. Taken in 5f193b1.
- Bound the whole SessionStart field, notices and separators included: touches plugin/lib/session-hooks.mjs:182; gap, small; low cost.
- Enforce test isolation at the runner, not by convention: touches package.json:9 and plugin/tests/test-isolation.mjs:6-15; gap, enforcement only; low cost.
- Carry "what was tried and why it failed" across compaction or a fresh session: touches plugin/lib/session-hooks.mjs:127 and the role skills; gap; medium cost (needs an eval).
- Measure the resume cache-prefix claim before touching the deliberate `resume` trigger: touches plugin/hooks/hooks.json:75; open question; medium cost (measurement).
- Re-inject on `/clear`: touches plugin/hooks/hooks.json:75 and 75; gap, theoretical; low cost, user decision.
- Fail-open session hooks that never exit 2: plugin/lib/session-hooks.mjs:61-58, 116-122 and 169-177; overlap; none.
- Per-prompt injection stays off: plugin/hooks/hooks.json has no UserPromptSubmit entry; overlap with ADR 0014; none.
- Not taken: The worker plus observer-LLM capture architecture: the private note's cost and ops record (#3497, #2336, #3012) stands, and this read adds #3857 (a version-mismatch kill loop), #701 (orphaned processes) and #380 (a worker that would not start). The kit has no background service, by design.
- Not taken: A PreToolUse gate that denies whole-file Reads when memory exists (`CLAUDE_MEM_FILE_READ_GATE_ENABLED` defaults to true): a third-party plugin overriding the host's tool permission. Record it as a confound: a kit reviewer's Read can be denied wherever claude-mem is installed.
- Not taken: Async hooks: every kit hook either gates (it must be sync to block) or returns model context, so none can go async. The context-returning hooks are push-report (plugin/lib/push-report.mjs:90), the Stop nudge and both SessionStart hooks.
- Not taken: An env kill switch for the tool hooks (#3106): kit gates fail closed by design (`onFailure: "block"`), and a switch would bypass them. The kit already has a scoped `infra-off` kill file for its runner (plugin/lib/state-dir.mjs:10).
- Not taken: A no-op envelope for strict host validators (hook-command.ts:44-58): `tedy-kit` emits host-specific hook envelopes directly (`gate-dispatch.mjs` for Claude Code, `antigravity-hook.mjs` for Antigravity, `codex-hook.mjs` for Codex).
- Not taken: Bundle-version guards (#3857): the kit ships plain `.mjs` with no build step. Its reload hint on the hooks.json mtime (plugin/lib/session-hooks.mjs:118-112) already covers stale hooks.
- Not taken: Windows spawn hardening (cygpath, windowsHide, 1.5x timeouts): I am assuming the kit does not target Windows today. If it ever does, #2869 and #681 are the checklist.
- Not taken: Stripping its own injected tags before storage: the kit stores no transcript content except a redacted 120-char tail in the Stop nudge log, so there is no loop to break.
- Not taken: The `HANDOFF.md` file convention itself: the kit's drafts live in `plans/drafts/` (rule 20). Only the section wording is worth taking (lesson 4).

## Follow-up on 2026-12-16

- https://github.com/thedotmack/claude-mem/blob/780b7497788f33795acdf4b7cb9d6c985760dbc0/src/cli/adapters/antigravity-cli.ts#L244 "pairing === invocationPairing"
- https://github.com/thedotmack/claude-mem/blob/780b7497788f33795acdf4b7cb9d6c985760dbc0/tests/integration/observer-real-cli-tools.test.ts#L106 "expect(tools).toEqual([])"

Match the two counters observed on the local Antigravity host and discard a pending pair at Stop. For Claude, inspect the real outgoing tool list on a controlled loopback endpoint. Neither test proves general permission isolation.

## Follow-up on 2026-12-18 (`v17.13.0`, `3e78a796`)

- https://github.com/thedotmack/claude-mem/blob/3e78a796177cd05f4053882f27196e759c96b411/LICENSE#L2-L3 "Apache License"
- Confirmed `Apache-2.0` at `3e78a796` (`v17.13.0`); PR `#7294` added bounded per-session child detection (`MAX_TRACKED_SESSIONS = 1000`) and PR `#7396` fixed spaceless transcript word matching. Background observer-LLM daemon remains rejected (`ADR 0007`).

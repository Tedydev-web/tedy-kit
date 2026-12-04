# 0068: Semantic Antigravity rule compilation, PreInvocation compaction role recovery, dual-host transcript metrics, static purity gate, and live dual-CLI smoke

Status: accepted 2026-12-04 (user decisions: guarantee native parity across both Claude Code and Antigravity without Claude-only instructions leaking into Antigravity sessions or vice versa; enforce via static cross-host purity tests and a live dual-CLI smoke runner). Refines [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md), [ADR 0066](0066-cross-host-antigravity-hardening-and-mechanical-prior-art-sweep-receipts.md) and [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md).

## Context

Auditing the live `v0.42.1` dual-host installation exposed six subtle Claude-legacy blind spots where Antigravity worked syntactically as a bundle yet still received Claude-specific semantics or stayed invisible to kit observability:

1. **Uncompiled `~/.config/tedy/rules.md` imported directly into `~/.gemini/GEMINI.md` and Claude-shaped question reminders.** `syncAntigravity` pointed `~/.gemini/GEMINI.md` at raw `~/.config/tedy/rules.md`, injecting `AskUserQuestion` (`options` with `{label, description}` and `header`) and `/tedy:review-pr` slash syntax into every Antigravity turn, while `languageReminder` in `session-hooks.mjs` unconditionally instructed Antigravity to populate `AskUserQuestion header, question, option labels and descriptions` (whereas Antigravity's native `ask_question` takes `questions: [{ question, options: string[], is_multi_select }]` with no `header` or `description` fields).
2. **Remaining Claude tool and setup prose inside shared references and `test-runner.md`.** `plugin/agents/test-runner.md` instructed `tedy-test-runner` to use "the Bash tool's background option", `plugin/shared/app-run.md` checked only `.claude/skills/verify/SKILL.md` (missing `.agents/skills/verify/SKILL.md`), and `plugin/shared/setup-flow.md` and `plugin/shared/profile-layout.md` still named `permissions.ask` and `/reload-plugins` without `[AP-<8hex>]` or `profile.mjs antigravity-sync`.
3. **Silent loss of active role and question-language reminder after Antigravity context compaction.** Claude Code fires `SessionStart` (`source: "compact"`) after `/compact` and detects active roles via `Skill(tedy:*)`. Antigravity neither re-fires `SessionStart` on compaction nor has a `Skill` tool (it loads skills via `read_file` on `.../skills/tedy-<role>/SKILL.md` and injects `<CONTEXT_SUMMARY>` in `lastUserInput`). Furthermore, Antigravity's `PreInvocation` `injectSteps` persist in conversation history across turns, so an unguarded `PreInvocation` hook would append duplicate system messages on every model step.
4. **Claude-only transcript observability (`approval-load.mjs`, `kit-digest.mjs`, `research-repeat-count.mjs`).** All three scripts read only `~/.claude/projects/*.jsonl`, leaving Antigravity CLI, Desktop IDE and T3 Code `antigravity-acp` sessions (`USER_INPUT`, `ask_question`, `PLANNER_RESPONSE` token counts, and `agenda.md` `read_file` calls) uncounted.
5. **No static cross-host purity gate or live dual-CLI smoke harness.** `antigravity-build.test.mjs` spot-checked one skill file rather than scanning every compiled `.md` file and rule sheet, and no repo script verified real `claude` and `agy` CLI binaries against symmetric hook contracts.

## Decision

1. **Semantic compilation of `~/.gemini/tedy-rules.agy.md` and host-native `ask_question` / tool prose.**
   - `plugin/lib/antigravity-build.mjs` exports `compileRulesForAgy` and expands `rewriteMarkdownBody` to translate `AskUserQuestion` option-object prose into `ask_question` plain-string `options` (`(Recommended) ` prefix, no `header`/`description`), `Bash tool's background option` into `run_command` (`IsDaemon: true` / `WaitMsBeforeAsync: 500`), `Read`/`Write`/`Edit`/`Bash` prose into `read_file`/`write_file`/`edit_file`/`run_command`, `/reload-plugins` into `profile.mjs antigravity-sync`, and legacy shell-prompt approval wording into `[AP-<8hex>]` / `--moves`.
   - `syncAntigravity` in `plugin/lib/antigravity-build.mjs` compiles `<profile>/rules.md` into `~/.gemini/tedy-rules.agy.md` (referenced by `@[tedy-rules](~/.gemini/tedy-rules.agy.md)` in `~/.gemini/GEMINI.md` so `~/.config/tedy` stays free of generated files), `plugin/gates/profile-guard-gate.mjs` guards `tedy-rules.agy.md`, and `agyGeminiMdCheck` in `plugin/lib/profile.mjs` fails `profile.mjs doctor` whenever `tedy-rules.agy.md` drifts from `<profile>/rules.md`.
   - `plugin/shared/rules-template.md`, `plugin/shared/setup-flow.md`, `plugin/shared/profile-layout.md` and `plugin/shared/app-run.md` align with ADR 0067 (`[AP-<8hex>]`, `retired-ask-rules`, `antigravity-sync`, and `.agents/skills/verify/SKILL.md` alongside `.claude/skills/verify/SKILL.md`), while `languageReminder(language, host)` in `plugin/lib/session-hooks.mjs` emits host-native field names for `"claude"` and `"agy"`.
2. **One-shot `PreInvocation` compaction recovery and `SKILL.md` `Read` role detection.**
   - `plugin/lib/hook-io.mjs` maps `read_file` and `view_file` transcript tool calls to `{ type: "tool_use", name: "Read", input: { file_path } }`, and `activeRole` in `plugin/lib/session-hooks.mjs` detects both `Skill(tedy:<role>)` and `Read(.../skills/{tedy-,}<role>/SKILL.md)`.
   - `hooks.json` in `plugin/lib/antigravity-build.mjs` registers `PreInvocation` (`node ./scripts/antigravity-hook.mjs PreInvocation`), and `handlePreInvocation` in `plugin/lib/antigravity-hook.mjs` returns `{}` in O(1) unless `raw.lastUserInput` contains `<CONTEXT_SUMMARY>` on a main conversation, hashes `(conversationId, summarySlice)` into `<state>/agy-compactions/<convId>.json`, and injects the active role + `languageReminder(..., "agy")` via `injectSteps` at most once per unique compaction summary.
3. **Dual-host transcript observability (`plugin/lib/agy-transcripts.mjs`).**
   - `plugin/lib/agy-transcripts.mjs` discovers compact `transcript.jsonl` (falling back to `transcript_full.jsonl`) across `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/brain` and `~/.t3/userdata/providers/antigravity/*/antigravity-acp/brain`, flags child conversations via `.system_generated/subagents/*.json` (`isSubagent`), unwraps compact arguments, extracts human prompts from `<USER_REQUEST>` / `<user_request>` wrappers (filtering `<CONTEXT_SUMMARY>` and automated probe headers), and infers workspace `cwd`.
   - `plugin/lib/approval-load.mjs` counts `held-one-way` gate-log asks plus Antigravity `ask_question` calls and main-session prompts; `plugin/lib/kit-digest.mjs` aggregates `PLANNER_RESPONSE` token usage (including subagents) and user `earlierWork` prompts; and `plugin/lib/research-repeat-count.mjs` scans main Antigravity sessions for research prompts and `read_file` calls on `prior-art/private/agenda.md`.
4. **Static cross-host purity gate and live dual-CLI contract smoke.**
   - `plugin/tests/cross-host-purity.test.mjs` compiles the full Antigravity bundle and rules into a temp directory during `npm test` and asserts zero Claude-only leaks (`AskUserQuestion`, option description/header prose, `multiSelect`, `through the Skill tool`, `subagent_type`, `/tedy:`, `${CLAUDE_PLUGIN_ROOT}`, `Bash tool's background option`, `TodoWrite`/`NotebookEdit`/`MultiEdit`/`WebFetch`/`WebSearch`, `/reload-plugins`, foreground spawn prose, or unprefixed `skills/<role>/`) in Antigravity files and zero Antigravity-only leaks (`invoke_subagent`, `ask_question`, `WaitMsBeforeAsync`, `IsDaemon`, `/tedy-<role>`) in canonical Claude skills and agents.
   - `plugin/lib/dual-host-smoke.mjs` (`plugin/scripts/dual-host-smoke.mjs` `check|live`, covered by `plugin/tests/dual-host-smoke.test.mjs` and auto-allowed for `check` in `plugin/lib/script-contracts.mjs`) validates both plugin manifests (`claude plugin validate` and `agy plugin validate --strict --json`), runs four symmetric wire-contract checks (`no-comments`, clean feature push, `[AP-<8hex>]` grant unlock, and post-compaction role recovery), and in `live` mode executes real headless `claude` and `agy` CLI runs against isolated `/tmp` git repositories while cleaning up created Antigravity conversations afterward.

## Consequences

- Antigravity sessions load natively compiled rules (`~/.gemini/tedy-rules.agy.md`), native `ask_question` string-array instructions, and post-compaction `/tedy-<role>` recovery without history bloat, while Claude Code retains 100% native `AskUserQuestion`, `Skill(tedy:*)` and `${CLAUDE_PLUGIN_ROOT}` behavior.
- Weekly digests, approval-load tables and research-agenda repeat counters reflect real usage across both hosts, and any future cross-host syntax leak fails `npm test` immediately.

## Prior art

- vshulcz/deja-vu (MIT, studied 2026-12-04, via github)
  - card: deja-vu
  - https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L157 "matches, err := filepath.Glob(filepath.Join(root,"
  - https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L1473-L1480 "antigravityArg reads one call argument. On disk each value is JSON"
  - Lesson: Antigravity brain directories hold both root and child subagent conversations (linked by `<parent>/.system_generated/subagents/<child>.json`) and double-encode compact `transcript.jsonl` tool arguments while keeping full `PLANNER_RESPONSE` token counters on compact lines.
  - Taken: `listAgyTranscriptFiles` in `agy-transcripts.mjs` prefers compact `transcript.jsonl`, marks child subagents via `.system_generated/subagents/*.json` so subagent prompts are excluded from user prompt counts while subagent token spend stays counted, and unwraps compact `ask_question` / `read_file` arguments.
- michael-denyer/pstack-claude (MIT, studied 2026-12-04, via github)
  - card: pstack-claude
  - https://github.com/michael-denyer/pstack-claude/blob/46aeee2de99972fe3ca6b977f9804c648e40d2e3/tools/runtimes.mjs#L47-L48 "// A fact this repository does not establish is declared as unknown, with the"
  - Lesson: multi-host plugins silently drift when host obligations live only in prose or spot-checks rather than a repository-wide mechanical test over every compiled surface.
  - Taken: `cross-host-purity.test.mjs` scanning every compiled Antigravity Markdown file, compiled rule sheet, and canonical Claude skill/agent file on every `npm test` run, plus `dual-host-smoke.mjs`.
- flavien-ia/claude-plugin-port (MIT, studied 2026-12-04, via github)
  - card: claude-plugin-port
  - https://github.com/flavien-ia/claude-plugin-port/blob/62b28d0acd40493fb50dea3b8810b88c34acdcd7/lib/antigravity.mjs#L81-L84 "command: `node ${GUARD_FILE} ${event}`,"
  - Lesson: Antigravity hook entries dispatch reliably across CLI, ACP and IDE when each lifecycle event (`SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `Stop`) passes its event name explicitly on `argv[2]`.
  - Taken: registering `PreInvocation` in compiled `hooks.json` with explicit `PreInvocation` `argv[2]`.
- agy plugin validate (Google Antigravity, studied 2026-12-04, via local)
  - `agy plugin validate --strict --json` (agy 1.5.23) "\"findings\": []"
  - Lesson: Antigravity `1.5.23` validates `PreInvocation` in root `hooks.json` with zero strict findings, while its `PreInvocation` `injectSteps` persist in conversation history across turns and therefore require per-compaction digest deduplication.
  - Taken: `<CONTEXT_SUMMARY>` SHA-256 digest deduplication in `<state>/agy-compactions/<convId>.json` inside `handlePreInvocation` and strict manifest validation in `dual-host-smoke.mjs check`.
- u/Sim_Check on r/GoogleAntigravityCLI (public post, studied 2026-12-04, via reddit)
  - https://www.reddit.com/r/GoogleAntigravityCLI/comments/1xeci59/i_built_agentbridge_lossless_session_handoff/ "Claude knew nothing about what Antigravity had just planned or modified, and Antigravity had no awareness of what Claude had touched."
  - Lesson: dual-host workflows degrade whenever rules, compaction recovery or session metrics see only one host's transcripts and leave the second host blind.
  - Taken: compiling `~/.config/tedy/rules.md` into `~/.gemini/tedy-rules.agy.md` checked by `profile.mjs doctor` and scanning both Claude and Antigravity transcripts in `approval-load.mjs`, `kit-digest.mjs` and `research-repeat-count.mjs`.

position: enforcement-gates conforms

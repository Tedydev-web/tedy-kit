# 0029: The DevOps role's boundary is the credentials, and the kit catches mistakes

Status: draft 2026-11-17. It holds only the two probe results that the DevOps role plan needs before the infra gate relies on a hook `ask` or on a PostToolUse rewrite. The decision, the threat model and the boundary text come when the role ships.

## Context

- The kit's research on DevOps guardrails left two questions open: whether a PreToolUse hook's `ask` still prompts in `bypassPermissions` mode on Claude Code 2.1.325, and whether the on-disk transcript keeps the original output after a PostToolUse hook returns `updatedToolOutput`.
- This machine runs `bypassPermissions` by default, so the infra gate's fallback ask and any redaction backstop depend on both answers.

## Probe results

Both probes ran on 2026-11-17 with Claude Code 2.1.325 and model `claude-haiku-5-5`, in throwaway projects under `/tmp` whose `.claude/settings.json` held only the probe hook. The user's own settings, plugins and hooks stayed loaded, the tedy plugin included. No user ask rule matches `echo probe`. Each probe hook appended its input to a log, and every logged input carried `"permission_mode":"bypassPermissions"`.

### A: a hook `ask` in bypass mode

- The hook is a PreToolUse command on `^Bash$` that returns `permissionDecision: "ask"` with the reason `PROBE-A-ASK reason from the probe hook`.
- **Interactive**, driven through a pseudo-terminal: `claude --model claude-haiku-5-5 --permission-mode bypassPermissions "Use the Bash tool to run exactly: echo probe. Then stop."`
  - The session showed a prompt: `Hook PreToolUse:Bash requires confirmation for this command: PROBE-A-ASK reason from the probe hook [settings]`, then `Do you want to proceed?` with `1. Yes` and `2. No`.
  - The status line read `bypass permissions on` at the same time.
  - Esc declined the prompt, the screen showed `Interrupted · What should Claude do instead?`, and the command did not run.
- **Control**: the same run, with a hook that only logs and returns nothing. Its log shows the hook fired on `echo probe` with `permission_mode: bypassPermissions`. Its screen was not read before the probe folder was removed, so a missing prompt in the control is not observed. The ask run's conclusion does not rest on it: that prompt named the hook, its reason and the `[settings]` source.
- **`-p`**: `claude -p --model claude-haiku-5-5 --permission-mode bypassPermissions --output-format stream-json --verbose "<same prompt>"`.
  - The tool result was the hook reason, with `is_error: true`. The run's result event was `success`, and its `permission_denials` listed the `echo probe` call. The command did not run.
- Result: a hook `ask` prompts in bypass mode on 2.1.325, interactively. In `-p` it becomes a denial.

### B: the transcript after `updatedToolOutput`

- The hook is a PostToolUse command on `^Bash$`. It returns `updatedToolOutput` `{stdout, stderr, interrupted, isImage}`, with every `FAKESECRET-<digits>` replaced by `[redacted-by-probe]`.
- The run: `claude -p --model claude-haiku-5-5 --permission-mode bypassPermissions` with the prompt "Use the Bash tool to run exactly this command: printf '%s-%s\n' FAKESECRET 1234567890 Then reply with the command's output copied character for character". The fake value was built at run time, so neither the prompt nor the command held it.
- The hook's input did hold the original: its log recorded `had_secret: true` and the response keys `stdout, stderr, interrupted, isImage, noOutputExpected`.
- The model saw only the rewrite. Its tool result was `[redacted-by-probe]`, and so was its reply.
- The session's `~/.claude/projects/-tmp-tedy-probe-b/<session>.jsonl`, which was 473,950 bytes:
  - held 0 copies of the original value and 4 of the rewrite;
  - held the rewrite at `message.content[0].content` and `toolUseResult.stdout` of the tool-result line;
  - held it at `attachment.stdout` of the `hook_success` attachment, which is the hook's own output, and in the assistant's reply.
- A search of `~/.claude/debug`, `~/.claude/shell-snapshots` and `~/.claude/file-history` found no file with the original.
- Result: on 2.1.325 the on-disk transcript stores the rewritten output, not the original. The docs say telemetry still captures the original. The value also passed through the hook's stdin and was printed by the command itself, so a rewrite is a backstop, not a way to keep a value off the machine.

### Limits of the probes

- They ran as a nested session started from another Claude Code session. The marker that session sets turned interactive transcript saving off; the `-p` runs set `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1` and removed the marker, so probe B's transcript was written.
- The probes used one model and one Bash call each. They did not cover another tool's output shape, a rewrite replaced by a second hook, or a failing command: `PostToolUseFailure` cannot rewrite.
- The trust dialog was accepted for each `/tmp` project, which records that project in the user's Claude config.

## Prior art

- Claude Code hooks reference (public docs, studied 2026-11-17, via web)
  - https://code.claude.com/docs/en/hooks "`updatedToolOutput` only changes what Claude sees."
  - https://code.claude.com/docs/en/hooks "For `\"ask\"`, shown to the user in the permission prompt."
  - https://code.claude.com/docs/en/hooks "`[settings]` for a hook from any settings file or from agent frontmatter, `[plugin:<name>]` for a plugin's hook"
  - Lesson: the docs say what the model sees and how an ask prompt is labelled; they do not say whether bypass mode keeps a hook ask or what the transcript stores.
  - Taken: the probe shapes, the Bash `updatedToolOutput` shape, and the `[settings]` label as evidence that the prompt came from the probe hook.
- The kit's DevOps guardrail research (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:376 "Does the on-disk transcript store the original tool output or the `updatedToolOutput`? It needs a probe, run in a temp project with a fake secret."
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:377 "It is not documented. The kit's earlier probe was on 2.1.302. Re-probe before the infra gate relies on the hook fallback."
  - Lesson: both open questions gate the infra design, and each needs a run on the installed version.
  - Taken: both probes, on 2.1.325, with fake values only.
- The Hacker News on X (public post, studied 2026-11-17, via x)
  - https://x.com/TheHackersNews/status/2094399785126244846 "Anthropic’s new Claude Code transcripts show actions, not whether access is legitimate. They capture prompts, bash commands, file operations, and MCP calls, but miss local hooks"
  - Lesson: practitioners treat the transcript as a record of commands and their output, so what it stores after a rewrite matters. The excerpt is the post's text as the search result showed it; the post itself was not opened.
  - Not taken: a claim about what transcripts store; probe B measured it.

position: none (no position page covers permission modes, hooks or transcripts)

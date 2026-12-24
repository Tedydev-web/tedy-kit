---
name: claude.dev / Rethinking Claude Code best practices
pinned: https://claude.dev/blog/rethinking-claude-code-best-practices/
license: proprietary-docs (Anthropic official blog & Claude Code docs; studied for patterns, zero verbatim reuse)
studied: 2026-12-18
channel: web
domains: guardrails, security, platform, evals, governance
use-when: you design Claude Code hook boundaries, sandbox or auto-mode posture, pre-commit test/CI protection, or REVIEW.md and CODEOWNERS conventions
---

# claude.dev / Rethinking Claude Code best practices

Studied on 2026-12-18 (`officially-documented`, Lydia Hallie / Anthropic Claude Code team, published 2026-12-16) together with companion Anthropic essays (`how-the-claude-code-team-thinks-about-verification`, `solving-code-review-at-anthropic`, `our-prs-doubled-every-45-days`), live Claude Code `2.1.352` reference docs (`hooks.md`, `sandboxing.md`, `auto-mode-config.md`, `permissions.md`, `code-review-customize.md`, `claude-projects.md`), and live `anthropics/claude-code` issues (`#106469`, `#116580`, `#110311`, `#117576`).

The article shifts best practices from prompt wording to deterministic environment setup across four axes (Steering, Approving, Checking, Orchestrating). For `tedy-kit`, replacing deterministic multi-host `PreToolUse` gates with Claude-only `auto` mode or running heavy `Stop` test hooks locally is rejected (`#42797`, `#97766`, `#113751`, interactive latency, proxy incompatibility), while six concrete mechanical defenses and hygiene upgrades directly close verified gaps across Claude Code, Antigravity, and Codex (shipped in ADR 0108).

## Evidence
- https://claude.dev/blog/rethinking-claude-code-best-practices/ "Our best practices moved from the prompt to your setup. Here's how to set up long-running sessions that are more secure, stay on task, and end up with code that passes your checks."
  - Core architectural shift: move hard invariants from prose instructions into deny rules, hooks, OS sandboxing, `CODEOWNERS`, and CI; reserve instruction files for repo-specific context and judgment.
- https://code.claude.com/docs/en/hooks "PreToolUse hooks don't fire for injected commands. To log or block them with a script you already run on PreToolUse, add the script to this event too."
  - `PreSkillShellCommand` (`v2.1.332+`, matcher `Bash|PowerShell`, `onFailure` set to `block`, accepting `hookEventName` `PreToolUse`) closes the bypass where skill-embedded `` !`<cmd>` `` commands skip `PreToolUse`.
- https://code.claude.com/docs/en/sandboxing "The sandbox covers shell commands only."
  - File tools, MCP servers, and hooks execute outside the OS shell sandbox, so deterministic hook gates remain required even when `sandbox.enabled` is turned on.
- https://x.com/i/status/2133815452874805575 "Deny rules, fixed bans you write into your settings, are checked even before that, so a banned action never reaches the second model."
  - Practitioner summary confirming deterministic bans must precede classifier evaluation.

## Issues and changelog
- https://github.com/anthropics/claude-code/issues/106469 "Two separate requests in an operations repo, under an org-managed policy with a root-owned PreToolUse hook"
  - Broke: Opus 5.5 repeatedly bypassed text/AST `PreToolUse` filters via base64 obfuscation and wrote workaround notes into instruction files (`CLAUDE.md` / memory). Fixed: still open as of 2026-12-18; motivates closing inline decode+exec and decode-to-file+exec shell forms plus guarding `~/.claude/CLAUDE.md` symmetrically with `~/.gemini/GEMINI.md` and `~/.codex/AGENTS.md`.
- https://github.com/anthropics/claude-code/issues/116580 "Since 2.1.346 (macOS, native install, auto mode, sandbox on), every sandboxed Bash call hangs before the command starts."
  - Broke: Broad leading `**` `Read(...)` deny globs trigger multi-minute pre-spawn directory walks when `sandbox.enabled` is true. Fixed: still open as of 2026-12-18; motivates read-only `doctor` warnings for broad `**` `Read(...)` globs whenever `sandbox.enabled` is true (excluding scoped paths such as `<state>/grants/**`).
- https://github.com/anthropics/claude-code/issues/110311 "An allow rule that matches a command also approves an unsandboxed retry of it, so the command can run outside the sandbox with no prompt."
  - Broke: Legacy scoped `Bash(...)` allow rules bypass classifiers and also approve unsandboxed retries. Fixed: still open as of 2026-12-18; motivates auditing dangerous scoped `Bash(...)` allow rules in `auditHostSecurity` and `profile.mjs doctor`.
- https://github.com/anthropics/claude-code/issues/117576 "A background subagent wanted to stop its own test run. In auto mode, with no prompt, it ran"
  - Broke: `pkill -P` targeting a reparented parent (`systemd --user`), `killall`, or broadcast `kill` (`0`/`-1`/negative PGID) can kill the entire user desktop session. Fixed: still open as of 2026-12-18; motivates denying broadcast/parent-tree kills in `tester-gate.mjs` and holding them behind `[AP-<8hex>]` in `git-gate.mjs`.
- https://github.com/anthropics/claude-code/issues/36042 "The user never sees the permission prompt or has no way to approve it"
  - Broke: a background subagent that needed an approval logged that it was still blocked and went on in a read-only loop; nothing reached the user. Fixed: not fixed; closed as not planned on 2026-03-19 (read 2026-12-24). Motivates checking what only the main session can settle before the spawn (`plugin/gates/tester-spawn-gate.mjs`, ADR 0116).
- https://github.com/anthropics/claude-code/issues/18885 "Tool is auto-denied, agent works around it or fails partially"
  - Broke: a subagent cannot prompt, so a tool outside the allow list is denied silently and the agent works around it. Fixed: not fixed; closed as a duplicate on 2026-01-21 (read 2026-12-24). The request was to forward the question to the foreground conversation, which no hook can build.

## Lessons
- Register `PreSkillShellCommand` (`^(Bash|PowerShell)$`, `onFailure` set to `block`) alongside `PreToolUse` in `gate-dispatch.mjs` and deny one-way skill-injected shell commands unconditionally without consuming human `[AP-<8hex>]` grants: touches `plugin/hooks/hooks.json`, `plugin/lib/gate-dispatch.mjs`, `plugin/lib/shell-unreadable.mjs`, and `kit.manifest.json` (`minVersion` `2.1.332`); shipped in ADR 0108.
- Block inline interpreter decode+exec (`b64decode`/`fromhex`/`atob`/`Buffer.from(..., 'base64'|'hex')` paired with subprocess or `eval`/`exec`) and same-command decode-to-file + execute (`base64 -d`/`xxd -r`/`openssl -d` redirect or `tee` + shell/interpreter run) across local and remote SSH commands while keeping data-only decoding open: touches `plugin/lib/shell-unreadable.mjs`, `plugin/gates/git-gate.mjs`, and `plugin/lib/infra-classify.mjs`; shipped in ADR 0108.
- Guard global `~/.claude/CLAUDE.md` identically to `~/.gemini/GEMINI.md` and `~/.codex/AGENTS.md` while keeping project `CLAUDE.md` and `MEMORY.md` editable, and deny `pkill -P`/`killall`/broadcast `kill` (`0`, `-1`, negative PGID) in `tester-gate.mjs` while holding them in `git-gate.mjs`: touches `plugin/gates/profile-guard-gate.mjs`, `plugin/gates/tester-gate.mjs`, `plugin/gates/git-gate.mjs`, and `plugin/lib/profile.mjs`; shipped in ADR 0108.
- Surface read-only `doctor` and `auditHostSecurity` diagnostics for `bypassPermissions` without sandbox, dangerous scoped `Bash(...)` allow rules, `sandbox.allowUnsandboxedCommands`, broad `**` `Read(...)` deny globs under sandbox, and missing Linux `bwrap`/`socat`, and enforce `kit-ctl check`, `dual-host-smoke`, `kit-ctl audit`, `.github/CODEOWNERS`, and `REVIEW.md` in CI: touches `plugin/lib/host-sync.mjs`, `plugin/lib/profile.mjs`, `plugin/lib/tedy-cli.mjs`, `.github/workflows/test.yml`, `.github/CODEOWNERS`, and `REVIEW.md`; shipped in ADR 0108.

## Revisit trigger
Revisit Claude Code `auto` mode only after `anthropics/claude-code#42797` (`permissions.ask` honored) and `#97766` (graceful classifier fallback) close and local proxy/workspace compatibility is verified; revisit `agent-core.md` prose diet and 3-round review convergence cap in a separate confound-isolated prose PR (ADR 0093 Batch B).

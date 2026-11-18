---
name: erensrtky/cogit
pinned: https://github.com/erensrtky/cogit/tree/f607affa2649e536d2ef65df21e972cfec84ebf2
license: MIT
studied: 2026-11-18
channel: github
domains: governance
use-when: linking code commits back to the user request and agent reasoning that produced them, so a line can be traced to its "why" without trusting the agent to remember a rule
verdict: IMPLEMENTED
stars: 202 (created 2026-10-27)
---

# erensrtky/cogit

TypeScript CLI plus Claude Code / Codex hooks and git hooks. Screen row mostly holds, with one correction: hooks do not write a "thought commit" per prompt. The UserPromptSubmit hook records which session the working tree is in; a git `prepare-commit-msg` hook adds a `Thought: h<12 hex>` trailer naming the newest user message of that session; the record's summary (decisions, considered-and-rejected options) is written by the agent's skill on a Stop-hook request every N turns, or by a side model. `cogit why <file>:<line>` walks git blame, then trailers, then the record.

## Evidence
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/thought.ts#L17 "`prepare-commit-msg` hook writes a `Thought: h…` trailer naming the newest user"
  - note: the trailer names the newest user message of the session that made the commit; L19-L21 say the link survives rebase and clone.
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/thought.ts#L21 "and never depends on the agent remembering a rule."
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/git-hooks.ts#L202 "export const GIT_HOOK_EVENTS = ["prepare-commit-msg", "post-commit", "pre-push"] as const;"
  - note: L198 says `pre-push` sends the session records along with the code.
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/hooks/promptsubmit.ts#L17 "await atomicWriteJson(projectPaths(ctx.root).head, {"
  - note: UserPromptSubmit writes the session id and transcript path to the local HEAD file the git hook reads (L15-L23).
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/hooks/stop.ts#L58 "const request = (opts.askAgent ?? true) && turnsSinceUpdate >= everyTurns;"
  - note: the Stop hook asks the agent to update the record every N turns.
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/packages/cli/src/commands/why.ts#L15 "The chain is deterministic — file → commits that"
  - note: L16-L17 continue the chain to the commits' `Thought:` messages and the record's considered-and-rejected options.
- https://github.com/erensrtky/cogit/blob/f607affa2649e536d2ef65df21e972cfec84ebf2/docs/format.md#L231-L232 "are redacted before writing. Tool output is never stored, only counts and edited file paths."
  - note: L234 keeps `conversations/` local unless `shareConversations` is on.

## Issues and changelog
- https://github.com/erensrtky/cogit/issues/2 "Error: spawn EINVAL"
  - Broke: on Windows the side-model recorder spawned `claude.cmd` without a shell. Fixed in 46c63b2 (v1.4.0, per the maintainer's comment): spawn plain `claude`, fall back to `cmd.exe /d /s /c` only on ENOENT, and refuse arguments cmd.exe would parse.

## Lessons
- Link a commit to its request with a git-hook-written trailer, not an agent-remembered rule, so it survives rebase and clone: touches plugin/skills/dev/SKILL.md:35 (commit message per commit-pr.md) and docs/prior-art/procedure.md:189 (kit already uses `ADR:` / `Prior-art:` trailers, checked by npm test); overlap in the trailer idea, gap for a request-to-commit link in client repos; cost medium.
- "Considered and rejected" options are part of the record and surface per line on demand: touches plugin/skills/dev/SKILL.md:41 (report Deviations) and docs/adr/0007-considered-and-rejected.md; overlap (kit records rejections in ADRs and reports, not reachable from a code line); cost medium.
- Redact before writing and keep raw conversations local by default; only a marker file is committed: touches plugin/lib/public-scan.mjs (kit scans before publishing); overlap; cost low.
- Do not ship this kind of trailer into client repos without the user's yes: the kit's commit style is the user's (plugin/skills/dev/SKILL.md:14 puts the why in the commit message), so a `Thought:` trailer is a style change; cost low.

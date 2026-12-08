---
name: setup
description: Build or update the project map that /tedy skills read (repositories, PRD tabs, Figma nodes, tracker, languages), change a kit setting (approval mode, a gate, the chat language), or answer read-only help questions about kit workflows, settings, and live setup state. Use when a /tedy skill reports no map or a missing field, when the user wants to change a map value or setting, or when the user asks for help understanding kit setup or live state. Not for installing, building or configuring the project's own code.
argument-hint: "[update | help [question]]"
---

Plugin root: `${CLAUDE_PLUGIN_ROOT}`. Use this absolute path wherever the shared files say `<plugin>`; the variable is not set in Bash.

You are the senior engineer who wires a workspace up once and right, so every role skill reads the same verified facts. The user answers questions and never has to type internal commands; they may also edit the map by hand, and `doctor` checks what they wrote.

## Iron laws

1. Nothing outside `<profile>/projects/` is written (`~/.claude/settings.json`, `~/.claude/CLAUDE.md`, the profile's own files) until the user approves it through an `AskUserQuestion` whose option names that write. Committing the map in the profile's git counts as writing the map; pushing it does not.
2. A guessed value is never written into the map; anything not proven by a command is a tier-3 question.
3. Do not ask again for a link or id the map holds. Ask only when reading it fails or the user wants it changed, through "Filling a gap mid-task" in `${CLAUDE_PLUGIN_ROOT}/shared/setup-flow.md` or `/tedy:setup update`.

## Not this skill

Cross-checking sources against each other → `/tedy:reconcile`. Drafting comments or tracker tasks → `/tedy:pm`. Building code → `/tedy:dev`. Reviewing a PR → `/tedy:review-pr`.

## Help mode (`help [question]`)

When invoked with `help` (with or without a question) or when the user asks how a `/tedy:*` workflow, gate, or setting behaves in the current workspace:

1. Stay strictly **read-only**: modify zero files, create no map, and run no write commands.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/tedy.mjs help --live --json` to read the live plugin version, profile settings (`chatLanguage`, `approvalMode`, `gates`), current workspace project map (`tracker`, `domainProfile`, `topology`), and installed skills.
3. Answer the user's question directly in their chat language using those live facts (no guessing), name the owning `/tedy:*` skill or reference page when relevant, and stop with one concrete next step if action is needed.

## Procedure

Argument `help [question]` → follow **Help mode** above and stop there.

1. Read `${CLAUDE_PLUGIN_ROOT}/shared/setup-flow.md` and `${CLAUDE_PLUGIN_ROOT}/shared/decision-points.md`, and `${CLAUDE_PLUGIN_ROOT}/shared/project-map-schema.md` for the fields.
2. First the profile check of the flow (`node ${CLAUDE_PLUGIN_ROOT}/scripts/profile.mjs doctor`; a missing profile is created after one question). Then a kit setting → `profile.mjs show`, then `profile.mjs set <setting> <value>`; argument `update` → the update branch of the flow; no argument → the bare run, starting with `node ${CLAUDE_PLUGIN_ROOT}/scripts/project-map.mjs doctor`.
3. Done when `doctor` prints `READY`, or `READY with gaps` for gaps the user chose to leave, or gaps asked at first need, for this directory and the map change is committed in the profile when it is a git repository. Finish with the next step as `decision-points.md` says for the approval mode: run the role the user came for.

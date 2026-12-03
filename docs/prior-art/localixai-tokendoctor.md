---
name: localixai/tokendoctor
pinned: https://github.com/localixai/tokendoctor/tree/99ea495efda3844cd172894a1ac1adbfcbfc509f
license: MIT
studied: 2026-11-18
channel: github
domains: cost
use-when: you want to price a Claude Code setting (compaction window, subagent model) from the user's own transcripts before changing it, or write settings changes that can be undone
verdict: IMPLEMENTED
stars: 139 (created 2026-10-25)
---

# localixai/tokendoctor

Not archived. `lib/replay.mjs` replays each past session request by request at a smaller window, pricing compactions from list prices with no model call; `lib/apply.mjs` backs up and journals each settings write; `bin/tokendoctor-undo` reverts one journalled change per key. The optional "slide" (drop old tool output instead of summarising) is a Claude Code mod wired to `session.compact` and is off unless `options.slide` is true. The "up to 38%" claim is one person's month-before versus week-after at list prices, stated as not controlled; the replay itself says it is an upper bound.

## Evidence
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/lib/replay.mjs#L1-L10 "What this cannot know: the work a model does again after a summary"
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/lib/replay.mjs#L54-L58 "A compaction here: the summary request reads what there is, the next writes what is left."
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/lib/apply.mjs#L128-L139 "copyFileSync(plan.path, backup)"
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/bin/tokendoctor-undo#L22-L26 "Each key goes back only while it still holds what this change wrote; a later change wins."
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/hooks/window.ts#L4-L6 "tool outputs and large tool arguments become short pointers that say what they were and how to get"
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/hooks/window.ts#L16-L18 "it runs only where Claude Code would compact anyway, never on a turn of its own"
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/hooks/register.ts#L22 "let slideOn = options.slide === true"
- https://github.com/localixai/tokendoctor/blob/99ea495efda3844cd172894a1ac1adbfcbfc509f/README.md#L67-L69 "That's one person's before and after"

## Issues and changelog
- none (the issues list was empty at study time)

## Lessons
- Journal every settings write and undo per key only while the key still holds the value this change wrote, so a later change wins: touches plugin/lib/publish-approval-settings.mjs:78-79 (timestamped backup copy, no journal or per-key undo); overlap on backup, gap on undo; cost low.
- Price a setting from the user's own transcripts offline and label it an upper bound, because a replay cannot see re-reads after a summary: touches KB note claude-4-7-tokenizer-inflates-token-counts (index line 397, compare by cost per finished task) and docs/adr/0014-kit-artifacts-meet-quota-techniques.md:86 (measured run costs); gap; cost medium.
- Free context by eliding stale tool outputs (a file re-read or edited later) at the compaction point only, never on a turn of its own, so the prompt cache is rebuilt rarely: touches KB card mksglu/context-mode (index line 539) and note trim-tool-output-with-updatedtooloutput (index line 294), and plugin/lib/session-hooks.mjs:126 (re-states the role after compaction); overlap with the KB, gap in the kit; cost medium, and it depends on Claude Code's mod API (`register.ts`), which is version-sensitive.

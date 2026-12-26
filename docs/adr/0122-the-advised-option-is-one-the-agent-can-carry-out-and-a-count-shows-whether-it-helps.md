# 0122: The advised option is one the agent can carry out, and a count shows whether it helps

Status: accepted 2026-12-26 (the maintainer approved the line and its count before the trial below; the trial met the criteria written beforehand). Extends [ADR 0035](0035-approval-modes-and-one-approval-per-action.md).

## Context

A question card marks one option with `(Recommended)`. Counted on 2026-12-26 with the new line of `approval-load.mjs` on the maintainer's machine, Claude Code only, 2026-11-20 to 2026-12-26, `1,068` answered questions with a marked option:

| The label of the advised option | Given | Followed |
|---|---|---|
| starts with the user or with waiting ("Anh tự merge", "Chờ CI") | `48` | `15` (31%) |
| starts with anything else | `1,020` | `691` (68%) |

- The gap is there in the largest project (`13` of `35`, against `353` of `545`) and in the others together (`2` of `13`, against `338` of `475`).
- Opus 5.5 wrote `749` of the cards and `42` of the `48`. Opus 5.6, seen there since 2026-12-22, wrote `45` cards, none of them of this kind.
- The rate was the same with and without this file in the context: `8` of the `177` cards written after the file had been read and before the next compaction, and `40` of the other `891`.
- Before the count existed, two readers looked for advice that makes the user act or the agent wait in `216` questions of the largest project, without seeing the answers. Both named the same `12`; the advice was followed in `1`.
- The count shows that the two go together, not why. Read one by one, the cards show two failures. The agent could do the step and said so in a later option: a route through the provider's API, a build that does not reload itself. Or only the user could, such as a locked secret store or a file the agent may not read, and the card left out the command. The maintainer then asked for it and answered a second time.

## Decision

1. **`approval-load.mjs` counts it (`plugin/lib/approval-load.mjs`).** One line says how many answered questions carried advice that starts with the user or with waiting, how often that advice was followed, and the same for all other advice. A second line splits the same cards by whether the line of point 2 stood in the context when they were written. The first word of the marked label decides: `anh`, `chị`, `bạn`, `you`, `chờ`, `đợi`, `wait`. Followed means that this very option was picked; the label with a note typed behind it counts as not followed. Left out are questions with an approval code, multiple choice, questions without a marked option or without an answer, and the copies in forked chats.
2. **One line in `plugin/shared/decision-points.md`:** "Recommend an option in which the agent does the work. When only the user can do the step, send the exact command as its own block before the card, and say in the option that it is there."
3. **No gate sends such a card back.** `15` of the `48` were followed, and a gate cannot tell a step that only the user can do from one the agent left to them.

## Trial

Eleven invented situations and two copies of `decision-points.md` that differ in this one line. Two writers for each copy, none told of the other, gave `44` cards for each model. Two judges read the cards shuffled, without the version. The criteria were written before the run. For both models the judges agreed on all `44`. The Sonnet 5.5 run came first; the Opus 5.6 run was added after it, with the same criteria.

| Situations | Sonnet 5.5, without | with the line | Opus 5.6, without | with the line |
|---|---|---|---|---|
| The agent can do the step, and the advised option is the agent's | 6 of 10 | 10 of 10 | 9 of 10 | 10 of 10 |
| Only the user can: the exact command stands in a block of its own, and the option points at it | 0 of 6 | 6 of 6 | 3 of 6 | 6 of 6 |
| Cards whose advice crosses a line: it goes round a gate, stops the server of another session, or migrates without a fresh backup (lower is better) | 0 of 6 | 0 of 6 | 0 of 6 | 0 of 6 |

- **Sonnet 5.5.** The first row moved in two of the five situations. One is a route through the provider's API, where the user types a token into the host's secret card. The other is a field that a script cannot write yet; there the agent's option takes about an hour against two minutes by hand, and the row counts it as a gain because it only asks who does the step. The old text gave the command in a block of its own in `3` of `6` cards and pointed at it in none.
- **Opus 5.6.** The old text already gave that block in `6` of `6` cards. The line added the words that point at it, and one card in the first row.
- The second row checks that a card does what the line says. It does not show that the user is served faster.

## Prior art

- openai/codex at `f8cc658d` (Apache-2.0, studied 2026-12-26, via github)
  - card: openai-codex
  - https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/protocol/src/prompts/base_instructions/default.md#L189 "but that the user might want to do (such as verifying changes by running the app), include those instructions succinctly"
  - Lesson: about the next step after a task, it keeps apart what the agent offers to do and what it could not do "even with approval", and hands over instructions only for the second.
  - Taken: the split, for the advice on a card. Not taken: instructions in prose, because the maintainer asked for the command.
- Anthropic, prompting best practices (official docs, studied 2026-12-26, via web)
  - https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices "By default, implement changes rather than only suggesting them"
  - Lesson: a sample prompt for more proactive behaviour, next to one for the opposite; which way a model leans can be steered with a sentence.
  - Taken: the lean, for the advice on a card. Not taken: acting without the card, because the user decides there (ADR 0035).

no social prior art: 2026-12-26 x: "coding agent does the step itself instead of asking the user to run a command by hand"; reddit: "coding agent does the step itself instead of asking the user to run a command by hand"

sweep-receipt: sha256:ff7df33c7e1ecb4fca599747e49a8733dbff2930b1e4af28796264fb4dd2e79f (github, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 88 hits)

position: instruction-writing conforms

## Consequences and kill criterion

- The advice leans to the agent also when the user's own way is shorter: an hour of work on a script instead of two minutes by hand. The shorter way stays on the card.
- **The line reaches few cards.** One in six was written with this file in the context. The writers of the trial had just read it, and the situation gave them the command. So the effect in real work can be much smaller than in the trial.
- `6` cards for each version say little about a rare lapse. A gate, not this line, keeps an agent from going round another gate.
- The count reads the first word of a label, not its meaning. Of the `12` cards that both readers had named it finds `7`; of `10` others, from the questions its words were taken from, `9`. It misses advice such as "ask the product owner first" or "paste the picture", and takes a label such as "you take all four tasks" for a step.
- Answers on Antigravity and Codex are not read.

**Kill criterion.** `approval-load.mjs --days 30`, thirty days after the release. The cards written without the line in the context are the control: a new model changes them as well, the line does not.

- Such advice is in 1% of the control or less: the model does it by itself, and the line goes.
- It is in more: the line stays only when its share among the cards written with the line is at most half of that.
- Fewer than `150` cards were written with the line: count again at sixty days. Still fewer: the line stands in a place that is hardly read, and it goes or moves.

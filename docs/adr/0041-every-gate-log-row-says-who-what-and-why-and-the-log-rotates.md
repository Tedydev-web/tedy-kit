# 0041: Every gate log row says who, what and why, and the log rotates

Status: accepted 2026-11-23 (user decisions: the five-step plan of the base audit's gate-log package approved; ADR 0029 supplied as the rule for what a row may keep of a command).

## Context

The gate log (`<state>/gate-log.jsonl`) is how the kit learns whether a gate blocks, asks too often or never fires. On 2026-11-23 it held 17,990 rows since 2026-10-07 in 6.1 MB, and three things kept it from answering those questions:

- **Refusals without a cause.** The reviewer gate had written 647 deny rows with no reason, and the profile guard 391 ask rows with neither the command nor the reason. The tracker-token, infra-secrets and review-run gates logged only the tool and the directory.
- **Rows without a session.** Only three hooks wrote a session id, so the rows of one session could not be grouped.
- **No bound.** The file only grew, and `approval-load.mjs` reads all of it on each run.

ADR 0029 already rules that a secret value in a command line is refused everywhere and is not repeated; the infra gate withholds such a command from its row. The git gate and the reviewer gate did not: they kept the first 200 characters of the command, masked only by shape.

## Decision

1. **Who.** `readHookInput` remembers the session id, the tool and the working directory of the call, and `logGate` adds them to every row. A field the gate sets itself wins.
2. **Why.** Every row that asks or denies carries a `reason`. Where the refusal text is one constant (tracker token, infra secrets), the row names the check that matched. The reviewer gate logs its cause on its own, since the full text starts with the quoted command. New reason fields are cut at 200 characters; rows that already carried a full reason keep it.
3. **What.** A row that asks or denies carries the first 200 characters of the command, or the file path for a file tool. `commandHead` withholds a command in which the infra classifier finds a secret value in the argv (ADR 0029), and withholds it too when that check fails. A command the classifier cannot read, or one over its length limit, is still logged, masked by shape only. The git gate and the reviewer gate now log through it.
4. **Rotation.** When the log reaches 5 MB, the next row moves it to `gate-log.1.jsonl`, replacing the previous one, and starts a new file. A guard file created exclusively lets one writer rotate; a guard older than 60 seconds is cleared. `approval-load.mjs` reads both files.
5. **The log never decides.** A row that cannot be written, a rotation that fails and a secret check that fails each print one line to stderr; the gate's decision is unchanged.

## Consequences

- A refusal can be counted by cause per gate, and the rows of one session can be read together.
- The log keeps at most about 10 MB: the current file and one older generation. History older than that is dropped; on a machine whose log is already over 5 MB the first row after the release rotates all of it into the older file.
- Two rows within one call can still land on either side of a rotation, and a writer that finds the guard held appends to whichever file is in place. No row is lost; the split between the two files is not exact.
- A command that asks or denies now costs one infra classification when its row is written (36 ms measured for five commands, most of it loading the classifier). The reviewer gate also logs allows; those keep the plain head, because no program that takes a secret argument is on its read list.
- The path of a guarded file appears in the row of the gate that refused it. A path is not a secret value (ADR 0029 keeps such paths in the argv and the audit); the content never reaches the log.
- `push-report` rows withhold such a command the same way since v0.22.1. The hook runs after the tool and writes a row only for a push, so the classification cost lands there alone.
- The review-run gate writes the first 12 characters of the head SHA in its `head` column and, since v0.22.2, in the row's reason, because the log masks any run of 32 or more hex characters and the full SHA came out as `***`. The prefix joins the row to the approval file `review-runs/<sha>.json` and to the approval row.

## Prior art

- A commenter on r/ClaudeCode (Reddit comment, studied 2026-11-03, via reddit)
  - https://www.reddit.com/comments/1vp55tt/ "My completion-claim gate had recorded 1129 events and blocked exactly 0 - the evidence format it checks for never arrived once"
  - Lesson: only a decision log shows that a gate fires and blocks nothing, and the row must hold the cause to tell a dead gate from a strict one.
  - Taken: decisions 1 to 3, one row per decision with who, what and why. Not taken: a log-only rollout for these changes, since they add fields and change no decision.

position: enforcement-gates conforms

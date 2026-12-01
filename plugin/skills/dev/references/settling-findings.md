# Settling reviewer findings

How dev step 7 settles a PLAUSIBLE finding before the PR opens, and how a finding that stays open reaches the user.

The reviewer's label says how far its reading got, not how much the finding matters: on repeated passes over the same code, the same defect came back under either label. A finding is never left, put off or ranked because of its label.

## One check per finding

A PLAUSIBLE finding states a failure (its `State:` and `Precondition:` lines) and names the one link the reviewer could not check (`Unchecked link:`). Settle the failure, once. The link is where the check starts, not the thing you settle:

1. Read what the link points at (the caller, the stored value, the other repository at the ref the map names, the PRD line), or run it: a throwaway script outside the repository, or a red test under step 4's rules. Then follow the stated failure to its effect: what the app's user sees, loses or cannot do, or what is stored or sent wrongly, and for how long.
2. Under the finding in the dev report, add one line: `Outcome: real | not real | cannot settle | pre-existing · <what you read or ran: path:line, or the command and its output line>`.

What each outcome means:

- `real`: the failure, or a part of it, reaches an effect. The line names the effect and how long it lasts and, when the link broke, which part is left. For example, the link asked whether a retry sends the message again; a queue does within minutes, so the message is not lost, and what is left is a screen that shows "Sent" until then: `Outcome: real · <the queue's path:line>; the link broke, left: the screen shows "Sent" for up to 5 minutes before the message leaves`. Fix it as step 7 fixes a CONFIRMED finding. When the fix changes what the task covers, it is the user's decision: one `AskUserQuestion` before the PR, worded as an open finding below.
- `not real`: no part of the stated failure reaches an effect: what you read or ran breaks the link and no other path leads there, or the state lasts one render and nothing reads it. A belief about how the app is used (one tab, one account, a fast backend) is not a reading; with no line that says it, the outcome is `cannot settle`.
- `cannot settle`: the check needs something this session cannot reach (a device, production data, another team's answer). Name what it is. The finding stays open.
- `pre-existing`: only when `git blame` shows its line comes from a commit outside this branch; quote the commit. The finding stays open.

An outcome that rests on something being absent (no timer, no caller, no retry) says where it looked: the search and the folders it covered go in the line, because the files you read do not show what another file holds.

One round per finding: no second reviewer run and no new lens to settle it. Step 7 is done when every PLAUSIBLE finding has its `Outcome:` line.

## An open finding

A finding is open when its outcome is `cannot settle` or `pre-existing`, when a `real` one waits on the user's answer, when the reviewer listed it under `Pre-existing:`, or when a CONFIRMED one is left unfixed.

- The dev report keeps the reviewer's text with its label, as the record.
- Wherever a person reads it (the report's summary, the reply, a question, `Needs attention` in the PR body per `opening-the-pr.md`), an open finding is one line: what the app's user sees, when it happens, and why it is still open. For example: "After a failed upload the list keeps the old file name until the page reloads; open because the retry needs the storage service, which this session cannot reach."
- Leave the label and any ranking word (minor, smaller, edge case, unlikely) out of those lines. The user judges how much it matters from what happens.

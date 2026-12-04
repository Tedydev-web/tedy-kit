# tedy-kit glossary

Words the skills, shared docs and scripts use with one fixed meaning.

## Language

**Draft**:
Unpublished text waiting for the user's approval before anything is posted under their name.
_Avoid_: preview, pending comment, proposal

**Approval block**:
The part of a reply (or a `send_to_user` message in T3 Code) right before a publish: for each item, one line naming where it goes, then its full text verbatim, then the lint's `warning:` lines, followed by `[AP-<8hex>]` via `AskUserQuestion` for one-way writes.
_Avoid_: quote block, fenced block, preview

**Action grant**:
A 15-minute, one-use SHA-256 record (`[AP-<8hex>]`) under `<state>/grants/`, minted only by `PostToolUse` when the user approves an `AskUserQuestion` / `ask_question` carrying `[AP-<8hex>]`, and consumed by `gate-dispatch.mjs` when the exact staged command and referenced files run.
_Avoid_: shell ask rule, sticky bypass

**Role skill**:
`/tedy:pm`, `/tedy:dev`, `/tedy:review-pr`, `/tedy:tester` or `/tedy:devops` (`/tedy-<role>` on Antigravity), run inline in the session the user types into. Work for another role is named, and the user is asked whether to run that skill now.
_Avoid_: job, cockpit, hand-off

**Hint**:
One sentence that states the current state and stops there, with no fix attached.
_Avoid_: suggestion, tip, recommendation

**Rebut**:
Verify a claim from a review, a bot or a PR body, then accept it or refute it with evidence.
_Avoid_: dismiss, push back, argue

**Settle**:
Decide, once, whether the failure a reviewer's PLAUSIBLE finding states reaches an effect, starting at the one link the reviewer could not check, and write the outcome (`real`, `not real`, `cannot settle` or `pre-existing`) with what was read or run.
_Avoid_: triage, downgrade, accept, defer

**Open finding**:
A reviewer finding that reaches the PR unfixed. It is shown to a person by what the app's user sees, when, and why it is still open, never by its label.
_Avoid_: minor finding, known issue, nit

**Raise**:
Surface a conflict between sources in the same turn, quoting both sides, so the user picks one.
_Avoid_: flag, escalate, mention

**Truth ladder**:
The order sources are checked against each other: the frontend matches the backend and the contract; the backend and the contract match the PRD and Figma. A project without them falls back to the written spec in `prd.files` (ADRs, architecture docs), then the work item or the user's words, then the code.
_Avoid_: source hierarchy, priority order

**Write-guard**:
The line `WRITE → <target> : <count and kind>` a script prints right before an external write, naming where it goes and what it holds.
_Avoid_: dry run, confirmation prompt

**READY**:
The verdict `project-map.mjs doctor` prints when a project map passes every check.
_Avoid_: OK, green, healthy

**Docs-claim**:
A fact taken from documentation that has not yet been checked against the code.
_Avoid_: documented behavior, known fact

**Tracker pack**:
The folder `plugin/trackers/<type>/` holding everything specific to one tracker product: its adapter data, its runtime, its CLI and its reference. The core reaches it only through the port in `plugin/lib/tracker.mjs`; `none` is the pack for a project without a tracker.
_Avoid_: tracker integration, plugin, provider

**Work item**:
One unit of work in the project's tracker, whatever the tracker calls it (a work package in OpenProject). Core prose says work item; a pack's reference uses the tracker's own word.
_Avoid_: ticket, task (for the general idea)

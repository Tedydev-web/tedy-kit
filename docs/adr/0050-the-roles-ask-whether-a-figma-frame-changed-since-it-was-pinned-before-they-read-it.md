# 0050: The roles ask whether a Figma frame changed since it was pinned, before they read it

Status: accepted 2026-11-26 (user decision: asked for an audit of how far the kit uses the tools it has, then chose "one composed command plus one step" over an automatic line at role start and over doing nothing, and asked for it to be built at once). Reviewed 2026-12-10 and extended by [ADR 0090](0090-security-p0-closures-dual-host-caching-compaction-and-compat.md) (measured `0/15` = `0%` adherence across Figma role sessions with `7/15` using MCP Figma directly; user chose to keep `figma-read.mjs changes` as an on-demand CLI and NOT add automatic role-start prints so the cached prefix stays clean), and extended by [ADR 0096](0096-figma-element-targeted-pinning-wireframe-preview-and-bare-id-lint.md) (ignoring volatile `fontPostScriptName` in node/subtree hashes, element-targeted `FrameOffsetRegion` pinning, and zero-extra-call wireframe pin preview).

## Context

- The kit could already answer "did this frame change" by hand: `versions`, `snapshot`, `diff` and `--version` exist (ADR 0048). No step of any role asks the question, and answering it meant composing three or four commands; two whole-file snapshots took about 200 seconds on one real file.
- Measured on one machine, transcripts since 2026-10-01: 180 sessions ran on the one mapped project with a Figma file and 76 of them read Figma. `diff` ran in 5 and `--version` in 3. In 43 `dev` sessions `diff` ran 0 times. Read commands, by contrast, were used wherever they are documented (`text` in 61 sessions), and the command every role starts with ran in 156.
- The baseline to answer the question was already on disk and unread. Draft and ledger pins held a hash for 151 frames, the first from 2026-10-26; the code rechecks such a pin at lint and at post and never after. Read again on 2026-11-26, 79 of the 151 differed from their latest pin. That is an upper bound, because the pin hash covers the frame's name and absolute position.
- A pin kept `lastModified` and no version, so the frame as it was when pinned could not be read back. The nodes response the pin is taken from carries `version`, and a version id stored 41 days earlier still read a frame back with the same hash.

## Decision

1. **One command.** `figma-read.mjs changes <node>` reads the node and rechecks every frame under it that a draft or ledger pinned, against each draft's own pin and not only the newest one, because a task written before an edit stays stale after a later draft pins the edited frame. It prints one line for each frame that is stale for some draft, naming those drafts. `changed`: its layers differ. `touched`: its layers are the same and its name, its place, or a component or style it uses moved. `gone`: deleted. `differs`: a draft pinned before this decision, so an edit cannot be told from a move; one line for each such draft, with its frames. The output is bounded: a frame line names at most six drafts and counts the rest, and above 20 such old drafts one line lists the frames alone and says a smaller node shows them draft by draft.
2. **New pins keep more.** A Figma pin also stores the file version it was read at and, for each frame, a shape hash. The shape hash ignores the frame's name and its place on the canvas, leaves out render bounds, and rounds each layer's box to a hundredth of a pixel. It is not the hash `snapshot` uses: on 80 frames spread over one file, that hash called 22 changed against a 41-day-old version, and in 15 of them only boxes differed, by about 0.0003 px, with no layer added or removed. The shape hash kept all 7 real edits as `changed` and read 14 of the 15 as `touched`. (ADR 0051 recounts this sample by reading both sides: 17 changed and 10 box-only, since 5 of the 22 showed no difference between the two reads.) The existing pin hash stays as it is, so every pin on disk still rechecks the same way at lint and at post.
3. **Added and removed frames.** The command keeps a list of the frames under the node in the state folder. The first run records it; later runs print what was added, removed, renamed or changed since. A plain run never replaces the list; `--accept` does, and only `/tedy:pm` passes it, in its publish step, once what it published answers every frame on the list.
4. **One step.** Step 3 of the reconcile flow runs the command before it reads the epic's node. `reconcile`, `pm` and `dev` all go through that step. A frame the command flags is read again before it is cited, and one that an item, a work item or a settled point rests on becomes a table row of its own.
5. **Left out.** No gate and no timer. No line printed by itself at role start. The command does not print which lines changed inside a frame; it prints the command that reads the frame as pinned. `review-pr` is not wired, and the reviewer agent may not run the command.

## Consequences

- Every reconcile on a project with Figma now spends one read of the epic's node plus one read for each 20 pinned frames under it. On a node that holds 146 pinned frames and 563 frames that was nine requests and about two minutes; on a node with five pinned frames, two requests and six seconds.
- The 151 pins already on disk have neither new field, so they print as `differs` until a role pins those frames again. On the largest node, 90 of 146 pinned frames differed from some draft's pin and 56 matched every pin; the newest pin alone would have flagged 75. Named draft by draft that was 132 lines, so above 20 old drafts the command prints one line with the frames.
- `snapshot`, `diff` and the decision pins of the review calibration keep the older hash, so they still read a box that drifted by a fraction of a pixel as a change. Changing that hash would make every stored snapshot and decision pin read as changed once; it is left for a decision of its own. ADR 0051 made it: they now use the same rounded hash.
- A rate limit in the middle is reported as a count of frames not checked, and the command still ends cleanly; the role says so in its report.
- The step is prose, which roles follow at a measured rate and not always. Review on 2026-12-10: count the sessions that ran a role on a project with Figma and read Figma, and among them the sessions that ran `changes` and then read a frame it flagged. Under half reopens the choice the user set aside, the line printed at role start.
- The frame list under a node grows stale until `/tedy:pm` accepts it; that is the point, since a change one role saw must still show for the next.

## Prior art

- Figma Help Center, Compare changes in Dev Mode (official documentation, studied 2026-11-26, via web)
  - https://help.figma.com/hc/en-us/articles/15023193382935-Compare-changes-in-Dev-Mode "If a frame or component has been updated since you last viewed it, you can compare its version history."
  - Lesson: the product raises the signal at the moment a developer opens a frame, against that viewer's own last look.
  - Taken: a per-frame baseline checked when a role is about to read the frame. Not taken: a visual side-by-side view.
- Figma REST API, webhooks (official documentation, studied 2026-11-26, via web)
  - https://developers.figma.com/docs/rest-api/webhooks/ "Figma recommends using a tool similar to ngrok to expose a public URL for your local webserver."
  - Lesson: push notification of file changes needs a public endpoint.
  - Not taken: webhooks, because the kit runs on one machine with no public address; the check is made when a role reads.
- u/OvertlyUzi on r/FigmaDesign (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/FigmaDesign/comments/1h6e1va/versioning_best_practices_designs_often_update/ "Designs often update while developers are working. They request I manage versions."
  - Lesson: designs moving under work in progress is a common pain, and teams ask a person to track it by hand.
  - Taken: the tracking is done by the tool against what was actually read, not by the designer keeping versions.

position: none (no position page covers reading a design source again after it was pinned)

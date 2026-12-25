# 0119: The waiting list shows one row per work, and a published batch leaves it by itself

Status: accepted 2026-12-25 (the maintainer approved a five-step plan after the counts below). Extends [ADR 0008](0008-derived-waiting-list.md) and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md).

## Context

The maintainer reported that drafts and reports are everywhere, that nobody can tell which file belongs to which piece of work, and that things get missed. Counted on 2026-12-25 on the maintainer's machine:

1. **The list was a file listing.** `pending.mjs list` printed `221` lines in the largest project: `198` drafts, one line each, with no name but the path. Over all projects `287` files lay at the top of `plans/drafts/`.
2. **Published drafts stayed listed.** `67` of the `287` are batch files, the input of `publish-batch.mjs`, whose publisher had printed that all items ran and which nobody touched since. `53` of them set the status of one or two work items. Archiving was a second command that the agent had to remember. It did remember for the drafts that a batch names: `2` published ones were left.
3. **The link from a file to its work cannot be rebuilt later.** File names carry no common key: `29` of the `287` hold a pull request or task number. The transcripts give back the chat for `43%` of all files under `plans/`. For the drafts of the last 14 days, the `Write` call or the `Bash` command that made the file names it in `129` of `150` cases.

## Decision

1. **`publish-batch.mjs` archives its own batch file** when every item has been published and the file sits under `plans/drafts/`. It moves only that file, prints `archived:`, and logs the move in `MOVES.tsv`. A failed item leaves the file where it is. A failed move is reported as such and does not turn a finished publish into an error. The drafts that the batch names stay for `pending.mjs done`, because one draft can be published in parts. `done` on a file of this project that is already in the archive says so and succeeds.
2. **The chat is recorded when the file is made (`plugin/lib/plan-owners.mjs`).** The `PreToolUse` dispatcher, which all three hosts share, appends the path, the chat id and the transcript path to `<state>/plan-owners.jsonl` for a `Write` or `Bash` call that names a file under `plans/` which does not exist yet. An existing file keeps its owner. A refused call records nothing. A recorder that fails to load or to write is logged and never changes the verdict.
3. **The list shows works (`plugin/lib/pending-works.mjs`).** Drafts are grouped by pull request number within a repository, then by the chat that made them. A one-line stub is a work of its own, and so is a file with no recorded chat. A row holds the name of the work (the chat's own title, the pull request, or the first line of the file), how long it has waited, and the main file, a document before a payload. A payload is named by what it would publish.
4. **Seven rows, and a count of everything else.** Works due or touched last come first. One line counts the works left out and how many of them are older than 14 days, one line counts unpushed branches, worktrees and scheduled items, and a source that could not be read is always named. `list --all` names every file and every draft pull request. When the profile's `config.json` cannot be read, the list is printed in English. `SessionStart` shows the same rows. `tedy status` and the cockpit keep the flat list. A row of a draft pull request keeps its failed checks and merge state (ADR 0091). The label `gated by: human approval` of ADR 0089 is gone from `pending.mjs list`, because it stood on drafts that by their place all wait for approval; `blocked by` stays.
5. **Nothing is deleted, and old drafts are not moved on their own.** The files already published are moved once, after the maintainer has read the table.

Reports, older files elsewhere in `plans/`, and scratch folders are not part of this decision.

## Prior art

- MrLesk/Backlog.md at `31f74334` (source, studied 2026-12-25, via github)
  - card: mrlesk-backlog-md
  - https://github.com/MrLesk/Backlog.md/blob/31f74334356fa3547dedd1b67bc7b3b7305a9a2c/README.md#L90 "**Waiting for you** inbox"
  - Lesson: what waits on a person is shown apart from the full board, and finished tasks move to a folder of their own where they stay readable.
  - Taken: both. Not taken: an id and a status field in every file, because a second copy of the state goes stale (ADR 0008).
- GitHub Actions, job summaries (official docs, studied 2026-12-25, via web)
  - https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands "so that someone viewing the result of a workflow run doesn't need to go into the logs"
  - Lesson: a run has one page for the person, and its raw files are kept beside it.
  - Taken: a row names one main file and counts the others.
- ishizakahiroshi/docsweep at `3b78cada` (README, studied 2026-12-25, via github)
  - card: ishizakahiroshi-docsweep
  - https://github.com/ishizakahiroshi/docsweep/blob/3b78cada891e81469fa9071664c3a02af5b089c5/README.md#L9 "複数プロジェクトを横断 INDEX で一望できます"
  - Lesson: the closest tool found; it reads a status label in the title of each agent-made file and moves finished ones to an archive.
  - Not taken: the label. An agent has to remember to change it, which is the step that failed here `67` times.

no social prior art: 2026-12-25 x: "AI coding agent generated markdown reports plans file sprawl organize index archive"; reddit: "AI coding agent generated markdown reports plans file sprawl organize index archive"

sweep-receipt: sha256:bbbeb701f2cc89ee3a290ba8b0e6c3709be4264cf6dadbae638ec7f88abc0946 (github, x:need_login, reddit:timeout, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, 70 hits)

position: none (no position page covers how waiting work is shown to the user)

## Consequences and kill criterion

- Files made before this change have no recorded chat, so an old draft is a work of its own. The gain comes with new files.
- A path built by a shell variable, by a script or by a program is not recorded. Such a file is a work of its own. A path with a space in it is not read right from a `Bash` call; none of the `258` drafts of today has one.
- Codex sends one patch for several files. When a later file of the patch is refused, the files before it are recorded although the patch never ran. The record is replaced when a call makes the file.
- Only transcripts of Claude Code name their chat. A chat on Codex or Antigravity is named by the first line of its main file. Of `80` large Claude Code transcripts, `77` name the chat and `76` name it in the last `256` KB, the part that is read.
- A batch file published from a linked worktree is not archived, and the publisher says so. The list does not read the drafts of a worktree either.
- With the drafts of today the grouping itself does little: `198` drafts became `192` works. The shorter list comes from the limit of seven rows.
- `plan-owners.jsonl` is never pruned, and session start reads it whole; a line is about `250` bytes.
- A `Bash` call that only reads a missing path records it too. The record is replaced when a call makes the file.

**Checked, 2026-12-25.**

- The same project, read only: `221` lines became `10`. The old list, the new `list --all` and the groups hold the same `198` drafts, each in exactly one work. The branch and worktree lines are identical. With GitHub included, both versions list the same `4` draft pull requests.
- `plugin/tests/pending-works.test.mjs` covers the grouping, the counts, the record and the archive step; it was written first and failed.
- The hook scripts of Claude Code, Codex and Antigravity were run with a payload of each host, and each recorded the chat. `PreToolUse` loads the recorder only for a call that names `plans/`; the import baseline of the dispatcher rises from `21` to `22`.

**Independent review, 2026-12-25.** A model of another vendor read the first version and made `14` findings about its code, each with a run that shows it. Fixed: a file name could add a line or a control character to the list, a broken `config.json` emptied the list at session start, a draft pull request lost its address when a draft about it existed, `done` reported a file of another project or a folder as archived, a slash at the end of a project path or a `plans` folder inside `drafts` split one pull request into several works, an impossible due date broke the order, a title was cut in the middle of a word, and a web address was recorded as a file. Named above as limits: the refused Codex patch, the chat names, the worktree and the space in a path. Left as they are, because no such case is in the `258` drafts, the `8` project maps or the payloads of the three hosts: drafts with Windows line ends, a project path that is a symbolic link, a mapped folder that no map covers from inside, owner rows with a damaged type, calls with no chat id, and a footer that repeats itself only when the formatter is called without the command. The review also found four weak tests; three were made stricter. The source was then broken in `14` places, one at a time, and the tests noticed each.

**Kill criterion.** Thirty days after the release: the maintainer still opens files one by one to find a work, or an unfinished item was archived. Then the flat list comes back, or the automatic move stops. Also counted: the chat is known for at least `7` in `10` new files in `plans/drafts/`, and at most `5` published batch files are still listed.

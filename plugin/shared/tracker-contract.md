# Tracker contract

A tracker is a pack under `plugin/trackers/<type>/`, registered in `plugin/lib/tracker.mjs` (ADR 0025). The map's `tracker.type` picks it; a map with no `tracker`, or `tracker: false`, gets the `none` pack, so no PR needs a reference and the status scripts have nothing to move. The real packs today are `openproject` and `github`; each one's specifics are in its `plugin/trackers/<type>/reference.md`.

## Three layers

- **The pack** holds facts about the tracker product: its reference syntax and no-item line, how it renders text, its form check and lock, its token file, the write verbs that need approval.
- **The map** (`tracker.flow`, `tracker.rules`) holds one project's process on that instance.
- **The profile's `rules.md`** holds the user's policy, in words that name no tracker.

## The port

- `adapter.mjs`, data only and no I/O (gates import it statically): `type`, `label`, `cli` (the shim name under `plugin/scripts/`, kept stable because settings ask rules and batch files name it), `writeVerbs`, `applyVerbs`, `ref` (`example`, `noneExample`, `hasRef`, `hasNone`, `first`, `format`), `linkedIds`, `token` (`file`, `patterns`, `host`, `reason`) and `summarize` for `publish-batch.mjs --summary`; `runtime` loads the rest. Optional: `ownsGhWrite(args)` with `rawWriteReason`, for a pack whose items GitHub holds, so git-gate denies a raw `gh` write of them in that pack's projects whatever `gates.ghWrites` says.
- The runtime, imported only by the status scripts and `github-write.mjs pr-body`: `connect`, `gatherFacts` (gets the map's `tracker` block and returns a neutral item `{ id, subject, lock, author, assigneeId }` and the status facts), `statusItem` (the batch item that writes one step) and `generatedFor`; optional: `doctor(tracker)`, the pack's rows for `project-map.mjs doctor`. Lock handling stays inside it. Planning stays in core, in `plugin/lib/status-plan.mjs` and `plugin/lib/status-flow.mjs`, so every pack gets the same rules.
- `reference.md`: what the skills call (read one item, the PR body, the reference forms, the no-item line) and everything else specific to the tracker.

## Required and optional commands

A pack's CLI must offer `get` and `pr-body`. Every other command below is optional: a caller checks the pack's reference before using one, and a pack without it says so in its reference. Commands it does offer keep the arguments, output lines and exit codes below.

## Adding a tracker

1. Create `plugin/trackers/<type>/adapter.mjs` with the data fields above, and its runtime when it moves status.
2. Add its CLI under `plugin/trackers/<type>/` and a shim in `plugin/scripts/`.
3. Write `plugin/trackers/<type>/reference.md`, starting with the "What the skills call" table.
4. Add one line to `TRACKERS` in `plugin/lib/tracker.mjs`.
5. `npm test`: the contract test in `tracker.test.mjs` and the PR reference test in `tracker-gate.test.mjs` run on every registered pack, the fake tracker there shows the status path a pack must fit, and `tracker-structure.test.mjs` keeps core code free of its name.

## Inputs

- **Map:** `tracker: { type, instance, project, repo, rules }` from the project map. `--project <id>` overrides `project`, and `--repo <owner/name>` overrides `repo`.
- **Credentials:** the adapter reads them from the user's own configuration, outside the profile and every repository, and never prints them; error messages pass through `redact` from `api-request.mjs`.
- **Drafts file:** a JSON array, one object per work item:

  | Field | Meaning |
  |---|---|
  | `slug` | Stable identifier across runs; a slug the sidecar already knows updates that item instead of creating a twin |
  | `type`, `subject`, `description` | Item type, title, and a body with Goal, Checklist and AC sections |
  | `estimate`, `startDate`, `dueDate`, `assignee` | Planning fields; `estimate` in hours |
  | `parent`, `relates[]`, `blocks[]` | Ids, or slugs of drafts earlier in the same file |
  | `status` | Applied after the main write |
  | `merge` | Id of an existing open item that is the same work: only missing checklist and AC lines are appended |
  | `id` | Existing item the sidecar does not know yet; its slug is recorded after a successful update |

- **Sidecar:** a slug → id map per instance and project, written only by `apply` and `rollback`. `_last_apply: { at, created }` records the latest batch so `rollback` can undo it.

## Commands

### `get <path>`

Read-only request to the tracker API; prints the JSON response.

### `evidence <id>`

Packs with an `evidence <id>` read verb use it as the default role read in their reference. It supplies the task, source locations, private previews and gaps. A preview requires inspection before a role cites its contents. A tracker without this verb keeps its existing read command.

### `list [--parent <id>] [--assignee <name>] [--status open|<name>] [--type <name>]`

Read-only. One line per matching item (id, type, status, assignee, dates, subject), across every page.

### `preview <drafts.json>`

Read-only. Lints every draft (`task-lint.mjs`), has the tracker validate each payload, and prints one line per draft: `create`, `update #id` or `merge #id`, the slug, lint and validation results, warnings, and the closest existing item for each create. Ends with a readiness line and `WRITE → <host> · project <id> : N create · N update · N merge`. Records the versions of the items it read, so `apply` can tell what changed since. Exit 1 when any draft has a lint block or a validation error.

### `apply <drafts.json>`

Writes. Refuses (exit 1) unless the last preview of this file was clean and no item changed since. Creates, updates or merges in file order, adds relations and statuses, records new slugs and `_last_apply` in the sidecar after each create, then reads every item back and prints `verified N/N`. Exit 1 when an item differs from its draft or a relation was not created.

### `set <id> [--status <name>] [--assignee <name>] [--priority <name>] [--estimate <hours>] [--start <YYYY-MM-DD>] [--due <YYYY-MM-DD>]`

Read-only without `--apply`: one line with the item, each named field as before → after, the validation result and the item's `lock` (its version, or what the pack's reference names when the tracker has none), then `WRITE → …`. With `--apply --lock <n>` it writes only the named fields, refuses when the item is no longer at that lock, and prints the item as read back.

### `comment <id> --body-file <file>`

Read-only without `--apply`: previews one comment on an item and refuses a comment that is already there. With `--apply` it posts the comment and reads it back.

### `comment-edit <comment-id> --body-file <file>`

Read-only without `--apply`: previews rewriting a comment the token's user posted, and refuses anyone else's. With `--apply` it rewrites it and reads it back.

### `relation <from-id> <to-id> --type <type>`

Read-only without `--apply`: previews setting the one relation between two items, showing an existing one as replaced. With `--apply` it replaces the old relation, reads the new one back, and puts the old one back when the tracker refuses the new one.

### `relation-delete <relation-id>`

Read-only without `--apply`: shows the relation. With `--apply` it removes it and checks it is gone.

### `pr-body <id>`

Read-only on the tracker. Prints the header of a pull request body: the tracker's reference as the first line and `<!-- task read at <time> -->` as the second; the task text stays in the tracker. It records the header's SHA-256 in the kit's state directory, so `github-write.mjs pr-body` can tell this output from a hand-written one: a ready PR of the user's takes only a body that starts with an unedited header for the work item it already points to (`github-write.mjs` hashes the first two lines, ADR 0034).

### `rollback [--delete]`

Read-only without `--apply`: lists the items the last `apply` created, with status and last update. With `--apply` it closes them, or deletes them with `--delete`, children first; it never touches items that `apply` updated or merged, refuses to delete an item changed after the apply, and removes deleted slugs from the sidecar.

## Guarantees

- Every write is preceded by a read-only run of the same command whose `WRITE →` line the user approved. A planned status move has its line from `op-status.mjs` or `merged-sweep.mjs` instead, which the user approves in `strict` mode and otherwise reads after the move.
- An item that changed in the tracker after the preview is never overwritten; the command refuses and asks for a new preview.
- Exit codes: 0 success, 1 refused or partly failed, 2 usage error.

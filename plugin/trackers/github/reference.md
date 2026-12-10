# GitHub Issues

This pack implements the tracker port in `<plugin>/shared/tracker-contract.md`: the commands, the drafts file, the sidecar and the guarantees every adapter shares. What follows is specific to GitHub Issues; the skills read it as `<plugin>/trackers/github/reference.md` when the map's `tracker.type` is `github`.

## What the skills call

| Need | GitHub Issues |
|---|---|
| Read one work item | `node <plugin>/scripts/github-issues.mjs get <n>` |
| A PR body built from the item | `node <plugin>/scripts/github-issues.mjs pr-body <n> > <tmp>/pr-body.md` |
| The reference a PR body carries | `owner/name#<n>`, which `pr-body` always writes; also read: `#<n>` in a PR of the tracker repo itself, and an `https://github.com/<owner>/<name>/issues/<n>` link |
| The no-item line, by the user's choice | `#none: <reason>` as the body's first line |
| Drafts, status, comments, relations, rollback | `preview`/`apply`, `set`, `comment`, `relation`, `rollback` below |

## The map

```json
"tracker": {
  "type": "github",
  "repo": "acme/app",
  "flow": { "Issue": { "start": "status:in-progress", "review": "status:in-review", "merged": "closed", "revert": "status:in-progress" } },
  "not_started": ["open"]
}
```

- `repo` is the repository whose issues are the work items. It may differ from the code repositories in `repos[]`; then a PR body names the issue as `owner/name#<n>`, because a bare `#<n>` there is the code repository's own number.
- A status in `flow` and `not_started` is `open`, `closed`, or the name of a label. GitHub issues are only open or closed, so every other status is a label: the flow's labels are the status labels, an issue carries at most one, and an open issue with none is `open`. A closed issue is `closed` whatever its labels.
- The flow is keyed by the issue's type: its GitHub issue type (organisation repositories) or `Issue` when it has none.
- An author's role for `by_role` is GitHub's author association (`OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR`, …).

## Setup questions

`/tedy:setup` asks, for a GitHub tracker:

1. Which repository holds the work items (`owner/name`); offer the map's code repositories first.
2. Which label means each flow event (start, review, revert), per issue type, and whether a merge closes the issue or moves it to a label such as `status:ready-for-test`.
3. Which statuses a person sets before work starts (`not_started`, usually `open`).
4. The team split, as for any tracker.

`project-map.mjs doctor` then checks `gh auth status`, that the repository exists with issues on, and names each status label the repository lacks. The kit never creates a label; the user does, with `gh label create`.

## Writing for GitHub

- GitHub turns every bare `#N` into a link to issue or PR N of the repository the text lives in. A number that is not one of the tracker repo's issues goes in backticks, `` `#61` ``.
- `node <plugin>/scripts/github-issues.mjs` calls `gh` and nothing else, and needs a gh whose `gh api --help` lists `--slurp`; gh keeps its own login, so no token ever reaches the kit or a command line. Every issue write goes through `github-issues.mjs`; git-gate denies a raw `gh issue …` write, a `gh api` write to an `/issues` endpoint, or a GraphQL issue mutation (`createIssue`, `updateIssue`, `addSubIssue`, `addBlockedBy`, …), in a project whose tracker is `github`, whatever `gates.ghWrites` says. When the script lacks what the work needs, stop and tell the user instead of writing another way.
- A PR body never carries a closing keyword (`Closes #<n>`, `Fixes #<n>`): GitHub would close the issue on a merge into the default branch, which moves its status without the approval `set` asks for, and skips the map's `merged` status when it is a label.

## Drafts file

A JSON array, one object per issue:

```json
[{
  "slug": "task-fe-empty-state",
  "type": "Task",
  "subject": "[FE] Empty state",
  "description": "## Goal\n…\n\n## Checklist\n- [ ] …\n\n## AC\n- [ ] …",
  "labels": ["area:fe"],
  "assignee": "octocat",
  "milestone": "Sprint 12",
  "estimate": 1.5,
  "startDate": "2026-11-18",
  "dueDate": "2026-11-19",
  "parent": 120,
  "relates": [118],
  "blocks": [],
  "status": "status:in-progress"
}]
```

- `subject` is the title and `description` the body. `estimate`, `startDate` and `dueDate` have no GitHub field, so they are appended to the body as one line, `Estimate: 1.5 h · Start: 2026-11-18 · Due: 2026-11-19`; to change them later, update the draft and apply it again.
- `type` is a GitHub issue type of the repository's organisation; leave it out, or write `Issue`, on a personal repository. `task-lint` reads it as for any tracker. GitHub drops a type silently for a user without push access, so the read-back checks it.
- `labels` must exist in the repository; `apply` adds them and never removes a label someone else set. `assignee` is a login that can be assigned; `milestone` is an open milestone's title or number.
- `parent` makes the issue a sub-issue of that issue; a link already there is left alone, so applying the same file again adds none twice. `relates` and `blocks` use GitHub's issue relations (`relates_to` and `blocked_by`). Each takes issue numbers, or slugs of drafts earlier in the same file.
- `status` is applied after the main write, as `set` would.
- `id` targets an existing issue the sidecar does not know yet; `apply` records its slug after the update succeeds.
- The sidecar is `<state>/trackers/github/<owner>__<name>.json`, with the contract's format (`slug → number`, `_last_apply`); only `apply` and `rollback` write it.

## Commands

| Command | Writes | What it does |
|---|---|---|
| `get <n> [--comments] [--sub-issues] [--parent]` | no | One issue, or its comments, sub-issues or parent |
| `get <api path>` | no | Any other GET, for example `repos/<owner>/<name>/labels` |
| `list [--parent <n>] [--assignee <login>] [--status open\|closed\|<label>] [--type <name>]` | no | One line per matching issue (number, type, status, assignees, milestone, title), every page; pull requests are left out |
| `preview <drafts.json> [--pinned-at <ledger>]` | no | `task-lint` on every draft, then the checks GitHub has no form for: the labels, assignee, milestone and issue type exist, the status is in the flow, links point to known slugs, and no field the pack cannot write; prints `create` or `update #n` per slug with `form ok` or `form errors: …`, the readiness line, the `WRITE →` line, a `pinned:` line per Figma file and Google Doc the drafts link (as the OpenProject pack does), and the `approval lines:` block with the body as it will be written. Records each updated issue's `updated_at` |
| `apply <drafts.json>` | yes | Refuses unless the last preview of this file was clean, no updated issue changed since, and no pinned source moved; creates or updates in file order, adds parent, relates, blocks and status, records new slugs in the sidecar, reads every issue back and prints `verified N/N` |
| `set <n> [--status <open\|closed\|label>] [--assignee <login>]` | no | Preview: the status and assignee before → after, the checks, and `lock <status>`, the status it read |
| `set <n> … --apply --lock <status>` | yes | Refuses when the issue is no longer at that status; closes, reopens or swaps the status label (one label added or removed at a time, other labels kept), replaces the assignees with the one named, reads it back |
| `comment <n> --body-file <file> [--pinned-at <ledger>]` | no | Preview of one comment; refuses a comment the issue already has; pins the body's links |
| `comment <n> --body-file <file> --apply` | yes | Rechecks the pins, posts the comment and reads it back |
| `relation <from> <to> --type parent\|relates\|blocks` | no | Preview: `parent` makes `<to>` a sub-issue of `<from>` (showing its current parent), `blocks` marks `<to>` blocked by `<from>`; refuses a link already there |
| `relation … --apply` | yes | Writes the link through the sub-issues, `relates_to` or dependencies API and reads it back; `parent` replaces an existing parent |
| `rollback` | no | Lists the issues the last `apply` created, with status and last update, and the `approval lines:` block |
| `rollback --apply` | yes | Closes them as not planned, children first; never touches an issue `apply` updated |
| `pr-body <n>` | no | The PR body header: `owner/name#<n>` and `<!-- task read at <updated_at> -->`; records its hash for `github-write.mjs pr-body` |

Every command takes `--repo <owner/name>` to override `tracker.repo`. Every write goes through `publish-batch.mjs` (`shared/decision-points.md`), stopping for one `[AP-<8hex>]` `AskUserQuestion` confirmation on one-way writes (reversible status/assignee moves run via `--moves` in `standard`/`light` mode): show the text it writes or the `approval lines:` block in the message that runs `--summary`, then confirm and run `--shows`.

A status move from `op-status.mjs` or `merged-sweep.mjs` is a `set` with `--lock` at the status it leaves; when a `merged` list has several steps, each later step's lock is the status of the step before it, so the batch items carry them in order.

## What this pack cannot do

- **Projects v2:** no status, estimate or date field of a GitHub Project is read or written; status is labels plus open and closed only.
- **Priority, estimate and dates through `set`:** GitHub issues have no such fields; `set --priority`, `--estimate`, `--start` and `--due` exit 2. Use a label for priority and a drafts file for the body line.
- **`merge` drafts and the closest existing issue:** no checklist merge into an existing issue and no `similar` row in `preview`; search with `list` before drafting.
- **Custom fields, `precedes` and `follows`:** GitHub issues have none; `preview` refuses them.
- **`rollback --delete`:** GitHub deletes an issue only through an admin GraphQL mutation this pack does not run; it refuses and closes instead.
- **`comment-edit` and `relation-delete`:** not offered; edit or remove those on GitHub by hand.
- **Version check on a field edit:** GitHub has no version number. `apply` compares `updated_at` with the preview, which also moves on a new comment, and `set` compares the status.

# Project map schema

One file per project, `<profile>/projects/<name>.md` (profile layout: `plugin/shared/profile-layout.md`): a short note for people, then exactly one ```json block that `plugin/scripts/project-map.mjs` parses. `/tedy:setup` writes and updates maps; the user answers questions and never edits a map by hand.

A folder named like the map, `<profile>/projects/<name>/`, holds optional notes too long for the map: `review-calibration.md` is how the project's stack really works, read by `/tedy:review-pr` and the `reviewer` agent.

A map keeps only what cannot be looked up. Repository remotes, default branches, stacks and package scripts come from the repositories each run, because a copy here goes stale.

| Field | Required | Meaning |
|---|---|---|
| `version` | no | Map format version; unset means 1, the current one. `doctor` names it, fails on a version newer than the kit, and says what a migration would add to an older one |
| `name` | yes | Same as the file name without `.md` |
| `paths` | yes | Absolute workspace paths; a session whose cwd starts with one of them uses this map, longest prefix first. When no path matches, a cwd inside a git repository that exactly one map lists in `repos[]` uses that map: a worktree anywhere through git's common dir, or another clone through its `origin` remote (`git@host:o/r`, `https://host/o/r` and `ssh://` forms count as one). Two maps listing it resolve to none |
| `repos[]` | yes | `{ path, role, branch?, readonly? }`. `path` is relative to `paths[0]`. `role` is free text: `FE`, `BE`, `contract` (smart contracts or shared schemas such as proto), `admin-FE`, `admin-BE` and `prototype` keep their place on the truth ladder (`reconcile-flow.md`); any other word, such as `engine`, `infra` or `docs`, is read as code with no rank of its own. `branch` is the integration branch when it is not `origin/HEAD`. `readonly: true` means read and propose, never edit |
| `language` | yes (`pr_review`) | `{ pr_review, pr_body, tracker, doc_figma }`, each `vi` or `en`; an unset one is `en`. `pr_review` is the review comments, `doc_figma` the Doc and Figma comments. `tracker` sets the language `task-lint` expects in work item subjects and descriptions (with `en`, Vietnamese prose is blocked; with `vi`, it is allowed), and `/tedy:pm` writes tasks in it. `pr_body` is the language of the prose the agent writes into a PR body, such as the reason on a no-item line; the tracker's PR-body output is kept as printed, because git-gate and the status sweep read its header |
| `prd` | no | The written spec. Google Doc: `{ doc, tabs: { "<epic nn>": { tab, title, uc } } }`, one tab per epic, `uc` the use case prefix such as `UC_SW`. `prd.heading` (optional) is the regular expression a use case heading line matches, with one capture for the id and one for the title; the default `^(UC_[A-Z]{2,}_[A-Z0-9]+): (\S.*)# Project map schema

One file per project, `<profile>/projects/<name>.md` (profile layout: `plugin/shared/profile-layout.md`): a short note for people, then exactly one ```json block that `plugin/scripts/project-map.mjs` parses. `/tedy:setup` writes and updates maps; the user answers questions and never edits a map by hand.

A folder named like the map, `<profile>/projects/<name>/`, holds optional notes too long for the map: `review-calibration.md` is how the project's stack really works, read by `/tedy:review-pr` and the `reviewer` agent.

A map keeps only what cannot be looked up. Repository remotes, default branches, stacks and package scripts come from the repositories each run, because a copy here goes stale.

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | Same as the file name without `.md` |
| `paths` | yes | Absolute workspace paths; a session whose cwd starts with one of them uses this map, longest prefix first |
| `repos[]` | yes | `{ path, role, branch?, readonly? }`. `path` is relative to `paths[0]`. `role` is free text: `FE`, `BE`, `contract` (smart contracts or shared schemas such as proto), `admin-FE`, `admin-BE` and `prototype` keep their place on the truth ladder (`reconcile-flow.md`); any other word, such as `engine`, `infra` or `docs`, is read as code with no rank of its own. `branch` is the integration branch when it is not `origin/HEAD`. `readonly: true` means read and propose, never edit |
| `language` | yes (`pr_review`) | `{ pr_review, pr_body, tracker, doc_figma }`, each `vi` or `en`; an unset one is `en`. `pr_review` is the review comments, `doc_figma` the Doc and Figma comments. `tracker` sets the language `task-lint` expects in work item subjects and descriptions (with `en`, Vietnamese prose is blocked; with `vi`, it is allowed), and `/tedy:pm` writes tasks in it. `pr_body` is the language of the prose the agent writes into a PR body, such as the reason on a no-item line; the tracker's PR-body output is kept as printed, because git-gate and the status sweep read its header |
| `prd` | no | The written spec. Google Doc: `{ doc, tabs: { "<epic nn>": { tab, title, uc } } }`, one tab per epic,  reads `UC_SW_08: Title` and `UC_SWP_01: Title`. `prd.fields` (optional) lists the section names inside a use case; the default is the twelve names `prd-section.mjs` knows (`Description`, `Business Rules`, `Error States` and the rest). `prd-section.mjs` reads both from the map of the working directory, and says so when a tab has no heading that matches. Markdown in a repository: `{ files: ["<path relative to paths[0]>"] }`, where a directory stands for every `.md` file under it, so a project whose spec is its ADRs and architecture docs lists their folder. `false` records that the project has no written spec; no skill asks for one again |
| `figma` | no | `{ file, nodes: { "<epic nn>": [{ node, label }] } }`; `label` is the name visible on screen. `false` records that the project has no Figma; no skill asks for a node again |
| `demo` | no | `[{ url, covers }]`: PM demo pages used as a third reference |
| `verify_gotchas` | no | Traps the config does not reveal, one sentence each |
| `tracker` | no | `{ type, instance, project, rules: [], flow?, not_started?, merge_status?, open_status?, revert_status? }`, or `false` to record that the project tracks no work items, so no skill asks for one and no PR needs a reference. `type` names a pack under `plugin/trackers/` registered in `plugin/lib/tracker.mjs` (today `openproject`). `rules` are the project's own process, one sentence each, that `/tedy:dev` and `/tedy:pm` follow over their defaults: branch names, how work splits into tasks, how it is estimated and scheduled, who is assigned, and which statuses the tracker's token may set. A rule that holds for one project belongs here, never in a shared skill. `flow` maps a work item type to `{ start, review, merged, revert, by_role? }`: the status when work begins, while a PR into the integration branch is open, once every linked PR merged, and after a revert. `merged` may be a list walked in order when the tracker's workflow allows no shortcut, such as `["Fixed (Dev Done)", "Closed"]` for a bug that cannot go from `Merged/Code Review` straight to `Closed`; `by_role: { "<OP role of the author>": { merged, assign: "author" } }` overrides `merged` and hands the work item back to its author, such as `{ "Tester": { "merged": "Fixed (Dev Done)", "assign": "author" } }`. `op-status.mjs` and `merged-sweep.mjs` read it (`plugin/shared/status-flow.md`); a map without `flow` falls back to the three fields below. `merge_status` maps a work item type to the status it takes once its PR is merged, such as `{ "Task": "Merged/Code Review", "Bug": "Fixed (Dev Done)" }`; `merged-sweep.mjs` reads it and only touches the user's own work items. `open_status` (same shape) is proposed when the user's PR opens and the work item is still in one of the `not_started` statuses; `revert_status` (same shape) when a merged PR titled `Revert …` links it |
| `truth_overrides` | no | Sentences that change the default truth order, each with its date and source |
| `team` | no | `{ "<area>": "<person>" }` assignment split |
| `open_questions[]` | no | `{ q, tried }`: what is unknown and what was already searched |
| `glossary` | no | `{ "<preferred term>": ["<term to avoid>", …] }`: one concept, one word in tracker tasks. `task-lint` and the tracker's `preview` warn on an avoided term in a subject or description, outside code spans, quoted copy and `{placeholders}` |

Each role skill runs inline in the session the user types into; no key changes that. A map an older kit wrote may still hold `sessions` or `jobs`: both are ignored, and `project-map.mjs doctor` names them in one `warn` line.

`node <plugin>/scripts/project-map.mjs explain [key]` prints every key with its one-line meaning and the map's value (`(unset)` when absent), or one key; it never prints a token, because every value passes the kit's redaction.

## What doctor checks

`plugin/lib/project-map-schema.mjs` holds the fields of the table above as data, with a one-line meaning each. `project-map.mjs doctor` checks the map against it: a key the schema does not know is a `warn` (a typo is ignored by every script), and a value of the wrong type, or a language other than `vi` or `en`, is a `fail` that stops the other checks. Then it checks the required fields, the repositories, the tracker type and the sources, and names each gap by the role it degrades:

- `gap status moves: NOT_READY`: a tracker with no `flow` (and no legacy `merge_status`), so `op-status.mjs` and `merged-sweep.mjs` skip every work item.
- `gap status moves: READY with gaps`: a flow with no `not_started`, so an item still in its tracker's first status never moves when work starts.
- `gap pm: READY with gaps`: a tracker with no `team`, so every new task's assignee is asked.

Its first line is `NOT_READY` on any `fail`, `READY with gaps` when only gaps remain, and `READY` otherwise. When the working directory is its own git repository under the map's path but in no `repos[]` entry, `doctor` prints a `warn map match` line and `resolve` a `warn:` line on stderr, because the map matched only through its broad path.

## Runtime state

Times that change on every run stay out of the map, so a profile kept in git does not churn. `node <plugin>/scripts/project-state.mjs get|set <field> [<value>]` keeps them in `$TEDY_STATE_DIR/projects/<name>.json` (default `~/.local/state/tedy`), finding the map from the working directory or `--map <name>`. `project-state.mjs migrate` copies them once from maps that still carry them.

| Field | Meaning |
|---|---|
| `last_reply_check` | ISO timestamp of the last reply sweep by `/tedy:pm` |

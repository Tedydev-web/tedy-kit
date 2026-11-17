# Setup flow

How `/tedy:setup` builds and updates a project map. This file is the single source; role skills that meet a missing field follow "Filling a gap mid-task" below. Questions follow `<plugin>/shared/decision-points.md`; the schema is `<plugin>/shared/project-map-schema.md`; maps live in the user's profile (`<plugin>/shared/profile-layout.md`).

## Three tiers

1. **Mechanical**: a missing remote ref, an unfetched sibling repo. Fix it read-only (`git -C <repo> fetch -q origin`) or print the exact command, then continue.
2. **Verified single answer**: a fact a command proves and only one answer fits, such as the base branch of every recent merged PR or the only repository with `nest-cli.json`. Apply it with one evidence line (`base of 28/30 merged PRs: dev`).
3. **Preference, ambiguity, or anything that writes**: ask. A guess is never the user's answer, however likely it looks. Every question carries `setup.found` with what was checked.

## Profile first

Every run starts with `node <plugin>/scripts/profile.mjs doctor`. When its first line ends with `(missing)` or it prints `rules: missing`, the user has no profile yet:

1. One `AskUserQuestion`, header `profile.header`, with `setup.found` naming the directory doctor printed:
   - `profile.create`: create the profile in that directory.
   - `profile.elsewhere`: the user types a folder in "Other"; the option description says that `~/.claude/settings.json` is backed up and gets `TEDY_PROFILE_DIR` in its `env` block. On this answer, do that so hooks and commands find it in new sessions, and put `TEDY_PROFILE_DIR=<folder>` in front of every `node <plugin>/scripts/...` command for the rest of this run.
   - `profile.stop`: stop setup; nothing is written.
2. One multi-select `AskUserQuestion`, header `conventions.header`, asking which rules the user's team keeps, because each turns on a gate that blocks work that breaks it:
   - `conventions.noComments`: source holds no comments; the description says JSDoc, license headers and `TODO` lines are then blocked and only tool directives pass.
   - `conventions.draftPrOnly`: pull requests open as drafts.
   - `conventions.none`: neither.
3. `node <plugin>/scripts/profile.mjs init` followed by each chosen key (`noComments`, `draftPrOnly`), with `TEDY_PROFILE_DIR=<folder>` in front for another folder. It creates `config.json` with `ghWrites` and `publishQuote` on plus the chosen keys, `rules.md` from the template and `projects/`, and never overwrites a file.
4. When no line of `~/.claude/CLAUDE.md` imports the profile's `rules.md` (any `@` path that resolves to it, `~` included), ask one `AskUserQuestion` before touching it; on approval back it up and append `@<profile>/rules.md`, so the rules load in every new session.
5. Quote the `profile.mjs doctor` output and say that any gate can be switched in `config.json` (`<plugin>/shared/profile-layout.md`). Then continue with the bare run or the update.

Any other `fail` line in the `profile.mjs doctor` output (`release-worktree`, `rules-size`, `claude-md-imports`, `claude-version`, `publish-ask-rules`, `settings-guard`, `config`): quote it, then one `AskUserQuestion` whether to fix it now or continue with it open.

## Overrides

A profile file at the same relative path as a file in `<plugin>/shared/`, such as `style/pr-comment.md`, overrides it, and `<profile>/overrides.json` records the base it was checked against: the git blob of the kit file, plus the kit commit when the plugin is a git checkout (ADR 0026). The base never goes into the override, because models read style files. `profile.mjs doctor` prints one line per override; none of them fails:

- `warn override <path>: no base recorded`: nothing says which kit version the override was written against. Show the user `git diff --no-index <plugin>/shared/<path> <profile>/<path>`, then one `AskUserQuestion` whether the override is what they want against this kit file; run `profile.mjs pin <path>` only on yes. Never pin without that review, and never pick a base by guessing: on 2026-11-16 a three-way merge against a guessed base replaced the user's Vietnamese style with the kit's neutral samples.
- `warn override <path>: ... update the plugin here`: the shared base is newer than this machine's plugin; say so and pin or rebase nothing until the plugin is updated.
- `warn override <path>: the kit file changed since its base in <commits>`: one `AskUserQuestion` whether to run `profile.mjs rebase <path>` now. It applies the kit's commits one at a time with `git merge-file`, moving the base after each.
- A rebase that stops on a conflict leaves markers in the override, and `doctor` names it. One `AskUserQuestion` with the four resolutions `rebase` printed: keep-old (`rebase <path> keep-old`: the file as before, kit changes skipped), use-upstream (`rebase <path> use-upstream`: the kit file), edit-overlay (resolve the markers with the user, then `rebase <path>` again for the commits left), or fork (`rebase <path> fork <new-path>`: a copy under a name no kit file shadows, which no skill reads until one is pointed at it; then pick one of the other three for `<path>`).

Prefer an additive override: a short "Personal rules" section after the kit's text, or a file that only adds, conflicts far less often than a full copy that restates the kit's sample.

## Bare run: `/tedy:setup`

1. `node <plugin>/scripts/project-map.mjs doctor` in the current directory.
2. `READY` or `READY with gaps`: show the result. A `warn map format: legacy format` line gets one `AskUserQuestion` whether to run `project-map.mjs migrate <name>` now; on yes run it, then `doctor`, and tell the user the `.md` is theirs to delete once `doctor` reads the `.json`. A `warn schema copy` line is fixed with `project-map.mjs init-schema` without asking, because it writes only the kit's schema copy. Each `gap` line names the role it degrades and the update option that fills it; offer that option first, then the update menu below.
3. No map, or `NOT_READY`: run `node <plugin>/scripts/project-map.mjs discover` from the workspace root before asking anything. It prints JSON with:
   - `repos[]`: remote, `origin/HEAD`, the integration branch with its evidence (base of the last 30 merged PRs, else `dev`/`develop`/`staging`), stack markers, and the package scripts that check code.
   - `instructions[]`: `AGENTS.md` and `CLAUDE.md` at the root and in each repository.
   - `prdFiles[]`: PRD markdown under `docs/`.
   - `specDirs[]`: ADR folders, named docs/adr, docs/decisions or adr, in the workspace and each repository, candidates for `prd.files` when the project has no PRD.
   - `links`: Google Doc ids with tabs and Figma files with nodes, each with the files it came from (instruction files, READMEs, `docs/`, the project's auto memory).
   Then, for each Doc tab found, `prd-section.mjs index <doc> <tab>` to learn its epic and use case prefix; for a Doc found without tabs, `prd-section.mjs index <doc>` reads the whole Doc, and the map gets `prd.doc` without `prd.tabs`. When `links` lacks a Doc or Figma the map needs, one `AskUserQuestion` asks whether to read old session transcripts for links, with `setup.skip`; read them only on yes.
4. Ask the tier-3 gaps, one topic per call, grouped: repositories (role, readonly; a role outside the schema's list is fine), languages, the written spec and Figma, tracker, then optional team, gotchas and truth overrides. Offer `setup.skip` for optional groups. For the spec and Figma, first ask whether the project has them at all: a no writes `prd: false` or `figma: false` and ends that topic; a project whose spec is its ADRs or architecture docs gets their folder in `prd.files`; only a Google Doc or a Figma file is asked per epic, and a Doc not split into epic tabs is asked once, as `prd.doc` without `prd.tabs`. For the tracker, ask the same way: a no writes `tracker: false`; a yes picks a registered type (`plugin/lib/tracker.mjs`) and asks its instance and project, then the status flow: for each work item type, the `start`, `review`, `merged` and `revert` statuses, and the `not_started` statuses, offering the tracker's own status names as options (`<plugin>/shared/status-flow.md`). Without a flow every status move is skipped. When the pack's reference (`<plugin>/trackers/<type>/reference.md`) has a "Setup questions" section, ask those instead of the instance and project.
5. Run `node <plugin>/scripts/project-map.mjs init-schema`, then write `<profile>/projects/<name>.json` with Write (`node <plugin>/scripts/profile.mjs doctor` prints the profile directory): plain JSON starting with `"$schema": "./project-map.schema.json"`, `"version": 1`, `name` and a one-line `description` for people. Run `doctor` again until `READY`, or `READY with gaps` for gaps the user chose to leave.
6. When the profile is a git repository, commit the map there (`git -C <profile> add projects/<name>.json projects/project-map.schema.json`, then commit with `feat: add <name> project map` or `feat: update <name> project map`); otherwise the written file is enough. Before any push, one `AskUserQuestion` names the remote and branch; push only on yes.

## Update: `/tedy:setup update`

Two `AskUserQuestion` steps, because one question holds at most four options. First: sources, repositories, tracker, or people and language. Then the matching question:

- Sources: add an epic, a PRD tab, a spec folder or a Figma node; repoint a source that moved (new tracker host, new doc, new Figma file); mark a source the project does not have (`prd: false`, `figma: false`, `tracker: false`).
- Repositories: change an integration branch or a readonly flag; add or change the map's `deploy` block and the profile's `infra.json` entries it names (`project-map.mjs explain` lists the keys).
- Tracker: change tracker rules, the status flow per work item type, or `not_started`.
- People and language: change the team split; change review or tracker language.

Apply the answer, run `doctor`, commit as in step 6.

## Filling a gap mid-task

When a role skill needs a field the map lacks (a Figma node for epic 07, the tracker project), it gathers candidates as in step 3, asks once, writes the field into the map, commits it, and carries on with the task in the same turn. A field set to `false` is not a gap: the skill works without that source and never asks for it.

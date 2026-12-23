# Setup flow

How `/tedy:setup` builds and updates a project map. This file is the single source; role skills that meet a missing field follow "Filling a gap mid-task" below, and a role that finds no map follows "No map when a role starts". Questions follow `<plugin>/shared/decision-points.md`; the schema is `<plugin>/shared/project-map-schema.md`; maps live in the user's profile (`<plugin>/shared/profile-layout.md`).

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
4. When `~/.claude` exists and no line of `~/.claude/CLAUDE.md` imports the profile's `rules.md` (any `@` path that resolves to it, `~` included), ask one `AskUserQuestion` before touching it; on approval back it up and append `@<profile>/rules.md`, so the rules load in every new session. When `~/.gemini` exists and `agy-gemini-md` or `agy-plugin` is flagged by `doctor`, offer `node <plugin>/scripts/profile.mjs antigravity-sync` in the same step so `~/.gemini/GEMINI.md` and the Antigravity bundle stay aligned.
5. Quote the `profile.mjs doctor` output and say that any gate can be switched in `config.json` (`<plugin>/shared/profile-layout.md`). Then continue with the bare run or the update.

Any other `fail` line in the `profile.mjs doctor` output (`release-worktree`, `rules-size`, `claude-md-imports`, `claude-version`, `retired-ask-rules`, `settings-guard`, `agy-plugin`, `agy-gemini-md`, `agy-t3-links`, `agy-settings-guard`, `config`): quote it, then one `AskUserQuestion` whether to fix it now or continue with it open. A `warn override` line, `infra.json` and the public-scan denylist are covered in `<plugin>/shared/setup-advanced.md`; read it only for such a line or when the user asks.

## Bare run: `/tedy:setup`

1. `node <plugin>/scripts/project-map.mjs doctor` in the current directory.
2. `READY` or `READY with gaps`: show the result. A `warn map format: legacy format` line gets one `AskUserQuestion` whether to run `project-map.mjs migrate <name>` now; on yes run it, then `doctor`, and tell the user the `.md` is theirs to delete once `doctor` reads the `.json`. A `warn schema copy` line is fixed with `project-map.mjs init-schema` without asking, because it writes only the kit's schema copy. Each `gap` line names the role it degrades. A gap for a field asked at first need (the tracker flow, team, gotchas, truth overrides, `deploy`) is left for that role and not asked here; offer the update option only for any other gap, or when the user asks.
3. No map, or `NOT_READY`: run `node <plugin>/scripts/project-map.mjs discover` from the workspace root before asking anything. It prints JSON with:
   - `repos[]`: remote, `origin/HEAD`, the integration branch with its evidence (base of the last 30 merged PRs, else `dev`/`develop`/`staging`), stack markers, and the package scripts that check code.
   - `instructions[]`: `AGENTS.md` and `CLAUDE.md` at the root and in each repository.
   - `prdFiles[]`: PRD markdown under `docs/`.
   - `specDirs[]`: ADR folders, named docs/adr, docs/decisions or adr, in the workspace and each repository, candidates for `prd.files` when the project has no PRD.
   - `links`: Google Doc ids with tabs and Figma files with nodes, each with the files it came from (instruction files, READMEs, `docs/`, the project's auto memory).
   Then, for each Doc tab found, `prd-section.mjs index <doc> <tab>` to learn its epic and use case prefix; for a Doc found without tabs, `prd-section.mjs index <doc>` reads the whole Doc, and the map gets `prd.doc` without `prd.tabs`. When `links` lacks a Doc or Figma the map needs, one `AskUserQuestion` asks whether to read old session transcripts for links, with `setup.skip`; read them only on yes.
4. One review, then one round of questions.
   - The review lists, one line each with its evidence, every value `discover` proved (`web-app: integration main, base of 28/30 merged PRs`) and the defaults the map will carry: each `language.*` defaults to the profile's `language.chat`.
   - A branch `discover` marks `weak`, or a value it did not find, is not in the review; it is a question.
   - Then one `AskUserQuestion` call with at most four questions, each with the recommended answer first:
     - repositories: role and readonly for each (a role outside the schema's list is fine), and the branch of each weak one;
     - languages: keep the defaults or change one;
     - the written spec and Figma: whether the project has them, and which Doc or file when `discover` found several. A no writes `prd: false` or `figma: false`. A project whose spec is its ADRs or architecture docs gets their folder in `prd.files`. A Doc not split into epic tabs is written as `prd.doc` without `prd.tabs`;
     - the tracker: none (`tracker: false`), or a registered type (`plugin/lib/tracker.mjs`) with its instance and project. When the pack's reference (`<plugin>/trackers/<type>/reference.md`) has a "Setup questions" section, ask those instead of the instance and project.
   - Not asked here: the tracker status flow, team, gotchas, truth overrides and the `deploy` block. The role that first needs one fills it ("Filling a gap mid-task"), doctor lists each meanwhile, and `/tedy:setup update` sets one now when the user asks.
   - Never asked in bare setup: Figma nodes per epic (added only via `/tedy:setup update` when requested) and `open_questions`. A role reads the node from the Figma link in its task (on one measured project none of the 29 links the user pasted matched a stored node), and no role reads `open_questions`. Nodes `discover` found in files go into the map with the review; nothing more.
5. Run `node <plugin>/scripts/project-map.mjs init-schema`, then write `<profile>/projects/<name>.json` with Write (`node <plugin>/scripts/profile.mjs doctor` prints the profile directory): plain JSON starting with `"$schema": "./project-map.schema.json"`, `"version": 1`, `name` and a one-line `description` for people. Run `doctor` again until `READY`, or `READY with gaps` for gaps the user chose to leave or that are asked at first need.
6. When the profile is a git repository, commit the map there (`git -C <profile> add projects/<name>.json projects/project-map.schema.json`, then commit with `feat: add <name> project map` or `feat: update <name> project map`); otherwise the written file is enough. Before any push, one `AskUserQuestion` names the remote and branch; push only on yes.

## Update: `/tedy:setup update`

Two `AskUserQuestion` steps, because one question holds at most four options. First: sources, repositories, tracker, or people and language. Then the matching question:

- Sources: add an epic, a PRD tab, a spec folder or a Figma node; repoint a source that moved (new tracker host, new doc, new Figma file); mark a source the project does not have (`prd: false`, `figma: false`, `tracker: false`).
- Repositories: change an integration branch or a readonly flag; add or change the map's `deploy` block and the profile's `infra.json` entries it names (`project-map.mjs explain` lists the keys).
- Tracker: change tracker rules, the status flow per work item type, or `not_started`.
- People and language: change the team split; change review or tracker language.

Apply the answer with `node <plugin>/scripts/project-map.mjs set <map> <dotted.key> <value>` (it validates against the schema; `null` deletes a key), run `doctor`, commit as in step 6.

A kit setting (the approval mode, a gate, the chat language) skips the menu: `node <plugin>/scripts/profile.mjs show` lists every setting with its value and whether it is the default, and `profile.mjs set <setting> <value>` changes one after validating it. Its `[AP-<8hex>]` confirmation card is the one approval.

## Filling a gap mid-task

When a role skill needs a field the map lacks (a PRD tab for epic 07, the tracker project), it gathers candidates as in step 3, asks once, writes the field with `project-map.mjs set`, commits it, and carries on with the task in the same turn. A field set to `false` is not a gap: the skill works without that source and never asks for it.

A `deploy` target or secret pair for a repository built by a Jenkins multibranch job comes from its Jenkinsfile, read first on the repository's integration branch with `git -C <repo> show origin/<branch>:Jenkinsfile`, then on each deploy branch that file lists, since each branch builds from its own copy. In one example shape, `deployTargets = [dev: [env: 'dev', secretFileId: '<id>']]`, each key is a branch and becomes an `envs` key of one `jenkins-multibranch` target. Its `env:` value becomes that key's value and must be a `deploy.environments` name; propose any missing environment, with its tier, in the same block. Each branch also gives one `secrets[]` pair whose `env` is that environment name, not the branch key, and whose `sync` is `jenkins-credential:<secretFileId>`. For a prod environment, a boolean deploy switch in the Jenkinsfile's `parameters` block, such as `booleanParam(name: 'DEPLOY')`, becomes the target's `confirm_param`. The pair's `source` is the store file with its `.gpg`, such as `pass:projects/<repo>/.env.<env>.pass.gpg` in a store laid out by project (also an example): doctor checks that file exists, and the runner reads the entry without `.gpg`. `pass git ls-files <folder>`, run as a plain command and not through `infra-run.mjs`, lists those files, dotfile entries included, which `pass ls` and `pass find` hide. A Jenkinsfile of another shape, a missing entry, or more than one that fits is asked, never guessed. The target's `jenkins` server and `job` path come from `infra.json` and the user. The proposed block is one question, since it writes.

The tracker status flow is asked the first time a status would move for a work item type with no flow: for that type, the `start`, `review`, `merged` and `revert` statuses, and the `not_started` statuses, offering the tracker's own status names as options (`<plugin>/shared/status-flow.md`).

## No map when a role starts

A role's first step runs `project-map.mjs resolve`. When it exits 1, the role does not stop with "run /tedy:setup". It reads the line and continues in the same turn:

1. **The folder moved.** The line says a `.tedy.json` names this folder's project. One `AskUserQuestion`: point that map at this folder, which runs the `set … paths.0 <dir>` command the line printed, or stop. After the set, `resolve` again and carry on.
2. **A folder above several projects.** The line lists the maps below. When the task names one of them, or its code lives in only one, take that project and say which. Otherwise one `AskUserQuestion` asks which project the task belongs to. Then `cd` into that project's folder and run `resolve` again before anything else, so the role works from that project's map.
3. **Standalone single repository (`/tedy:dev`, `/tedy:tester`).** When the current folder is a single self-contained git repository (or local project directory) with clear local docs, code, or tests, and the user's request names no external tracker item, Google Doc PRD, Figma file, or multi-repo workspace, do not stall asking four project-map setup questions. Proceed directly in standalone mode using the local repository's integration branch, local specs/docs, and local test suite; state plainly in the report that no project map was active (so tracker and external PRD/Figma checks did not run).
4. **No map at all.** Run the bare run above, steps 3 to 6: `discover`, one review, one `AskUserQuestion` round of at most four questions (readonly included in the repositories question), write and commit the map, then `doctor`. Run "Profile first" before them when the profile is missing. Then `resolve` again and carry on with the task. The role's own questions come after, as usual.

The read-only reviewer agent never builds a map. Its caller resolved one before it was spawned, or explicitly told it the run is standalone (no project map).

# 0026: The profile stays, maps are plain JSON a user may edit, and an override records the kit file it shadows

Status: accepted 2026-11-16 (user decision); amends the profile of [ADR 0001](0001-re-architecture-consolidation.md), replaces the rule in `plugin/shared/project-map-schema.md` that a map is never edited by hand, and amends the map format of [ADR 0024](0024-the-map-fits-projects-without-a-prd-figma-or-a-work-package-per-pr.md). Amended by [ADR 0028](0028-lint-rules-read-the-map-and-install-state-leaves-the-profile.md). Extended by [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md) (`domain_profile` and `topology` schema keys and weakening guard).

## Context
- ADR 0001 moved personal data out of the engine into `~/.config/tedy`, but never compared that profile with the places Claude Code itself offers: `userConfig` in `plugin.json`, its stored answers under `pluginConfigs` in `~/.claude/settings.json`, and `${CLAUDE_PLUGIN_DATA}`. Nor did it weigh config in each project repository.
- A map was a Markdown file with one fenced JSON block, and `project-map-schema.md` said the user "never edits a map by hand". Editors could not complete or check it, and `/tedy:setup update` was the only way to change one field.
- A profile file that shadows `plugin/shared/<path>` (the four `style/*.md` samples today) is a full copy. When the kit changed the file, nothing said so. On 2026-11-16 a three-way merge against a guessed base replaced the user's Vietnamese style with the kit's neutral samples.

## Decision
- **The profile stays where it is.** `TEDY_PROFILE_DIR`, else `~/.config/tedy`, holds rules, maps, style samples, the denylist and the gate switches. The comparison, all checked on 2026-11-16 against Claude Code 2.1.325:
  - `userConfig` holds scalars, paths and string lists, not documents. Its answers reach hooks and skill text, but not commands run through the Bash tool, which is how every kit script runs. It cannot hold a map or a style sample.
  - `pluginConfigs` lives in `~/.claude/settings.json`, user or managed scope only, and the user's Syncthing whitelist does not sync that file. The profile is a Syncthing folder shared by three machines.
  - `${CLAUDE_PLUGIN_DATA}` is keyed by plugin id, so renaming the marketplace orphans it, and uninstalling deletes it unless `--keep-data` is passed. The docs mean it for dependencies and caches.
  - Config in each repository would put client names and people into team repositories, some of them read-only to the user. A map spans several repositories and has no single home among them.
  - Every comparable kit with cross-repository config keeps a central store keyed by project (OpenSpec stores, Taskmaster's `~/.taskmaster/<project-id>`). Only scalar toggles go into `userConfig` (ECC).
- **A map is `<profile>/projects/<name>.json`, plain JSON whose first key is `"$schema": "./project-map.schema.json"`.**
  - The JSON Schema ships as `plugin/shared/project-map.schema.json`. It is generated from the schema object in `plugin/lib/project-map-schema.mjs`, so it cannot drift from what `doctor` checks, and a test compares the two.
  - `project-map.mjs init-schema` copies it to `<profile>/projects/`, where editors resolve the relative `$schema`. `doctor` warns when the copy is missing or older than the kit's.
  - The prose that sat around the JSON block moves into a `description` field.
  - The kit stays dependency-free, which is why the format is JSON rather than YAML or TOML.
- **A user may edit a map by hand; `doctor` is the guard.** `/tedy:setup` still writes and updates maps through questions. A hand edit that breaks the JSON makes `doctor` fail and name the file.
- **The legacy `.md` map is read during the transition.**
  - `doctor` says "legacy format; run `project-map.mjs migrate <name>`".
  - `migrate <name>` writes `<name>.json` from the `.md`, adds `"version": 1` when it is missing, refuses to overwrite an existing `.json`, and leaves the `.md` for the user to delete.
  - When both files exist for one name, the `.json` wins and `doctor` warns.
- **An override records its base in `<profile>/overrides.json`.**
  - The manifest maps each shadowing path to the git blob hash of the kit file it was checked against, plus the kit commit when that file was committed there. The base never goes into the override itself, because models read style files, and frontmatter would leak into prompts.
  - `profile.mjs pin <path>` records the current kit file as the base, after the user has compared the two by hand.
  - `profile.mjs doctor` lists each override whose kit file changed since its base, with the kit commits that touched it when the plugin is a git checkout. Otherwise it compares blob hashes and says only that the file changed. A stale or unpinned override warns and never fails, so setup does not nag on every run.
  - The manifest syncs with the profile, so a machine whose plugin does not hold the base commit says to update the plugin, and neither `pin` nor `rebase` moves the shared base back there.
  - `profile.mjs rebase <path>` applies the kit's commits since the base one at a time with `git merge-file`, and moves the base forward after each one. A conflict stops it, writes the merged file with markers into the override, and offers four resolutions:
    - keep-old: restore the override as it was before the rebase and pin;
    - use-upstream: take the kit file and pin;
    - edit-overlay: resolve the markers by hand and run `rebase` again for the commits left;
    - fork: copy the pre-rebase override under a new name that no kit file shadows, which the command says no skill reads until one is pointed at it.
  - `rebase` and `pin` refuse an override that still holds conflict markers, and `doctor` flags one.
- **A base is never inferred.** With no recorded base, `doctor` says "no base recorded; run `profile.mjs pin <path>` after checking it", and `rebase` refuses. This is the lesson of 2026-11-16: a merge against a guessed base silently drops the user's side.
- **An additive override beats a full copy.** A short "Personal rules" section that adds to the kit's sample conflicts less often than a copy that restates it.

## Consequences
- The live profile keeps its `.md` map until the user migrates it after this release; releases before this one read only `.md`.
- The generated schema marks `paths`, `repos`, `language` and `language.pr_review` required, the fields `doctor` already required. An empty `paths` or `repos` list still passes the editor and fails `doctor`.
- Overrides made before this release have no base. `doctor` names each one until it is pinned.

## Prior art

- renovatebot/renovate (AGPL-3.0, studied 2026-11-16, via github)
  - card: renovatebot-renovate
  - https://github.com/renovatebot/renovate/blob/a7c8f65bb3b4593d365c6813db2acab762713dd6/docs/usage/config-validation.md#L30 "By default, the validator program fails with a non-zero exit code if there are any validation warnings or errors."
  - https://github.com/renovatebot/renovate/blob/a7c8f65bb3b4593d365c6813db2acab762713dd6/docs/usage/config-validation.md#L49 "You can pass the `--migrate` flag to make the validator write any needed [config migration](./config-migration.md) back to the config file(s):"
  - Lesson: a hand-edited config is safe when one validator names every problem and a migration command rewrites the old form.
  - Taken: `doctor` as the guard of hand edits, and `migrate <name>` from the `.md` map.
- affaan-m/ECC (MIT, studied 2026-11-16, via github)
  - card: affaan-m-ecc
  - https://github.com/affaan-m/ECC/blob/d2ef2680594f9a17526a6e1a2e18b3d242c5d17b/schemas/install-state.schema.json#L5 ""additionalProperties": false,"
  - Lesson: a kit's own state file ships a strict JSON Schema, and `userConfig` carries only scalar toggles.
  - Taken: a shipped JSON Schema that rejects unknown keys; maps and samples stay out of `userConfig`.
- github/spec-kit (MIT, studied 2026-11-16, via github)
  - card: github-spec-kit
  - https://github.com/github/spec-kit/blob/2ee2b1e8005905db05f5717300a469b3068b908f/docs/presets/overview.md#L52 "| Highest | Project-local overrides in `.specify/templates/overrides/` |"
  - Lesson: a local override outranks the shipped file, and the shipped layers refresh underneath it.
  - Taken: the profile file still wins; what is new is the recorded base that says when the file below it moved.
- obra/superpowers (MIT, studied 2026-11-16, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/docs/superpowers/specs/2026-05-05-platform-neutral-config-refs-design.md#L7 "The plugin runs on multiple harnesses, and each one reads its own instruction file."
  - ~/Documents/workspace/plans/reports/research-261116-1710-where-kit-user-config-lives.md:40 "In v2.0.1 (2025-10-12) the plugin cloned skills into `~/.config/superpowers/skills/`."
  - Lesson: superpowers dropped its `~/.config/superpowers` clone and reads preferences from each harness's own instruction files.
  - Not taken: the kit's maps span repositories and name clients, which no native location holds or syncs.
- mattpocock/skills (MIT, studied 2026-11-16, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/5863806dd4e15c63174bee4e7515a4256792ecfa/skills/engineering/setup-matt-pocock-skills/SKILL.md#L15 "This is a prompt-driven skill, not a deterministic script. Explore, present what you found, confirm with the user, then write."
  - Lesson: setup interviews and writes, and the written files stay ordinary files the user owns.
  - Taken: `/tedy:setup` keeps writing maps, and the user may now edit the result.
- The kit's research on where config lives (kit research report, studied 2026-11-16, via local)
  - ~/Documents/workspace/plans/reports/research-261116-1710-where-kit-user-config-lives.md:20 "**`userConfig` is too narrow for maps or Markdown.**"
  - ~/Documents/workspace/plans/reports/research-261116-1625-multi-project-config-ux.md:99 "Validator CLI with non-zero exit, strict mode for migration"
  - Lesson: the native mechanisms fit scalar toggles only, and a schema-checked plain file is the common answer for hand editing.
  - Taken: the comparison in the Decision, and option B of the multi-project research.

no social prior art: 2026-11-16 x: "claude code plugin config file hand edit json schema override customization update"; youtube: "customized config file lost after tool update three-way merge base version dotfiles override"

position: none (no position page covers config placement or override bases)

# 0028: Lint rules read the map, the release tag leaves the profile, a missing profile is announced, and map paths may start at home

Status: accepted 2026-11-17 (user decision); amends the profile location of [ADR 0026](0026-maps-are-plain-json-edited-by-hand-and-overrides-pin-their-base.md) ("The profile stays where it is": the lookup now also honors `XDG_CONFIG_HOME`, and the release tag moves out) and extends the map-driven PRD format of [ADR 0024](0024-the-map-fits-projects-without-a-prd-figma-or-a-work-package-per-pr.md) to the PR comment header. Amended by [ADR 0030](0030-every-role-reads-project-specifics-from-the-map.md).

## Context

- The PRD parser reads `prd.heading` from the map, but draft-lint still required a `UC_` id in `PRD EPIC <nn> · <UC> <locator>:`, and github-write took the id with the same `UC_` pattern. A Google Doc PRD whose use cases are named another way could not be cited in a PR comment, even with `prd.heading` set; post refused with "undefined is not a use case".
- task-lint hard-coded one project's rules: `[FE]` or `[Admin-FE]` with a `Wire` subject for the UI and wire split, a leading `[component]` tag on every task subject, and a 220-word task ceiling. A project that tags `[FE]` without that split got a false `story-layers-unjoined` warning on every story, also in the OpenProject preview. The project that owns those rules writes them as prose in `tracker.rules`, which no script reads.
- `<profile>/release-tag` says which tag one machine's release worktree sits on. The profile is synced between machines, so only a hand-kept `.stignore` line kept one install's tag off the others.
- A user who never ran `/tedy:setup` had every personal gate off, and no session said so.
- The profile and state lookups ignored `XDG_CONFIG_HOME` and `XDG_STATE_HOME`.
- The profile syncs to a Linux machine, where the workspace is under `/home/<user>`, and to two Macs, where it is under `/Users/<user>`. A map's absolute `paths` matched on one of them only, and the repository lookup failed on the others too, because it resolves `repos[].path` from `paths[0]` and needs that directory to exist. On the Macs, doctor said "no project map covers" inside a mapped checkout.

## Decision

1. **The PRD header takes any id.** `PRD EPIC <nn> · <id> <locator>:` keeps the epic prefix and takes any non-space token as the id. github-write reads the epic and the id from the same pattern and checks the id against the use cases `indexTab` finds with the map's `prd.heading`. The locator vocabulary (step, BR, AF, EF and the field names) is unchanged, and so is the epic-tab layout.
2. **task-lint reads its project rules from the map**, under `tracker`:
   - `split: { ui, wire }`, two regex strings. `story-layers-unjoined` runs only when it is set.
   - `subject_tag`, a regex string. Unset, the leading `[component]` tag check stays.
   - `task_word_ceiling`, a number. Unset, it stays 220. The story and epic ceilings stay in code.
   - The regexes take no flags, as `prd.heading` takes none; `(?i:…)` ignores case. A bad regex, a split without both halves or a ceiling that is not a whole number from 1 fails with the key's name. The task-lint CLI, `readiness` and the OpenProject preview use the same rules.
   - The rule prose in `tracker.rules` is never parsed.
3. **The release tag is install state.** doctor reads `<state>/release-tag`. For one release it still reads `<profile>/release-tag` when the state dir has none, and prints `warn release-tag: read <profile file>; move it to <state file>`; with neither it fails naming the state file.
4. **No profile, no silence.** While the profile directory is missing, the SessionStart hook adds one line: `tedy: no tedy profile at <dir>, so every personal gate is off: run /tedy:setup.`
5. **XDG after the kit's own variables.** The profile is `TEDY_PROFILE_DIR`, else `$XDG_CONFIG_HOME/tedy`, else `~/.config/tedy`. The state dir is `TEDY_STATE_DIR`, else `$XDG_STATE_HOME/tedy`, else `~/.local/state/tedy`. A relative or empty XDG value is ignored, as the spec says.
6. **Map paths may start at the home directory.** A `paths` entry that is `~` or starts with `~/` expands to the home directory of the machine reading the map, through the one `expandHome` in `shell-segments.mjs`, which the profile's `pushExempt` now uses too. `loadMaps` expands the entries once, so path matching, the repository lookup, every repo and spec path resolved from `paths[0]`, doctor and `explain` see the expanded value. `migrate` reads the file itself and keeps the `~` as written, so a synced map stays portable. Absolute entries are unchanged; `repos[].path` and `~user/` are not expanded.

Rejected: deriving the PRD id from the first capture of `prd.heading` (a user-written regex would decide what a comment may cite), a separate `prd.id` key (a second source for one fact), a boolean that keeps today's split regexes (it keeps one project's subjects in shared code), parsing `tracker.rules` prose, and `${CLAUDE_PLUGIN_DATA}` for the release tag (deleted on uninstall and not visible to Bash-tool commands, ADR 0026).

## Consequences

- A project that relied on the hard-coded split loses `story-layers-unjoined` until its map sets `tracker.split`. The client project's values were drafted for the user to add to that map before this release goes live.
- The release after this one drops the `<profile>/release-tag` fallback; each machine moves its tag once.
- A machine whose `XDG_CONFIG_HOME` or `XDG_STATE_HOME` is set and points away from `~/.config` or `~/.local/state` stops seeing an existing `~/.config/tedy` or `~/.local/state/tedy`. The session-start line then names the new profile dir, but gate approvals, locks and the write ledger in the old state dir are not read. No fallback to the old paths is built; such a machine sets `TEDY_PROFILE_DIR` and `TEDY_STATE_DIR` or moves the folders.
- A map shared between machines writes `paths` as `~/...`; the client project's change was drafted for the user to make in the profile. The shipped schema's `paths` description changed, so doctor warns that each machine's `project-map.schema.json` copy differs until `project-map.mjs init-schema` runs there.
- Users who installed the kit without a profile see the notice in every session until they run `/tedy:setup`.
- With only `prd.files` and no tab for the epic, a `PRD EPIC` header's id is still checked by a plain text search of the spec files, so a loose token passes there; the `SPEC <path>:<line>:` block is the strict form for markdown specs.

## Prior art

- XDG Base Directory Specification (public spec, studied 2026-11-17, via web)
  - https://specifications.freedesktop.org/basedir/latest/ "All paths set in these environment variables must be absolute. If an implementation encounters a relative path in any of these variables it should consider the path invalid and ignore it."
  - https://specifications.freedesktop.org/basedir/latest/ "`$XDG_STATE_HOME` defines the base directory relative to which user-specific state files should be stored. If `$XDG_STATE_HOME` is either not set or empty, a default equal to `$HOME`/.local/state should be used."
  - Lesson: config and state have separate bases, the defaults equal the kit's own, and a relative value is ignored.
  - Taken: XDG after the `TEDY_*` variables, relative and empty values ignored, the release tag in the state dir.
- Neovim on X (public post, studied 2026-11-17, via x)
  - https://x.com/Neovim/status/1524756847449853952 "Nvim now stores \"session data\" (shada, persistent undo, ...) in `$XDG_STATE_HOME` (~/.local/state) instead of `$XDG_CACHE_HOME` (~/.cache)."
  - Lesson: a widely used tool moved per-machine data that must survive restarts into the state base, out of config and cache.
  - Taken: per-machine install state goes to the state dir. Not taken: a cache dir, which may be cleared.
- git-config documentation (public docs, studied 2026-11-17, via web)
  - https://git-scm.com/docs/git-config "A variable that takes a pathname value can be given a string that begins with \"~/\" or \"~user/\", and the usual tilde expansion happens to such a string: ~/ is expanded to the value of $HOME, and ~user/ to the specified user's home directory."
  - https://git-scm.com/docs/git-config "If the pattern starts with ~/, ~ will be substituted with the content of the environment variable HOME."
  - Lesson: a config file shared between machines names paths from `$HOME`, and the reader expands them, also when matching a directory.
  - Taken: `~` and `~/` expanded from `$HOME` when the map is read, also for the path match. Not taken: `~user/`, which no synced map needs.
- The kit's analysis of its open questions (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/analysis-261117-1040-kit-open-questions.md:11 "Loosen `PRD_HEADER` in draft-lint to accept any id token, and verify that token in github-write, where the map-driven tab check already runs."
  - ~/Documents/workspace/plans/reports/analysis-261117-1040-kit-open-questions.md:91 "Failure mode: a project that tags `[FE]` without splitting UI and wire gets a false WARN on every story, including the OP preview."
  - ~/Documents/workspace/plans/reports/analysis-261117-1040-kit-open-questions.md:53 "A user who never runs setup gets no personal gates and is not told."
  - Lesson: the gaps sit where shared code holds one project's rules or where the kit stays silent.
  - Taken: all four recommended options, with the subject tag and the task ceiling moved too (user decision).

position: none (no position page covers config placement or lint rules)

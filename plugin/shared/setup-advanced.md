# Setup, advanced

Parts of the profile most users never touch. `/tedy:setup` comes here only when `profile.mjs doctor` prints a line about one of them or the user asks. The everyday flow is `<plugin>/shared/setup-flow.md`.

- **Overrides** (below): a profile copy of a kit file, such as `style/pr-comment.md`, and its pin and rebase.
- **Shared infrastructure**: `<profile>/infra.json` holds the Jenkins, ssh hosts, AWS profiles and pass store that several maps' `deploy` blocks name. It is filled through `/tedy:setup update` (Repositories), and `project-map.mjs explain` lists its keys (`<plugin>/shared/profile-layout.md`, infra.json).
- **Public-scan denylist**: `<profile>/public-denylist.txt`, one term per line, that `public-scan.mjs ... --denylist` must never find in a public repository.

## Overrides

A profile file at the same relative path as a file in `<plugin>/shared/`, such as `style/pr-comment.md`, overrides it, and `<profile>/overrides.json` records the base it was checked against: the git blob of the kit file, plus the kit commit when the plugin is a git checkout (ADR 0026). The base never goes into the override, because models read style files. `profile.mjs doctor` prints one line per override; none of them fails:

- `warn override <path>: no base recorded`: nothing says which kit version the override was written against. Show the user `git diff --no-index <plugin>/shared/<path> <profile>/<path>`, then one `AskUserQuestion` whether the override is what they want against this kit file; run `profile.mjs pin <path>` only on yes. Never pin without that review, and never pick a base by guessing: on 2026-11-16 a three-way merge against a guessed base replaced the user's Vietnamese style with the kit's neutral samples.
- `warn override <path>: ... update the plugin here`: the shared base is newer than this machine's plugin; say so and pin or rebase nothing until the plugin is updated.
- `warn override <path>: the kit file changed since its base in <commits>`: one `AskUserQuestion` whether to run `profile.mjs rebase <path>` now. It applies the kit's commits one at a time with `git merge-file`, moving the base after each.
- A rebase that stops on a conflict leaves markers in the override, and `doctor` names it. One `AskUserQuestion` with the four resolutions `rebase` printed: keep-old (`rebase <path> keep-old`: the file as before, kit changes skipped), use-upstream (`rebase <path> use-upstream`: the kit file), edit-overlay (resolve the markers with the user, then `rebase <path>` again for the commits left), or fork (`rebase <path> fork <new-path>`: a copy under a name no kit file shadows, which no skill reads until one is pointed at it; then pick one of the other three for `<path>`).

Prefer an additive override: a short "Personal rules" section after the kit's text, or a file that only adds, conflicts far less often than a full copy that restates the kit's sample.

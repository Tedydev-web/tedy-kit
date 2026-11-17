# Profile layout

The engine (this plugin) holds no personal or project data. Everything that belongs to one user lives in their profile directory: `TEDY_PROFILE_DIR` when set (put it in the `env` block of `~/.claude/settings.json` so hooks and Bash both see it), otherwise `$XDG_CONFIG_HOME/tedy` when `XDG_CONFIG_HOME` is an absolute path, otherwise `~/.config/tedy`. `node <plugin>/scripts/profile.mjs init` creates a starting profile and never overwrites a file; `profile.mjs doctor` reports what the engine will read. While the profile directory is missing, every session starts with one line telling you to run `/tedy:setup`, because every personal gate is off until then.

```
<profile>/
  config.json            gate switches and chat language; optional, defaults below
  rules.md               always-on rules, imported from ~/.claude/CLAUDE.md
  style/<name>.md        overrides plugin/shared/style/<name>.md
  overrides.json         the kit file each override was last checked against; profile.mjs pin and rebase write it
  projects/<name>.json   project maps (fields in plugin/shared/project-map-schema.md); a legacy <name>.md is read until migrated
  projects/project-map.schema.json  the kit's map schema, copied by project-map.mjs init-schema for editors
  projects/<name>/       notes too long for a map, such as review-calibration.md: stack lessons and the decisions and dismissals the user settled
  public-denylist.txt    terms public-scan.mjs must never find in a public repository
  docs/                  your own guides, such as a user guide naming your projects and sessions
```

A file at `<profile>/style/<name>.md` overrides `plugin/shared/style/<name>.md`. Skills read style samples through `node <plugin>/scripts/profile.mjs path style/<name>.md`, which prints the profile copy when it exists and the engine copy otherwise. `overrides.json` maps each such path to its base, `{ "blob": <git blob of the kit file>, "commit": <kit commit, when the plugin is a git checkout> }`; `profile.mjs pin <path>` records it after you have compared the two, `profile.mjs doctor` lists each override whose kit file changed since, and `profile.mjs rebase <path>` merges the kit's commits into it one at a time (`plugin/shared/setup-flow.md`, Overrides). A base is never inferred, and an additive override, a "Personal rules" section rather than a full copy, is preferred.

Runtime state (gate log, draft snapshots, last check times) lives in `TEDY_STATE_DIR`, else `$XDG_STATE_HOME/tedy` when `XDG_STATE_HOME` is an absolute path, else `~/.local/state/tedy`, never in the profile, so a profile kept in git does not churn. So does `<state>/release-tag`, the tag a linked-worktree plugin install must sit on, which `profile.mjs doctor` checks: it belongs to one machine's install, and a profile synced between machines would carry one install's tag to the others. Doctor still reads a `<profile>/release-tag` when the state dir has none, with a warning to move it, for one more release.

## config.json

| Key | Type | Default | Meaning |
|---|---|---|---|
| `gates.noComments` | boolean, `"off"`, `"observe"` or `"enforce"` | `false` | Block edits that add code comments; report comments a push carries. `"observe"` logs what it would block as `decision: "observe"` in the gate log and allows it; only this gate may observe (ADR 0027), and `"observe"` on any other key is an error |
| `gates.draftPrOnly` | boolean | `false` | Refuse a pull request that is not a draft |
| `gates.roleGate` | boolean | none | Obsolete (ADR 0023): the role gate is removed with the job layer. The key loads and is ignored |
| `gates.publishQuote` | boolean | `false` | Refuse a `github-write.mjs` post, reply or edit until the exact body was quoted to the user after its last change |
| `gates.ghWrites` | boolean | `false` | Block direct `gh` writes (close, edit, comment, API POST) so everything published to GitHub goes through `github-write.mjs` after the user approves the draft |
| `gates.publishApproval` | `"ask"` or `"answer"` | none | Obsolete (ADR 0022): a publish is approved once, at the `permissions.ask` prompt. Either value loads and is read as ask; `profile.mjs doctor` prints one obsolete line for `"answer"`, and `profile.mjs publish-approval ask` drops the key, restores the kit's 22 ask rules in `~/.claude/settings.json` and removes the retired deny rule on the approval tickets |
| `gates.pushExempt` | string[] | `[]` | Repositories whose pushes to an integration branch need no prompt; `~/` expands to the home directory |
| `language.chat` | string | `"en"` | Language of replies and question labels, and of the comment rules in a directory no project map covers |

The defaults apply when no profile exists. `profile.mjs init [noComments] [draftPrOnly]` writes a `config.json` with `ghWrites` and `publishQuote` on, plus each team convention named on the command line.

Gates that protect every user stay on regardless of the config:
- a prompt before a push to an integration branch, before a push that rewrites history, and before `gh pr merge`, `gh pr ready` or the equivalent `gh api` calls;
- in a project whose map has a `tracker`, a refusal of `gh pr create` whose body carries neither the tracker's reference nor its no-item first line;
- a prompt before a `node <script>` publish that no `permissions.ask` rule covers, or whose form the rules do not match;
- the tracker token gate and the profile guard.

A profile directory that has `rules.md` but no `config.json` turns every personal gate on.

An unknown key or a value of the wrong type is an error that names the file and the field; the engine never falls back to defaults on a broken config.

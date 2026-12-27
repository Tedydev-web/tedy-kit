# Profile layout

You configure three things; the kit fills or defaults the rest:

| What | Where | How to change it |
|---|---|---|
| Settings: approval mode, gates, chat language | `config.json` | `profile.mjs show`, then `profile.mjs set <setting> <value>` |
| Your always-on rules | `rules.md` | edit it; it loads in every session |
| One map per project | `projects/<name>.json` | `/tedy:setup`, or `project-map.mjs set <map> <dotted.key> <value>` |

Overrides of kit files, `infra.json` and the public-scan denylist are advanced (`plugin/shared/setup-advanced.md`).

Maps stay here, not in the project folder, because the gates read them and the profile guard protects them (ADR 0037). Each project folder gets a generated `.tedy.json` that names its map. `project-map.mjs resolve` and `doctor` write it, and never into a repository with a remote that does not ignore it. When the folder moves, `resolve` reads the marker and prints the command that points the map at the new folder.

The engine (this plugin) holds no personal or project data. Everything that belongs to one user lives in their profile directory: `TEDY_PROFILE_DIR` when set (put it in the `env` block of `~/.claude/settings.json` so hooks and Bash both see it), otherwise `$XDG_CONFIG_HOME/tedy` when `XDG_CONFIG_HOME` is an absolute path, otherwise `~/.config/tedy`. `node <plugin>/scripts/profile.mjs init` creates a starting profile and never overwrites a file; `profile.mjs doctor` reports what the engine will read. While the profile directory is missing, every session starts with one line telling you to run `/tedy:setup`, because every personal gate is off until then.

```
<profile>/
  config.json            gate switches and chat language; optional, defaults below
  rules.md               always-on rules, imported from ~/.claude/CLAUDE.md and compiled to ~/.gemini/tedy-rules.agy.md by profile.mjs antigravity-sync
  style/<name>.md        overrides plugin/shared/style/<name>.md
  overrides.json         the kit file each override was last checked against; profile.mjs pin and rebase write it
  projects/<name>.json   project maps (fields in plugin/shared/project-map-schema.md); a legacy <name>.md is read until migrated
  projects/project-map.schema.json  the kit's map schema, copied by project-map.mjs init-schema for editors
  projects/<name>/       notes too long for a map, such as review-calibration.md: stack lessons and the decisions and dismissals the user settled
  infra.json             Jenkins, ssh hosts, AWS profiles and the pass store several maps share; names and paths only
  infra.schema.json      the kit's infra.json schema, copied by project-map.mjs init-schema for editors
  public-denylist.txt    terms public-scan.mjs must never find in a public repository
  docs/                  your own guides, such as a user guide naming your projects and sessions
```

A file at `<profile>/style/<name>.md` overrides `plugin/shared/style/<name>.md`. Skills read style samples through `node <plugin>/scripts/profile.mjs path style/<name>.md`, which prints the profile copy when it exists and the engine copy otherwise. `overrides.json` maps each such path to its base, `{ "blob": <git blob of the kit file>, "commit": <kit commit, when the plugin is a git checkout> }`; `profile.mjs pin <path>` records it after you have compared the two, `profile.mjs doctor` lists each override whose kit file changed since, and `profile.mjs rebase <path>` merges the kit's commits into it one at a time (`plugin/shared/setup-advanced.md`, Overrides). A base is never inferred, and an additive override, a "Personal rules" section rather than a full copy, is preferred.

Runtime state (gate log, draft snapshots, last check times) lives in `TEDY_STATE_DIR`, else `$XDG_STATE_HOME/tedy` when `XDG_STATE_HOME` is an absolute path, else `~/.local/state/tedy`, never in the profile, so a profile kept in git does not churn. So does `<state>/release-tag`, the tag a linked-worktree plugin install must sit on, which `profile.mjs doctor` checks: it belongs to one machine's install, and a profile synced between machines would carry one install's tag to the others. Doctor still reads a `<profile>/release-tag` when the state dir has none, with a warning to move it, for one more release.

## config.json

| Key | Type | Default | Meaning |
|---|---|---|---|
| `gates.noComments` | boolean, `"off"`, `"observe"` or `"enforce"` | `false` | Block edits that add code comments; report comments a push carries. `"observe"` logs what it would block as `decision: "observe"` in the gate log and allows it; only this gate may observe (ADR 0027), and `"observe"` on any other key is an error |
| `gates.draftPrOnly` | boolean | `false` | Refuse a pull request that is not a draft |
| `gates.roleGate` | boolean | none | Obsolete (ADR 0023): the role gate is removed with the job layer. The key loads and is ignored |
| `gates.publishQuote` | boolean | `false` | Refuse a `github-write.mjs` post, reply or edit until the exact body was quoted to the user after its last change |
| `gates.ghWrites` | boolean | `false` | Block direct `gh` writes (close, edit, comment, API POST) so everything published to GitHub goes through `github-write.mjs` after the user approves the draft |
| `gates.publishApproval` | `"ask"` or `"answer"` | none | Obsolete (ADR 0022, ADR 0067): one-way doors are held by `gate-dispatch.mjs` with `[AP-<8hex>]` grants. `profile.mjs doctor` prints one obsolete line for `"answer"`, and `profile.mjs publish-approval ask` drops the key, removes the 31 retired Bash ask rules and installs the 3 `<state>/grants/**` deny rules in `~/.claude/settings.json` |
| `gates.pushExempt` | string[] | `[]` | Repositories whose pushes to an integration branch need no prompt; `~/` expands to the home directory |
| `gates.approvals` | `"strict"`, `"standard"` or `"light"` | `"standard"` | How often skills stop for the user; `decision-points.md` (Approval modes) says what each changes. An unreadable config counts as `strict` (ADR 0035) |
| `gates.reviewRuns` | `"ask"` or `"same-repo"` | `"ask"` | Whether `/tedy:review-pr` asks before a PR's code runs. `"same-repo"` runs it without a question when the PR is open, comes from the same repository and changes no packages, scripts, tool config or checkout settings; every other PR still asks, and so does each PR to a branch that itself still differs from the default branch in one of these. That code runs with your credentials in reach. Set it when no session of an older kit is running, and take it out before you go back to one: a kit without this key refuses the whole config and turns every gate on. An unreadable config counts as `ask` (ADR 0132) |
| `language.chat` | string | `"en"` | Language of replies, of question labels and of the questions the agent writes itself, and of the comment rules in a directory no project map covers. When it is not `en`, the session hook restates it after a compaction |

The defaults apply when no profile exists. `profile.mjs init [noComments] [draftPrOnly]` writes a `config.json` with `ghWrites` and `publishQuote` on, plus each team convention named on the command line.

Gates that protect every user stay on regardless of the config:
- an `[AP-<8hex>]` hold before a push to an integration branch, before a push that rewrites history, and before `gh pr merge`, `gh pr ready` or the equivalent `gh api` calls (unless explicitly authorized by user turn intent);
- in a project whose map has a `tracker`, a refusal of `gh pr create` whose body carries neither the tracker's reference nor its no-item first line;
- an `[AP-<8hex>]` hold before a one-way `publish-batch.mjs --shows` or `infra-run.mjs run`, and a direct refusal of wrapped or unreadable publish commands;
- the context-firewall, tracker token, profile guard, reviewer, tester, review-run, infra, infra-secrets and host-write gates.

A profile directory that has `rules.md` but no `config.json` turns every personal gate on.

An unknown key or a value of the wrong type is an error that names the file and the field; the engine never falls back to defaults on a broken config.

## infra.json

Infrastructure that several project maps share, written once: plain JSON whose first key is `"$schema": "./infra.schema.json"`. It holds names and paths, never a token, password or key. A map's `deploy` block (`project-map-schema.md`) points at an entry as `infra:<name>`, looked up in the section its field implies: `hosts` in `ssh`, `aws` in `aws`, `jenkins` in `jenkins`.

| Key | Meaning |
|---|---|
| `jenkins.<name>` | `{ url, credentials_file }`: the base URL, with no user or token in it, and the path of a CSV file whose header row names a user column (`user`, `username`, `user id` or `login`) and a token column (`token`, `api token` or `password`), compared without case, spaces or punctuation, over exactly one data row. Only the jenkins pack's REST client reads it, inside the runner, and sends the pair as a Basic auth header; no cell reaches an argv, an env, the output or the audit |
| `ssh.<alias>` | `{ tier }`: an alias from `~/.ssh/config` and the highest environment the host serves, `prod`, `staging` or `dev` |
| `aws.<profile>` | `{ account_id, region }`: an AWS CLI profile name, its 12-digit account id and its default region |
| `pass` | `{ root }`: the pass store directory |

Paths may start with `~/`, so one synced file serves every machine. `plugin/shared/infra.schema.json` is generated by `project-map.mjs schema infra`, a test keeps it equal to the schema `profile.mjs doctor` checks, and `project-map.mjs init-schema` copies it next to `infra.json`; that copy is not an override. `profile.mjs doctor` prints `infra: none` without the file, fails on a file that does not parse, a wrong type, a tier other than the three, an account id that is not 12 digits, a URL that carries a user, or any value that looks like a secret, and warns when the credentials file or the pass root does not exist on this machine or the schema copy is missing or stale. `project-map.mjs doctor` checks the references both ways: an `infra:<name>` a map uses that is not in the file is a `gap devops`, and an entry no map uses is a warning. A host or profile that is not in the file counts as tier `prod`.

# 0037: Maps stay central with a folder marker, roles build a missing map inside the task, and the guard asks before a map edit weakens a check

Status: accepted 2026-11-22 (user decision: plan steps 1-5 approved). It amends `plugin/shared/setup-flow.md` of [ADR 0036](0036-settings-commands-one-round-setup-and-fields-asked-at-first-need.md) (a new "No map when a role starts" section; Figma nodes and `open_questions` are never asked; single setup round kept), the Context step of five roles, and `plugin/gates/profile-guard-gate.mjs`. It keeps ADR 0026's profile layout.

## Context

The user made two points:
- The leading products do not configure and set up projects the way the kit does.
- The kit stores project data in one shared folder on the machine, not in the project's folder.

Research and four adversarial reviews (two on the setup model, two on storage), 2026-11-22, found the following.

**The leading products resolve links per task.** Claude Code, Codex, Cursor, Copilot and Devin keep no typed fields for PRD tabs, design nodes, tracker flows or teams. They take the link from the task and read the source live. Their per-project setup covers the environment: repositories, setup script, secrets.

**The kit's gates need durable identity.** The quote check maps "PRD EPIC nn" to a stored tab (`github-write.mjs:121-136`). The calibration ledger and the source pins are keyed to the map. Status moves need the stored meaning of each status, which no tracker API gives. BMAD and community spec-kit extensions store the same kind of facts. Elsewhere, stored mappings sit behind an admin install the user cannot do on client organisations.

**A map derived on the fly failed review.** It has no `readonly`, and no gate reads `readonly` today. It turns "unknown tracker" into "no tracker", so rule 21 would go off silently. It loses the ledger. It would be wrong in the folder where most stops happen. A re-run on 2026-11-22 found 10 of 225 `resolve` calls since 2026-10-15 stopped on a missing map, and 8 of the 10 were at the folder above all projects. Counted as distinct events (some sessions repeat across transcripts), that is 6 stops, 4 of them at that folder.

**Moving the map into the project folder failed review.**
- A symlink escapes the guard, which matches the literal profile path. `sed -i` through a file link forks the data, and `rm -rf .tedy/` empties the profile folder.
- A real move still needs a central registry, because the tier check lists every map. Sibling worktrees outside the workspace would lose the map.
- Tools that do read config from the project folder gate it behind a trust record: Codex, direnv, Claude Code.

**The guard covered less than assumed.** Turning `readonly` true to false, dropping the tracker or the whole `deploy` block, writing the calibration ledger, `rm -rf projects/<name>/` and `git checkout -- projects` all passed with no prompt. Only a lowered deploy tier asked.

**Two fields go unused.** None of the 29 Figma links the user pasted matched a stored node. No skill or script reads `open_questions`.

## Decision

1. **The guard asks before a map edit weakens a check.**
   - An Edit, MultiEdit or Write that turns a readonly repo writable, drops a readonly repo, changes or removes an existing tracker value, removes the tracker or removes the `deploy` block asks, and the prompt names what changes. An Edit, MultiEdit or Write to a side file under `projects/<name>/` asks.
   - Bash that names an existing path under `projects/` asks, except reads (`sed` without `-i`, `find` without `-delete` or `-exec`, and git subcommands that leave the tree alone, such as `add`, `commit` and `log`). A git tree write resolves its paths against `git -C <dir>`. A deleting or moving command, or a git tree write, on a folder that holds the maps (`rm -rf <profile>`, `git reset --hard` in the profile) asks too.
   - `project-map.mjs set` asks for `repos`, `repos.N`, `repos.N.readonly` other than `true`, and `tracker` set to `false` or `null`.
2. **A marker in the project folder.**
   - `resolve` and `doctor` write `<paths[0]>/.tedy.json` with the project name, the map file and a "generated, edit the map" note.
   - It is never written into a repository with a remote that does not ignore it.
   - With no map covering the folder, `resolve` walks up to a marker. It names the map and prints the `set <map> paths.0 <dir>` command for a moved folder. Above several mapped folders, it lists the maps below them.
3. **Fields that are never asked.** Figma nodes and `open_questions` are never asked. Doctor warns while `open_questions` holds entries. The schema still accepts both fields.
4. **A role builds a missing map inside the task.** When `resolve` exits 1, the role follows "No map when a role starts":
   - for a moved folder: one question, then the printed `set`;
   - for a parent folder: one question about which project, then a `cd` into it;
   - for a new project: the bare run's steps 3 to 6 (one review, one round of at most four questions with readonly). Then the role continues with its task.

## Consequences

- **Gate config stays in one central place.** The map, tiers, tracker and readonly marks remain in `~/.config/tedy/projects/`, under the guard. The project folder shows which map applies but holds none of it.
- **About as many prompts as before.** The old and new guards were replayed over the 18,453 Bash, Edit and Write calls of the last 14 days, counting each tool call once. The new guard asks 244 times and the old one 243. It adds 17 asks: deletions and restores under `projects/`, `cp` into a side file, and restoring `infra.json`. It drops 16, because `sed` without `-i`, `find` without `-delete` or `-exec`, and `git add`, `commit`, `log` and the like now count as reads.
- **Tracker values and side files.** The user then asked to close the two remaining gaps.
  - An Edit or Write now asks when it changes or removes an existing value under `tracker`, and the prompt names up to three of them.
  - `project-map.mjs set` asks when it changes a `tracker` key that already has a value.
  - An Edit, MultiEdit or Write to a map's side files asks.
  - A new tracker key still passes, so the first status move's flow question is not approved twice.
  - Over 28 days there were 0 Edits to side files, because the ledger goes through `review-calibration.mjs record`, and 2 map edits touching tracker keys. The 14-day replay asks 243 times, the same as main.
- **Still open in the guard.** Map fields other than `readonly`, `tracker` and `deploy` (languages, PRD and Figma ids, team, gotchas, truth overrides) change without a prompt.
- **Rejected: a snapshot keyed by map.** The planned fix for draft snapshots keyed by absolute path was dropped. Pin records share the same key and are lost with the snapshot, so a moved draft is already refused at the pin recheck ("post refuses a draft that was never linted"). No silent post was reachable.
- **Not covered.** `readonly` stays a model rule: no gate blocks a push to a readonly repo. The profile's git history has no remote; that choice is deferred to the user.
- **A first task in a new project still asks one round.** It just no longer needs a separate `/tedy:setup` first.

## Prior art

- Claude Code settings reference (Anthropic docs, studied 2026-11-22, via web)
  - https://code.claude.com/docs/en/settings-reference.md "Claude Code ignores project and local entries because it substitutes these values into plugin hook, MCP, and LSP configurations, and a cloned repository must not be able to supply them."
  - Lesson: hook and gate inputs are not taken from project scope.
  - Taken: gate config stays in the profile, and the project folder holds only a marker. Not taken: `userConfig` for maps.
- OpenAI Codex advanced configuration (OpenAI docs, studied 2026-11-22, via web)
  - https://developers.openai.com/codex/config-advanced "If the project is untrusted, Codex ignores project .codex/ layers, including .codex/config.toml, project-local hooks, and project-local rules."
  - Lesson: config inside a project folder needs a trust record kept outside it.
  - Not taken: a map inside the workspace with a trust record, because the tier check needs every map in one place anyway.
- direnv manual (direnv docs, studied 2026-11-22, via web)
  - https://direnv.net/man/direnv.1.html "Otherwise any git repo that you pull, or tar archive that you unpack, would be able to wipe your hard drive once you cd into it."
  - Lesson: a file in a folder that can change behaviour is allowed by path and content, centrally.
  - Taken: a marker that only names an existing map. A forged marker can make the role ask, never switch maps silently.
- BMAD install guide (BMAD docs, studied 2026-11-22, via web)
  - https://docs.bmad-method.org/start/install-bmad/ "For work spanning repositories, set up at the workspace root so skills can reach both the output folder and code repositories."
  - Lesson: the folder above the repositories is the project's home.
  - Taken: the marker goes in the map's first path, the user's workspace folder.
- Figma MCP server guide (Figma help, studied 2026-11-22, via web)
  - https://help.figma.com/hc/en-us/articles/32132100833559-Guide-to-the-Figma-MCP-server "Getting design context and code from files is link-based."
  - Lesson: the node comes from the link in the task.
  - Taken: Figma nodes are never asked.
- mattpocock/skills setup-matt-pocock-skills (MIT, studied 2026-11-22, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/docs/engineering/setup-matt-pocock-skills.md#L78 "Not today. A user who runs the skills across many repos has an open request for this, but no user-level mode exists."
  - Lesson: a repo-committed setup has no answer for repositories the user cannot commit to.
  - Not taken: repo-committed project config.
- u/oreopowered on r/ClaudeAI (Reddit post, studied 2026-11-22, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1v1zzga/ "So now everything lives one level up, where git can't see it"
  - Lesson: practitioners keep personal project files in a workspace folder above the repository.
  - Taken: the marker is written there and never into a repository with a remote that does not ignore it.
- The kit's research report (kit research report, studied 2026-11-22, via local)
  - ~/Documents/workspace/plans/reports/research-261122-project-context-model.md:199 "**The guard does not protect most gate inputs.**"
  - Lesson: the adversarial reviews probed the guard and found which map edits passed without a prompt.
  - Taken: the weakening checks of decision 1.

position: enforcement-gates conforms

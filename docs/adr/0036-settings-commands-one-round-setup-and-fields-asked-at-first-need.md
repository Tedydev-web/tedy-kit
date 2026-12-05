# 0036: Settings commands, a one-round setup, and map fields asked at first need

Status: accepted 2026-11-21 (user decision: plan steps 1-5 approved); amends the bare run and the status-flow questions of `plugin/shared/setup-flow.md`, and moves its Overrides section to `plugin/shared/setup-advanced.md`. Amended in `setup-flow.md` by [ADR 0037](0037-maps-stay-central-with-a-folder-marker-and-roles-build-a-missing-map-in-the-task.md) (single setup round kept; missing maps built inline).

## Context

The user said setup and configuration feel complex and unfriendly, and named three parts: setting up a new project, too many files and concepts, and changing configuration day to day.

Measured on 2026-11-21:

**Setup questions are few.** The setup phase of 5 client sessions asked only a few setup-specific questions (tracker, status, Doc, Figma, repo, map write, deploy). Most of the other questions were next-step menus and approvals for work after setup.

**The weight is the surfaces:**
- the profile has up to ten kinds of file;
- the kit writes 30 ask rules into `~/.claude/settings.json` and an import into `~/.claude/CLAUDE.md`;
- setup reads 65 KB of documents;
- the map schema has 59 fields, of which 4 are required.

**No command changes a setting.** Switching the approval mode meant hand-editing `config.json` behind a guard prompt.

**Detection covers structure, not preferences.** `project-map.mjs discover` at a client workspace root found:
- all 5 mapped repositories, the PRD Doc and the Figma file;
- 3 of 5 integration branches right. The 2 wrong ones had only 13 and 15 of 30 merged PRs on the chosen base.

It found no repository role, readonly flag, language or tracker value.

## Decision

1. **Settings commands.** `profile.mjs show` prints every setting with its value and whether it is the default or set in `config.json`. `profile.mjs set <setting> <value>` changes one: approvals, any gate, `pushExempt` or the chat language.
   - It validates the new config with the same loader the gates use, writes nothing on an error, and prints before and after.
   - The profile guard asks once for `set`, and that prompt is the approval.
2. **Map values by command.** `project-map.mjs set <map> <dotted.key> <value>` changes one map value. Numeric path segments index lists, and `null` deletes a key.
   - It writes only when the schema check has no failure.
   - A key under `deploy` gets the profile guard's undiffable-tier ask, because it can lower a deploy tier.
3. **Weak evidence is marked.** `discover` marks an integration branch `weak` when its base won half or fewer of the merged PRs read, or when no merged PRs were read.
4. **One review and one round.** The bare run shows the values `discover` proved, each with its evidence, and the defaults the map will carry (each `language.*` defaults to the chat language). It then asks one `AskUserQuestion` call of at most four questions:
   - repositories, with the branch of each weak one;
   - languages;
   - spec and Figma;
   - tracker.

   The tracker status flow, Figma nodes per epic, team, gotchas, truth overrides and `deploy` are asked by the role that first needs them. A status-flow skip for a type with no flow is now a gap to fill, not a line to report.
5. **Fewer concepts on the main path.**
   - Overrides with pin and rebase, `infra.json` and the denylist move to `plugin/shared/setup-advanced.md`. Setup reads it only for a doctor line about one of them.
   - `profile-layout.md` and the README open with the three things a user configures: settings, rules, one map per project.

## Consequences

- **A wrong value approved in one step.** A detected value that is wrong can be approved in a single step. Each review line carries its evidence, and a weak branch is asked instead of reviewed. Xu et al. found defaults kept incorrectly behind 17.5% to 53.3% of real misconfigurations, which is why every default is shown.
- **The first status move takes longer.** It may now stop once for that type's flow.
- **merged-sweep skips while no flow exists.** Until the first status move a role makes asks a type's flow, `merged-sweep.mjs` skips that type's items, and doctor keeps the `status moves` gap.
- **The language default is often wrong.** On the one measured client map, 2 of its 4 language fields differ from the chat language, so the default is shown in the review and asked in the languages question rather than written silently.
- **No migration.** The profile layout and the kit's ask rules stay where they are (ADR 0022, ADR 0026). Only how they are reached changes.
- **`userConfig` not adopted.** Claude Code's native `userConfig` keeps values at user or managed scope only, so it cannot hold project maps. Moving the per-user settings into it needs a live test.

## Prior art

- Claude Code plugins reference (Anthropic docs, studied 2026-11-21, via web)
  - https://code.claude.com/docs/en/plugins-reference.md "`userConfig` declares values Claude Code prompts the user for when the plugin is enabled"
  - Lesson: native plugin options suit a few per-user scalars and secrets. The settings reference gives their scope as user or managed only.
  - Taken: nothing yet. Not taken: moving project maps there.
- mattpocock/skills setup-matt-pocock-skills (MIT, studied 2026-11-21, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/docs/engineering/setup-matt-pocock-skills.md#L30 "It starts each section with the recommended answer, and skips any question its exploration already answered. Most runs need only two confirmations."
  - Lesson: explore first, ask only what exploration left open, and lead with the recommendation.
  - Taken: one review and one round of at most four questions.
- Xu et al., Hey, You Have Given Me Too Many Knobs! (ESEC/FSE 2015 paper, studied 2026-11-21, via web)
  - https://cseweb.ucsd.edu/~tixu/papers/fse15.pdf "only a small percentage (6.1%∼16.7%) of configuration parameters are set by the majority (50+%) of users"
  - Lesson: most settings stay at their defaults, so ask for few. Defaults kept wrongly also cause many misconfigurations, so show them.
  - Taken: `profile.mjs show` marks each value as default or set, and the setup review lists the defaults.
- Renovate onboarding (Renovate docs, studied 2026-11-21, via web)
  - https://docs.renovatebot.com/getting-started/installing-onboarding/ "Renovate will not make any changes to your repository or raise any further Pull Requests until after you"
  - Lesson: propose the detected configuration as one reviewable change before anything is written.
  - Taken: the setup review before the single write.
- The kit's setup research (kit research report, studied 2026-11-21, via local)
  - ~/Documents/workspace/plans/reports/research-261121-setup-config-ux.md:102 "- No per-project questions. Detectors run at every SessionStart, and an explicit value wins over a detected one (`hooks/lib/project-detector.cjs:243-308`)."
  - Lesson: AgentKit V3 detects instead of asking and writes only the values a user sets (paraphrased from the paid study copy).
  - Taken: detected values are reviewed, not asked, and `set` writes only the changed key.
- Dean Perkins on the claude-code-setup plugin (X post, studied 2026-11-21, via x)
  - https://x.com/i/status/2119741991202312662 "it analyzes your project and recommends what to activate."
  - Lesson: practitioners praise setup that scans first and recommends.
  - Taken: the review of detected values.

position: none (no position page covers setup or configuration UX)

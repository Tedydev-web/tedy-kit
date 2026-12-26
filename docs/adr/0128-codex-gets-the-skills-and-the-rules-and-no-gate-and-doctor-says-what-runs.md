# 0128: Codex gets the skills and the rules and no gate, and doctor says what runs

Status: accepted 2026-12-26 (the maintainer chose on a card to take the five hooks out, and knew that Codex stays without a gate). Amends [ADR 0100](0100-codex-adapter-effective-config-eval-pruning-and-gate-precision.md) (the adapter keeps the skills, the rules and the `AGENTS.md` block, and loses its hooks), [ADR 0107](0107-codex-lifecycle-hooks-compaction-recovery-and-session-search-parity.md) (only the search over past sessions stays), [ADR 0105](0105-cycle2-context-session-hygiene-ergonomics-and-eval-hardening.md) (the short notice of a compaction on Codex goes) and [ADR 0124](0124-the-gates-read-long-data-and-plain-separators-and-the-push-scan-sees-hidden-files-and-bot-tokens.md) (its sixth decision, the refusal when a hook fails on Codex, goes with the hook).

## Context

The kit wrote five hooks into every Codex home: the notice at the start of a session, the gates before a tool call, the record of an answer after it, the recovery after a compaction and the nudge at the end of a turn. Counted on the maintainer's machine on 2026-12-26:

- **None of them ever ran.** Codex runs a hook only after the user has approved it with `/hooks` in a terminal, and asks again after every change of it. The terminal shows a warning at the start; T3 Code, which starts Codex through its app server, shows nothing. `17` sessions from 2026-12-20 to 2026-12-23 made `2,716` tool calls. None of them holds a text of the kit's hooks, none of the `12,513` rows of the gate log comes from Codex, and neither of the two Codex homes holds an approval.
- **The doctor said `wired`.** It looked for the name of the hook in `hooks.json`. The living specifications described the gates and the recovery on Codex as working.
- **An approval would have made it worse, not better.** The gates refuse a merge, a release or a push to `main` until the user agrees. On Codex they cannot learn that: the check for the user's own words does not read a Codex session (ADR 0124), and all `14` questions of these sessions used the form whose answer reaches no hook. So everything that needs a yes would have been refused for good.
- **Leaving the hooks there has a price that is still to come.** T3 Code's pull request 64774, open on 2026-12-26, sends no message to Codex at all while a hook waits for an approval.
- **Codex shows the model a skill by its name and its place only**, since version 0.176.0. The kit says when to open a skill in the description, which Codex leaves out. The rules name three of the nine skills; the other six had nothing that says what they are for.

On Claude Code the doctor had a gap of the same kind. It starts a gate itself, with a made-up call, so it passed in a folder where the plugin is switched off.

## Decision

1. **Codex gets the skills, the rules and the block in `AGENTS.md`, and no hook (`plugin/lib/codex-build.mjs`).** The code goes, not only its installation: the dispatcher, the command `tedy codex-hook`, what `plugin/lib/session-hooks.mjs` and `plugin/lib/codex-transcripts.mjs` held for it, and the tests. The search over past sessions still reads Codex.
2. **A sync, a release and an uninstall take the hooks of older versions out of `hooks.json`.** A sync does it before it puts the new bundle in place, so one that stops half way leaves no hook that calls a command which is gone. The user's own hooks stay as they are, and so do the file's mode and a link to another place; only a command of the user that itself calls the kit's hook goes as a whole. A file without a hook of the kit is not written, a file that holds nothing else is removed (behind a link it is emptied), and none is made. A file that holds no JSON object stops the sync, as before, and an uninstall names it and leaves it alone.
3. **The block in `AGENTS.md` has one line for each skill that says when to open it.** It also says that no hook and no gate of the kit runs in Codex. The pages of the skills are the same text as on the other hosts and speak of gates that refuse and hooks that record, so the block says what the agent does instead: ask before a push, a merge, a publish, a deploy, a delete or a run of somebody else's code, keep to a rule without a gate, take the user's answer in the thread as the record, and read the chat language and `gates.approvals` in the profile.
4. **The doctor says what runs (`plugin/lib/host-liveness.mjs`).** `codex-hooks` says that no gate of the kit runs in Codex, and warns while hooks of an older version are left; `tedy sync --check` then asks for a sync. `claude-plugin-here` asks Claude Code whether the plugin is on in the folder the doctor runs in, and warns when Claude Code could not load a part of it. `last-hook` gives the time of the last row that Claude Code and Antigravity left in the gate log, and says that a hook that lets a call pass writes none. None of these lines makes the doctor fail, except a `hooks.json` that holds no JSON object.

Rejected:

- **Asking the user to approve the hooks.** See the third point above.
- **Asking Codex for the state of each hook, or reading the approvals in its settings.** Nothing is left to ask about.
- **Rewriting each page of the skills for Codex.** One line in the block covers all of them.
- **Keeping the code for later.** Nobody runs it, so nobody sees it break. The tag `v0.91.0` holds it.
- **Switching the descriptions on again in the user's Codex settings** (`omit_skill_descriptions = false`). That is the user's setting for all skills, not only the kit's.
- **A marker that a hook writes at the start of every session.** The gate log already shows when a host last ran a gate.
- **A warning where the plugin is off.** It is off on purpose outside the folders it is meant for.

## Trial

A home written by each version, read by the real Codex 0.180.0 in a sandbox without network and without an account:

| | v0.91.0 | this change |
|---|---|---|
| hooks that Codex lists (`hooks/list`) | `5`, each `untrusted` | `0` |
| skills of the kit that the model is shown (`codex debug prompt-input`) | `9`, by name and place | the same `9` |
| skills with a line that says when to open them | `0` | `9` |
| length of the kit's part of `AGENTS.md`, for the same paths | `338` characters | `1,693` characters |

- A sync with this change over a home that v0.91.0 wrote leaves `0` hooks.
- Nothing changes on the other two hosts. The role, the text carried over a compaction, the instructions before it and the nudge came out the same on `5,753` pieces of `4,918` real transcripts of Claude Code and Antigravity. No gate was touched.
- `19` of the `20` new tests are red on v0.91.0. The last one holds that an uninstall still takes the hooks out. Of `28` small faults put into the repaired code one at a time, `23` turn a test red. No test holds the other five: the forced stop after ten seconds of a `claude` that hangs (two of them), the check for a file that is no regular file, the cut of a message at 300 characters, and a gate log that cannot be read for another reason than being a folder.
- Not measured: whether an agent on Codex opens the right skill more often. That takes paid sessions.

Three independent readers, two on Opus 5.6 and one on Sonnet 5.6, then got the first version and tried to break it. They made `34` points: `13` faults in the code, `16` wrong sentences, `4` behaviours that no test held, and about a hundred lines that had lost their only user with the hook. The worst were an uninstall that replaced a linked `hooks.json` and left the kit's hooks behind the link, a sync that could stop with hooks which call a command that is gone, and a doctor that said the plugin is on while Claude Code itself reported that its hooks did not load. All were repaired but four small ones, which this record names.

A fourth reader (Opus 5.6) got only the repairs and the version before them and found `4` more points. The repair wrote `hooks.json` in place, so a full disk cut the user's own hooks off (`43` of `60` left) and a file that is read only stopped the whole sync; both were right before the repair. A file behind a link that held only the kit's hooks kept them. And this record said that the tests cover every repair. The first three are taken back or made smaller: the file is replaced as a whole again, behind the link and with its old mode. The reader's own scripts show it. Nobody has read that last step.

## Prior art

- openai/codex at `cc8ab2ea` (Apache-2.0, studied 2026-12-26, via github)
  - card: openai-codex
  - https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/hooks/src/engine/discovery.rs#L1003 "HookTrustStatus::Managed | HookTrustStatus::Trusted"
  - https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/features/src/lib.rs#L2563 "id: Feature::OmitSkillDescriptions,"
  - https://github.com/openai/codex/issues/67374 "the agent skipped a relevant skill and printed large files until the output was clipped"
  - Lesson: a hook without an approval is never put on the list that runs, and a skill is chosen by its name alone.
  - Taken: no hook, and a line for each skill where Codex does show text. Not taken: the switch that brings the descriptions back.
- OpenAI, Codex hooks and Codex skills (official docs, studied 2026-12-26, via web)
  - https://developers.openai.com/codex/hooks "Codex records trust against the hook's current hash, so new or changed hooks are marked for review and skipped until trusted."
  - https://developers.openai.com/codex/skills "Starting in 0.176.0, the default list includes only names and locations."
  - Lesson: both are meant that way and will not go away by themselves.
  - Taken: as above.
- twiss-io/tess-os pull request 223 (Apache-2.0, studied 2026-12-26, via github)
  - card: twiss-io-tess-os
  - https://github.com/twiss-io/tess-os/pull/223 "Blocker: Codex hooks off, user never told"
  - https://github.com/twiss-io/tess-os/blob/7157bd7e3cc218e52495e5846db798b0b85439e6/scripts/brain/brainlib/hooksalive.py#L5 "Until then nothing tells the operator the safety checks are off."
  - Lesson: another kit had the same gap. It keeps its hooks, asks for the approval at every turn and lets each hook leave a sign that it ran.
  - Taken: the doctor reads the sign that the gates already leave. Not taken: keeping the hooks, because here nothing could be approved.
- practicalsystems.io, Claude Code function hooks (blog post, studied 2026-12-26, via web)
  - https://www.practicalsystems.io/blog/claude-code-function-hooks-mods-layer "A plugin that's installed and enabled can still be doing nothing."
  - Lesson: look for what a guard leaves behind when it runs, not for its name in a list.
  - Taken: `last-hook` and `claude-plugin-here`.

no social prior art: 2026-12-27 x: "codex hooks trust skipped untrusted plugin hooks not running"; reddit: "codex hooks trust skipped untrusted plugin hooks not running"
sweep-receipt: sha256:1d8cadeb1967d0e50fc48b271777f36e21c5ab1f59c11c0f9462256f36db9e5e (github, x:need_login, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, 33 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- In Codex nothing of the kit stops a push to `main`, a merge or a deletion. That was so before; now the kit says it.
- The next release or `tedy sync` takes the hooks out of every Codex home on the machine. Somebody who had approved them loses the gates in Codex with that update. A Codex session that is open at that moment with approved hooks refuses its tool calls until it is started again, because its hook still calls a command that is gone.
- In Codex there is no notice at the start of a session, no recovery of the role after a compaction and no nudge. That was so before, too.
- `last-hook` is one time for each host, not for each folder, and a session in which every hook let every call pass leaves no row. `claude-plugin-here` makes the doctor about `0.7` seconds slower and says `unknown` where the command `claude` does not answer. It does not see a setting that switches all hooks off, and in a home where Claude Code never ran, the question makes Claude Code write its first files there.
- A sync still replaces an `AGENTS.md` that is a link with a file of its own, as before. Three shapes of a question or an answer that only Codex wrote are no longer read on the way over a compaction.
- The gates on Claude Code and Antigravity still keep an agent from changing the Codex folders.

**Way back.** The hooks return from `v0.91.0` when the maintainer wants gates in Codex and three things hold: a gate can read the user's own words in a Codex session, the answer to the kind of question that sessions really ask is recorded, and the doctor asks Codex whether each hook is approved.

**Kill criterion.** Count on 2027-03-31, against the `17` sessions above: in `6` of them an agent opened a skill of the kit that the user had not named. The nine lines go when at least ten new sessions ran and the share is no higher than that. `last-hook` and `claude-plugin-here` go when Claude Code and Antigravity show by themselves whether a hook of a plugin has run.

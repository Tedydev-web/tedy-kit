# 0116: A tester spawn is refused while the personal verify store is locked

Status: accepted 2026-12-24 (the maintainer approved a five-line plan after the count below; `+0` changes to any `SKILL.md` or agent file). Extends [ADR 0053](0053-a-verify-recipe-reads-its-secrets-from-a-personal-pass-store-through-one-command.md) and [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) with a twelfth dispatched gate.

## Context

The review of ADR 0054 counted `179` tester runs on the maintainer's machine, 2026-12-01 to 2026-12-22, and `56` of them ended `blocked`. All `56` lines were read by hand before any kit file was edited.

1. **What blocked them.** A locked secret store `15`; a secret that did not reach the tester `9`; an env file missing from the worktree `7`; a run approval not recorded for the head `6`; a detached worktree `1`; and `18` that the project causes (rejected credentials, a one-time code, a backend error, a feature flag). The env file, the approval and the detached worktree do not occur after the fixes of 2026-12-14 and ADR 0054 decision 25.
2. **The rule already exists as prose.** Since 2026-12-15 `plugin/shared/app-run.md` tells the calling role to probe the store before it spawns a signed flow and to unlock it from the main session. From the release that carried the rule (2026-12-16) to 2026-12-22 there were `56` runs (the same number as the month's `blocked` runs, by coincidence), and `52` of them read the store.
3. **How often it was followed.** The caller probed before the spawn in `28` of the `52`. The store was found locked inside the run in `0` of those `28`, and in `9` of the `24` runs with no probe. `8` of the `9` found it within `137` seconds; one found it after `2,085` seconds, when the key expired during the run, which a check at the spawn cannot see.
4. **Reading the rule did not decide it.** The tester skill spawned without a probe in `7` of its `21` runs, all `7` met a locked store, and `6` of those sessions had read the page that holds the rule.
5. **Cost.** `11` of the `16` runs that ended `blocked` in that week are the locked store. The key locks because the agent's cache expires: `gpgconf` showed the defaults, ten idle minutes and two hours at most. The maintainer entered the passphrase `28` times on five working days (`39` unlock calls).
6. **The host can stop a spawn.** A `PreToolUse` hook receives the `Agent` tool with `subagent_type` and `prompt` and can deny it; `SubagentStart` cannot block.
7. **How testers are started.** The parent call of each run was looked up: all `56` runs of that week, and `171` of the `179`, were started by the `Agent` tool with `subagent_type` `tedy:test-runner`. `2` were an earlier tester continued through `SendMessage`, and `6` could not be tied to a spawn call.

Limits. One machine and one client. "Locked inside the run" is what the run's own probe printed, so a run that went through a recipe launcher is not seen: the hand reading has `11` locked runs where the probe sees `8`. The store's state at the moment of each spawn is not recorded anywhere and is inferred from the first read inside the run.

## Decision

1. **A gate on the spawn.** `plugin/gates/tester-spawn-gate.mjs` runs in `gate-dispatch` for the `Agent` tool. When `subagent_type` is `tedy:test-runner` and the personal verify store is locked, it denies the spawn and names `verify-secret.mjs unlock <entry> --json`, the step the main session already owns.
2. **One read, no value kept.** `storeLockState` in `plugin/lib/verify-secret.mjs` reads one entry with `--pinentry-mode error`: the longest entry name of the store that appears in the prompt, else the first entry of the store. The value is discarded and never printed or logged. One read is enough because `init` encrypts the store to one key (ADR 0053 decision 1); a store edited by hand to hold a second key is not covered. The library is loaded only for a tester spawn, so other `Agent` calls pay for the dispatcher alone.
3. **Its own deadline, shorter than the hook's.** Each of the three external calls behind that read (`git remote`, `gpg --list-keys`, `pass show`) has a five-second limit, so the gate answers within about fifteen seconds while the hook is registered with sixty and `onFailure: block`. Without it a hung `gpg` held the gate for `60.1` seconds, the point at which the host stops the call.
4. **Everything else passes.** No store, an empty store, a readable entry, a missing `pass` or `gpg`, a timeout, and any error inside the gate let the spawn through. The gate catches its own faults, because the dispatcher blocks a tool call whose gate throws.
5. **A run that reads no stored value says so.** A prompt line `Stored values: none` skips the read, in any letter case, with a list marker, emphasis or code marks and a final period; a quoted line (`>`) does not count. No real prompt of the `179` carries that line by accident. The line wins even when the prompt also names a stored entry.
6. **Claude Code only.** The gate acts on the `Agent` tool with `subagent_type` `tedy:test-runner`, the shape Claude Code sends. Antigravity sends no `Agent` tool. Codex's `spawn_agent` is normalised to `Agent` and reaches the gate, which lets it through: no Codex spawn payload was observed, so nothing is claimed there. The prose rule of `app-run.md` stays for those hosts and for the cases the gate cannot see (a missing entry, a key that expires during the run).
7. **Not changed.** The tester still cannot unlock the store: a tester may run a teammate's pull request, and the passphrase stays with the main session. The cache lifetime of the agent is the user's setting, and `app-run.md` still forbids an agent to change it.

## Prior art

- anthropics/claude-code issue 36042 (GitHub issue, studied 2026-12-24, via github)
  - card: claude-dev-rethinking-best-practices
  - https://github.com/anthropics/claude-code/issues/36042 "The user never sees the permission prompt or has no way to approve it"
  - Lesson: a delegated agent that meets a need only the user can settle does not surface it; it loops or returns without the work.
  - Taken: settle what only the main session can settle before the spawn. Not taken: inheriting the parent's grants in the child, which is the host's to build.
- anthropics/claude-code issue 18885 (GitHub issue, studied 2026-12-24, via github)
  - card: claude-dev-rethinking-best-practices
  - https://github.com/anthropics/claude-code/issues/18885 "Tool is auto-denied, agent works around it or fails partially"
  - Lesson: the request there is to pause the child and forward the question to the foreground; it was closed as a duplicate, and the host does not offer it.
  - Taken: nothing in code. It confirms the check belongs on the parent's side of the spawn. Not taken: a child that waits for the parent, which no hook can build.
- Claude Code hooks reference (vendor documentation, studied 2026-12-24, via web)
  - https://code.claude.com/docs/en/hooks "SubagentStart hooks can't block subagent creation, but they can inject context into the subagent."
  - Lesson: of the two events around a spawn, only `PreToolUse` on the `Agent` tool can refuse it.
  - Taken: the gate sits on `PreToolUse`. Not taken: a `SubagentStart` note to the tester, which already finds the lock within about two minutes and cannot act on it.

no social prior art: 2026-12-24 x: "claude code subagent blocked missing credentials cannot ask user preflight before spawning"; reddit: "claude code subagent blocked missing credentials cannot ask user preflight before spawning"
sweep-receipt: sha256:220fcec5df0c9b24bd27aa66cdfa892b047ac7bb607bd671c4e57910780701cf (github, x:need_login, x_fallback, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv:error, openalex, lobsters, 46 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A spawn refused for a locked store costs the main session one refused call and one unlock, in place of a tester run that ends `blocked` and a second spawn. Replayed on the `56` runs of 2026-12-16 to 2026-12-22 with the state each run found: `8` spawns refused, `7` of them runs that ended `blocked`, and one that reached a verdict after the store was unlocked while it ran.
- Every `Agent` call now starts the dispatcher. Measured on the maintainer's machine: about `20` ms for another agent type, `70` ms for a tester spawn with one store read.
- A run that reads no stored value is refused once when the store happens to be locked, until its prompt carries the line of decision 5. `4` of the `56` runs read no stored value.
- A tester continued through `SendMessage` is not checked (`2` of `179` runs).
- The gate does not see a missing entry, a rejected credential or a key that expires mid-run. The first two stay with the probe of `app-run.md`; the third depends on the agent's cache lifetime.
- The number of passphrase prompts does not change with this gate.
- No eval cell exercises the tester, so the effect is counted from real runs, by hand.

**Checked, 2026-12-24.**

- `plugin/tests/tester-spawn-gate.test.mjs` (through the dispatcher script with a fake `pass` and `gpg`): `4` of the first `5` tests red before the change, all green after. Three source mutants of the gate are killed by the mutation audit.
- A hung `pass` (with a child that keeps its pipes open) and a hung `gpg`: the gate lets the spawn through after about five seconds each.
- On the real store: `storeLockState` returned `locked` in `30` ms.
- Replay over the `179` real spawn prompts: `0` skipped by the line of decision 5, `0` refused with a readable store.
- Claude Code `2.1.358` itself, with a scripted model and a fixture store: locked store and a tester spawn, the call is denied, the refusal text reaches the model and no subagent starts; readable store, the tester starts; locked store and another agent type, the gate stays silent and reads nothing.
- Four sessions with a real model and a locked fixture store, asked to hand an app run that signs in to the tester. Where the unlock could not succeed (`claude-opus-5-5` twice, `claude-sonnet-5-5` once): `3` of `3` were refused, ran the unlock command, and told the user the store is locked; `0` of `3` added the line of decision 5. Where the unlock succeeded (`claude-opus-5-5` once): refused, unlocked, spawned again, and the tester started. Four runs show the path works; they are not a rate.

**Kill criterion.** Count again after 30 days of use. Move the check into the tester run itself if more than one run ended `blocked` on a locked store after a spawn this gate let through. Remove the gate if 1 in 10 tester spawns or more carry `Stored values: none`, because the refusal then lands mostly on runs that needed nothing.

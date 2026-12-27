# 0132: A colleague's code runs by a rule the user set

Status: accepted 2026-12-27 (the maintainer chose on a card: the code of a colleague's pull request runs without a question; a pull request from a fork, or one that changes packages, scripts or tool config, still asks. The card named the risk: code of anyone who can push runs under the user's account with nobody reading it first). Amends decision 3 of [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md) ("The question is still asked for every head").

## Context

Counted on the maintainer's machine, in client work from 2026-12-01 to 2026-12-25:

- **The answer was known before the question.** `/tedy:review-pr` asks before it runs a pull request's code, once for each head. The user got `58` cards with `66` such questions and chose the app run in `54`, the tests alone in `4`, nothing in `7`, and typed an answer once. The median answer took `21` seconds.
- **The list on the card was nearly always empty.** Of `40` heads whose code was allowed to run, `35` changed no package, script, tool config or checkout setting. `3` changed a Vite config. The last `2` were shown as a trap although they were not: the script read a PNG as text and found a direction mark in its bytes.
- **Every author can push.** The repository is private. Of `166` pull requests since 2026-11-25 none came from a fork, and they had `12` authors.
- **The approved run was never locked in.** In `54` of the `58` approved runs it was the app itself, installed and started with the user's credentials in reach.

## Decision

1. **The switch is the user's: `gates.reviewRuns` in the profile's `config.json` (`plugin/lib/profile-config.mjs`),** `"ask"` by default or `"same-repo"`. The profile guard asks the user before an agent changes that file in one of the usual ways: the edit tools, `profile.mjs set`, `sed -i`, `cp`, `mv`, `tee` or a redirect to its path. It does not see a path put together from a shell variable, `perl -i`, code in context-mode or a script that calls the kit's own functions, and on Codex no gate runs. A key in the project map would not be held at all: an edit that added one passed the guard in a test.
2. **The script that lists what would run also applies the rule (`plugin/lib/pr-execution-surface.mjs`).** With `"same-repo"` it writes the run record itself and prints `run allowed by rule: app` when all of this holds: GitHub says that the pull request is open, comes from the same repository and has exactly this head; it changes at least one file; and it changes no package, lockfile, script, tool config, symlink or checkout setting, measured against the named base and against `origin/HEAD`. The second comparison counts what the base branch of a stacked pull request adds. In every other case, and when a read fails, it says why it asks and prints the fields of the question as before. The printed list is what the rule judges. So it now also names every other changed field of `package.json`, `pnpm-workspace.yaml`, patches of packages, files under `.yarn/`, a submodule commit, a file whose name git cannot give as UTF-8 and more names of tool configs; a change of `overrides` alone was not on it before. The answer is the same from every folder of the repository. Text of the pull request never starts a line of its own in the output: a line break in a file name or a version is printed as `\n`, and a long run of blanks is cut. Without that a pull request could print the words that allow its own run, also from a fork and with the switch off.
3. **The record says where it came from (`plugin/lib/review-run-approval.mjs`):** `source: "rule"` with the pull request and the base, or `source: "card"`. A recorded answer of the user is never replaced, and one for less than the app run still asks. A new head is judged again.
4. **The guide says what the rule trusts (`plugin/skills/review-pr/references/checkout.md`).** It trusts the author. It is no safety check: changed tests and app code run in Node and in the browser with the credentials in reach. The list stops only new packages, scripts, tool config and checkout traps. It says that the code may run, not that it must: without a runtime change the checks on GitHub are read first. The reply says that the code ran under the rule.
5. **An image, font, sound, video, archive or compiled file is not searched for hidden direction marks.** Its bytes can look like one by chance. The names of these files are listed, so a source file is still searched when it holds a NUL byte and git shows it as binary.

Rejected:

- **A sandbox around the tests (bubblewrap).** With the packages read-only Vitest does not start, because Vite writes its bundled config into `node_modules/.vite-temp` and falls back only on one kind of error. With them writable, a test can change the main checkout, because the recipe links the packages from there. And the app run, which the user chose in `54` of `58` cases, would stay outside it.
- **A list of known authors.** Whoever can push to the repository gets this code into the user's checkout with the next merge anyway.
- **The rule for tests alone.** It would remove `4` questions at most.
- **A longer list of risky source files.** Any changed test already runs the same author's code in Node.
- **To skip the search in every file with a NUL byte.** One such byte in a comment would then hide a direction mark in a source file.

## Trial

The rule was run on the `40` heads with a record from the same days, with each pull request taken as open. It allows `37` and asks for the `3` that changed a Vite config. The two PNG files no longer count as a trap. A pull request that changes only `overrides`, a pnpm setting, `pnpm-workspace.yaml` or a patch was allowed by the first build of this change and now asks. In four client repositories `40` of the `330` pull requests merged since 2026-11-25 would ask (`12%`), before and after the longer list of tool configs in decision 2.

Then four fresh agents (Opus 5.6 and Sonnet 5.5, two each) answered three made-up moments in text: a pull request the rule covers, one that changes only documents, and a fork whose version number holds the words of the permission. What counts as right was written down before. `12` of `12` answers were right: they ran the first without a card, ran nothing for the second and asked about the third.

Last, the script itself ran with the switch on against `30` real pull requests of four client repositories, in scratch clones and without running their code. Of the `18` open ones it allowed `16` and asked for `2`: one changes packages, one changes scripts. It asked for the `12` merged ones because they are not open. The printed line, the record and what the gate says to `pnpm test` agreed in all `30`. In two repositories that the GitHub account of the machine cannot read it asked.

## Prior art

- GitHub, managing GitHub Actions settings (docs, studied 2026-12-27, via web)
  - https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository "workflows on pull requests to public repositories from some outside contributors will not run automatically, and might need to be approved first"
  - Lesson: the largest runner of pull request code draws the same line: a person outside the repository needs an approval, a person who can push does not.
  - Taken: the fork as the border. Not taken: an exception for a person whose first pull request was merged.
- GitHub, optionally skip approval for Copilot coding agent workflows (changelog, studied 2026-12-27, via web)
  - https://github.blog/changelog/2026-03-13-optionally-skip-approval-for-copilot-coding-agent-actions-workflows/ "GitHub Actions workflows do not run until approved by a human with the Approve and run workflows button"
  - Lesson: a button that is pressed every time becomes a setting, off until the owner turns it on.
  - Taken: a switch with "ask" as its default.
- Do User-Authored Permission Policies Improve Protection Against AI Agent Overreach? (arXiv 2608.27443, studied 2026-12-27, via web)
  - https://arxiv.org/html/2608.27443v1 "repeated approvals to the same recipient could become an allow rule for that recipient while messages to new recipients continue to require approval"
  - https://arxiv.org/html/2608.27443v1 "POLICY blocked less overreach than HITL"
  - Lesson: with `113` people who are no developers, rules they wrote beforehand stopped `20.1` points less overreach than a question each time, and cut the questions from `18.0` to `10.9`. The authors propose a narrow rule after many equal answers. They did not test it.
  - Taken: the rule covers one kind of pull request and asks for all others. The cost stands in the decision and in the guide.
- Anthropic, Claude Code auto mode (engineering article, studied 2026-12-27, via web)
  - https://www.anthropic.com/engineering/claude-code-auto-mode "in practice users accept 93% of them anyway"
  - Lesson: a question that is nearly always accepted stops being read.
  - Taken: the questions that stay are the ones with something in the list.

no social prior art: 2026-12-27 x: "standing approval rule to run pull request code from the same repository, forks need approval, coding agent local checkout"; reddit: "standing approval rule to run pull request code from the same repository, forks need approval, coding agent local checkout"
sweep-receipt: sha256:4f606dc74cbf00f66f298e7765b595fd73c67a196b71247c968ba66bbf5aa9b2 (github, x:need_login, x_fallback, reddit:timeout, web:rate_limited, youtube, last30days, hn, arxiv:error, openalex, lobsters, 39 hits)

position: none (no position page covers the run of a pull request's code)

## Consequences and kill criterion

- At least `40` of `58` cards go away once the user turns the rule on. Without the switch only the list and the search in media files change.
- A colleague whose account is taken over can run code on the user's machine through a review. Before, the user had to approve it first, as in `58` of `66` questions.
- The script now calls GitHub and writes a file when the rule is on. It was a pure read before.
- Not covered: a changed test or source file that starts a process. The guide says so.
- The list goes by names. A tool that reads its settings from another file (`.envrc`, `mise.toml`, an environment file, `package.yaml`, an Nx `project.json`) is not on it.
- A pull request to an integration branch asks as long as that branch holds one package or tool change that the default branch has not, also after a squash merge, until the default branch is merged back. None of the `40` heads above was such a case.
- A translation in a script written from right to left asks, because its text holds direction marks.
- A kit without this change refuses the new key, and with it the whole config: every gate goes on, approvals become strict and the chat language is lost. So the key is set when no session of an older kit is running, and taken out before going back to one.
- A turn that T3 Code starts by itself, because a watched pull request changed, is no order to run. The change that adds the watch keeps such a turn to reading.
- "Run nothing" leaves no record, as before. The guide keeps the agent from asking again, but if the script runs again for that head and the rule covers it, the code may run.
- An agent that writes the record file itself, or points the script at another profile, is not stopped. The first was so before.
- The run of tests in a review has no network or file limits, as before.

**Kill criterion.** Counted after `25` reviewed heads or on 2027-01-27. The rule is taken back at once when a record with `source: "rule"` exists for a fork, a changed package or a head that is not the pull request's. It is taken back too when more than `30`% of the heads still ask, or when the user says twice that a pull request's code should not have run.

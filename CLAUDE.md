# Working on tedy-kit

This file is for sessions that change the kit itself. Sessions that use the kit on a project follow the plugin's skills instead.

## Where changes happen

- Work in a worktree beside the clone: `git worktree add -b <type>/<topic> ../tedy-kit-wt-<topic> main`. Remove it, and its branch once merged, when the work ends.
- `tedy-kit-release` is the live plugin: every hook and script runs from it at call time. It moves only through `release.mjs` (README, "Release steps").
- Test a change with `claude --plugin-dir ./plugin`, which replaces the installed `tedy` for that session only.
- A change that spans several files starts from a plan of about five lines that the maintainer approves. One plan is active at a time. A release happens only when the maintainer says go.

## Before you design

- Read the matching domain sections of `docs/prior-art/index.md` and cite the entries you rely on. An entry marked unverified is a lead: re-read its source before it carries a decision.
- A decision that changes a contract, a gate or a kill criterion gets an ADR in `docs/adr/`. From 0009 on, every ADR has a `## Prior art` section in the format of `docs/prior-art/procedure.md`, and `npm test` lints it.
- Check `GLOSSARY.md` for the term before you name a new concept.

## Code

- Source holds code and tool directives only. The reason behind a choice goes in the commit message.
- Each `plugin/scripts/<name>.mjs` is a two-line shim. The logic lives in `plugin/lib/`, the gates in `plugin/gates/`.
- Every SKILL.md stays at 9,000 characters or fewer (`skill-size.test.mjs`). When a skill is near the limit, move detail into its `references/` folder or cut words.
- Tests start with `import "./test-isolation.mjs"`, which points the profile and state at temporary folders. Make temporary folders with `tempDir`. Find node through `process.execPath`, because CI runs elsewhere than this machine.
- Write a multi-line script to a file and run it with `node <file>`. The kit's own gates refuse code they cannot read, such as heredoc code or a command word built from `$(...)`.
- A measurement or probe script lives under `plans/reports/<task>/probes/`. It moves into `plugin/` on its second real use.

## Checks

Run both before a commit, and again after every repair:

```bash
npm test
node plugin/scripts/public-scan.mjs tree . --denylist <your-profile>/public-denylist.txt
```

`npm test` also lints the commit trailers since the latest tag, the ADR prior-art sections, the published links and the release tag. CI runs `npm test` on Node 24 for every push to `main` and every pull request. Neither `npm test` nor CI has the denylist: `release.mjs` and its `--check` run the scan and refuse any hit that `docs/public-scan-known.txt` does not list (ADR 0042). Report a new hit to the maintainer; the list changes only with their approval.

## Commits

- Use Conventional Commits. Write the message to a file and commit with `git commit -F <file>`.
- The body has three parts. `Red before the change:` says what failed or was missing. `Change:` lists what changed. `Checked:` gives the commands that ran and their counts.
- Every `feat` and `fix` commit ends with an `ADR: NNNN` or `Prior-art: <card>` trailer. The named ADR must exist in `docs/adr/`.
- Push after the commit only once `git status` is clean.

## Private data

`plans/` and `docs/prior-art/private/` are gitignored. They hold client names, the research agenda and the compat stamp. Their content reaches tracked files only as generic wording that `public-scan` passes. `public-scan.mjs file <path>` checks one file even inside an ignored folder.

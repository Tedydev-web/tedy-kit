# 0042: A release stops on a public-scan hit that is not on the known list

Status: accepted 2026-11-23 (user decision: maintainer plan steps 1-5 approved). Amends [ADR 0038](0038-release-script-bumps-writes-notes-into-the-tag-and-rolls-back-with-ci-running-the-tests.md): `release.mjs` and its `--check` now also run `public-scan` with the profile's denylist before anything is tagged or pushed. Extended by [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md) (`--no-denylist` allows clean external forks without a personal denylist file to run built-in scanners) and [ADR 0104](0104-code-proof-wave2-global-trust-states-studio-compaction-overlays-and-exact-ratchets.md) (upgrades `docs/public-scan-known.txt` to a two-way exact source-bound ratchet enforced in both `release.mjs` and `kit-ctl check`). Amended by [ADR 0130](0130-the-tester-acts-as-a-user-does-at-the-height-a-page-gets.md) (the commit messages since the last tag are scanned too).

## Context

`CLAUDE.md` asks every session to run `public-scan.mjs tree . --denylist <profile>/public-denylist.txt` before a commit. Nothing enforces it: `npm test` and CI have no denylist, and `release.mjs` tags and pushes `main` and the tag without running the scan. The tree held 42 hits in 20 files on 2026-11-23, which the maintainer counts as known false positives, so a plain "no hits" rule would stop every release.

## Decision

1. **The release check runs the scan.** `releaseProblems` scans the working tree with `scanTree` and the denylist at `<profile>/public-denylist.txt`. Its problems stop `--check` and the release the same way a dirty tree does.
2. **Known hits are a tracked list.** `docs/public-scan-known.txt` holds one `<path> <rule> <count>` line per file and rule. A hit in a file and rule the list does not name, or more hits of a rule in a file than listed, is a problem that names the file, the rule and both counts. Fewer hits than listed pass. The problem text never holds the matched text, only the rule, so a denylist term is never printed.
3. **Fail closed.** A missing denylist file is a problem, not a skipped scan. A missing known list counts as empty. A line of the known list that does not parse is a problem and allows nothing.
4. **Tests pass the denylist path.** `releaseProblems` takes `{ denylist }` as an option with the profile path as default, so tests point it at a temporary file and real use has no switch that turns the scan off.

## Consequences

- **A new hit needs a decision.** Either the text changes, or the maintainer approves adding the file and rule to the known list in the same commit, where the diff shows it.
- **The known list allows a count, not a line.** A real leak in a file that already has a known hit of the same rule passes when another known hit in that file is removed in the same change.
- **Denylist keys follow line numbers.** A known `denylist#N` line names a line of the private denylist; inserting a line above it moves the key, and the release then names the hit as new.
- **Still not scanned:** commit and tag messages and the history (`public-scan.mjs history` stays a manual run), and CI, which has no denylist, so a pull request or a push to `main` outside `release.mjs` is checked only by the scan the session runs.
- **A machine without the denylist cannot release.** That is the intent: the check would otherwise pass without having looked.

## Prior art

- NousResearch/hermes-agent (MIT, studied 2026-11-23, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/SECURITY.md#L60 "**The only security boundary against an adversarial LLM is the"
  - Lesson: the project states in its security policy that its checks are not the boundary against an adversarial model.
  - Taken: the rewritten `SECURITY.md` says the same of the kit's gates and this check: they catch an honest agent's mistakes.
- Christian-Katzmann/app-it (MIT, studied 2026-10-28, via github)
  - card: app-it
  - https://github.com/Christian-Katzmann/app-it/blob/9ad064e62c2f2cdde7125e9f6577a0c487906e94/AGENTS.md#L41 "`validate.sh` greps for it and fails the build."
  - https://github.com/Christian-Katzmann/app-it/blob/9ad064e62c2f2cdde7125e9f6577a0c487906e94/scripts/validate.sh#L266 "if grep -R "__APP_NAME__" README.md docs .claude-plugin .agents scripts"
  - Lesson: a leak guard must match the class, not one instance; where only prose covers the class, the check misses it.
  - Taken: the release runs the whole scan (home paths, emails, secrets, long hex, every denylist term) rather than one pattern, and moves the rule from `CLAUDE.md` prose into the check.
- anthropics/claude-agent-sdk-python (MIT, studied 2026-10-28, via github)
  - card: claude-agent-sdk-python
  - https://github.com/anthropics/claude-agent-sdk-python/blob/c01a99416a02805b0a050d058da51bde53f6df64/CLAUDE.md#L75-L76 "It cannot see a job that calls Claude another way, so check new workflows by hand too."
  - https://github.com/anthropics/claude-agent-sdk-python/blob/c01a99416a02805b0a050d058da51bde53f6df64/CLAUDE.md#L79 "Do not skip or weaken the check."
  - Lesson: a rule of the standard names the check that enforces it and what the check cannot see.
  - Taken: `CLAUDE.md` and the README release steps name `release.mjs` as the check, and the Consequences above list what it does not scan. No switch skips it.
- david (dwoitzik) on DEV Community (blog post, studied 2026-11-23, via web)
  - https://dev.to/dwoitzik/the-gitleaks-baselinejson-that-suppressed-live-production-secrets-528a "The new baseline only contains findings where the secret is confirmed rotated or confirmed not a real secret."
  - Lesson: a baseline of accepted scanner findings once hid live production secrets; the fix kept only findings confirmed harmless.
  - Taken: the known list starts from the 42 hits of 2026-11-23 that the maintainer counts as false positives, keys each by file and rule with a count rather than by whole file, and grows only in a reviewed commit.

no social prior art: 2026-11-23 x: "secret scanning baseline allowlist false positives block release"; youtube: "secret scanning baseline allowlist false positives block release pipeline"

position: none (no position page covers release tooling)

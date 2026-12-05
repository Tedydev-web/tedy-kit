# 0038: The release script bumps the version, writes grouped notes into the tag and can roll back, and CI runs the tests

Status: accepted 2026-11-22 (user decision: maintainer plan steps 1-5 approved). Amends README's release steps and `plugin/scripts/release.mjs`. Keeps ADR 0007's "no CHANGELOG": the notes live in the annotated tags. Amended by [ADR 0042](0042-a-release-stops-on-a-public-scan-hit-that-is-not-on-the-known-list.md), [ADR 0059](0059-the-runner-enforces-the-deploy-fields-and-a-release-is-tagged-only-after-its-smoke.md) (tag created only after detached smoke passes), [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md) (`syncAntigravity` on release), and [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md) (`--no-denylist` for clean forks).

## Context

The user wants to keep developing the kit for a long time, easily and rigorously, and asked what experts and large projects do. A maintainer study on 2026-11-22 (plans/reports/research-261122-kit-digest-antigravity-maintainer.md) found:

- **Manual releases.** The kit made 38 releases in 8 days. Each one bumped `plugin.json` and two README pins by hand. Tags carried only their own name, and 10 patch releases held `feat` commits.
- **No way back.** `release.mjs` moves the live release worktree at once, with no rollback.
- **No CI on the tests.** CodeQL failed on every push since 2026-11-17 ("Code scanning is not enabled"; the repository is private), and no workflow ran `npm test`.

The user chose report-only tooling plus a root `CLAUDE.md` over a shipped maintainer skill, and asked to replace CodeQL with a test job.

## Decision

1. **Bump.** `release.mjs vX.Y.Z` accepts any tag above `plugin.json`'s version. It bumps `plugin.json` and every README `#vX.Y.Z` pin, commits `build: release X.Y.Z`, and refuses a tag that is not above the current version.
2. **Notes in the tag.** `release-notes.mjs` groups the conventional commits since the previous tag into Breaking, Features, Fixes and Other, leaving the release build out. A `!` or a `BREAKING CHANGE:` footer counts as breaking. The notes become the annotated tag's message, and `--check` prints them.
3. **A semver warning, never a refusal.** It fires when the tag bumps less than the commits need: features need minor; breaking needs major, or minor while the version is 0.x.
4. **Rollback.** `release.mjs --rollback vX.Y.Z` checks the live release worktree out at an existing tag and writes `release-tag`. It does not push and deletes no tag. The profile guard asks for it with its own reason.
5. **CI.** `.github/workflows/test.yml` runs `npm test` on Node 24 for pushes to `main` and for pull requests. Actions are pinned by SHA and contents permission is read-only. `.gitignore` re-includes `.github/`, which the global gitignore excludes.

## Consequences

- **One prompt still releases.** The bump commit now happens inside that one approved run.
- **Notes only from now on.** Tags before v0.19.0 keep their bare messages; 44 of the 74 tags so far are lightweight.
- **The warning can be ignored.** It records the mismatch without blocking.
- **Rollback moves only this machine's live root.** The marketplace pin and other machines stay where they are.
- **Untested on CI.** The suite has never run on a CI runner. The first push will show whether it needs tools that only this machine has.

## Prior art

- Semantic Versioning 2.0.0 (semver.org spec, studied 2026-11-22, via web)
  - https://semver.org/ "MAJOR version when you make incompatible API changes"
  - Lesson: the version names the size of the change. 0.y.z is initial development.
  - Taken: the warning's levels, with breaking allowed as minor under 0.x.
- Conventional Commits 1.0.0 (conventionalcommits.org spec, studied 2026-11-22, via web)
  - https://www.conventionalcommits.org/en/v1.0.0/ "a commit that has a footer `BREAKING CHANGE:`, or appends a `!` after the type/scope, introduces a breaking API change"
  - Lesson: commit types map to semver levels and can be grouped into notes.
  - Taken: the grouping and the breaking rule. Not taken: generated changelog tools such as release-please or changesets.
- BMAD release runbook (BMAD docs, studied 2026-11-22, via local)
  - ~/Documents/workspace/plans/reports/research-261122-kit-digest-antigravity-maintainer/raw/maintainer-laneA-raw/bm-release.md:1 "# Release"
  - Lesson: a large agent-kit project releases from a written runbook run by hand.
  - Taken: the README release steps stay the runbook, with fewer manual steps.
- u/ploomber-io on r/Python (Reddit post, studied 2026-11-22, via reddit)
  - https://www.reddit.com/r/Python/comments/t15ttp/how_do_you_manage_pypi_releases/ "Then, I created a script to automate that process"
  - Lesson: maintainers turn repeated release steps into one script.
  - Taken: the bump and the notes inside `release.mjs`.

position: none (no position page covers release tooling)

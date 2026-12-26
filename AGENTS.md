# Working on tedy-kit

This file is the canonical maintainer guide for sessions that evolve `tedy-kit` (or a fork of it) on Claude Code, Google Antigravity (`agy` CLI, Desktop IDE, and T3 Code) and Codex CLI. `CLAUDE.md` imports this file via `@AGENTS.md`.

For any research, architecture, kit-component change (`triage`, `new`, `update`, `upgrade`, `cut`, `delete`, `audit`), or model-generation calibration, invoke `/tedy:advisor` (`/tedy-advisor` on Antigravity) and follow [plugin/skills/advisor/SKILL.md](plugin/skills/advisor/SKILL.md).

## Single source of truth

- **Unified control plane, component inventory & 4-layer graph (`bin/tedy.mjs`, `kit.manifest.json`, `docs/kit-graph.json`, and `scripts/kit-ctl.mjs`):** `node bin/tedy.mjs` (`plugin/lib/tedy-cli.mjs`) unifies lifecycle bootstrap (`init`, `sync --check`, `doctor --security`, `clean-host`, `uninstall`, `release`), `node:sqlite` FTS5 knowledge search (`kb search|agenda|stats|rebuild`), structured continuity (`status`, `handoff`), and 4-layer graph inspection (`inspect`, `adr`, `impact`, `trace-slice`, `check`, `graph-write`, `map-html`). Run `node bin/tedy.mjs inspect --topic "<keywords>"`, `node bin/tedy.mjs kb search "<keywords>"`, `node bin/tedy.mjs adr "<id|path|topic>"`, and `node bin/tedy.mjs impact "<path>"` before designing or editing; run `node bin/tedy.mjs graph-write` after changing ADRs or module edges.
- **Living specifications (`docs/specs/`):** Eight domain specs ([gates.md](docs/specs/gates.md), [approvals.md](docs/specs/approvals.md), [cross-host.md](docs/specs/cross-host.md), [caching-and-context.md](docs/specs/caching-and-context.md), [roles.md](docs/specs/roles.md), [extensibility.md](docs/specs/extensibility.md), [research-governance.md](docs/specs/research-governance.md), [three-layer-architecture.md](docs/specs/three-layer-architecture.md)) state how the kit works *right now*. Every change that adds, modifies, or removes a capability updates its owning spec and `kit.manifest.json` in the same commit.
- **Historical rationale and radar (`docs/adr/`, `docs/prior-art/`, and `plugin/shared/radar-sources.json`):** Records *why* decisions were made, what was rejected ([ADR 0007](docs/adr/0007-considered-and-rejected.md)), domain-tiered freshness TTLs (`45d / 90d / 180d`), and multi-channel `## Prior art` evidence ([procedure.md](docs/prior-art/procedure.md)). Check `GLOSSARY.md` before naming a new concept.

## Where changes happen

- Work on a branch or worktree beside the clone: `git worktree add -b <type>/<topic> ../tedy-kit-wt-<topic> main`. Remove the worktree and merged branch when done.
- `tedy-kit-release` and the installed Antigravity plugin (`~/.gemini/config/plugins/tedy`) are the live runtimes; they move only through `plugin/scripts/release.mjs`.
- Test locally on Claude Code with `claude --plugin-dir ./plugin` and across both hosts with `node plugin/scripts/dual-host-smoke.mjs check` (add `live` when changing hooks, dispatchers, or host adapters).
- A change spanning multiple files starts from a ~5-line plan approved by the maintainer. One plan is active at a time. A release happens only when the maintainer says go.

## Code and dual-host rules

- Source `.mjs`/`.js` files hold code and tool directives only; rationale belongs in the commit message and ADR.
- `plugin/` is the single canonical source; `plugin/lib/antigravity-build.mjs` compiles the Antigravity bundle and personal rules dynamically from `plugin/skills/`. Keep canonical `plugin/skills/` and `plugin/agents/` free of Antigravity-only tool syntax (`plugin/tests/cross-host-purity.test.mjs`).
- Each `plugin/scripts/<name>.mjs` is a two-line shim; logic lives in `plugin/lib/`, gates in `plugin/gates/`. Use `node scripts/kit-ctl.mjs scaffold <cli|skill> <id>` and `delete <cli|skill> <id>` so `kit.manifest.json`, shims, and tests stay synchronized.
- Every `plugin/skills/*/SKILL.md` stays at 9,000 characters or fewer (`plugin/tests/skill-size.test.mjs`); move overflow detail into `references/`.
- Tests start with `import "./test-isolation.mjs"`, allocate scratch directories with `tempDir`, and spawn Node via `process.execPath`.
- Write multi-line scripts to files (`plans/reports/<task>/probes/` for one-off probes; promote to `plugin/` on second real use) because kit gates reject code they cannot read (a heredoc fed to a shell or with an unquoted tag, a command word built at run time). Run a probe that deletes files or tries to get out of a sandbox only through `sh scripts/probe-box.sh <folder> <command>`, where the network is off, `$HOME` shows only this repository and the `node` file, read only, and only `<folder>` keeps what is written. Fill `<folder>` with `cp -r`: a local `git clone` makes hard links, and a write through one reaches the original. A socket file outside `$HOME`, `/run` and `/tmp` stays reachable.

## Checks

Stage new or renamed files with `git add` first (repo linters inspect `git ls-files`), then run before every commit and after every repair:

```bash
node scripts/kit-ctl.mjs check
npm test
node plugin/scripts/dual-host-smoke.mjs check
node plugin/scripts/public-scan.mjs tree . --denylist <your-profile>/public-denylist.txt
```

This repository is public, and a commit message or a PR body cannot be taken back: scan the file that holds it with `public-scan.mjs file <path> --denylist …` before `git commit -F` and `gh pr create --body-file` (a `long-hex` hit on a commit id may stay). A release reads the messages since the last tag again.

`npm test` lints commit trailers since the latest tag, ADR prior-art citations, living-spec links and paths, dual-host purity, and manifest sync. CI runs `npm test` on Node 24 for every push and pull request. `release.mjs` (and `--check`) runs `public-scan.mjs` against `docs/public-scan-known.txt` ([ADR 0042](docs/adr/0042-a-release-stops-on-a-public-scan-hit-that-is-not-on-the-known-list.md)); clean forks without a personal denylist file pass `--no-denylist` to run built-in secret, email, home-path, and hex scans.

## Commits and private overlay

- Use Conventional Commits via `git commit -F <file>` with three body sections (`Red before the change:`, `Change:`, `Checked:`) and an `ADR: NNNN` or `Prior-art: <card>` trailer on every `feat` and `fix` commit. Push only once `git status` is clean.
- `plans/` and `docs/prior-art/private/` are gitignored optional overlays holding maintainer-local notes, research agendas, and compatibility stamps. Never make `plugin/`, `scripts/`, `docs/specs/`, or `npm test` require them without a clean fallback.

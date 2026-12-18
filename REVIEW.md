# Code Review Guidelines

## What counts as a failure in `tedy-kit`
- Security gate bypass, fail-open error path, empty `catch {}` on a gate boundary, or unguarded host/profile/settings/grant mutation.
- Cross-host parity leak (Claude syntax inside compiled Antigravity/Codex bundles, or host-only syntax in canonical Claude skills/agents).
- Secret or non-directive source-code comment leak, weakened or unverified tests, or new runtime npm dependencies.

## Evidence and scope
- Every behavioral or security finding must cite `file:line` and explain the concrete trigger path.
- When a pattern repeats across multiple files, list the affected range once instead of duplicating comments.
- On re-reviews, scope comments to newly changed lines and unresolved blockers.

## Skip and limits
- Skip generated `docs/kit-graph.json` and `docs/prior-art/index.md` diffs, and skip checks already enforced by CI (`npm test`, `kit-ctl check`, `dual-host-smoke check`, `kit-ctl audit`).
- Label style or naming suggestions as `Nit` and cap them at 5 per pull request.

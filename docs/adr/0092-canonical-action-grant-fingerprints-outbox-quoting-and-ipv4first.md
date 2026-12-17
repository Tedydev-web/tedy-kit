# 0092: Strict-allowlist shell canonicalization in `actionFingerprint`, `outbox.mjs stage --` quoting, and default `ipv4first` DNS

Status: accepted 2026-12-10 (user decision: approved the 5-step `v0.64.1` fix eliminating repeated `[AP-<8hex>]` double-asking observed in live `~/.local/state/tedy/gate-log.jsonl` transcripts while preserving fail-closed SHA-256 command and file-digest binding). Extends [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md); extended by [ADR 0094](0094-env-safe-blind-broker-and-canonical-ap-wrappers.md) (no-op same-cwd `cd;` and read-only stdin `grep`/`cut` wrappers) and [ADR 0099](0099-merge-approval-ergonomics-user-intent-ready-merge-bundling-and-moves-split.md) (multi-PR user-turn intent, implied draft ready, and same-PR `ready && merge` pairing).

## Context

1. **Measured double-asking in live sessions (`18` incidents across 3 days in `~/.local/state/tedy/gate-log.jsonl`).** Even after explicit user approval of a staged `[AP-<8hex>]` card, agents were held a second (and sometimes third) time on the exact same batch publish or PR ready action:
   - **Benign presentation and DNS wrappers broke raw-string SHA-256 matching.** `publish-batch.mjs --summary` staged `node .../publish-batch.mjs <batch.json> --shows "..."` in the repo directory, then the agent ran `NODE_OPTIONS=--dns-result-order=ipv4first node .../publish-batch.mjs ... 2>&1 | tail -10` (or `cd <repo> && gh pr ready <n>` from the workspace parent). Because `actionFingerprint` in `plugin/lib/action-grant.mjs` hashed the raw trimmed command string and un-folded `cwd`, every wrapper—even changing `tail -10` to `tail -9` on retry—minted a new `[AP-<8hex>]` hold.
   - **Shell quote stripping in `outbox.mjs stage --`.** `plugin/lib/outbox.mjs` joined argv after `--` with `.join(" ")`, stripping shell quotes from spaced arguments such as `--shows "Đăng 1 mục..."` so the staged command could never match the quoted execution.
   - **Redundant staging instruction.** `plugin/shared/decision-points.md`, `plugin/skills/pm/SKILL.md`, and `plugin/skills/review-pr/references/draft-format.md` instructed agents to run `outbox.mjs stage` immediately after `publish-batch.mjs <batch.json> --summary`, even though `--summary` already calls `stageAction` with relative/absolute path and quote variants (`anyOf: true`) and prints `Approval token: [AP-<8hex>]`.
   - **Missing IPv4-first DNS default.** On dual-stack hosts with broken IPv6 routes, Node HTTP requests stalled until agents manually prefixed `NODE_OPTIONS=--dns-result-order=ipv4first`, triggering the wrapper mismatch above.

## Decision

1. **Strict-allowlist shell canonicalization and hardened grant boundaries (`plugin/lib/action-grant.mjs`, `plugin/gates/publish-quote-gate.mjs`).**
   - Add and export `canonicalizeShellForFingerprint(command, cwd)` using a quote-aware, stack-balanced top-level scanner (`scanTopLevel`, `parseLiteralWords`, `isBenignReadOnlyFilter`) that handles quoted parameter expansions (`"${...}"`) plus subshell `#` comments and `<<` heredocs, fails closed immediately on unclosed quotes, heredocs, top-level newlines, or top-level `;` / `||` / `&` / `\n` chaining before applying any rewrite, and normalizes **only** three provably benign wrappers:
     1. At most one leading literal `cd [--] <dir> && <rest>` (no `$`, backticks, globs, `~`, `-`, flags, redirects, `;`, or `||`), resolving `<dir>` logically against `resolve(cwd)` before calling `canonicalCwd` once (matching Bash `cd -L` symlink semantics).
     2. Exact leading env assignment `NODE_OPTIONS=--dns-result-order=ipv4first` (unquoted or single/double quoted exact value; never `--require`, `--import`, `-r`, `GH_HOST`, `LD_PRELOAD`, `PATH`, or any other variable).
     3. Trailing top-level unquoted `2>&1` (only when the command segment contains no earlier output redirect `>` / `&>` / `>(`) and trailing top-level `|` or `|&` pure read-only stdout filters (`tail`, `head`, `cat`, `wc`) with strict numeric/count flags (obsolete `-N`/`+N` permitted only as the sole first count arg, never combined or repeated) and zero file operands or `-f`/`--follow`.
   - Wire `canonicalizeShellForFingerprint` into `actionFingerprint` (resolving `commandFileHashes` against the folded canonical `cwd`), `describeOneWayDoor` (annotating directory switches when `--repo` is omitted), and `userTurnAuthorized` (requiring either unchanged `cwd` or an explicit `--repo`/`-R` flag for `gh pr merge|ready`, and unchanged `cwd` for `release.mjs`/`profile.mjs`). Keep caller `input.cwd` as the `_active.json` / outbox scope key in `stageAction`, track per-item `groups` in `stageBundle`/`consumeActionGrant` so bundled `anyOf` items consume all their variants atomically on first use, and match `item.fingerprints` during outbox cleanup.
   - Align `plugin/gates/publish-quote-gate.mjs` `cd` tracking with `plugin/lib/shell-segments.mjs` so `cd -- <dir>` resolves `<dir>` instead of `"--"` and never downgrades quote checks.
2. **Shell-quote preservation in `outbox.mjs stage --` (`plugin/lib/outbox.mjs`).**
   - Add and export `formatShellArg` and `joinShellArgs`: keep a single remainder string verbatim (`outbox.mjs stage -- "gh pr merge 12"`), format leading `KEY=value` env assignments as `KEY=<quoted-value>`, leave safe bare tokens unquoted (`gh pr merge 88 --repo org/repo`), wrap safe multi-word arguments in double quotes (`--shows "Đăng 1 mục..."`, matching `publish-batch.mjs --summary`), and POSIX single-quote arguments containing `"`, `$`, `` ` ``, `\`, or newlines.
3. **Remove redundant `outbox.mjs stage` guidance (`plugin/shared/decision-points.md`, `plugin/skills/pm/SKILL.md`, `plugin/skills/review-pr/references/draft-format.md`) and align `--summary` quoting variants (`plugin/lib/publish-batch.mjs`).**
   - Clarify that `publish-batch.mjs <batch.json> --summary` already stages and prints `Approval token: [AP-<8hex>]` for `--shows` batches and reserve `outbox.mjs stage --cmd "<command>"` for non-batch one-way commands and multi-command bundles.
   - Include both double-quoted and single-quoted `--shows` summary variants (alongside relative and absolute batch paths) in `publish-batch.mjs` `--summary` `extraFingerprints` (`anyOf: true`).
4. **Default `ipv4first` DNS in REST and batch clients (`plugin/lib/api-request.mjs`, `plugin/lib/publish-batch.mjs`).**
   - Export and invoke `ensureIpv4FirstDns()` at module load in `plugin/lib/api-request.mjs` (declared `outbound-http` in `DATA_FLOWS_INVENTORY`), calling `dns.setDefaultResultOrder("ipv4first")` unless `--dns-result-order` was explicitly supplied as a standalone token in `NODE_OPTIONS` or `process.execArgv`.
   - Export `withIpv4FirstNodeOptions(existing, execArgv)` in `plugin/lib/publish-batch.mjs` and propagate explicit parent `--dns-result-order` (or default `--dns-result-order=ipv4first`) into `childEnv.NODE_OPTIONS` inside `runBatch()` without adding a `node:dns` import to `publish-batch.mjs`.

## Prior art

- openai/codex (Apache-2.0, studied 2026-12-10, via github)
  - card: openai-codex
  - https://github.com/openai/codex/pull/10941 "Reduced repeated approvals for equivalent wrapper commands and fixed execpolicy matching for heredoc-style shell invocations, with minimal behavior change and fail-closed defaults."
  - Lesson: Equivalent shell wrappers around an already-approved command should canonicalize to the same approval intent while keeping all unknown or ambiguous forms fail-closed.
  - Taken: Strict-allowlist `canonicalizeShellForFingerprint` folding only literal `cd &&`, exact `NODE_OPTIONS=--dns-result-order=ipv4first`, and trailing pure read-only stdout pipes / `2>&1`, failing closed on heredocs, unclosed quotes, redirects, and arbitrary env vars.
- aaif-goose/goose (Apache-2.0, studied 2026-12-10, via github)
  - card: aaif-goose
  - https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_store.rs#L15 "context_hash: String, // Hash of the tool's arguments/context to differentiate similar calls"
  - Lesson: Hash-bound action grants must retain cryptographic sensitivity to referenced payloads and working context while avoiding spurious misses from presentation-only noise.
  - Taken: Canonicalizing `cwd` and resolving referenced batch/draft file SHA-256 digests against the folded `cwd` so file tampering still invalidates grants even under `cd <dir> &&` wrappers.
- Node.js DNS documentation (MIT, studied 2026-12-10, via web)
  - https://nodejs.org/api/dns.html#dnssetdefaultresultorderorder "ipv4first"
  - Lesson: Setting `dns.setDefaultResultOrder("ipv4first")` in-process (when no explicit `--dns-result-order` flag is set) avoids IPv6 blackhole stalls without forcing callers to inject shell `NODE_OPTIONS` wrappers.
  - Taken: `ensureIpv4FirstDns()` in `plugin/lib/api-request.mjs` and `withIpv4FirstNodeOptions()` propagation in `plugin/lib/publish-batch.mjs`.
no social prior art: 2026-12-10 x: "shell command canonicalization permission grant fingerprint"; reddit: "shell command canonicalization permission grant fingerprint"
sweep-receipt: sha256:82f01bcd315aa73074b23ffc6c10dc5a9e117e5bc609e57af1557e9f5bdfc12c (github, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, 25 hits)

position: none (tightens shell grant canonicalization and quoting inside existing ADR 0067 action-grant boundaries without weakening SHA-256 file-digest binding or adding dependencies, skills, or CLIs)

## Consequences and kill criterion

- **Positive:** Eliminates all four measured root causes of repeated `[AP-<8hex>]` double-asking (`NODE_OPTIONS=--dns-result-order=ipv4first`, `2>&1 | tail|head|cat|wc`, `cd <dir> &&`, and quote-stripped `outbox.mjs stage --`) while preserving strict fail-closed rejection of env smuggling (`--require`, `--import`, `GH_HOST`, `LD_PRELOAD`), unsafe pipes (`tee`, `sh`, `tail -f`, file operands), redirects (`>`, `&>`), chaining (`;`, `&&`, `||`), in-quote operators, and post-approval draft/batch file tampering.
- **Negative / Risk:** Legitimate commands using a non-allowlisted benign presentation wrapper (for example `| sed -n '1,20p'` or `| grep ...`) will still produce a distinct fingerprint and hold once; expanding the allowlist requires explicit review and adversarial tests rather than loosening to a blocklist.
- **Kill criterion (registered in `plugin/lib/kit-telemetry.mjs`):** Keep strict-allowlist `canonicalizeShellForFingerprint`, `outbox.mjs stage --` quote preservation, and `ipv4first` DNS defaults permanently; narrow or expand the canonicalization allowlist only from measured `held-one-way` double-ask logs in `gate-log.jsonl` without ever allowing non-read-only pipes, redirects, or arbitrary env vars.

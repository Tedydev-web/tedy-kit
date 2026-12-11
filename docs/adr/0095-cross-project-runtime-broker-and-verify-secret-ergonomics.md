# 0095: Cross-project runtime broker (`tedy runtime`) and `verify-secret` ergonomics

Status: accepted 2026-12-11 (user decisions: build all three pillars — cross-project `tedy runtime` broker with named slot pools and 1-line `SessionStart` banner, upgrade `verify-secret.mjs` with `list`/`has`/`set --update` plus post-`request_secret` dev-credential persistence hint, and auto-disperse concurrent verify sessions across free slots while allowing stop/reap of own, `stale`, `orphan`, and `overstay` servers and hard-refusing active servers owned by another live thread). Extends [ADR 0053](0053-a-verify-recipe-reads-its-secrets-from-a-personal-pass-store-through-one-command.md) and [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md).

## Context

1. **Multi-session port collisions and orphaned dev servers across projects.** When several AI agent threads (across Claude Code, Antigravity, and T3 Code worktrees) run verify recipes or local dev servers concurrently on one machine, hardcoded default ports collide silently: one agent either binds a mismatched port behind a tunnel, connects to another thread's server running a different branch, or kills another active thread's dev server. Worse, `.localhost` reverse proxies cannot satisfy external OAuth or Mini-App callback providers that require pre-registered public HTTPS tunnel domains paired with dedicated dev bot credentials.
2. **Repeated `request_secret` friction during dev verify runs.** `verify-secret.mjs` (ADR 0053) already stores personal dev credentials in `~/.password-store-personal`, yet lacked zero-decryption inventory checks (`list` / `has`) and an explicit `--update` rotation path. Agents could not cheaply check which `verify/<entry>` slots existed before prompting the user, nor rotate stale dev tokens without deleting `.gpg` files manually.

## Decision

1. **Cross-project zero-daemon runtime broker under `tedy runtime` (`plugin/lib/runtime-broker.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/lib/cli-registry.mjs`, `plugin/lib/kit-governance-checks.mjs`, keeping `kit.manifest.json` flat at 47 top-level CLIs).**
   - **Named slot pools + dynamic ranges:** Reads optional per-user slot definitions from `<profile>/runtime-pools.json` (each pool lists ports paired with public HTTPS tunnel URLs, app/bot metadata, and `verify/*` secret key references, kept strictly outside repositories in `<profile>`). Projects without a configured pool allocate from a deterministic worktree-hashed dynamic range (`41000..41999` by default, skipping `BROWSER_BLOCKED_PORTS`).
   - **TOCTOU-free advisory ledger + live OS truth:** Stores leases in `<state>/runtime/leases.json` protected by an `O_EXCL` lockfile (`<state>/runtime/ledger.lock`) with atomic `renameSync` stale-lock tombstoning and Linux `/proc/<pid>/stat` start-ticks anti-PID-reuse (`readProcessStartTicks` in `plugin/lib/process-safety.mjs`). Before claiming a port, probes all four loopback/wildcard hosts (`127.0.0.1`, `::1`, `0.0.0.0`, `::`). `ps` reconciles persisted leases with live OS listeners (`ss -ltnp` / `lsof`, `/proc/<pid>/cwd`, `/proc/<pid>/environ` filtered strictly to non-secret thread marker keys `T3CODE_THREAD_ID`, `ANTIGRAVITY_CONVERSATION_ID`, `TEDY_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`, `CLAUDECODE`, plus Docker Compose published ports) while excluding protected host daemons unless `--all` is passed.
   - **7 explicit states and cross-thread ownership rails:** Classifies each runtime as `active`, `idle` (leased within TTL with no live server yet, which no other thread may purge or take), `stale` (past TTL and its process exited or was reused), `overstay` (past TTL, default `30m`, clamped `5..480m`), `orphan` (worktree path removed from disk), `conflict` (unexpected PID holds the port), or `unmanaged` (live OS listener without a lease). `stop` and `reap` allow terminating (a) the calling thread's own server, (b) `stale`/`orphan` zombies, and (c) `overstay` leases past TTL (using PID-identity-verified `safeStopPid` / `killProcessGroupSync`), while **hard-refusing (exit 2)** to stop another live thread's `active` server within TTL or any protected host daemon; there is no `--force` override, a `--pid` must be a running process whose thread marker or cwd matches the caller, an unmanaged listener is stoppable only inside the caller's git top-level (never a shared parent folder or home), and a failed stop keeps the lease.
   - **Zero-spawn `SessionStart` runtime banner (`plugin/lib/session-hooks.mjs`, `plugin/lib/antigravity-hook.mjs`):** `formatActiveRuntimesLine` reads `<state>/runtime/leases.json` directly (zero subprocesses, `0` tokens emitted when idle) and injects at most one `<= 280`-char line listing active/overstay local runtimes on both Claude Code and Antigravity `SessionStart`.
   - **CLI registry parity (`plugin/lib/cli-registry.mjs`):** `tedy runtime ps` and `tedy runtime pools` are pure read-only commands (`isReadOnlyTedyArgs`); `tedy runtime <subcommand>` is allowed past `profile-guard-gate` (`isProfileGuardReadTedyArgs`) while `verify-secret.mjs` adds `list` and `has` to `readVerbs`.
2. **`verify-secret.mjs` ergonomics (`plugin/lib/verify-secret.mjs`, `plugin/shared/app-run.md`, `plugin/agents/test-runner.md`).**
   - Add `verify-secret.mjs list [--prefix <p>] [--json]` and `verify-secret.mjs has <entry...> [--json]` to inspect `verify/*.gpg` names in `~/.password-store-personal` with **zero GPG decryption** (exit `0` when all present, exit `3` when missing/store absent, exit `2` on invalid entry or store safety violation).
   - Add `verify-secret.mjs set verify/<entry> --from <file> --update` using `pass insert -m -f` to rotate an existing dev entry explicitly while preserving the default refusal (`set never overwrites without --update`, exit `2`) when `--update` is omitted.
   - Document in `plugin/shared/app-run.md` and `plugin/agents/test-runner.md` to claim a free runtime slot before booting a dev server, release it on exit, check `verify-secret.mjs has` before requesting dev secrets, and offer once to persist non-prod dev tokens/PINs after `request_secret` (never production credentials or seed phrases).

## Prior art

- amiable-dev/berth (MIT, studied 2026-12-11, via github)
  - card: amiable-dev-berth
  - https://github.com/amiable-dev/berth/blob/811c04ae36f6771ff79e489f744fd6f26c3e7120/src/ledger.ts#L103-L106 "A lock is stale only when its holder is provably gone: pid dead, or pid reused"
  - Lesson: Combine `O_EXCL` locking, atomic `renameSync` stale-lock breaking, PID start-time reuse checks, `overstay` lease state, and strictly budgeted `SessionStart` reporting.
  - Taken: `O_EXCL` + `renameSync` lock recovery, `overstay` state, and zero-spawn `SessionStart` banner in `plugin/lib/runtime-broker.mjs`, `plugin/lib/session-hooks.mjs`, and `plugin/lib/antigravity-hook.mjs`. Not taken: external npm/TypeScript CLI dependency or separate hook binary.
- happycodelucky/porta (MIT, studied 2026-12-11, via github)
  - card: happycodelucky-porta
  - https://github.com/happycodelucky/porta/blob/08f3ba44d858ac88cb4a52c8d687ce11c58fb807/src/service.rs#L93-L107 "pub missing_since: Option<OffsetDateTime>,"
  - Lesson: Reconcile persisted port assignments with worktree directory existence so deleted worktrees transition cleanly to `orphan` and can be reaped.
  - Taken: `orphan` detection and reclamation in `plugin/lib/runtime-broker.mjs`. Not taken: Rust daemon or persistent per-repo config files.
- sunduq-ai/falq (MIT, studied 2026-12-11, via github)
  - card: sunduq-ai-falq
  - https://github.com/sunduq-ai/falq/blob/32c39b5e2f1ca65bb80e79fed4c4f769428788f6/src/ports.rs#L186-L195 "is held by a stale dev server from THIS worktree"
  - Lesson: Skip browser-blocked ports during dynamic allocation and restrict server termination to the caller's own session/worktree or provably stale servers.
  - Taken: `BROWSER_BLOCKED_PORTS` filtering and cross-thread ownership refusal in `plugin/lib/runtime-broker.mjs`. Not taken: killing unmanaged sibling processes unconditionally.
- vercel-labs/portless (Apache-2.0, studied 2026-12-11, via github)
  - card: vercel-labs-portless
  - https://github.com/vercel-labs/portless/blob/3c0b980c9122a5dd987aa1fc35cb775a0952b0a4/packages/portless/src/routes.ts#L54-L66 "for (const host of ["
  - Lesson: Probe all four IPv4/IPv6 bind hosts before allocating a port, and avoid `.localhost`-only routing when OAuth or Mini-App providers require public TLDs.
  - Taken: 4-host bind probe (`127.0.0.1`, `::1`, `0.0.0.0`, `::`) and named real-domain slot pools in `<profile>/runtime-pools.json`. Not taken: background `.localhost` HTTP reverse-proxy daemon.
no social prior art: 2026-12-11 x: "multi-agent local dev server port collision worktree registry lease"; reddit: "claude code port collision dev server worktree OR verify secret"
sweep-receipt: sha256:97a540ce999eb34b06128eb1ac64e35d827375de94c9ea8d16d98ed31eb2b893 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 103 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- **Positive:** Concurrent agent threads auto-disperse across configured named slots (preserving paired HTTPS tunnels and dev bot identities) or dynamic non-blocked ports, see active local runtimes on `SessionStart` at zero idle token cost, never accidentally kill another live thread's dev server, and check/rotate personal `verify/` dev secrets without unnecessary decryption or manual `.gpg` deletion — all with zero npm runtime dependencies and `kit.manifest.json` unchanged at 47 top-level CLIs.
- **Negative / Risk:**
  - **Advisory leases vs unmanaged processes:** A dev server started manually outside `tedy runtime claim` appears as `unmanaged` (visible in `ps`, avoided by the 4-host bind probe during `claim`, and never auto-stopped unless explicitly released/stopped by its owner).
  - **Linux `/proc` detail degradation on macOS:** Thread-marker inspection from `/proc/<pid>/environ` and start-ticks checks are Linux-native; on macOS `runtime-broker.mjs` falls back to `lsof` and lease metadata (`cwd`/`pid`) without failing.
- **Kill criterion (registered in `plugin/lib/kit-telemetry.mjs`):** Prune unused `tedy runtime` subcommands if `<state>/runtime/leases.json` remains absent across 60 days of active multi-session verify runs, or if port-collision incidents do not drop after adoption.

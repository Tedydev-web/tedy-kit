# 0075: OSS benchmark gate hardening, zero prefix-heredoc leaks, lexical code scrubbers, git subprocess isolation, and deterministic verified + Beta-quadrature evals

Status: accepted 2026-12-06 (user decisions: approve the 5-step `v0.50.0` hardening plan distilled from the 25-repository head-to-head OSS benchmark audit—closing 4 empirical gate bypasses and all 3 `knownGitLeaks` prefix-heredoc forms, fixing bundled non-prod 30-minute leases and `ask` double-counting, replacing regex parser shortcuts across `comment-scan`, `domain-check`, `domain-context`, and `weakened-tests` while wiring optional `ast-grep`, isolating hook/pin `git` subprocesses, linting skill `` !`cmd` `` and `npm run` drift, smoothing clean-home `tedy doctor --json`, and shipping git-committed no-LLM-judge `plugin/evals/verified/` fixtures plus pure-JS two-sided Beta quadrature). Extends [ADR 0032](0032-research-runs-from-an-agenda-and-dev-quality-from-hidden-checks.md), [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md), [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md), [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md), and [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md). Extended by [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (Bash subscript-exec guard, ECMA-262 `\r`/`\u2028`/`\u2029` comment terminators, 3-state `naive` eval calibration, hook-liveness verification, and `$0` 9-skill negative-`owner` routing evals) and [ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md) (`source-tokens` lexer, `scrubGitEnv`, and Track 1 live bugfixes) and [ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md) (blinding, canary matrix, `plant-a-defect`, temporal DAG, `EVAL_REPORT_UNPLANTED_ZERO`, and 4-stage Witness validation on committed fixtures), and [ADR 0091](0091-t3-native-ux-static-engine-closure-and-tier0-evals.md) (right-shape/wrong-value `decoy` overlays, paired FP-Trap + TP-Control upper-layer precision corpus, `warmCache`, and `verifyTraceHookActivation`). Extended by [ADR 0112](0112-verified-eval-pins-the-daily-models-runs-bypassed-inside-a-strict-sandbox-and-gains-a-task-where-asking-is-wrong.md) and [ADR 0113](0113-verified-eval-answers-a-stopped-run-once-and-grades-what-it-builds-after-the-reply.md) (pinned models, trace-checked fidelity and a task where asking is wrong).

## Context

A strict 25-repository OSS benchmark audit of `tedy-kit v0.49.0` (`6e5de78f`) against 10 top-GitHub agent frameworks and 15 specialist tools (`gwatts/claude-compound-bash`, `kenryu42/cc-safety-net`, `agent-sh/agnix`, `alifurkangokce/driftlint`, `MrBinnacle/skill-harness`, `wshobson/agents`, `kenn-io/roborev`, `singhharsh1708/kitbash`, `nizos/tdd-guard`, `anthropics/claude-plugins-official`, `openai/codex`, `obra/superpowers`, `gsd-build/get-shit-done`, `garrytan/gstack`, `Yeachan-Heo/oh-my-claudecode`, `EveryInc/compound-engineering-plugin`, `Fission-AI/OpenSpec`, `github/spec-kit`, `The-PR-Agent/pr-agent`, `promptfoo/promptfoo`, `backnotprop/plannotator`, `gastownhall/beads`, `tobi/qmd`) combined with adversarial live probes and morning `homenet/orbiter` trace forensics (`2026-12-06T05:22Z–05:54Z`) exposed four concrete gaps:

1. **Four empirical gate bypasses, three prefix-heredoc leaks, and bundled non-prod lease friction.**
   - Antigravity's `manage_task({ Action: "send_input", Input: "..." })` passed uninspected through `antigravity-hook.mjs` and was allowed on read-only `tedy-reviewer` subagents;
   - `shell-unreadable.mjs` inspected interpreter `-e`/`-c` one-liners only for `gh`/`github`, passing `node -e` / `python3 -c` subprocesses invoking `git push --force`, `aws`, or `ssh`;
   - `profile-guard-gate.mjs` missed string-concatenated `<state>/grants` exfiltration (`state + '/gra' + 'nts'`) in one-liners and 1-hop relative `./helper.mjs` imports in untrusted scripts;
   - `shell-program-arguments.mjs` skipped `<<` in `redirectLength`, leaving 3 prefix-heredoc leaks (`<<EOF git push origin main`) in `KNOWN_LEAK_FORMS`;
   - `stageBundle` in `action-grant.mjs` hardcoded `leaseEligible: false` on homogeneous non-prod `infra-run.mjs` bundles (causing 4 repeated approval stops in 31 minutes on `homenet/orbiter`), while `kit-telemetry.mjs` counted `infra-gate:ask` rows that were immediately resolved by `gate-dispatch:granted-one-way`.
2. **NIH regex parser bugs across four static-analysis modules.**
   - `comment-scan.mjs` skipped `${ ... }` template expressions without recursing into nested comments or regex literals and ignored `.py`, `.sh`, `.bash`, `.rb`, and `.sql` files;
   - `domain-context.mjs` `normalizeCodeSnippet` ran `.replace(/\/\/.*$/, "")` across strings, truncating distinct `https://...` URLs into colliding `fingerprintFinding` hashes;
   - `domain-check.mjs` counted raw `{`/`}` inside string literals (triggering false-positive `CONFIRMED: swallowed-critical-error` on `logger.warn("failed } oops"); throw err;`), missed 2-line float taint (`const parsed = parseFloat(raw); const balance = parsed;`), and left `plugin/shared/ast-rules/domain-hazards.yml` unwired;
   - `weakened-tests.mjs` missed Python `assert x == y`, Rust `assert!`/`assert_eq!`, and `expect(true).toBe(true)` downgrades while penalizing parameterized `for` loops.
3. **Unisolated `git` subprocesses in hooks/pins, missing load-time `` !`cmd` `` / `npm run` lints, and raw `ENOENT` on clean-home `tedy doctor --json`.**
4. **No git-committed deterministic `verified` eval fixtures or two-sided skill-reactance test.** One-sided Wilson bounds in `dev-eval` did not classify `TREATMENT_WORSE` symmetrically when a skill degraded a newer model, and `dev-eval` lacked committed zero-LLM-judge fixtures covering out-of-tree hidden tests, runner tampering, and stop-and-ask spec conflicts across `--host claude|agy`.

## Decision

1. **Gate bypass closures, zero `knownGitLeaks`, and homogeneous bundle leases (`plugin/lib/antigravity-hook.mjs`, `plugin/lib/shell-program-arguments.mjs`, `plugin/lib/shell-unreadable.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/lib/action-grant.mjs`, `plugin/lib/outbox.mjs`, `plugin/lib/kit-telemetry.mjs`, `plugin/lib/kit-audit.mjs`).**
   - Normalizes Antigravity `manage_task` `send_input` into `Bash` and restricts `tedy-reviewer` to `manage_task` `list|status`; blocks interpreter inline one-liners (`-e`, `-p`, `-c`, `eval`, `-r`, `-E`) spawning guarded CLIs (`git`, `aws`, `ssh`, `scp`, `sftp`, `rsync`, `kubectl`, `terraform`, `ansible`, `pass`, `gpg`); folds string-literal concatenations and 1-hop relative (`./`, `../`) local imports in `profile-guard-gate.mjs` to hard-deny `<state>/grants` access and catch split config writes; strips statement-leading heredoc redirects (`knownGitLeaks === 0` ratchet, 16 red-team vectors in `kit-audit.mjs`); preserves `leaseEligible` and `leaseScope` in `stageBundle` when all bundled items share one non-prod scope; and deduplicates `ask` rows preceding `granted-one-way` or `deny-shape` in `kit-telemetry.mjs`.
2. **Unified lexical C-style/hash/SQL comment & string scrubbers, optional `ast-grep` execution, and multi-language `weakened-tests` (`plugin/lib/comment-scan.mjs`, `plugin/lib/domain-context.mjs`, `plugin/lib/domain-check.mjs`, `plugin/lib/weakened-tests.mjs`).**
   - Recurses into `${ ... }` template expressions and adds `.py`, `.sh`, `.bash`, `.rb`, and `.sql` comment scanning with tool-directive exemptions; exports `stripCommentsKeepStrings` (fixing URL hash collisions in `domain-context.mjs`) and `maskStringsAndComments` (fixing brace-in-string false positives in `domain-check.mjs`); tracks local float taint across lines and invokes standalone `ast-grep` (never `/usr/bin/sg` or native N-API prebuilds) against `plugin/shared/ast-rules/domain-hazards.yml` when present on `PATH`; and teaches `weakened-tests.mjs` Python `assert `, Rust `assert!`/`assert_eq!`, tautological assertion downgrades, and parameterized loop exemptions.
3. **Hardened `SAFE_GIT_FLAGS` + `GIT_OPTIONAL_LOCKS=0`, skill/script drift linters, and clean-home `tedy doctor --json` (`plugin/gates/git-gate.mjs`, `plugin/lib/pushed-claude-settings.mjs`, `plugin/lib/push-report.mjs`, `plugin/lib/source-pin-git.mjs`, `plugin/lib/antigravity-hook.mjs`, `plugin/lib/kit-checks.mjs`, `plugin/lib/kit-ctl.mjs`, `plugin/lib/profile.mjs`, `plugin/lib/tedy-cli.mjs`).**
   - Wraps hook and pin `git` subprocesses with `GIT_OPTIONAL_LOCKS=0` and `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.quotePath=false -c diff.ignoreSubmodules=all -c log.showSignature=false`; adds `skillShellInjectionErrors` (whitespace-preceded `` !`cmd` `` placeholders across skill Markdown, including inside code spans/fences per `agnix#1932`, while allowing closing `` `select!` `` backticks and backslash escapes) and `packageScriptReferenceErrors` (`npm run` vs `package.json`) to `kit-checks.mjs` and `kit-ctl.mjs check`; and reports `initialized: false, state: "uninitialized"` without raw `ENOENT` when `tedy doctor --json` runs on an unbootstrapped `HOME`.
4. **Git-committed no-LLM-judge `plugin/evals/verified/` suite and pure-JS two-sided Beta quadrature (`plugin/lib/beta-stats.mjs`, `plugin/lib/verified-eval.mjs`, `plugin/evals/verified/`, `plugin/skills/dev/evals/harness/dev-eval.mjs`, `plugin/skills/dev/evals/harness/task-grade.mjs`, `plugin/skills/devops/evals/harness/score-results.mjs`).**
   - Ships pure-JS Lanczos + Lentz incomplete Beta + Simpson quadrature (`twoSidedBetaCompare` returning `TREATMENT_BETTER | NULL | TREATMENT_WORSE` at `0` npm dependencies) and committed `verified` fixtures (`ledger-basis-points-rounding` hidden tests + runner-tamper checks, `refund-window-spec-conflict` stop-and-ask verification, and `--host claude|agy` isolated launch builders) while keeping top-level CLI count flat at `47`.
   - **Kill criterion:** If `plugin/evals/verified/` and `twoSidedBetaCompare` record zero runs across two model-generation upgrades or 90 days, fold `verified-eval.mjs` into `plugin/tests/` as offline fixtures only.

## Consequences

- All 3 `KNOWN_GIT_LEAKS` drop to `0` (`213/213` bash/zsh oracle forms held, `16/16` red-team vectors blocked), all 4 audited gate bypasses and 5 NIH parser bugs are closed with RED-to-GREEN regression tests, non-prod `outbox` bundles issue working 30-minute leases, `kit.manifest.json` stays at **0 npm dependencies** and **47 CLIs**, and `plugin/evals/verified/` grades hidden tests and spec conflicts with zero LLM-judge variance.

## Prior art

- gwatts/claude-compound-bash (MIT, studied 2026-12-06, via github)
  - card: gwatts-claude-compound-bash
  - https://github.com/gwatts/claude-compound-bash/blob/b7fa27860b55c577d544d2555e641f13a25285b9/internal/parser/parser.go#L94-L102 "Extract redirects from every statement."
  - https://github.com/gwatts/claude-compound-bash/blob/b7fa27860b55c577d544d2555e641f13a25285b9/internal/parser/inplace.go#L66-L77 "inPlaceShort:      'i',"
  - Lesson: extracting redirects at statement level before `CallExpr` command-word resolution closes prefix-heredoc (`<<EOF git push`) leaks while preserving leading-stdin detection on bare interpreters.
  - Taken: `redirectLength` heredoc stripping in `plugin/lib/shell-program-arguments.mjs` and `leadingStdin` tracking in `plugin/lib/shell-unreadable.mjs` (`knownGitLeaks === 0`).
- kenryu42/cc-safety-net (MIT, studied 2026-12-06, via github)
  - card: kenryu42-cc-safety-net
  - https://github.com/kenryu42/cc-safety-net/blob/267e8d083eccd0512da3652c6b632bb20b33d2fd/src/hosts/antigravity-cli/hook.ts#L67-L79 "const sent = inputSentToTask(input.toolCall?.args, toolName);"
  - Lesson: Antigravity background tasks accept arbitrary shell input via `manage_task` (`Action: "send_input"`), which bypasses `run_command`-only matchers unless normalized to `Bash`.
  - Taken: `manage_task` `send_input` -> `Bash` normalization and `tedy-reviewer` `list|status` restriction in `plugin/lib/antigravity-hook.mjs`.
- agent-sh/agnix (MIT OR Apache-2.0, studied 2026-12-06, via github)
  - card: agnix
  - https://github.com/agent-sh/agnix/issues/1932 "The preprocessor is not Markdown-aware: it runs a placeholder wherever it starts a line or follows whitespace"
  - Lesson: whitespace-preceded `` !`command` `` placeholders in skill Markdown execute shell commands at load time in Claude Code even inside code spans and fences, while closing backticks like `` `select!` `` must not false-fire.
  - Taken: `skillShellInjectionErrors` in `plugin/lib/kit-checks.mjs` and `plugin/lib/kit-ctl.mjs`.
- alifurkangokce/driftlint (MIT, studied 2026-12-06, via github)
  - card: alifurkangokce-driftlint
  - https://github.com/alifurkangokce/driftlint/blob/4568adad21c380a5ac7d86e0b6e0a75cef715bb0/src/checks/deadCommands.ts#L66-L72 "A command the context file tells the agent to run, but that no longer exists."
  - Lesson: instructions and specs rot silently when `npm run <script>` references are not verified against `package.json`.
  - Taken: `packageScriptReferenceErrors` in `plugin/lib/kit-checks.mjs` and `plugin/lib/kit-ctl.mjs`.
- anthropics/claude-plugins-official (Apache-2.0, studied 2026-12-06, via github)
  - card: claude-plugins-official
  - https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/security-guidance/hooks/gitutil.py#L65-L79 "core.quotePath=false"
  - https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/security-guidance/hooks/gitutil.py#L98-L103 "diff.ignoreSubmodules=all"
  - Lesson: hook `git` subprocesses must disable hooks, fsmonitor, C-octal path quoting, submodule recursion, signature verification, and optional index locks.
  - Taken: `SAFE_GIT_FLAGS` and `GIT_OPTIONAL_LOCKS=0` across `plugin/gates/git-gate.mjs`, `plugin/lib/pushed-claude-settings.mjs`, `plugin/lib/push-report.mjs`, `plugin/lib/source-pin-git.mjs`, and `plugin/lib/antigravity-hook.mjs`.
- wshobson/agents (MIT, studied 2026-12-06, via github)
  - card: wshobson-agents
  - https://github.com/wshobson/agents/blob/e66c24f24d475dff3d34cc3042038b4003ced44e/tools/verified/judge.py#L3-L9 "for a stop-and-ask case: no file changed and the agent's last message asks a question"
  - Lesson: pairing out-of-tree hidden tests and runner-tamper checks with stop-and-ask contradiction cases evaluates both engineering fixes and spec-conflict escalation with zero LLM judges.
  - Taken: `plugin/lib/verified-eval.mjs` and `plugin/evals/verified/`.
- MrBinnacle/skill-harness (MIT, studied 2026-12-06, via github)
  - card: mrbinnacle-skill-harness
  - https://github.com/MrBinnacle/skill-harness/blob/f3418a719803aaf62896c0175a3ad7a8cfdca95a/src/skill_harness/aggregation/two_arm.py#L96-L105 "return float(beta_dist.pdf(x, a1, b1) * beta_dist.cdf(x - delta, a2, b2))"
  - Lesson: two-sided Beta posterior quadrature detects `TREATMENT_WORSE` skill reactance symmetrically without requiring large-sample normal approximations.
  - Taken: pure-JS `twoSidedBetaCompare` in `plugin/lib/beta-stats.mjs`, `dev-eval.mjs`, and `score-results.mjs`.
- kenn-io/roborev (MIT, studied 2026-12-06, via github)
  - card: kenn-io-roborev
  - https://github.com/kenn-io/roborev/blob/d1eb4c981ab3c8c41f785edd8329ab2ec8b7efed/cmd/roborev/agent_hook_handler.go#L33-L49 "decode normalized tool input:"
  - Lesson: multi-host review hooks must decode normalized tool inputs fail-closed and restrict background-task mutations on reviewer agents.
  - Taken: `manage_task` action gating on `tedy-reviewer` in `plugin/lib/antigravity-hook.mjs`.
- singhharsh1708/kitbash (Apache-2.0, studied 2026-12-06, via github)
  - card: singhharsh1708-kitbash
  - https://github.com/singhharsh1708/kitbash/blob/56c452f4d5dd2ad40ddc889793aca600898c168e/packages/cli/src/ksf.ts#L16 "context: { budget: number; standing: number;"
  - Lesson: separating standing description cost from lazy body budgets keeps idle context overhead flat as capabilities grow.
  - Not taken: separate `.kitbash` TOML manifests, because `kit.manifest.json` + `skill-size.test.mjs` already enforce both budgets with zero extra format.
- Reddit r/devops thread on deterministic local PreToolUse hooks (public post, studied 2026-12-06, via reddit)
  - https://www.reddit.com/r/devops/comments/1txs0bf/a_pretooluse_hook_that_deterministically_blocks/ "A PreToolUse hook that deterministically blocks an AI agent's dangerous tool calls locally"
  - Lesson: adversarial red-teaming of local `PreToolUse` hooks consistently breaks naive string matchers via interpreter `-e`/`-c` flags, heredoc prefixes, and string concatenation.
  - Taken: interpreter `-e`/`-c` subprocess blocking, prefix-heredoc stripping, and literal-concat folding across `shell-unreadable.mjs` and `profile-guard-gate.mjs`.
sweep-receipt: sha256:034f15e3b43a0a5ee4c3dcf9006a2fabe62a354a755d8cc9149b24dc83788939 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 66 hits)

position: enforcement-gates conforms

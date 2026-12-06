# 0076: Twenty-nine-project deep distillation, subscript/secret/Unicode/T3 gate closures, zero-dep `tedy session search`, `--prev` plan diff canvas, and 3-state `naive` eval calibration

Status: accepted 2026-12-06 (user decisions: approve `A1` comprehensive 5-wave deep distillation across 29 practical projects / 31 concrete codebases stacked on `ADR 0075`—closing 8 live security/gate/parser blind spots across Bash array-subscript command execution, JSON-escaped secret redaction, ECMA-262 `\r`/`\u2028`/`\u2029` comment terminators, bare-hex/URL-password/Unicode-Bidi/Tag/repo-trap scans, T3 orchestration MCP gating, and `<state>/locks` self-removal hints; adding zero-dep `tsconfig`/`exports`/`base`-symbol resolution, CSR Tarjan SCC cycle checks, suppression-pragma detection, and mechanical review precision filters; shipping incremental `node:sqlite` FTS5 `tedy session search`, `tedy kb get`, and compaction decision carryover; and adding `studio.mjs canvas --prev`, `$0` loopback `--wire-probe`, 3-state `naive` trap-taken eval calibration, and `$0` 9-skill `owner` routing evals). Extends [ADR 0070](0070-four-layer-adr-lineage-surface-overlap-and-string-contract-impact-graph.md), [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md), [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md), [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md), and [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md).

## Context

Forensically auditing why earlier wide-scale benchmark/evaluation suites failed and dissecting 29 practical external projects (31 concrete codebases across context compression, code graphs/LSPs, multi-agent runtimes, spec/plan canvases, persistent memory, research/QA skills, and multi-host harnesses) at `file:line` and closed issues surfaced four concrete engineering gaps in `tedy-kit`:

1. **Eight residual gate, redaction, Unicode, and host-sync blind spots.**
   - Bash builtins that evaluate array subscripts in arithmetic context (`test -v 'a[$(cmd)]'`, `unset 'a[$(cmd)]'`, `printf -v`, `read`, `let`, `declare`/`export`/`local`/`readonly`, `[[ ... -eq ... ]]`) execute `$(cmd)` even inside single quotes, bypassing literal quote scanners;
   - `SECRET_SHAPE` in `api-request.mjs` anchored on `\b`, missing secrets immediately preceded by JSON-escaped `\n`, `\t`, or `\r` (`\nsk-...`, `\tghp_...`) because `n`/`t`/`r` are word characters (`\w` + `s`/`g` has no `\b`), as well as `--token`/`Cookie:` forms, bare 64-char hex keys, and `scheme://user:pass@host` URLs;
   - `comment-scan.mjs` split line comments on `\n` only, missing ECMA-262 `\r`, `\u2028`, and `\u2029` line terminators that end a `//` comment early and execute trailing code on the same `\n` line;
   - Outbound drafts, tracker comments, PR bodies, and `pr-execution-surface.mjs` lacked Trojan Source Bidi (`U+202A..U+202E`, `U+2066..U+2069`, `U+061C`), Unicode Tag (`U+E0000..U+E007F`), Variation Selector Supplement, chatbot-leftover, and `.gitattributes`/`.gitmodules`/`.devcontainer.json`/`.vscode/tasks.json` `folderOpen` trap checks;
   - `host-write-gate.mjs` did not intercept T3 Code orchestration MCP tools (`delegate_task`, `create_threads`, `t3_thread_launch`, `t3_thread_handoff`, `t3_mcp_server_update`); `record-lock.mjs` printed `remove ${path}` in lock-conflict errors while `<state>/locks` was unguarded (`beads` `wy-yuclk` steamroller); `hook-io.mjs` choked on UTF-8 BOM `\uFEFF`; `host-sync.mjs` missed `plugins.tedy.enabled === false`; `push-report.mjs` missed `skip-worktree`/`assume-unchanged` (`git status -v` `S`/`h`/`H`); and `prior-art-sweep.mjs` accepted HTML-200 arXiv challenge pages and retracted OpenAlex works.
2. **Static-analysis and review-precision blind spots without external daemons.** Committed evaluation CSVs in `code-review-graph` proved whole-graph PR context (`get_review_context`) used up to `654x` more tokens than `git diff`, while `serena` (`GPL-3.0`) duplicated declarations on `replace_symbol_body` (`#576`) and coerced tool use by denying `Read`/`Grep`. However, `domain-context.mjs` missed `tsconfig.json` `paths` + `extends`, workspace `package.json` `exports` (`dist/` -> `src/`), `base`-side deleted exports, and batched `git cat-file --batch` reads; `kit-graph.mjs` lacked iterative CSR Tarjan cycle detection; `weakened-tests.mjs` missed newly added `@ts-ignore`/`eslint-disable`/`biome-ignore`/`# noqa` pragmas; and reviewer findings lacked a deterministic quote/line/dedup/nit precision filter.
3. **Unindexed past transcripts and post-compaction decision amnesia.** Searching prior conversations ("lần trước", "hôm qua") required slow linear JSONL scans across `~/.claude/projects` and Antigravity `brain/`, `kb-search.mjs` lacked bounded full-document retrieval (`kb get`) and camelCase subword expansion, `kit-digest.mjs` silently treated unpriced new model IDs as `$0`, and compaction recovery restored only the active role name without settled `AskUserQuestion` Q->A pairs, PR `#`, or `plans/drafts/*` paths (Rule 17).
4. **Static single-file plan canvases, paid runtime schema checks, and 2-state eval ceiling saturation.** `studio.mjs canvas` lacked `--prev <old.md>` plan diffing, frontmatter-adjusted 1-based line citations, dynamic backtick fences, and secret checks; `compat-check.mjs` lacked a `$0` loopback wire-schema probe; and `verified-eval.mjs` had a `loadTaskSpec` destructuring bug, lacked a 3rd `naive` (trap-taken) calibration arm, did not verify hook liveness in `gate-log.jsonl`, and lacked `$0` 9-skill negative-`owner` routing checks.

## Decision

1. **Gate, redaction, Unicode, lock, and radar hardening (`plugin/lib/shell-unreadable.mjs`, `plugin/gates/reviewer-gate.mjs`, `plugin/lib/api-request.mjs`, `plugin/lib/comment-scan.mjs`, `plugin/lib/public-scan.mjs`, `plugin/lib/unicode-safety.mjs`, `plugin/lib/draft-lint.mjs`, `plugin/lib/task-lint.mjs`, `plugin/trackers/openproject/cli.mjs`, `plugin/trackers/github/cli.mjs`, `plugin/lib/github-write.mjs`, `plugin/lib/pr-execution-surface.mjs`, `plugin/gates/host-write-gate.mjs`, `plugin/lib/gate-dispatch.mjs`, `plugin/hooks/hooks.json`, `plugin/lib/hook-io.mjs`, `plugin/lib/antigravity-hook.mjs`, `plugin/lib/profile-guard-code.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/lib/record-lock.mjs`, `plugin/lib/host-sync.mjs`, `plugin/lib/push-report.mjs`, `plugin/lib/ui-layout-check.mjs`, `plugin/gates/context-firewall-gate.mjs`, `plugin/lib/prior-art-sweep.mjs`, `plugin/lib/test-exit-status.mjs`, `plugin/lib/kit-audit.mjs`).**
   - Blocks Bash single-quoted array-subscript command execution (`hasSubscriptCommandExec`), redacts JSON-escaped `\n`/`\t`/`\r` secrets + `--token`/`Cookie:` + bare 64-hex + `URL_PASSWORD`, handles ECMA-262 `\r`/`\u2028`/`\u2029` comment terminators, scans drafts/tasks/comments/PRs for unsafe Bidi/Tag/zero-width Unicode and chatbot leftovers, flags `.gitattributes`/`.gitmodules`/`.devcontainer.json`/`.vscode` repo traps in `pr-execution-surface.mjs`, gates T3 orchestration tools (`deny` on subagents, `ask` on cross-provider/elevated/one-way main-session calls), honors `T3CODE_HOME`, hard-denies `<state>/locks` while removing `remove ${path}` from `record-lock.mjs` (extracting `plugin/lib/profile-guard-code.mjs` so `profile-guard-gate.mjs` stays at 585 lines), strips UTF-8 BOM in `hook-io.mjs`, detects disabled Antigravity plugins and `skip-worktree`/`assume-unchanged` entries, catches `Page.navigate` `errorText`/`chrome-error://` in `ui-layout-check.mjs`, allows `head -200` / `cat > file` in `context-firewall-gate.mjs`, rejects HTML-200 arXiv challenges and retracted OpenAlex works, and expands `kit-audit.mjs` to 19 red-team vectors.
2. **Zero-daemon `tsconfig`/workspace blast radius, CSR Tarjan SCC, suppression-pragma guard, and review precision (`plugin/lib/domain-context.mjs`, `plugin/lib/kit-graph.mjs`, `plugin/lib/kit-checks.mjs`, `plugin/lib/kit-ctl.mjs`, `plugin/lib/weakened-tests.mjs`, `plugin/lib/review-precision.mjs`, `plugin/agents/reviewer.md`, `plugin/shared/app-run.md`, `plugin/shared/reconcile-flow.md`).**
   - Resolves `tsconfig.json`/`jsconfig.json` `paths` + `extends` and workspace `package.json` `exports` (`dist/` -> `src/`), batches `git --no-replace-objects cat-file --batch` blob reads, and tracks `base`-blob deleted exports in `domain-context.mjs`; adds iterative `Uint32Array` CSR Tarjan SCC cycle checks and full living-spec coverage (`agents`, `hooks`, `trackers`, `deployers`, and duplicate headings) to `kit-graph.mjs`/`kit-checks.mjs`/`kit-ctl.mjs`; flags new type/lint suppression pragmas in `weakened-tests.mjs`; ships `review-precision.mjs` (`domain-check.mjs verify-findings`: quote/line bounds, nit demotion, cross-lens dedup with `Retracted:` audit lines) + diff-before-PR-body anti-anchoring in `reviewer.md`; and tightens port-ownership and `Entity.field` constraint parity in `app-run.md` and `reconcile-flow.md`.
3. **Incremental `node:sqlite` FTS5 `tedy session search`, `tedy kb get`, unpriced model tracking, and compaction carryover (`plugin/lib/session-search.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/lib/cli-registry.mjs`, `plugin/lib/kb-search.mjs`, `plugin/lib/kit-digest.mjs`, `plugin/lib/session-hooks.mjs`).**
   - Indexes Claude + Antigravity/T3 transcripts incrementally by `(mtime_ms, size_bytes)` in `<state>/session-search.sqlite` (`tedy session search|stats`, excluding subagents by default, demoting cron runs, splitting camelCase subwords, redacting snippets); adds `tedy kb get <id...>` (`<= 64 KiB`) and camelCase/EN-VI stopword query handling; counts `unpricedCalls` in `spendByModel`; and injects `buildCompactionCarryover` (`<= 1,500` chars of settled `AskUserQuestion` Q->A pairs, PR `#`, `plans/drafts/*`, and `tedy session search` pointer) on Claude `compact` and Antigravity `PreInvocation`.
4. **Sentinel-protected `studio.mjs canvas --prev`, `$0` `--wire-probe`, and 3-state `verified` + 9-skill routing evals (`plugin/lib/studio-render.mjs`, `plugin/lib/studio.mjs`, `plugin/lib/compat-check.mjs`, `plugin/lib/verified-eval.mjs`, `plugin/evals/verified/tasks.json`).**
   - Adds `--prev <old.md>` plan diffing with atomic fenced-code/inline-code/link sentinels, frontmatter-adjusted 1-based `L<start>-L<end>` block labels, dynamic backtick fences, and `secretShaped` refusal before HTML emission; adds `compat-check.mjs --wire-probe` against a `$0` `127.0.0.1:0` `node:http` stub server; fixes `loadTaskSpec` in `verified-eval.mjs`, adds a 3rd `webhook-replay-idempotency` fixture and mandatory `naive` (trap-taken) 3-state calibration across all committed tasks (`base` fail, `naive` fail, `reference` pass), extracts `gate-log.jsonl` hook liveness and `permission_denials`, and adds `$0` `evaluateSkillRoutingLexical` with negative-prompt `owner` outranking across all 9 skills.
   - **Kill criterion:** If `tedy session search` and `studio.mjs canvas --prev` record zero invocations across 90 days of transcripts, fold `session-search.mjs` into `kb-search.mjs` and drop `--prev` diffing.

## Consequences

- Keeps `package.json` at **0 npm runtime dependencies**, `kit.manifest.json` flat at **47 top-level CLIs**, `profile-guard-gate.mjs` at `585 < 700` lines, `kit-ctl.mjs` at `766 < 780` lines, and all 9 `SKILL.md` files `<= 9,000` chars while strictly respecting clean-room license boundaries (`0` lines copied from `GPL-3.0`, `BUSL-1.1`, `Elastic-2.0`, `CC-BY-NC-4.0`, or proprietary sources).

## Prior art

- backnotprop/plannotator (MIT OR Apache-2.0, studied 2026-12-06, via github)
  - card: backnotprop-plannotator
  - https://github.com/backnotprop/plannotator/blob/8e46e1c7c12f4ba01a76e7e2d45f9f980e23970d/package.json#L7 "MIT OR Apache-2.0"
  - Lesson: collapsing fenced code blocks, inline code spans, and links into sentinels before diffing and computing frontmatter-adjusted 1-based line citations prevents broken Markdown diffs and ambiguous synthetic block IDs.
  - Taken: `computePlanDiffBlocks`, `L<start>-L<end>` citations, and dynamic backtick fences in `plugin/lib/studio-render.mjs` and `plugin/lib/studio.mjs`.
- tt-a1i/archify (Apache-2.0, studied 2026-12-06, via github)
  - card: tt-a1i-archify
  - https://github.com/tt-a1i/archify/blob/98162e502eb4926752fe4f761206ade6ef80bbd5/archify/modules/code-analysis/evaluate/rules/coupling/scc.mjs#L3 "export function cyclicComponents(nodes, edges, includeSelf = false) {"
  - Lesson: iterative `Uint32Array` CSR Tarjan SCC traversal, single-process `git cat-file --batch`, and pre-HTML secret checks keep static analysis fast, stack-safe, and leak-free.
  - Taken: `findStronglyConnectedComponents` in `plugin/lib/kit-graph.mjs`, batched `git cat-file --batch` in `plugin/lib/domain-context.mjs`, and `secretShaped` HTML guard in `plugin/lib/studio.mjs`.
- tirth8205/code-review-graph (MIT, studied 2026-12-06, via github)
  - card: tirth8205-code-review-graph
  - https://github.com/tirth8205/code-review-graph/blob/bbdda4b9e4b4818a9f04d7ef96ac0e50da13f208/evaluate/results/fastapi_token_efficiency_2026-05-25.csv#L2 "Fix typo for client_secret in OAuth2 form docstrings,1,6045,299,195653,0.0,0.0"
  - Lesson: whole-graph MCP dumps inflate PR review tokens up to `654x`, whereas lightweight `tsconfig` `paths`/`extends` + workspace `exports` resolution, `base`-blob deleted-symbol diffing, and camelCase FTS5 subwords close static-analysis gaps at zero daemon cost.
  - Taken: `tsconfig`/workspace/`base`-export resolution in `plugin/lib/domain-context.mjs` and camelCase subword expansion in `plugin/lib/kb-search.mjs` and `plugin/lib/session-search.mjs`.
- thedotmack/claude-mem (Apache-2.0, studied 2026-12-06, via github)
  - card: thedotmack-claude-mem
  - https://github.com/thedotmack/claude-mem/blob/b1887292f0eb8026d74f7c23f32c1ca879291e70/src/utils/redaction.ts#L106 "const ESCAPED_WHITESPACE_OR_WORD_BOUNDARY ="
  - Lesson: JSON-serialized tool payloads precede line-leading secrets with literal `\n`, `\t`, or `\r`, breaking `\b`-anchored secret regexes unless escaped whitespace lookbehinds are accepted.
  - Taken: `SECRET_LEAD` and CLI/Cookie redaction patterns in `plugin/lib/api-request.mjs`.
- affaan-m/ECC (MIT, studied 2026-12-06, via github)
  - card: affaan-m-ecc
  - https://github.com/affaan-m/everything-claude-code/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/CHANGELOG.md#L35 "- GateGuard no longer passes an edit as comment-only when its text contains U+2028, U+2029, or U+0085"
  - https://github.com/affaan-m/ECC/blob/b38be6a7f6350964d59328b52f0624e1d1d552d1/docs/gateguard/question-effectiveness.md#L34 "(a correct solution, which must score 1) and `naive` (the trap taken, which must"
  - Lesson: ECMA-262 `\r`, `\u2028`, and `\u2029` terminate JS line comments early, and eval suites saturate unless every scenario carries a `naive` trap-taken solution that fails alongside `reference`.
  - Taken: `\r`/`\u2028`/`\u2029` handling in `plugin/lib/comment-scan.mjs` and 3-state `naive` calibration in `plugin/lib/verified-eval.mjs` and `plugin/evals/verified/`.
- gastownhall/beads (MIT, studied 2026-12-06, via github)
  - card: gastownhall-beads
  - https://github.com/gastownhall/beads/blob/c9d5848a9f844883f269ec59442bb95a0fdc5311/internal/storage/issueops/claim.go#L217-L220 "// Do not name a release command here — not `bd unclaim`, not"
  - Lesson: lock-conflict errors that name a force-remove command get pattern-matched by agents into deleting live concurrent locks.
  - Taken: removing `remove ${path}` in `plugin/lib/record-lock.mjs` and hard-denying `<state>/locks` in `plugin/gates/profile-guard-gate.mjs`.
- chhoumann/t3-pstack (MIT, studied 2026-12-06, via github)
  - card: chhoumann-t3-pstack
  - https://github.com/chhoumann/t3-pstack/blob/9a3a7965f06fb7339b6d6dfad66ef7aa6c033d0a/tools/install/homes.mjs#L31-L33 "export function t3SettingsPath(env, home) {"
  - Lesson: T3 Code state honors `T3CODE_HOME` and exposes cross-provider/thread MCP orchestration tools that bypass `Bash`-only hooks unless gated directly.
  - Taken: T3 orchestration gating in `plugin/gates/host-write-gate.mjs` and `T3CODE_HOME` resolution in `plugin/gates/profile-guard-gate.mjs`.
- michael-denyer/pstack-claude (MIT, studied 2026-12-06, via github)
  - card: pstack-claude
  - https://github.com/michael-denyer/pstack-claude/blob/12c312016126ccb7243fb2e8103580ffbb1e0dde/tools/runtime-schema-probe.mjs#L10-L12 "// The stub answers each request with "DONE", so no model call is made and no"
  - Lesson: a loopback `node:http` stub server captures CLI tool wire schemas deterministically at `$0` with no model account.
  - Taken: `probeRuntimeWireSchemas` (`--wire-probe`) in `plugin/lib/compat-check.mjs`.
- addyosmani/agent-skills (MIT, studied 2026-12-06, via github)
  - card: addyosmani-agent-skills
  - https://github.com/addyosmani/agent-skills/blob/57d90c8b288b6d87787e6451f24af6e095ef4488/scripts/run-evals.js#L397-L400 "const ownerIdx = ranking.findIndex((r) => r.name === t.owner);"
  - Lesson: negative routing prompts must assert that a declared sibling `owner` outranks the skill under test.
  - Taken: `evaluateSkillRoutingLexical` in `plugin/lib/verified-eval.mjs`.
- NousResearch/hermes-agent (MIT, studied 2026-12-06, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/9efc37608a512aa743c38d2f95b1a5467576b052/evals/compaction/README.md#L3 "Measures what context compaction actually costs in *recall*, not just tokens."
  - Lesson: compaction drops settled user decisions unless structured carryover and incremental session FTS5 recall are wired together.
  - Taken: `plugin/lib/session-search.mjs` and `buildCompactionCarryover` in `plugin/lib/session-hooks.mjs`.
- morluto/rea (MIT, studied 2026-12-06, via github)
  - card: morluto-rea
  - https://github.com/morluto/rea/blob/fc5fd502b87675874d65f7742fc7483131c9589b/scripts/verify/counted-baseline.mjs#L8-L9 "export const compareCountedBaseline = (counts, baseline, shrink) => {"
  - Lesson: automated living-spec and baseline ratchets prevent undocumented modules and duplicate headings from accumulating.
  - Taken: `livingSpecCoverageErrors` in `plugin/lib/kit-checks.mjs` and `plugin/lib/kit-ctl.mjs`.
- backnotprop/pstack (MIT, studied 2026-12-06, via github)
  - card: backnotprop-pstack
  - https://github.com/backnotprop/pstack/blob/0ee0b4e6e8f38209605c4c01c94259304b45fd5d/skills/correct/SKILL.md#L19-L22 "1. **Eliminate it with architecture.**"
  - Lesson: architectural and static checks fail if agents can silence type/lint errors via inline suppression pragmas.
  - Taken: `newSuppressionPragmas` in `plugin/lib/weakened-tests.mjs`.
- titanwings/distilly (MIT, studied 2026-12-06, via github)
  - card: titanwings-distilly
  - https://github.com/titanwings/distilly/blob/0afc45c29c360ba7bc8260f1bb0bf34e9155f4fa/tools/research/quality_check.py#L13-L20 "GENERIC_URL_PATHS = {"
  - Lesson: automated source discovery must reject HTML challenge pages and retracted works mechanically at ingest time.
  - Taken: arXiv Atom XML validation and OpenAlex `!w.is_retracted` filtering in `plugin/lib/prior-art-sweep.mjs`.
- DietrichGebert/ponytail (MIT, studied 2026-12-06, via github)
  - card: dietrichgebert-ponytail
  - https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/benchmarks/results/2026-06-17-cost-verification.md#L12-L14 "gpt-5.4-mini is **26% more expensive** and the newest top model **gpt-5.5 is"
  - Lesson: model upgrades can invert standing-prompt cost savings, so unpriced model IDs must be flagged explicitly instead of silently recording `$0`.
  - Taken: `unpricedCalls` tracking in `plugin/lib/kit-digest.mjs`.
- blader/humanizer (MIT, studied 2026-12-06, via github)
  - card: blader-humanizer
  - https://github.com/blader/humanizer/blob/a32f24407364c74c812b43c15926d638bee1e072/SKILL.md#L25 "- **Leftovers.** Chat wrappers and drafting moves never meant for the reader."
  - Lesson: chatbot wrapper leftovers are structural defects in human-facing comments and drafts.
  - Taken: chatbot filler and unsafe Unicode checks in `plugin/lib/draft-lint.mjs` and `plugin/lib/unicode-safety.mjs`.
- ruvnet/ruflo (MIT, studied 2026-12-06, via github)
  - card: ruvnet-ruflo
  - https://github.com/ruvnet/ruflo/blob/c2949a38abfbcd697aceec44a28e2aab90bdbe99/docs/reviews/intelligence-system-audit-2026-05-29.md#L53 "flashSpeedup = 2.49 + Math.random()*4.98"
  - Lesson: multi-agent swarm frameworks with synthetic telemetry and hardcoded recall constants fail empirical scrutiny compared with deterministic hidden-test calibration and raw `gate-log.jsonl` verification.
  - Not taken: 60-agent swarm coordination, vector-DB daemons, and Q-learning routers (`ADR 0023`, `ADR 0032`).
- Egonex-AI/Understand-Anything (MIT, studied 2026-12-06, via github)
  - card: egonex-ai-understand-anything
  - https://github.com/Egonex-AI/Understand-Anything/blob/b232f356446295e4eaa05b9b285e08ce5cd5e8a0/README.md#L1 "<h1 align="center">Understand Anything</h1>"
  - Lesson: multi-phase LLM codebase graph builders and Vite/React Flow servers add token drift and daemon dependencies where static AST + `file://` HTML suffices.
  - Not taken: LLM-synthesized repository graphs and React Flow background servers.
- paperclipai/paperclip (MIT, studied 2026-12-06, via github)
  - card: paperclipai-paperclip
  - https://github.com/paperclipai/paperclip/blob/73bae625b5c65116f24880cd2dc34026d1f9e7a7/server/src/services/legacy-execution-recovery.ts#L62 "export function legacyExecutionNeedsReconciliation("
  - Lesson: cross-thread and cross-provider delegation boundaries must be gated explicitly so interrupted or child runs never replay unsettled external writes.
  - Taken: T3 delegation/thread/MCP gating in `plugin/gates/host-write-gate.mjs` while keeping role skills inline.
no social prior art: 2026-12-06 x: "coding agent benchmark harness sqlite fts5 plan diff"; reddit: "coding agent benchmark harness sqlite fts5 plan diff"
sweep-receipt: sha256:e2ab87db3df3fecca1cae71fdc304b1045fd791c259c8e45b00c8dc54ac738c1 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 127 hits)

position: enforcement-gates conforms

# 0076: Twenty-nine-project deep distillation, subscript/secret/Unicode/T3 gate closures, zero-dep `tedy session search`, `--prev` plan diff canvas, and 3-state `naive` eval calibration

Status: accepted 2026-12-06 (user decisions: approve comprehensive `P0 + P1` `L0–L4` calibrated distillation (`M01..M28`) across 30 external repositories / 31 concrete codebases stacked on `ADR 0075`—closing symlink/hard-link/TOCTOU/unknown-flag/T3-send/binary-firewall/no-tests-ran security and gate blind spots; isolating verified-eval `plugin-bundle` without `--add-dir` and scanning `trace.jsonl` for sandbox escapes; upgrading `review-precision.mjs` to parse `reviewer.md` Markdown, verify deleted `base` quotes, preserve external PRD/Figma findings, and deduplicate by mechanism tokens; upgrading `domain-context.mjs` with nearest-`tsconfig` per importer, conditional/blocked `exports`, `uncertainties`, and `GIT_NO_LAZY_FETCH=1`; eliminating all static ESM import cycles (`MAX_KNOWN_SCC_CYCLES = 0`) and locking `47/47` CLI capabilities, Markdown subcommand verbs, CSO skill descriptions, `hooks.json` duplicate-key/schema integrity, `Rules 1..27` enforcement ledger, and 27-case bilingual Vietnamese/English routing in `kit-ctl.mjs check`; upgrading `session-search.mjs` to full-file streaming, per-turn FTS5 chunking, redact-before-index, random-nonce snippets, and `tedy session around`; upgrading `studio-render.mjs` with path-keyed `localStorage`, 3-tier note re-anchoring, LCS + inline `<del>/<ins>` word diff, and `Fold Unchanged`; separating `cacheWrite`/`subagentCalls`/`sawtoothCalls` in `kit-digest.mjs`; adding canonical `ev_<24hex>` evidence IDs (`canonical-json.mjs`) and 3-state `true | false | unresolvable` `prior-art-verify.mjs`; while rejecting 10 high-bloat/daemon patterns `M33..M42` at `L0`). Extends [ADR 0070](0070-four-layer-adr-lineage-surface-overlap-and-string-contract-impact-graph.md), [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md), [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md), [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md), and [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md). Extended by [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md) (dual-host caching forensics, `CHECKPOINT` recovery, lazy ESM hooks, `MEMORY.md` hygiene, and `agy` eval/compat fixes) and [ADR 0078](0078-track1-twenty-bugfixes-source-tokens-lexer-redaction-and-gate-hardening.md) (20 Track 1 live bugfixes, `source-tokens`, redaction, and gate hardening) and [ADR 0079](0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md) (Track 2 multi-domain scanning, static architecture governance, forensics, tiered search, and Studio PR Risk Map) and [ADR 0080](0080-track3-on-demand-craft-references-and-role-depth-across-nine-roles.md) (Track 3 on-demand craft references and role depth across all nine skills).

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

1. **Gate, redaction, Unicode, lock, CLI contract, and radar hardening (`plugin/lib/shell-unreadable.mjs`, `plugin/lib/cli-flags.mjs`, `plugin/lib/cli-registry.mjs`, `plugin/gates/reviewer-gate.mjs`, `plugin/lib/api-request.mjs`, `plugin/lib/comment-scan.mjs`, `plugin/lib/public-scan.mjs`, `plugin/lib/unicode-safety.mjs`, `plugin/lib/draft-lint.mjs`, `plugin/lib/task-lint.mjs`, `plugin/lib/prd-section.mjs`, `plugin/trackers/openproject/cli.mjs`, `plugin/trackers/github/cli.mjs`, `plugin/lib/github-write.mjs`, `plugin/lib/pr-execution-surface.mjs`, `plugin/gates/host-write-gate.mjs`, `plugin/gates/infra-secrets-gate.mjs`, `plugin/lib/gate-dispatch.mjs`, `plugin/lib/action-grant.mjs`, `plugin/hooks/hooks.json`, `plugin/lib/hook-io.mjs`, `plugin/lib/antigravity-hook.mjs`, `plugin/lib/profile-guard-code.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/lib/record-lock.mjs`, `plugin/lib/host-sync.mjs`, `plugin/lib/push-report.mjs`, `plugin/lib/ui-layout-check.mjs`, `plugin/gates/context-firewall-gate.mjs`, `plugin/lib/prior-art-index.mjs`, `plugin/lib/prior-art-sweep.mjs`, `plugin/lib/prior-art-verify.mjs`, `plugin/lib/test-exit-status.mjs`, `plugin/lib/kit-audit.mjs`).**
   - Blocks Bash single-quoted array-subscript command execution (`hasSubscriptCommandExec`); enforces schema-validated CLI flags (`unknownFlags` fail-closed exit `2` in `cli-flags.mjs`, `git-gate.mjs`, `github-write.mjs`, `evidence.mjs`, `review-calibration.mjs`, `weakened-tests.mjs`, `lens-yield.mjs`); populates `47/47` `CLI_CAPABILITIES` with `effects` metadata while removing mutating `outbox.mjs stage|clear` and phantom `draft-lint.mjs check` from `readVerbs`; walks deepest existing ancestors via `realDeep` and checks `(dev, ino)` hard-link aliases (`sharesInode`) on `<state>/grants/`, `<state>/locks/`, and `<state>/infra-secrets/`; fixes `record-lock.mjs` stale-lock reclamation TOCTOU via `O_NOFOLLOW` + atomic `renameSync` + `hostname + kill(pid, 0)` non-Linux fallback; gates `schedule_task`, `t3_thread_send`, and `t3_thread_send_attachments` across `host-write-gate.mjs` and `hooks.json`; detects disabled kit plugins in `tedy sync --check` and `bypassPermissions`/`Bash(*)`/`enableAllProjectMcpServers` in `tedy doctor --security`; hardens `redact()` (`1 MB` cap, bare-token URLs, JSON-escaped `\"api_key\"`, `AIza`/`hf_`/`xapp-`/`AGE-SECRET-KEY-1`/PEM while sparing `process.env.X`); blocks non-visual binary reads (`.sqlite`, `.wasm`, `.zip`) in `context-firewall-gate.mjs` and `--passWithNoTests`/`--allowNoTests` in `test-exit-status.mjs`; exempts standard `filter=lfs` and `node_modules/typescript/lib` while stripping terminal escape sequences (`stripTerminalControls` including multi-line OSC `\x1b\\` and C1) across remote PR/issue/tracker outputs; surfaces duplicate `UC_...`/`BRn` warnings in `prd-section.mjs` and `desc-impl-leak`/`ac-vague` warnings in `task-lint.mjs`; rejects generic platform root/hub URLs (`isGenericNonSpecificUrl`) and upgrades `prior-art-verify.mjs` to 3-state `true | false | unresolvable` verification.
2. **Zero-daemon nearest-`tsconfig`/conditional-`exports` blast radius, zero-cycle ESM graph, static governance gates, and Markdown-ready review precision (`plugin/lib/domain-context.mjs`, `plugin/lib/domain-check.mjs`, `plugin/lib/kit-graph.mjs`, `plugin/lib/kit-checks.mjs`, `plugin/lib/kit-governance-checks.mjs`, `plugin/lib/kit-ctl.mjs`, `plugin/lib/weakened-tests.mjs`, `plugin/lib/review-precision.mjs`, `plugin/agents/reviewer.md`, `plugin/shared/decision-points.md`, `plugin/shared/reconcile-flow.md`).**
   - Walks upward per importer to nearest `tsconfig`/`jsconfig` (keeping `baseUrlDir` distinct from `paths`), resolves conditional/subpath workspace `exports` (honoring `null` blocks), emits `uncertainties` for dynamic dispatch/EventEmitter/DI, and sets `GIT_NO_LAZY_FETCH=1` + `cat-file --batch` frame checks in `domain-context.mjs`; separates eager `imports` from deferred `dynamic-imports`, breaks both 2-file static cycles so `MAX_KNOWN_SCC_CYCLES = 0` (`compareCountedBaseline`), and enforces `47/47` CLI capabilities, Markdown `<script>.mjs <verb>` existence (`cliVerbReferenceErrors`), CSO frontmatter hygiene (`csoDescriptionErrors` across all 9 `SKILL.md`), `hooks.json` duplicate-key/schema integrity, `Rules 1..27` enforcement ledger, zero empty `catch {}` on security gates, fence-length-aware `livingSpecCoverageErrors` covering `manifest.clis`, and 27-case bilingual routing inside `kit-ctl.mjs check`; upgrades `review-precision.mjs` (`parseReviewerMarkdown`, `stripQuotedSpans`, `baseRef` deleted-line verification, external PRD/Figma `needsEvidence` bucket, and mechanism-token Jaccard dedup); and adds dependency-frontier question rules, `missing | partial | contradicts | unrequested` `match.diff` sub-labels, and `deleted-guard`/`Two-Account Gate`/`Layer-Ordering Trap` reviewer checks.
3. **Full-stream per-turn `node:sqlite` FTS5 `tedy session search|around`, mechanical compaction anchors, and cache-write/subagent cost attribution (`plugin/lib/session-search.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/lib/kb-search.mjs`, `plugin/lib/kit-digest.mjs`, `plugin/lib/session-hooks.mjs`, `plugin/lib/antigravity-hook.mjs`).**
   - Streams full JSONL transcripts in 64 KB chunks (dropping the 512 KB tail truncation), indexes per-turn user/assistant/tool-path rows (`SCHEMA_VERSION = "2"`) with redact-before-index, random-nonce `snippet()`, search-echo filtering, compaction `lineageId` deduplication, and `tedy session around <id> [--turn <n>]`; fixes `foldVietnameseD` camelCase subword splitting (`"buildDiffContextPack"` -> `"build Diff Context Pack"`); separates `cacheWrite`, `subagentCalls`, and `>200K` `sawtoothCalls` (with a 512 KB line guard) in `kit-digest.mjs`; and adds Antigravity `ask_question` Q->A extraction, a zero-LLM mechanical anchor index (SHAs, file paths, error codes), and exact `BLOCK_CAP = 3000` accounting in `session-hooks.mjs`.
4. **Path-keyed re-anchoring `studio.mjs canvas --prev`, canonical `ev_<24hex>` evidence IDs, HTTP `200` `--wire-probe`, and clean-room `verified` + bilingual routing evals (`plugin/lib/studio-render.mjs`, `plugin/lib/studio.mjs`, `plugin/lib/canonical-json.mjs`, `plugin/lib/evidence.mjs`, `plugin/lib/compat-check.mjs`, `plugin/lib/verified-eval.mjs`, `plugin/evals/verified/tasks.json`).**
   - Keys `studio` `localStorage` on `sha256(sourcePath)`, re-anchors notes across 3 tiers (`anchorHash` -> token Jaccard `>= 0.45` -> `[OUTDATED]` tray), computes monotonic exact-block LCS + inline `<del>/<ins>` word diffs with `Fold Unchanged` and parent-heading breadcrumbs; computes path-independent `ev_<24hex>` IDs via `canonical-json.mjs` (fixing `undefined` object values in `figma-comments.mjs`); upgrades `probeRuntimeWireSchemas` to return HTTP `200` `"DONE"` under sanitized env vars while asserting required tool schema fields; bundles an eval-free `plugin-bundle` without `--add-dir`, scans `trace.jsonl` (`scanTraceContamination`) to reject out-of-sandbox reads, requires `gateLogActive` on `kit` runs, and expands `$0` `evaluateSkillRoutingLexical` to 27 English + Vietnamese cases preserving Unicode diacritics and 2-char technical terms (`PR, QA, CI, CD, DB, UI, UX, FE, BE`).
   - **Kill criterion:** If `tedy session search` and `studio.mjs canvas --prev` record zero invocations across 90 days of transcripts, fold `session-search.mjs` into `kb-search.mjs` and drop `--prev` diffing.

## Consequences

- Keeps `package.json` at **0 npm runtime dependencies**, `kit.manifest.json` flat at **47 top-level CLIs**, `MAX_KNOWN_SCC_CYCLES` at **0**, `profile-guard-gate.mjs` at `590 < 700` lines, `kit-ctl.mjs` at `773 < 780` lines, and all 9 `SKILL.md` files well below `8,000 <= 9,000` chars (`>= 1,080` chars headroom on every skill) while strictly respecting clean-room license boundaries (`0` lines copied from `GPL-3.0`, `BUSL-1.1`, `Elastic-2.0`, `CC-BY-NC-4.0`, or proprietary sources).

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

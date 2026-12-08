# 0039: A weekly report-only kit digest, with a kill criterion fixed in advance

Status: accepted 2026-11-22 (user decision: maintainer plan steps 2-5 approved). Builds the weekly digest of the user's rule 27, which was never built. Adds no gate and no SessionStart line. Amended 2026-11-23 (user decision: count earlier-work references instead of adding a memory plugin): decision 5. Extended by [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md) (per-model `spendByModel` token, cache-hit, and error telemetry across Claude Code and Antigravity) and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (compact units `1.5M`/`2m15s`, honest `MEASURED`/`ESTIMATED`/`UNAVAILABLE` `Cost Data Quality` disclosure, `## Worth Your Attention`, and real prior-7d `--compare`).

## Context

Rule 27 asks for "a weekly digest [that] compares client outcomes with kit commits and spend, as a report only". The maintainer study of 2026-11-22 (plans/reports/research-261122-kit-digest-antigravity-maintainer.md) found:

- **Nothing compares them.** The kit made 222 commits in the week before this ADR. Nothing showed what they bought in client work, or what they cost.
- **The streams are already busy.** compat-check stubs daily, the breadth scan stubs monthly, and research-repeat-count logs weekly. A fourth stream that nobody reads would repeat the fate of the compat stubs, which waited unhandled for days.
- **The data already exists.**
  - `git log` for the kit.
  - `gh pr list --author @me` in each mapped repository.
  - The usage block of each assistant entry in `~/.claude/projects/**/*.jsonl`, which carries its own `cwd`.
  - The last line of `research-repeat.jsonl`.

## Decision

1. **`kit-digest.mjs --repo <kit checkout>`** covers the last 7 days. It writes `plans/reports/digest-YYMMDD.md` into the folder of the kit's map, and one pending stub that names the report. `plans/` is gitignored there, so client names stay out of the public tree. The report has four parts:
   - **Kit.** Commit counts on `main` by conventional type, the releases, and up to 15 `feat` and `fix` subjects.
   - **Client outcomes.** Per map other than the kit: the PRs by `@me` opened, merged and closed unmerged in the window, the ones still open among those updated in it, and the drafts that wait. A failed `gh` call prints its reason in place of the row.
   - **Spend.** Tokens per map, counted once per message id and attributed by each entry's own `cwd`. An entry whose `cwd` no map covers counts as `unmapped`. The report gives the kit's and the unmapped share of output tokens. It prints no USD, because no pinned pricing file exists. It also prints the count of transcript lines with usage that did not parse.
   - **Research.** The last line of `research-repeat.jsonl`.
2. **It folds the streams in.** It reads the research-repeat log and counts the waiting drafts. compat-check, the breadth stub and research-repeat-count keep their own jobs.
3. **The kill criterion, fixed now.** When 3 digest stubs wait unarchived, the next run writes no digest. It writes one `kit-digest kill` stub that proposes removing `tedy-kit-digest.timer`, and writes it once.
4. **A weekly systemd user timer** on this machine runs it from the release worktree, like the compat-check timer. The unit files live outside the repository.
5. **Earlier-work references.** The same pass over the transcripts collects the user's typed prompts (`typedPrompts`, so agent text, sidechains and tool results stay out). It counts, per map and unmapped, the prompts that point at earlier work ("lúc trước", "lần trước", "tôi đã gửi", "as I said"), once per timestamp and text, leaving out host notifications. The report lists up to 5 samples.
   - **Why.** A 30-day probe on 2026-11-23 found the agent missing earlier work in about 6 to 8 sessions, all outside mapped folders. The user chose a shared-core rule to search past sessions first, over a memory plugin. These counts show whether that rule works.
6. **Review verdicts (added 2026-11-26).** Among the same PRs, the client row also counts three things: the PRs with a review by someone other than the author submitted in the window, the PRs where such a review asked for changes, and the PRs with a commit dated in the window and after the first such review. The stub's line names the last count.
   - **Why.** On 2026-11-18 the user accepted their real PR review verdicts, counted monthly, as the in-use signal for dev quality, and nothing counted them. The digest is weekly, so a month is four digests.
   - **Limit.** A bot's review counts like a person's, and a commit after a review is not always a fix for it.

## Consequences

- **Attribution is by cwd.** A kit session started at the workspace root counts as unmapped. On the first real run, unmapped was the largest row, above the kit's own 24% of output tokens. Read the kit's share as a floor.
- **Tokens, not money.** A plan with a fixed price makes USD per call misleading, so the digest prints none.
- **gh needs a login.** Without one, every client row prints `gh failed` instead of zeros.
- **Reading a digest is archiving its stub.** `/tedy:pending` lists it, and `pending.mjs done` archives it.

## Prior art

- tedy-kit ADR 0032 kill criteria (MIT, studied 2026-11-22, via local)
  - docs/adr/0032-research-runs-from-an-agenda-and-dev-quality-from-hidden-checks.md:50 "## Kill criteria, fixed in advance"
  - Lesson: a recurring mechanism carries its own stop condition, fixed before it runs.
  - Taken: a script-checkable kill rule (3 unread digests) that the digest applies itself.
- anthropics/claude-plugins-official session analysis (Apache-2.0, studied 2026-11-22, via local)
  - docs/prior-art/claude-plugins-official.md:41 "Token and cache spend is attributed per skill, per subagent type and per prompt"
  - Lesson: the vendor's own tooling reads the local session logs to attribute spend, and reports rather than gates.
  - Taken: attribution from the local transcripts, report-only. Not taken: per-skill and cache-break analysis.
- u/ryoppippi on r/ClaudeAI (Reddit post, studied 2026-11-22, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1lh71x0/ccusage_v1500_live_monitoring_dashboard_is_here/ "the CLI tool for tracking your Claude Code usage and costs"
  - Lesson: users track Claude Code spend from the local logs (394 points), without a vendor dashboard.
  - Taken: the local JSONL as the source of truth for spend. Not taken: ccusage itself, a dependency for one table.

position: none (no position page covers maintainer reporting)

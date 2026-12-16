# Playbook 1 — Multi-Channel Deep Research, Dissection & Distillation

Use this playbook whenever investigating an unfamiliar problem, auditing external ecosystems, comparing architectures, or grounding a kit/platform decision in real-world engineering evidence.

## 1. Anti-Echo-Chamber Query Expansion (3-Lens Triad)

For repeat studies, first check prior reports for the same mechanisms. Carry forward unresolved and rejected leads with their reopening criteria. When snapshots exist, compare them as described in `docs/prior-art/procedure.md` under “Re-sweep cadence”. Trace at least one decision through a local failure, an independent reference and a replay before claiming improvement.

Internal jargon (`gate-dispatch`, `outbox`, `canon`, `reconcile`) creates tunnel vision. Before calling `prior-art-sweep.mjs`, translate the root question into **three orthogonal query lenses** while keeping an immutable `root_question` + `must_not_match` anchor so deeper hops never drift onto incidental blog examples:

1. **Lens A — Industry / Academic Canonical Term:** Standard CS, security, or LLM-systems terminology (e.g., `"coding agent PreToolUse policy AST"`, `"living specification delta sync"`, `"human-in-the-loop capability token"`).
2. **Lens B — Cross-Ecosystem Engineering Analog:** Mature non-AI systems that solved the underlying systems problem years earlier (e.g., `TigerBeetle` double-entry invariants, `Backstage Tech Insights` fact TTLs, `Hyperswitch` replay seams, `Semgrep` shrink-only baselines, `RFC 9110 If-Match` optimistic locking).
3. **Lens C — Failure & Postmortem Query:** Search specifically for what broke in production (`"<mechanism> broke OR postmortem OR false positive OR issue"`, high-comment closed GitHub issues, HN/Reddit war stories).

## 2. Deterministic Multi-Channel Collection

Run the built-in collector against the matching domain in `<plugin>/shared/radar-sources.json` (`--list-domains` shows `agent-harnesses`, `llm-evals`, `security-web3-fintech`, `distributed-systems-infra`, `frontend-ux`):

```bash
node <plugin>/scripts/prior-art-sweep.mjs --list-domains
node <plugin>/scripts/prior-art-sweep.mjs --topic "<lens query>" --domain <domain> --out plans/reports/<slug>/sweeps
```

What the collector executes and verifies mechanically:
- **GitHub (`gh search repos`, `gh search code`, & `gh search issues` on domain seed `repos`):** Authenticated repo, code, and high-comment closed-issue postmortem discovery; for newly emerging tools add `created:>YYYY-MM-DD` via `gh search repos`.
- **`agent-reach` (`reddit`, `web`/Exa, `youtube`, `twitter`) + Automatic Exa Fallbacks:** Parses the v1.6.1 JSON envelope honestly (`x:need_login` when no `ct0` cookie is present) while automatically running `x_fallback` (`site:x.com` scoped to domain `voices`) and `reddit_fallback` (`site:reddit.com` scoped to domain `subreddits`) via Exa web search; extracts video transcripts via `prior-art-sweep.mjs subtitle <youtube-url>`.
- **`last30days` (schema v1.4) + Direct HTTP APIs + Domain Feeds:** Queries **HN Algolia** (primary topic + domain `hnQueries`), **arXiv** (`+AND+` scoped to domain `arxiv` categories), **OpenAlex**, **Lobste.rs** JSON tag feeds, and the 32 HTTP-200 RSS `<item>` / Atom `<entry>` / `llms.txt` feeds for `--domain`, printing Top-10 `[S1..S10]` candidates directly to stdout.
- **Integer Citation Table (`candidates.json`):** Assigns deterministic `[S1]..[Sn]` IDs to deduplicated URLs so synthesis never corrupts complex URLs by retyping them across summarization passes.

## 3. Pinned-SHA Code & Issue Dissection (Including Rejected Repos)

Never judge a project by its README, star count, or marketing thread:

1. Shallow-clone top candidates (including prominent projects you expect to **reject**, such as heavy daemons or competing paradigms) at a **40-character commit SHA** inside `/var/tmp/advisor-<slug>` (check free space first; avoid small `/tmp` tmpfs mounts when cloning multiple repos) and remove `/var/tmp/advisor-<slug>` when done.
2. Read the actual execution path (`file#Lstart-Lend`), configuration schemas, and test suite (check whether tests can actually fail — watch for missing `pipefail`, mocked-away boundaries, or self-reported booleans).
3. Inspect the highest-comment **closed issues and merged PRs** (`gh issue list -R <owner>/<repo> --state closed -S "sort:comments-desc" -L 10`) to see what broke under real user load, upgrades, or multi-machine sync.
4. Track **unread leads** explicitly in the report (`candidates.json` items left unread and why) so blind spots stay visible rather than silently dropped.

## 4. Epistemic Grading, Anti-Groupthink Synthesis & Recording

1. **Preserve atomic findings before synthesis.** Conversational multi-agent councils drop ~75% of rare, high-value single-scout insights via consensus smoothing. Keep each scout's verified `[Sn]` findings as atomic rows first, then classify every mechanism into one of four outcomes:
   - **`ADOPT`:** Proven mechanism fits our architecture directly at low operational cost.
   - **`ADAPT`:** Sound core idea reshaped to fit our stateless/dual-host/domain constraints.
   - **`EXTRACT-MICRO-PATTERN`:** Reject the overall tool/dependency, but extract specific gems (e.g., `beads` seam-completeness test, `gstack` `\u200b` `datamark`, `gpt-researcher` redirect SSRF hook).
   - **`REJECT-WITH-EVIDENCE`:** Record the exact failure mode, cost, or invariant conflict in `ADR 0007` or the report so future sessions never re-litigate it blindly.
2. **Never merge the six evidence tiers:**
   - `officially-documented` | `community-validated` | `owner-implemented` | `technically-verified` | `theoretical-recommendation` | `unverified-experimental`.
3. **Respect license boundaries:** Check `LICENSE` / `COPYING` on every dissected repo. Cite ideas and short fair-use quotes freely, never copy `CC-BY-SA` / `GPL` / `LGPL` / unlicensed prose or code into MIT files, and carry attribution when adapting `CC-BY-4.0` material.
4. **Persist durable knowledge (when working on `tedy-kit`):**
   - GitHub dissections become public cards in `docs/prior-art/<slug>.md`; multi-source syntheses become notes in `docs/prior-art/private/notes/` (when the private overlay exists) with domain tags that govern automatic TTL (`45d` for `ai-models/platform/cost`, `90d` for `agent-skills/guardrails/evals/research`, `180d` for core systems).
   - Run `node plugin/scripts/prior-art-index.mjs write`, `node plugin/scripts/prior-art-index.mjs check`, and `node plugin/scripts/prior-art-verify.mjs <card-or-adr.md>` (`0 broken` required).

## 5. Multi-Source Cross-Synthesis, Orthogonal Tension Ledger & Zero-Quota Honesty

Whenever a research deliverable compares 3 or more sources, structure the synthesis with three mechanical anti-blurring tables instead of narrative prose:

1. **`Source × Theme` Cross-Synthesis Matrix:** Put verified `[Sn]` sources on rows and orthogonal design themes on columns; each cell states the concrete mechanism/stance (`file:line` or verified quote) or `—` when the source is silent. Never smooth a silent source into "agrees" or attribute one repo's pattern to the whole field.
2. **Pairwise Orthogonal Tension Ledger:** Record every genuine architectural disagreement in a 4-column table: `Dimension | Option A ([S...]) | Option B ([S...]) | Trade-off & Governing Context`. Keeping tensions explicit lets the user choose a side rather than inheriting silent consensus smoothing.
3. **Zero-Quota Honesty & Coverage Receipt:** Print the exact `sweep-receipt: sha256:...` line from `prior-art-sweep.mjs` together with every channel's raw outcome (`ok`, `need_login`, `timeout`, `error`, `fallback`, hit count) and an explicit `Unread Leads` table naming candidates skipped and why. When a channel returns `0` hits or fails auth/quota, report `0` honestly — never backfill an empty channel from training memory or fabricate source counts.

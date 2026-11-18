---
name: didi/helixharness
pinned: https://github.com/didi/helixharness/tree/25491b9b588312eda4f52635e4b2c2e5c95fba47
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: governance, evals
use-when: designing a propose-apply-archive flow where review scope is sealed by hash, knowledge writes need an exact user-confirmed path list, and harness changes are benchmarked before a human adopts them
verdict: IMPLEMENTED
stars: 442 (created 2026-10-27)
---

# didi/helixharness

Python core plus host kits (Claude Code, Codex). Public commands call `workflow_router.py` once and consume its JSON `action`; the workflow markdown carries the steps. Screen row confirmed. Extra found in code: Apply seals a review scope with a sha256 receipt, and Archive fails if any non-authorized file changed after review. The evolution platform generates candidates in a worktree, confines them to owned paths, and lets the benchmark verdict (not the agent) decide; promotion bundles are `HUMAN_ONLY`. Docs are Chinese.

## Evidence
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness/scripts/workflow.py#L968 "and entry["path"] not in authorized_knowledge_paths"
  - note: `_review_scope_details` (L946-L975) compares the working tree with the sealed apply baseline and raises when any other path changed after review.
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness/scripts/workflow.py#L1826 "authorize before editing knowledge files"
  - note: `command_authorize_knowledge` (L1817-L1846) re-runs the archive preflight, then writes the confirmed paths with review head and scope sha256 to `archive-state.json`.
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness/workflows/single/archive.md#L142 "`authorize-knowledge` 成功前不得对 knowledge 文件执行 Edit 或 Write"
  - note: knowledge changes are shown as an exact diff and wait for the user; the same line says refusing knowledge updates does not block the archive.
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness/reference/loading-protocol.md#L12 "只读取命中的叶子及本阶段必读项"
  - note: one root index per tree with columns file / role / when-to-load; per stage (propose, apply per task, archive knowledge-only) only matching leaves are read (L11-L21).
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness-platform/evolution/candidate.py#L376 "candidate changed forbidden paths"
  - note: raised when a candidate touches a protected path or one outside `owned_paths` (L367-L376).
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness-platform/evolution/service.py#L757 ""release_mode": "HUMAN_ONLY","
  - note: a benchmark `RECOMMEND` on a partial rehearsal becomes INCONCLUSIVE; a full `RECOMMEND` records this promotion bundle (L733-L758).
- https://github.com/didi/helixharness/blob/25491b9b588312eda4f52635e4b2c2e5c95fba47/helixharness-platform/evolution/service.py#L270 "entering an experiment requires human adoption"

## Issues and changelog
- https://github.com/didi/helixharness/issues/18 "返回 `entry page identity is invalid`，初始化被阻断"
  - Broke: on Windows, pages written in text mode got CRLF while the sha256 was computed from LF bytes, so every page failed the identity check; read-only chmod then blocked cleanup. Fixed: PR #21 writes byte-identical pages and makes them removable.

## Lessons
- Seal the reviewed scope as a content hash and refuse the finishing step if any non-authorized file changed after review: touches plugin/skills/dev/SKILL.md:40 (review on a commit SHA) and plugin/skills/dev/SKILL.md:17 (checks on the commit); overlap (kit pins the SHA; plugin/lib/source-pins.mjs:143 already refuses a draft "changed after its sources were pinned", but no such check guards code between review and push); cost low.
- Knowledge or rule updates go through an exact path allow-list authorized after the user's yes, and refusing them does not block the main work: touches plugin/shared/standing-decisions.md:28 (lesson needs two occurrences and the user's yes, written by hand); overlap, kit has no script-level allow-list; cost low.
- Harness changes are proposed as candidates in a worktree confined to owned paths, scored by a separate benchmark, and promoted only by a human: touches docs/adr/0009-fact-based-ablation-evals.md:3 (ablation evals, archived 2026-11-13 to tag `archive/governance-v0.3.4`) and plugin/evals/; overlap in intent only since the archive, gap in the owned-path guard and the verdict-owned-by-benchmark split; cost high.
- Hash any page an agent must read back byte-for-byte in binary mode; text mode broke it on Windows: touches plugin/lib/source-pins.mjs:115 (sha256 of utf8 text read back at :143); overlap, risk only if the kit runs on Windows with autocrlf; cost low.

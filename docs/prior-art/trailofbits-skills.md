---
name: trailofbits/skills
pinned: https://github.com/trailofbits/skills/tree/149d7b21f4067765b82e67029730b42d228ef4b4
license: CC-BY-SA-4.0
studied: 2026-12-05
channel: github
domains: security, agent-skills, evals
use-when: you separate deterministic stdlib fact collection from LLM security/architecture judgment, grade evals on execution artifacts rather than transcripts, or design high-assurance differential review overlays
---

# trailofbits/skills

Studied on 2026-12-05 at `149d7b21` (studied at `file:line`; zero CC-BY-SA prose copied into `tedy-kit`) while designing `plugin/lib/prior-art-sweep.mjs` and `plugin/skills/advisor/`. Trail of Bits structures its security skills around risk-first differential triage (treating small auth/crypto/validation diffs and deleted checks as critical regardless of line count), deterministic Python stdlib collectors (`collect.py`) separated from labeled LLM judgment, and artifact-only evaluation (`score.py` grades output artifacts rather than conversation transcripts).

## Evidence
- https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/differential-review/skills/differential-review/SKILL.md#L24-L26 "Heartbleed was 2 lines"
- https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/variant-analysis/tests/score.py#L4-L7 "Grades the ARTIFACT, not the transcript."

## Issues and changelog
- https://github.com/trailofbits/skills/pull/227 "collect.py"
  - Broke: letting an LLM run ad-hoc `gh` CLI queries and mix raw facts with subjective inferences produced brittle, non-reproducible reports, while earlier shell scripts without `set -euo pipefail` (`#225`) allowed broken checks to pass vacuously. Merged upstream; adopted in `tedy-kit` by keeping deterministic collection in zero-dependency Node CLIs (`prior-art-sweep.mjs`, `kit-ctl.mjs`) and requiring `OBSERVED / DERIVED / PRIOR / ASSUMED` claim typing plus artifact-level verification in `/tedy:advisor`.

## Lessons
- Separate deterministic stdlib fact collection (`prior-art-sweep.mjs`, `kit-ctl.mjs inspect|trace-slice`) from LLM architectural synthesis, and grade harness changes on verified artifacts and test exits rather than persuasive prose: touches `plugin/skills/advisor/SKILL.md:27` and `plugin/skills/advisor/references/domain-and-topology-overlays.md:30`; gap closed in ADR 0069; low cost.

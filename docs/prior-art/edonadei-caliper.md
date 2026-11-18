---
name: edonadei/caliper
pinned: https://github.com/edonadei/caliper/tree/d4515192ee6e180ec6d789949d1c4db3da676b35
license: MIT
studied: 2026-11-18
channel: github
domains: evals, agent-skills
use-when: you evaluate whether a skill activates and earns its context: k runs, an ablated control, and assertions on which skill should win a prompt
verdict: IMPLEMENTED
stars: 235 (created 2026-05-13)
---

# edonadei/caliper

OUT OF WINDOW: created 2026-05-13. Not archived. Each attempt gets a fresh temp workdir and isolated home; every declared skill is installed at the backend's native skills root and never preloaded; `--k` (default 3) sets attempts per task; `--ablate <skill>` saves one run without that skill for later `compare`; activation is scored as an exact set match from the transcript. 48 ADRs record the reasoning. Open issue #359 shows the tool applied to itself: two of its three shipped skill evals cannot separate the full run from the control.

## Evidence
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/skills.py#L3-L5 "skill is copied to the backend's native skills root"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/workdir.py#L90 "self._root = Path(tempfile.mkdtemp(prefix="caliper-"))"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/workdir.py#L104-L105 "The agent's isolated home"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/commands/run.py#L83 "k: int = typer.Option(3, "--k", help="Attempts per task")"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/commands/run.py#L98-L100 ""--ablate","
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/caliper/activation.py#L154-L163 "a non-verdict is never silently scored as a failure."
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/docs/adr/0007-raw-success-rate-is-the-primary-metric.md#L9-L13 "flatters flaky skills"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/docs/adr/0015-ablation-names-its-subject-at-the-invocation.md#L10-L16 "an ablated arm is a property of the tasks"
- https://github.com/edonadei/caliper/blob/d4515192ee6e180ec6d789949d1c4db3da676b35/docs/adr/0047-user-skills-compete-for-activation.md#L6-L8 "Extra user-skill activations"

## Issues and changelog
- https://github.com/edonadei/caliper/issues/359 "A skill's eval is useful only if it does two things"
  - Broke: before #355 the evaluate-skill control matched the full run (96% against 100%), so the eval could not see the skill; afterwards five of nine tasks still tied because a neighbour skill taught the same rules in the control. Fixed: open; proposed bars are separation (no task the control passes 5/5) and headroom (full run under 95%), with at least 8 tasks.

## Lessons
- Headline the raw single-run success rate, not pass@k, which shows a 1-in-3 skill as about 70%: touches docs/adr/0014-kit-artifacts-meet-quota-techniques.md:86 (per-cell pass-rate bands) and KB note at index line 319 (golden examples run more than once); overlap in method, gap in a live runner; cost low.
- An eval earns its keep only if the ablated control fails tasks the full run passes and the full run still fails sometimes: touches docs/adr/0011-kit-development-standard-canon.md:29 (rule and red arms, archived) and KB note agent-rules-decay-ablate-each-model-generation (index line 256); gap; cost medium.
- Score activation as an exact set (an extra neighbour skill firing fails) and return no verdict, not a fail, when nothing was observed: touches the seven role skills' descriptions in plugin/skills/*/SKILL.md and KB note skill-auto-activation-measured-rates (index line 38); gap; cost medium.
- Save the ablated arm once and compare later versions against it, because the absent skill's text cannot move that number: touches KB card lloydjf/ratchet (index line 338, replay recorded runs); overlap; cost low.

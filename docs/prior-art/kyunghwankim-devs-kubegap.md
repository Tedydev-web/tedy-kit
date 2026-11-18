---
name: KyungHwanKim-devs/kubegap
pinned: https://github.com/KyungHwanKim-devs/kubegap/tree/0adb216adf20262b0db589e786586b4f90b702eb
license: MIT
studied: 2026-11-18
channel: github
domains: infra, qa
use-when: building an audit skill where scripts collect a snapshot and judge it, the agent writes only the prose, and a checker refuses the report on drift from the outline, unread links or wrong register
verdict: IMPLEMENTED
stars: 17 (created 2026-10-25)
---

# KyungHwanKim-devs/kubegap

Agent Skill (SKILL.md) plus Python CLI `scripts/kubegap`, 21 collectors and a large fixture suite. Screen row confirmed: counting `- id:` entries across the 21 `collectors/*/checks.yaml` gives exactly 412 checks. Collection issues only list and get calls through one kubectl wrapper. The report checker refuses prose that drifts from the outline, carries a URL the run never opened, or uses the wrong Korean register; code writes the numbers, limits and ids sections itself. Caveat: "the agent never sends a command to the cluster" is a SKILL.md rule (section 6), not a hook; the kubectl wrapper does not restrict verbs. Screen flag: 17 stars.

## Evidence
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/SKILL.md#L18 "Read-only (never run a command that changes the cluster)."
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/SKILL.md#L106 "Proposals go into the report as YAML only."
  - note: the same line lists the forbidden cluster-changing commands (`kubectl apply/delete/edit/scale/rollout/drain/cordon` and others); this is skill text, not a hook.
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/collectors/core/checks.yaml#L4 "rule.expr is a Python expression: true means fail; rule.warn_expr true means warn; both false means pass."
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/collectors/core/checks.yaml#L11 "llm : no rule. The LLM judges from the raw data"
  - note: counting `- id:` entries across the 21 `collectors/*/checks.yaml` files gives 412 checks.
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/lib/output/report.py#L15 "a file whose heading differs from the outline is refused"
  - note: L16-L18 list what code writes itself: first screen, cluster at a glance, period, advice table, limits of the run, numbers, ids.
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/lib/output/report.py#L58 "Any other was written from memory."
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/lib/output/report.py#L125 "an address is not written from memory"
  - note: L126-L128 add the Korean register refusal (해요체 instead of 합니다체).
- https://github.com/KyungHwanKim-devs/kubegap/blob/0adb216adf20262b0db589e786586b4f90b702eb/lib/collection/kube.py#L38 "cmd = ["kubectl"]"
  - note: `kubectl()` (L26-L45) appends context, kubeconfig, timeout and the caller's args with no verb allow-list.

## Issues and changelog
- https://github.com/KyungHwanKim-devs/kubegap/issues/207 "the check still reports `fail` for the same Applications."
  - Broke: a check's own suggested fix (annotate the Namespace with Prune=false) did not clear the finding. Fixed: PR #208 reads the protection on the tracked object (title only read).

## Lessons
- Refuse any URL in agent prose that the run did not open, because otherwise the link "was written from memory": touches plugin/lib/source-pins.mjs:133 (a draft with no pinned sources is refused) and plugin/lib/draft-lint.mjs:287; overlap for PRD and Figma links, gap for other URLs in drafts; cost low.
- Code writes the numbers, ids and limits; the agent writes only the prose, and a checker refuses drift from a code-owned outline: touches plugin/skills/dev/SKILL.md:41 (the dev report, including verify output counts, is written by the agent); gap for agent-written counts; cost medium.
- Read-only is stronger as a gate than as a skill rule: touches plugin/gates/infra-gate.mjs and plugin/lib/infra-classify.mjs:13-20 (kit classifies and gates kubectl and others by hook); overlap, the kit is stronger; cost low.
- Test a check's own suggested fix: if applying the suggestion does not clear the finding, the check is wrong: touches plugin/skills/devops/references/assess-method.md:15 (each finding cites evidence); gap; cost low.
- Register and glossary lint on generated prose (Korean hapnida, avoided terms): touches plugin/lib/draft-lint.mjs (kit lints drafts; its register rules were not read); overlap assumed; cost low.

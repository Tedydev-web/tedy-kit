---
name: rudderlabs/devbox
pinned: https://github.com/rudderlabs/devbox/tree/60cd61c1ac3083c7cbabf7b95dd8941740f100a8
license: MIT
studied: 2026-11-18
channel: github
domains: security, agent-skills
use-when: keeping real credentials out of an agent's reach, or landing agent-written learnings through normal code review
verdict: IMPLEMENTED
stars: 338 (created 2026-10-27)
---

# rudderlabs/devbox

A control plane and a Python harness run agent tasks in sandboxes. Egress goes through iron-proxy, an external proxy that the repo deploys and configures, never implements. The sandbox holds dummy tokens such as `proxy-github-dummy-token`, and the proxy swaps in real ones per host. Writes (`git-receive-pack`, API paths) are allowed only on configured repos. The pipeline runs planning, then one adversarial plan review, then one revision round, with unresolved issues carried into the plan. A distillation stage commits knowledge files onto the PR branch and refuses any non-knowledge change. The screen row holds. Its "35% of internal PRs" claim was not checked.

## Evidence
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/control-plane/infra/local/iron-proxy.template.yaml#L19-L20 "# Sandboxes only ever hold dummy tokens; iron-proxy swaps in the real ones"
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/control-plane/infra/local/iron-proxy.template.yaml#L61-L82 "proxy_value: "proxy-github-dummy-token""
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/deploy/helm/devbox/templates/iron-proxy-config.yaml#L37-L65 "# of smart-HTTP git (pushes use git-receive-pack, allowed per repo"
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/harness/src/harness/stages.py#L6-L15 "PLANNING = "planning""
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/harness/src/harness/planning.py#L620-L643 "if review.status == "approved":"
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/harness/src/harness/planning.py#L707-L717 "unresolved.extend(issue for issue in review.issues if not issue.repo)"
- https://github.com/rudderlabs/devbox/blob/60cd61c1ac3083c7cbabf7b95dd8941740f100a8/harness/src/harness/distillation.py#L542-L551 ""post-code-round distillation produced non-knowledge changes in ""

## Issues and changelog
- none read with a failure. Of 37 issues and PRs, most are dependency bumps and new integrations (GitLab, Jira, ClickUp). None reports a proxy, token or distillation failure.

## Lessons
- The agent holds a placeholder and a proxy outside its reach injects the real token per host. Nothing secret remains in the sandbox for a command to print: touches plugin/gates/tracker-token-gate.mjs:16 (a denylist of command shapes that could reach the token); gap (the kit keeps the real token on the agent's host and blocks access paths). docs/adr/0029-devops-role-boundary-is-credentials.md:47 puts credential bounding outside kit code, and :170 lists a copied token used from a script as unbounded, so adopting this reopens that decision; cost high.
- Scope writes per repo at the network layer, with reads open and push allowed only to configured repos: touches plugin/gates/git-gate.mjs:332 (push recognised from shell tokens); overlap by a different layer; cost high.
- Review the plan once, revise once, then carry unresolved issues forward, with no unbounded review loop: touches plugin/skills/dev/SKILL.md:36 and :40 (at most two fix rounds, then stop); overlap; cost low.
- A learning-only commit must touch only knowledge paths, else the run fails: touches plugin/lib/review-calibration-record.mjs:42 (lessons are hand-edited after the user's yes); overlap in spirit; a path check on calibration edits is a gap; cost low.

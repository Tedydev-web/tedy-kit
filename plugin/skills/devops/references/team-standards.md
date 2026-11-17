# Team standards

How an expert joining a team learns and records its deploy, secret, runtime and ownership standards, for any project and any stack. The skill itself carries no team's rules. A project's standards live in the profile at `<profile>/projects/<map>/devops-standards.md`: read it before any assess, design, build, operate or review work on that project. When it does not exist, say so, work from the repositories, and offer in assess mode to draft it in the format below for the user to approve.

Teams usually hold two sets of standards that disagree: the written set (runbooks, templates, ADRs, the infra repo's docs) and the practised set (what the pipelines and hosts actually do). Record both, with a status, so a written rule is never presented as current practice.

Derived from: `approve-the-exact-artifact-not-the-intent`, `ci-built-images-deploy-by-digest`, `green-backup-job-is-not-a-restorable-backup`, `deploy-go-no-go-reads-live-system-state-not-the-calendar`.

## Decision table

What to read, and what each source settles:

| Source | Read | Settles |
|---|---|---|
| CI files (`Jenkinsfile*`, `.github/workflows/`, `amplify.yml`, `.gitlab-ci.yml`, deploy libraries, `Makefile` targets) | the deploy and promote stages at the ref being deployed, their parameters and defaults | the practised deploy model, what a promote really runs (a rolling update or a remove then deploy), who can trigger it, which credentials each job binds |
| IaC and config (`*.tf`, Ansible roles and inventories, stack and compose files, Helm charts) | resources, versions, update and rollback settings, image pins | the practised runtime and what drifted from it |
| Runbooks, ADRs, the infra repo's docs, templates | the written rules | the written standard, and its date |
| Host and platform state (through the kit runner, read-only) | deploy history, running digests, scheduled jobs, alert rules | whether a written rule is practised at all |
| `git log` on CI and infra files | authors and dates | who owns each file, so a change goes to them as a pull request or proposal |
| The project map's `deploy` block and the profile's infra data | environments, tiers, approvers, secret pairs, targets | the declared stack and the routing in `index.md` |

Status per standard:

| Status | Meaning |
|---|---|
| aligned | written and practised |
| diverged | written one way, practised another |
| aspirational | written, no sign of practice |
| dead | practised once, stopped |
| practised-only | in the pipelines or hosts, never written down |

Record format of `devops-standards.md`, one table per area (deploy model, names per stack, secret flow, runtime, monitoring, backups, ownership):

| Standard | Written where (`path:line@ref`) | Practised where (`path:line@ref` or a live read) | Status |
|---|---|---|---|

Then three lists: traps (facts whose consequence a newcomer would miss, each with its consequence), process rules that hold today, and open questions (each mismatch, quoting both sides, with no side picked).

## Checklist

Before changing anything, answer these from the repositories and read-only live state, then ask the user the ones still open. Each comes from a written-versus-practised mismatch that is common in small teams; record the answers in `devops-standards.md`.

1. **Prod runtime.** Does a written rule name the prod runtime (orchestrator, Compose, a platform) that some product's prod no longer runs? Which governs this change?
2. **Update strategy.** Does the prod deploy really roll, or does it remove and redeploy (a full outage)? Is that outage accepted?
3. **Approver.** Who approves a prod deploy for this product? Can anyone with build rights approve it (a checkbox parameter)? Who else could trigger the same job at the same time?
4. **Secret source of truth.** For this environment, which copy of each secret is authoritative (a password store, the CI's credential store, a cloud parameter store, a vault), how does it sync, and which other services read the same credential?
5. **Soak and gates.** Does a runbook require a staging soak or a gate the pipeline no longer enforces?
6. **Configuration management on live hosts.** May the config tool (Ansible or similar) run against this running host, and in check mode only?
7. **Backups.** Does the backup job run on this prod server at all? Which retention is right when it is written more than one way? When was a restore last tested?
8. **Ownership of CI and infra files.** Who owns them? A change is a pull request or a written proposal for that owner; who merges?
9. **Front-end or app prod path.** Does each app's prod path in code match the hosting platform's branches and apps?
10. **Monitoring and on-call.** Where do metrics and alerts run, which alert rules exist, who receives them?
11. **Agent access.** Which identity is for read-only CI, cloud and ssh access, and which writes may run without asking each time?
12. **Conventions that conflict with the user's.** Comment rules, branch rules, language of artifacts: which wins in team-owned repositories?
13. **Names that differ.** Environment names, the name of prod, tag and SHA length, registry hostnames, time zones in schedules: write the translation down instead of assuming one name.

## Model mistakes

- Presenting a runbook rule as practice without checking the pipeline or the host.
- Assuming the prod deploy is a rolling update.
- Writing a secret into the sync target only, so the next sync from the source erases it.
- Assuming one name for prod, or one SHA length, across stacks.
- Changing a CI file directly instead of proposing it to its owner.
- Picking a side in a written-versus-practised mismatch instead of asking.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| A practised standard | the `path:line@ref` it cites, re-read at the deployed ref | the entry is current | mark the entry stale |
| What each environment runs | deploy history or the platform's job list through the kit runner | practice, not intent | ask the user |
| Secret drift | compare variable names (never values) between the source and the sync target, through the runner | the pair matches | "Cannot Determine" |

## Live sources

- `<profile>/projects/<map>/devops-standards.md` and the map's `deploy` block. They override general guidance when they disagree; report the difference.
- The cited repository files at the ref being deployed; re-read them, since pipelines change.

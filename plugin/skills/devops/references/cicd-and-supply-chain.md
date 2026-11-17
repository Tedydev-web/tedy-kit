# CI/CD with Jenkins and Amplify, promote by SHA, supply chain

For build, review and operate on pipelines: the Jenkins trunk build and promote jobs, Amplify front-end deploys, and supply-chain targets. A project's own job parameters and traps are in its `devops-standards.md` (`team-standards.md`). Generic pipeline practice a no-reference run already applied (build once, scan the pushed digest, pinned scanner, SBOM, scheduled re-scan, DORA's five metrics) is assumed.

Derived from: `approve-the-exact-artifact-not-the-intent`, `server-side-approval-binds-only-if-agent-lacks-approver-identity`, `devops-standards-drift-check-the-version-before-citing`.

## Decision table

| Situation | Do | Why |
|---|---|---|
| Preparing a prod promote for the user | Record what each target runs now (the rollback target), quote every parameter in the plan, and leave the pipeline's prod confirmation parameter (for example a `CONFIRM_PROD` boolean) unset in anything you prepare; it is set only in the run the user approved | A command line with the flag already true is an approval the user never gave |
| A deploy that moves one branch shared by several apps (a monorepo's `deploy/<env>` pointer, each app's hosting watching it) | Say that the move changes the pointer for every app on that branch: an app with auto-build on it ships the new commit too, the others on their next build. Rollback moves it back for all of them | The selected-apps parameter limits the webhooks, not the branch |
| Writing a secret or env value to its sync target (a CI credential, a cloud parameter) | Write the source of truth first, sync, then compare variable names (never values) between source and target; keep the previous version as the rollback; say the service reads it only on its next deploy or restart | The next sync from the source erases a value written to the target only |
| An approval gate | It binds only when the deployer, the agent included, cannot satisfy it: a Jenkins `input` with `submitter` naming people other than the trigger's identity, or a second person. Name who approves; a checkbox on the same job binds nobody | Server-side approval works only if the agent lacks the approver identity |
| Terraform or Ansible in a pipeline | `plan -out` (or `--check --diff`) in one job; apply that saved plan in a separate, approved run by a human or the approved runner. Never `plan && apply` in one step | Approve the exact artifact |
| Prod can lag trunk unnoticed | Propose a scheduled stale-deploy check: prod SHA against staging and trunk, and the age of the gap | Nobody promotes is the common cause of a "bug" that is already fixed on trunk |
| Scanner failure policy | Decide it and ship it, do not ask: fail the build (`--exit-code 1`) on CRITICAL and HIGH findings that have a fix (Trivy `--severity HIGH,CRITICAL --ignore-unfixed`), report the rest. Commit an ignore file in which every entry names the finding, the reason and an expiry: `.trivyignore.yaml` entries with `id`, `statement` and `expired_at` (experimental, passed with `--ignorefile`), or `.trivyignore` lines `CVE-... exp:yyyy-mm-dd` under a reason comment; the same shape for another scanner. Entries change only by a reviewed PR | An open policy question stalls the gate; an entry without an expiry is a permanent waiver; checked 2026-11-17 |
| Supply-chain target | Cite SLSA v1.2 by version (v1.1 is retired; recheck the stage page): Build L1 (provenance exists), then L2 (signed provenance from a hosted build platform); L3 needs a hardened builder | Version checked 2026-11-17 |
| A pipeline file the team owns | Deliver a change as a pull request or proposal to its owner, with the validator output; never edit the live job | The owner is named in the project's `devops-standards.md` or found by `git log` |
| Reviewing a pipeline | Each finding cites its file and line; what cannot be read (Jenkins role restrictions, who may build a job) is marked "Cannot Determine" with the read that would settle it | Unreadable state is not "fine" |

## Checklist

1. A prepared promote records the rollback target, quotes its parameters and leaves the prod confirmation unset.
2. A secret write goes to the source first and ends with a name comparison.
3. A shared deploy branch's move is named for every app it moves.
4. The prod gate names an approver who is not the trigger.
5. IaC applies only a saved, reviewed plan, in a separate run.
6. A stale-deploy check exists or is proposed.
7. Supply-chain claims name the SLSA version.
8. The scan gate has a stated severity threshold and exit code, and an ignore file whose entries carry a reason and an expiry.
9. Pipeline changes go to the owner as a PR.

## Model mistakes

- Naming a SLSA level without the spec version, or citing v1.0 or v1.1 as current.
- Chaining `terraform plan -out=tfplan && terraform apply tfplan` as the delivery step.
- Preparing a promote with the confirmation flag already set.
- Asking whether to use an ignore file or which severity fails the build, instead of deciding it; an ignore entry with no reason or expiry.
- Treating "add an input step" as sufficient without saying who may approve.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Jenkinsfile | declarative linter (`validators.md`) | syntax | branch replay by the owner |
| Deployed digest | `docker buildx imagetools inspect <ref>`; compare with the digest the build printed | the promoted artifact is the built one | the registry UI read by the user |
| Provenance | `cosign verify-attestation` or `slsa-verifier` against the digest | L1 or L2 claims | report "not verified" |

## Live sources

- https://slsa.dev/spec/v1.2/ and https://slsa.dev/spec-stages (v1.2 Approved, v1.1 Retired, checked 2026-11-17)
- https://www.jenkins.io/doc/book/pipeline/syntax/#input (input `submitter`)
- https://trivy.dev/docs/latest/configuration/filtering/ (`.trivyignore` `exp:`, `.trivyignore.yaml` `statement` and `expired_at`, `--ignore-unfixed`; checked 2026-11-17)

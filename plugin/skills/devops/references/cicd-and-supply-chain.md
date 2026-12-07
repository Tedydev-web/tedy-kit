# CI/CD with Jenkins, GitHub Actions and Amplify, promote by SHA, supply chain

For build, review and operate on pipelines: Jenkins trunk build and promote jobs, GitHub Actions workflows, Amplify front-end deploys, post-merge `land-and-deploy` verification, and supply-chain targets. A project's own job parameters and traps are in its `devops-standards.md` (`team-standards.md`). Generic pipeline practice a no-reference run already applied (build once, scan the pushed digest, pinned scanner, SBOM, scheduled re-scan, DORA's five metrics) is assumed.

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
| GitHub Actions hardening (`CI-00..CI-09`) | Enforce all 10 controls: `CI-00` top-level `permissions: {}` (least-privilege per job), `CI-01` pin every third-party `uses:` to a 40-char commit SHA with version comment, `CI-02` never interpolate untrusted `${{ github.event.* }}` into `run:` (pass via `env:`), `CI-03` forbid `pull_request_target` checkout of PR head code, `CI-04` set `persist-credentials: false` on `actions/checkout`, `CI-05` use OIDC short-lived tokens instead of long-lived cloud keys, `CI-06` run locked installs (`npm ci` / `--frozen-lockfile`), `CI-07` separate untrusted build from deploy job behind GitHub Environment reviewers, `CI-08` attest/sign immutable digests, `CI-09` run `actionlint` + `zizmor` before merging | Stops pwn-requests, token exfiltration, and tag-repoint supply-chain attacks |
| Post-merge `land-and-deploy` verification | After a deploy/promote finishes, verify (1) health endpoint returns expected status and deployed commit SHA matches target, (2) zero spike in 5xx/error logs during burn-in window, and (3) exact rollback command/digest is recorded before declaring the deploy complete | A green pipeline step only proves the deploy job exited 0, not that the live service is healthy |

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
10. GitHub Actions workflows satisfy `CI-00..CI-09` (top-level `permissions: {}`, 40-char SHA pinning, no untrusted `${{ github.event.* }}` interpolation in `run:`, `persist-credentials: false`, `actionlint` + `zizmor`).
11. Every deploy/promote closes with `land-and-deploy` health + commit-SHA + rollback-target verification.

## Model mistakes

- Naming a SLSA level without the spec version, or citing v1.0 or v1.1 as current.
- Chaining `terraform plan -out=tfplan && terraform apply tfplan` as the delivery step.
- Preparing a promote with the confirmation flag already set.
- Leaving third-party GitHub Actions pinned to mutable tags (`@v2`, `@main`) or interpolating untrusted PR fields inside `pull_request_target`.
- Calling a deploy done on pipeline exit 0 without verifying the live health endpoint and deployed commit SHA.
- Asking whether to use an ignore file or which severity fails the build, instead of deciding it; an ignore entry with no reason or expiry.
- Treating "add an input step" as sufficient without saying who may approve.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Jenkinsfile | declarative linter (`validators.md`) | syntax | branch replay by the owner |
| GitHub Actions | `actionlint`; `zizmor .github/workflows` | workflow syntax, expression injection, excessive permissions, unpinned actions | `docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:<pinned version>` |
| Deployed digest | `docker buildx imagetools inspect <ref>`; compare with the digest the build printed | the promoted artifact is the built one | the registry UI read by the user |
| Provenance | `cosign verify-attestation` or `slsa-verifier` against the digest | L1 or L2 claims | report "not verified" |

## Live sources

- https://slsa.dev/spec/v1.2/ and https://slsa.dev/spec-stages (v1.2 Approved, v1.1 Retired, checked 2026-11-17)
- https://www.jenkins.io/doc/book/pipeline/syntax/#input (input `submitter`)
- https://trivy.dev/docs/latest/configuration/filtering/ (`.trivyignore` `exp:`, `.trivyignore.yaml` `statement` and `expired_at`, `--ignore-unfixed`; checked 2026-11-17)
- https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions and https://docs.zizmor.sh/ (GitHub Actions hardening & static audit)

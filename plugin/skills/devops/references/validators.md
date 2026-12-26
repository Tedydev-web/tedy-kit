# Validators

How build and review prove an artifact before it goes into a draft PR. A generated or reviewed file is never called valid from reading it: run its row, quote the output, and report PASS, FAIL or PARTIAL. PARTIAL means a check could not run; name the check and the fallback used. Nothing here applies anything: apply, deploy and restore stay with the human or the approved runner path.

Derived from: `devops-skills-encode-routing-contract-mistakes-and-validators` (cc-devops-skills validator shape: deterministic flow, fallbacks named in the result), `terraform-s3-native-locking-replaces-dynamodb-from-1-11`, `approve-the-exact-artifact-not-the-intent`, `devops-standards-drift-check-the-version-before-citing`.

## Decision table

| Artifact | Command | Proves | Fallback when the tool is missing |
|---|---|---|---|
| Terraform | `terraform version`; `terraform fmt -check -recursive`; `terraform init -backend=false`; `terraform validate` | version floor, formatting, syntax and types | `docker run --rm -v "$PWD":/w -w /w hashicorp/terraform:<pinned version> <same subcommand>` |
| Terraform plan | `terraform plan -out tf.plan -detailed-exitcode` (exit 2 means changes), then `terraform show -no-color tf.plan` | the exact change set the approval binds to | none: without credentials for a plan, say "plan not run" and do not claim the change is safe |
| Terraform policy | `tflint --recursive`; `trivy config .` or `checkov -d .` | provider lint, security misconfiguration | the same tools through their pinned container images |
| Ansible | `ansible-playbook --syntax-check <play>`; `ansible-lint --profile production` (new code) or `moderate` (legacy); `ansible-playbook --check --diff <play>` against a host only with the user's yes | syntax, idempotency rules, the diff of the tasks that support check mode: name the skipped ones. A task with `check_mode: false` runs for real: search the play and its roles for it, and name it when you ask for that yes | `pipx run ansible-lint`; never a real run as a fallback |
| Compose or Swarm stack | `docker compose -f <file> config --quiet`; `docker stack config -c <file>` | interpolation, schema, merged result | none: without Docker CLI installed locally, report PARTIAL (`config` not run) |
| Dockerfile | `hadolint <Dockerfile>` | pinned bases, apt hygiene, shell form | `docker run --rm -i hadolint/hadolint:<pinned version> < Dockerfile` |
| Image | `trivy image --severity HIGH,CRITICAL --exit-code 1 <image>@<digest>`; `syft <image>@<digest> -o cyclonedx-json` | known CVEs at the stated threshold, an SBOM for the exact digest | `docker run --rm aquasec/trivy:<pinned version> image ...`, `anchore/syft:<pinned version>` |
| Jenkinsfile | the Jenkins declarative linter: `curl -X POST -F "jenkinsfile=<Jenkinsfile" <jenkins>/pipeline-model-converter/validate` through the kit runner, read-only | declarative syntax | a replay on a branch build, run by the owner; never on the promote job |
| GitHub Actions | `actionlint`; `zizmor .github/workflows` | workflow syntax, expressions, shellcheck of `run:`, permissions/pinning security audit | `docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:<pinned version>` |
| Shell | `shellcheck -S warning <file>` | quoting, `set -e` pitfalls, unsafe expansions | `docker run --rm -v "$PWD":/mnt koalaman/shellcheck:<pinned version> <file>` |
| Prometheus rules | `promtool check rules <file>`; `promtool test rules <test>`; `amtool check-config <alertmanager.yml>` | rule syntax and expected firing | `docker run --rm --entrypoint promtool prom/prometheus:<pinned version> ...` |
| IAM policy | `aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document file://<policy>.json` under the read profile | grammar, security warnings, unused or wrong actions | report the policy as unvalidated; never guess action names from API names |
| sshd | `sshd -t`, then `sshd -T` read through the runner; `ssh-audit <host>` | the effective config, not the file | report "Cannot Determine" for the effective config |
| TLS | `testssl.sh <host>`; an `openssl s_client -connect <host>:443 -servername <host>` expiry check inside a script | protocol, cipher, expiry | the openssl check alone |
| Perimeter headers | `curl -sSI https://<host>/` (and an authenticated `/api/` endpoint) | live HSTS, CSP, cookie flags, CORS response | inspect reverse-proxy config (`nginx -T` / Traefik labels) |

## Checklist

1. Run `<tool> --version` first and print it with the result. A tool absent on the machine is reported as absent, never assumed to pass.
2. Pin every container fallback to a version; `latest` is not a pin.
3. Run the rows for every artifact the change touches, then re-run them after each fix.
4. Quote the decisive lines of each output (first error, summary). Never claim PASS from a command not run.
5. A plan or `--check --diff` output goes into the draft PR so the approval binds to it.

## Model mistakes

- Calling generated Terraform, Compose or a Jenkinsfile valid without running its row.
- Running `terraform apply`, `ansible-playbook` without `--check`, or `docker stack deploy` as a "validation".
- Pinning a scanner or linter image to `latest`.
- Treating a missing tool as a pass.

## Validators

This file is the validator list.

## Live sources

- Check `<tool> --version` per run on the active host instead of assuming a tool is installed.
- Command shapes for the missing tools come from each tool's upstream documentation and were not executed here; run `--help` before relying on a flag.
- https://developer.hashicorp.com/terraform/language/style (file layout, `fmt`, `validate`).
- https://docs.docker.com/reference/compose-file/deploy/ (stack file attributes, checked 2026-11-17).

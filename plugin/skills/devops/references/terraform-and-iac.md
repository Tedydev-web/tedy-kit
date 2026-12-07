# Terraform and Infrastructure as Code

For design, build, review and operate on Terraform / OpenTofu modules, state backends, and IaC pipelines.

Derived from: `terraform-s3-native-locking-replaces-dynamodb-from-1-11`, `approve-the-exact-artifact-not-the-intent`.

## Decision table

| Situation | Do | Why |
|---|---|---|
| Configuring S3 remote state locking | On Terraform `>= 1.11`, prefer S3 native locking (`use_lockfile = true` in `backend "s3"`) over provisioning a separate DynamoDB lock table; verify the repo's `required_version` first | Removes an extra IAM/table surface while preserving atomic `.tflock` locking |
| Separating environments (`dev`, `staging`, `prod`) | Isolate state keys (and ideally AWS accounts/IAM roles) per environment and blast-radius tier (networking/IAM separate from app workloads) instead of sharing one giant workspace state | Prevents a bad app change or `destroy` from corrupting shared VPC, DNS, or production databases |
| Pinning providers and modules | Pin `required_version`, provider constraints (`~> X.Y`), commit `.terraform.lock.hcl`, and pin remote Git modules to a full 40-char commit SHA or exact registry tag (never `main` or `latest`) | Unpinned modules silently mutate infrastructure on the next `init -upgrade` |
| Applying changes in CI or manually | Run `terraform plan -out=tf.plan -detailed-exitcode` in one job, inspect `terraform show -no-color tf.plan` (checking every `destroy`/`replace` action), and apply that exact saved plan in a separate human-approved step | Chaining `plan && apply` removes human review of destructive replacements |
| Detecting out-of-band console edits | Run scheduled read-only `terraform plan -refresh-only -detailed-exitcode` and route drift diffs to owners instead of auto-applying | Surfaces manual hotfixes before the next deploy silently reverts them |
| Handling secrets in Terraform | Mark secret variables/outputs `sensitive = true`, source values from KMS/Secrets Manager/SSM data references rather than plaintext `.tfvars` in Git, and lock state bucket access + KMS encryption | Terraform state stores resource attributes in plaintext; bucket IAM is the secret boundary |

## Checklist

1. `required_version`, provider constraints, module sources, and `.terraform.lock.hcl` are pinned cleanly.
2. Remote state uses encryption at rest, versioning, private-only bucket policy, and atomic locking (`use_lockfile = true` on `>= 1.11` or DynamoDB on older versions).
3. `dev`, `staging`, and `prod` hold separate state files and least-privilege apply roles.
4. Every stateful resource (`rds`, `s3`, `kms`, `dynamodb`) carries `lifecycle { prevent_destroy = true }` in production.
5. `terraform fmt -check -recursive`, `terraform init -backend=false`, `terraform validate`, `tflint`, and `trivy config .` run before opening a PR; `apply` uses only a reviewed saved `tf.plan`.

## Model mistakes

- Provisioning a new DynamoDB lock table by default without checking whether Terraform `>= 1.11` native S3 locking is available.
- Running `terraform apply -auto-approve` or chaining `plan && apply` inside one CI step.
- Putting all environments or networking + databases + app containers into a single root state file.
- Leaving `deletion_protection = false` or omitting `prevent_destroy = true` on production databases and backup buckets.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Format & syntax | `terraform fmt -check -recursive`; `terraform init -backend=false`; `terraform validate` | formatting, schema, variable/type consistency | `docker run --rm -v "$PWD":/w -w /w hashicorp/terraform:<pinned version> <subcommand>` |
| Lint & security | `tflint --recursive`; `trivy config .` (or `checkov -d .`) | provider best practices and IaC misconfigurations | pinned container image for `tflint` / `trivy` |
| Change set | `terraform plan -out=tf.plan -detailed-exitcode`; `terraform show -no-color tf.plan` | exact create/update/replace/destroy diff | report "plan not run" when credentials are absent; never claim safe |

## Live sources

- https://developer.hashicorp.com/terraform/language/backend/s3 (`use_lockfile = true`, Terraform 1.10+ experimental / 1.11+ GA; verify installed `terraform version`)
- https://developer.hashicorp.com/terraform/language/style

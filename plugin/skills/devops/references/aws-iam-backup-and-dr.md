# AWS IAM, backups and disaster recovery

For assess, design, review and operate on AWS identities and policies, backup jobs and DR. Baseline practices (scoped `iam:PassRole`, named actions instead of `amplify:*`, and Access Analyzer) are assumed; this file covers read-only secret-return traps, OIDC/STS privilege boundaries, SSM KMS decryption, and ransomware-resilient verifiable backups.

Derived from: `aws-read-only-managed-policies-still-return-secrets`, `aws-read-only-classifiers-by-verb-name-allow-secret-reads`, `aws-agent-identity-read-role-plus-approved-deploy-role`, `green-backup-job-is-not-a-restorable-backup`, `agent-incidents-keep-backups-and-delete-protection-out-of-reach`.

## Decision table

IAM:

| Situation | Do | Why |
|---|---|---|
| A read identity for an agent or auditor | Never `ReadOnlyAccess` or `SecurityAudit` alone. Start from `ViewOnlyAccess` plus the targeted reads the task needs, with explicit Denies on secret and data reads | `ReadOnlyAccess` grants `ssm:Get*`, `s3:Get*`, `lambda:Get*` (env vars), `amplify:GetApp`/`ListApps` (env vars and basic-auth credentials), `codebuild:BatchGet*`, `ec2:GetPasswordData`, `ecr:GetAuthorizationToken`, `dynamodb:Scan`, `sqs:Receive*` |
| Writing a "minimal" read policy | Leave out `amplify:GetApp`, `ListApps`, `GetBranch`, `ListBranches`, `lambda:GetFunction*`, `ssm:GetParameter*`; read Amplify through a helper that projects job id, status, commit and time | These calls return secrets even though they look like reads |
| SSM SecureString | Scope SSM actions to the parameter path. Under the default `aws/ssm` key no key policy of yours can refuse the decrypt ("you cannot establish access control policies for the default aws/ssm KMS key", SSM docs, checked 2026-11-17), so plan as if every principal allowed `ssm:GetParameter` reads the plaintext with `--with-decryption`. Only a customer managed key lets a key policy refuse it | IAM on `GetParameter` is then the only control |
| CI/CD or automation credentials | Prefer OIDC federation (`sts:AssumeRoleWithWebIdentity`) with `DurationSeconds <= 3600`, tight `sub` claim conditions (exact repo + branch/environment), and an IAM permission boundary / SCP blocking privilege escalation (`iam:PutRolePolicy`, `iam:AttachRolePolicy`, `sts:AssumeRole` on admin roles) | Eliminates static IAM access keys and bounds compromise radius if a pipeline is hijacked |

Backups and DR:

| Situation | Do | Why |
|---|---|---|
| "Are backups OK?" | Unknown until the latest artifact is checked and a test restore ran. Check that the job runs at all (is its stack deployed?), the newest artifact's age against the RPO, and its size against a floor for its type (a zero-byte or tiny dump is a failure even when the job is green) | A green job is not a restorable backup |
| No RTO or RPO stated | Ask the business; meanwhile state the effective RPO the schedule gives (nightly means up to 24 h of loss) as an assumption to confirm | The DR tier follows RTO and RPO |
| Retention by count (`RETAIN_COUNT`) | Prefer retention by age (lifecycle) or keep-daily, weekly, monthly tiers; extra runs (pre-deploy dumps) and broken nights evict good history under a count | Seven bad dumps in a row leave no good one |
| Dumps unencrypted at the application level | Encrypt before upload (for example `age` to a public key whose private half is escrowed offline), or state why SSE alone is accepted | Every reader of the bucket can read every customer record |
| Proving a restore | A scheduled drill into a scratch environment: restore the latest artifact, run counts or a smoke query, record the date and duration. A production restore, and any `--drop`, is a human decision | Drills turn "configured" into "proven" |
| Ransomware / account-compromise resilience | Replicate backups to an isolated backup account/region with S3 Object Lock (Governance or Compliance mode) and a put-only writer role that cannot delete versions or shorten retention; pick DR tier strictly from business RTO/RPO (`Backup & Restore`: hours -> `Pilot Light`: tens of minutes -> `Warm Standby`: minutes -> `Multi-Site`: seconds) | Same-account admin compromise deletes unisolated backups before encrypting production |

## Checklist

1. A read identity carries no secret-returning action, and the answer names the ones it removed.
2. SSM access is scoped to a path, and the key in use (`aws/ssm` or a customer managed key) is known.
3. CI/CD roles use OIDC federation (`DurationSeconds <= 3600`), tight `sub` conditions, and an IAM permission boundary / SCP blocking escalation.
4. Backups: job deployed and scheduled; newest artifact age and size; encryption; retention by age; isolated cross-account Object Lock vault; last restore drill date.
5. RTO and RPO stated by the business (mapped to an explicit DR tier), or marked as an assumption.

## Model mistakes

- Treating `ReadOnlyAccess`, or a hand-written policy with `amplify:GetApp`, as safe for an agent.
- Issuing static IAM user keys or overly broad OIDC trust policies (`sub: "*"`) for CI/CD pipelines.
- Storing backups in the same compromised account without Object Lock or a put-only writer role.
- Hedging on decryption under `aws/ssm` instead of planning for it.
- Fixing `restore.sh` without proposing a scheduled scratch restore.
- Judging backups by the cron entry or the job log.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Policy | `aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document file://p.json` | grammar and security warnings | report unvalidated |
| Newest backup | `aws s3api list-objects-v2 --bucket <b> --prefix <p> --query 'sort_by(Contents,&LastModified)[-1].[Key,Size,LastModified]'` under the read profile | age and size | report "Cannot Determine" |
| Restore | `mongorestore --archive=<file> --gzip --uri=<scratch uri>` then a count query, in scratch only, after approval | restorable | none |
| Key in use | `aws ssm describe-parameters --parameter-filters Key=Name,Values=<name>` (shows `KeyId`, no value) | which key protects it | ask the admin |

## Live sources

- https://docs.aws.amazon.com/aws-managed-policy/latest/reference/ReadOnlyAccess.html (check the version and its grants)
- https://docs.aws.amazon.com/systems-manager/latest/userguide/secure-string-parameter-kms-encryption.html (checked 2026-11-17)
- https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html

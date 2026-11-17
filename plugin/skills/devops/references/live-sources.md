# Live sources and the fact-class verify table

Facts that drift are fetched or read at work time, never stated from memory. This replaces a blanket "verify everything": only the classes below need a tool, each with its command. Every cited fact in an answer carries its source and the date it was read.

Derived from: `devops-standards-drift-check-the-version-before-citing`, `review-against-the-live-framework-with-canonical-ids-only`, `claude-scaffolding-newer-models-overdo` (explicit verify steps make current models over-verify, so the rule is per class).

## Decision table

| Fact class | Never from memory | Command or source |
|---|---|---|
| Live state | what runs, which digest or SHA, config, ports, alarms, backups present | the kit runner's reads (`docker service inspect`, `docker service ps --no-trunc`, `ss -ltnp`, `aws ... describe-*` or `list-*` under the read profile, the Jenkins API), the Amplify helper |
| Versions and defaults | tool and runtime versions, flag defaults, deprecations | `<tool> --version`, then the changelog or doc below |
| Canonical ids | Well-Architected best-practice ids, CIS recommendation numbers, CVE ids | the fetched framework or the scanner's output; otherwise write "Cannot Determine" |
| Prices and quotas | any number with a currency or a limit | `aws pricing get-products`, Cost Explorer (`aws ce get-cost-and-usage`, billed per request), `aws service-quotas get-service-quota`, the vendor's pricing page fetched this run |
| Syntax and policy | generated IaC, pipelines, compose files, IAM policies | the row for that artifact in `validators.md` |

Retrieval ladder: an official doc fetched over HTTPS this run, else the AWS Knowledge MCP if the project adopted it, else say the fact is unverified and what would settle it.

## Checklist

1. Name the fact class of each load-bearing number, version or id before writing it.
2. Fetch or run its source; quote it with the date.
3. When the source cannot be reached, mark the fact unverified rather than dropping the caveat.

## Model mistakes

The facts below were checked on 2026-11-17. Older material, courses included, still teaches the left column.

| Stale claim | Current, checked 2026-11-17 | Source |
|---|---|---|
| DORA has four keys, with MTTR | Five metrics: change lead time, deployment frequency, failed deployment recovery time (throughput); change fail rate, deployment rework rate (instability) | https://dora.dev/guides/dora-metrics/ |
| SLSA v1.0 or v1.1 is current | v1.1 status "Retired"; v1.2 status "Approved", with a Build track and a Source track | https://slsa.dev/spec/v1.2/, https://slsa.dev/spec/v1.1/levels |
| Terraform S3 state locks with a DynamoDB table | `use_lockfile = true`. S3 native locking is GA in 1.11, which deprecated the DynamoDB arguments ("will be removed in a future minor version"); both may be set while migrating. Bucket versioning is "highly recommended" | https://developer.hashicorp.com/terraform/language/backend/s3, `hashicorp/terraform` CHANGELOG at v1.11 |
| CIS Ubuntu 24.04 is v1.0.0 | v2.0.0, June 2026: 122 recommendations added, 101 dropped, 69 moved, 129 updated (the page lists identical counts for Debian 12 v2.0.0) | https://www.cisecurity.org/insights/blog/cis-benchmarks-june-2026-update |
| Swarm rolls back a bad update on its own | `update_config` defaults: `failure_action: pause`, `monitor: 0s`, `order: stop-first`; `rollback_config` `failure_action` defaults to `pause` | https://docs.docker.com/reference/compose-file/deploy/ |

## Validators

See `validators.md`. This file holds no commands of its own beyond the table above.

## Live sources

- Well-Architected framework and lenses: https://docs.aws.amazon.com/wellarchitected/latest/framework/ (fetch the pillar pages each run; cite only ids read).
- AWS disaster recovery options: https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html
- CIS release notes: https://www.cisecurity.org/insights/blog (monthly benchmark updates).
- Terraform releases: https://github.com/hashicorp/terraform/releases
- DORA: https://dora.dev/guides/dora-metrics/
- SLSA stage of each version: https://slsa.dev/spec-stages
- Docker Swarm admin guide: https://docs.docker.com/engine/swarm/admin_guide/
- SRE workbook, alerting on SLOs: https://sre.google/workbook/alerting-on-slos/
- AWS pricing: `aws pricing get-products --service-code <code> --region us-east-1`; the Pricing API is served from a few regions only, us-east-1 among them (not re-checked on 2026-11-17).

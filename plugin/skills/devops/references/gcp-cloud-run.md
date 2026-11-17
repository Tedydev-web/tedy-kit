# GCP Cloud Run revisions, traffic and database connections

For incident, operate and review on a Cloud Run service: what a pinned traffic split does to later deploys, gradual rollouts, and the connection budget against Cloud SQL. A no-reference run already rolled back by moving traffic to the previous revision and left the database alone; that is assumed.

Derived from: `rollback-path-is-designed-per-change-and-drilled`; Google Cloud's Cloud Run rollouts, rollbacks and traffic migration doc (checked 2026-11-17).

## Decision table

| Situation | Do | Why |
|---|---|---|
| After pinning traffic to a revision | Say that every later deploy keeps that split, so a new revision gets no traffic until someone runs `update-traffic --to-latest` or moves a percentage. Pause CI deploys or tell the team the fix must be released by an explicit traffic move | A "fixed" deploy that serves nobody looks like a second failure |
| Releasing the fix | `gcloud run deploy <service> --image <digest> --no-traffic --tag <tag>`, test the tag URL, then `update-traffic --to-revisions <new>=5` and raise it while watching errors | A bad revision reaches 5% of users, not all |
| The service talks to Cloud SQL or another database | Budget connections: max instances times the pool size per instance, summed over every service on the instance, stays below the database's `max_connections` minus its reserved slots. Cap max instances or add a pooler; alert on connections in use near the limit | Autoscaling multiplies pools until the database refuses everyone |

## Checklist

1. The answer says what the pinned split does to the next deploy.
2. Follow-ups include the connection budget, a `--no-traffic` gradual rollout and a connection-saturation alert, each with an owner.

## Model mistakes

- Being unsure whether later deploys take traffic after a pin.
- Follow-ups with no connection budget or no gradual rollout.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Revisions and traffic | `gcloud run revisions list --service <service> --region <region>`; `gcloud run services describe <service> --region <region> --format yaml` (its `status.traffic`) | which revision serves what share | the console read by the user |
| A revision's limits | `gcloud run revisions describe <revision> --region <region>` (max instances, concurrency, env) | the config that changed | the deploy file at that commit |
| Errors | `gcloud logging read 'resource.type="cloud_run_revision" AND severity>=ERROR' --freshness 30m` | the error and its revision | the alert's own chart |
| Database limit | `gcloud sql instances describe <instance>` (flags), the Cloud SQL connections metric | the budget and its use | ask the owner |

## Live sources

- https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration (`--to-revisions`, `--to-latest`, `--no-traffic --tag`, and "all subsequent deployments use that traffic split pattern"; checked 2026-11-17)
- https://cloud.google.com/sdk/gcloud/reference/logging/read (`--freshness`, default 1d) and https://cloud.google.com/sdk/gcloud/reference/run/services/describe (`--format yaml`), checked 2026-11-17

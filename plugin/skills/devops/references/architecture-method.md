# Solution-architecture method

For design: current against target architecture, options with trade-offs and cost, and a migration plan. A no-reference run already offered keep-current, named triggers, structurally different options, the data-owner question, NFRs as open questions and an ADR; this file keeps what it missed.

Derived from: `small-prod-ha-needs-data-owner-not-orchestrator`, `treat-cost-increase-as-a-regression-with-unit-cost-and-rate-alerts`, `record-durable-decisions-as-short-adrs`; AWS migration strategies (7 Rs) and AWS's startup challenger tests (vendor opinion).

## Decision table

| Step | Do | Why |
|---|---|---|
| Moving off Swarm or plain Compose on AWS | With a team under about five engineers, compare ECS Fargate before EKS or Kubernetes, and say why in one line | Operating capacity decides; vendor team-size heuristics put EKS at eight or more engineers |
| Cost per option | Monthly run cost plus ops hours per month, and what grows non-linearly (NAT data, cross-AZ traffic, log ingestion). Fetch prices this run (`aws pricing get-products`, the vendor page) or mark every figure "unverified, to price" with the date | Recalled prices are stale and omit labour |
| Migration | Incremental and reversible: one product or one service first, rehost or replatform before refactor, route at the edge (Traefik or CloudFront path rules) for a strangler cut-over, each step with its rollback and its exit check | Refactoring during migration is the riskiest path |
| Ordering the steps | Order by risk removed per effort, cheapest large reduction first, and say so | Small teams finish the first steps only |

## Checklist

1. If a platform move is on the table, the Fargate-before-Kubernetes comparison is written.
2. Every price has a source and date, or the label "unverified, to price".
3. Ops hours are a cost line.
4. Each migration step has a rollback and an exit check, and the steps are ordered by risk removed per effort.

## Model mistakes

- Giving AWS or other prices with no source and date.
- Skipping the Fargate comparison, or recommending EKS to a small team.
- A migration plan with no rollback per step.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Prices | `aws pricing get-products --service-code AmazonECS --region us-east-1 --filters ...` | the figure used | mark unverified |
| Current state | stack and IaC files at the deployed ref; live reads via the runner | the baseline is real | mark assumed |

## Live sources

- https://docs.aws.amazon.com/prescriptive-guidance/latest/large-migration-guide/migration-strategies.html (7 Rs)
- AWS pricing pages and the Pricing API, read on the day of the decision.

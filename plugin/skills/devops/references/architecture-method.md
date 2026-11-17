# Solution-architecture method

For design: current against target architecture, options with trade-offs and cost, a migration plan, a decision record and a diagram.

Derived from: `small-prod-ha-needs-data-owner-not-orchestrator`, `treat-cost-increase-as-a-regression-with-unit-cost-and-rate-alerts`, `record-durable-decisions-as-short-adrs`; AWS migration strategies (7 Rs) and AWS's startup challenger tests (vendor opinion); Nygard's ADR and MADR; the C4 model.

## Decision table

| Step | Do | Why |
|---|---|---|
| Options | Always list keep-current (today's design, hardened) as a real option with its cost to stay and the named triggers that would end it, then one or two structurally different options | A move never tested against doing less is not a decision |
| Decision record | A short ADR, one decision per record: Nygard's title, status, context, decision, consequences, or MADR with the options considered and each one's pros and cons; open questions for the team listed under it | The why outlives the chat and the people in it |
| Diagram | C4 at the level the decision needs: system context and containers for current and target (mermaid `C4Context`, `C4Container` or a flowchart), components only where the decision is inside one container | Diagrams at mixed levels hide what changes |
| Moving off Swarm or plain Compose on AWS | With a team under about five engineers, compare ECS Fargate before EKS or Kubernetes, and say why in one line | Operating capacity decides; vendor team-size heuristics put EKS at eight or more engineers |
| Cost per option | Monthly run cost plus ops hours per month, and what grows non-linearly (NAT data, cross-AZ traffic, log ingestion). Price each figure this run (`aws pricing get-products`, the vendor page) and cite its source and date, or mark it "unverified, to price" with the command or page that prices it; never a bare number | Recalled prices are stale and omit labour |
| Migration | Incremental and reversible: one product or one service first, rehost or replatform before refactor, route at the edge (Traefik or CloudFront path rules) for a strangler cut-over, each step with its rollback and its exit check | Refactoring during migration is the riskiest path |
| Ordering the steps | Order by risk removed per effort, cheapest large reduction first, and say so | Small teams finish the first steps only |

## Checklist

1. Keep-current is one of the options, with its triggers.
2. If a platform move is on the table, the Fargate-before-Kubernetes comparison is written.
3. Every price is live-priced with its source and date, or marked "unverified, to price" with the command or page that prices it; never a bare number.
4. Ops hours are a cost line.
5. Each migration step has a rollback and an exit check, and the steps are ordered by risk removed per effort.
6. The answer ends with a short ADR (or its draft) and a C4 diagram of current and target.

## Model mistakes

- Offering only the move, or keep-current as a strawman.
- A decision record with no options considered or no consequences.
- A bare number: a price with no source and date, or "unverified" with no command or page that prices it.
- Skipping the Fargate comparison, or recommending EKS to a small team.
- A migration plan with no rollback per step.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Prices | `aws pricing get-products --service-code AmazonECS --region us-east-1 --filters ...` | the figure used | "unverified, to price" with the command or page that prices it |
| Current state | stack and IaC files at the deployed ref; live reads via the runner | the baseline is real | mark assumed |

## Live sources

- https://docs.aws.amazon.com/prescriptive-guidance/latest/large-migration-guide/migration-strategies.html (7 Rs)
- https://c4model.com/ (C4 levels); https://adr.github.io/madr/ (MADR template)
- AWS pricing pages and the Pricing API, read on the day of the decision.

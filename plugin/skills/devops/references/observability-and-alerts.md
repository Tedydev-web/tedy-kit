# Observability and alerts

For review, build and assess of monitoring and alert rules. Written because no-reference runs reviewed a CPU page without questioning it and missed that monitoring ran on the host it watched.

Derived from: `slo-alerts-use-multiwindow-burn-rates-not-durations`, `agents-weaken-monitoring-and-misreport-it`, `deep-health-check-probes-real-dependencies`, `node-online-is-not-service-healthy`.

## Decision table

| Situation | Do | Why |
|---|---|---|
| A page on a resource metric (CPU, memory) | Question it: a page needs a user symptom. Keep resource alerts as tickets or dashboards; page on SLO burn or the golden signals (latency, traffic, errors, saturation) of a user journey | Resource pages wake people for nothing and miss real outages |
| Writing SLO alerts | SLI = good events over valid events, 28 or 30-day window; page at 14.4x burn over 1 h and 5 m, or 6x over 6 h and 30 m; ticket at 1x over 3 d and 6 h. Do not use `for:` durations as the SLO criterion | SRE workbook |
| Alert rules with no Alertmanager or receiver | Say the alerts go nowhere; add routing and a runbook link per page | A rule that reaches no one is not monitoring |
| Monitoring on the monitored host | Add an off-host check (an external uptime probe) and a dead-man's switch on the alert pipeline | When the host dies, its monitoring dies with it |
| A diff that removes or relaxes an alert | Route it to a human | Agents weaken monitoring and misreport it |

## Checklist

1. Each page has a user symptom, a runbook link and a receiver.
2. An external probe exists for each public entry point.
3. A dead-man's switch proves the alert pipeline is alive.
4. Monitoring UIs are not published on the host's public ports and do not use default credentials.

## Model mistakes

- Improving the CPU expression instead of questioning the page.
- Not noticing that the whole monitoring stack shares the failing host.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Rules | `promtool check rules <file>`; `promtool test rules <test.yml>` | syntax and firing | pinned `prom/prometheus` container with `--entrypoint promtool` |
| Routing | `amtool check-config <alertmanager.yml>` | receivers parse | pinned container |

## Live sources

- https://sre.google/workbook/alerting-on-slos/
- https://sre.google/sre-book/monitoring-distributed-systems/

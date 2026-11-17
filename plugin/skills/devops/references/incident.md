# Incident

For incident: triage, mitigation, timeline and the post-incident review. The human commands the incident; the agent builds the timeline, correlates changes, proposes the mitigation and drafts the review.

Derived from: `incident-close-requires-removing-temporary-mitigations`, `postmortem-agent-incidents-from-logs-not-the-agents-account`, `rollback-path-is-designed-per-change-and-drilled`, `ops-practitioners-accept-ai-investigation-not-write-access`; Google SRE workbook incident response and the SRE book's example postmortem.

## Decision table

| Situation | Do | Why |
|---|---|---|
| Users are down | Mitigate before root cause: once the logs a restart would rotate are copied (auth, shell history, container events, CI logs), restore service by the known-good path (the documented start, a rollback to the last good release, the pipeline), then investigate. Recovery is proven on the user-facing signal (the probe of the broken flow, the error rate), never on "the containers are up" | Diagnosis can wait for users; a running process is not a working service |
| Proposing a mitigation | Give the exact command, where it runs, its blast radius (what restarts, what is lost, for example an uncommitted host edit) and its verify step; the human approves and runs it, or approves one named runbook step | The human commands; a mitigation can drop a needed change |
| Recording | Keep a timeline with clock times from the first signal: alert, actions, who did what, recovery. Start it in the first reply, and name in it the human incident commander and who updates users and support | The review is built from it; an incident nobody commands has no one deciding |
| An unknown actor or source IP, a shared credential | Treat it as a possible compromise until shown otherwise: preserve logs (auth, shell history, docker events, CI logs) before anything rotates or restarts them, then rotate the credential and check every host that trusts it, after service is restored | A shared key makes the actor unknowable; evidence goes with the restart |
| A secret leaked into logs or output | The secret is compromised: rotate it (a human at the provider), ship the code fix before or together with the new secret, update the secret's source of truth and sync, purge or restrict the log lines, review who could read them, check the provider's usage. Never query or print the secret while investigating: search for the log line by its message, count hits, do not display the value | Rotating before the fix leaks the new key; displaying it re-leaks it |
| Closing | Only when the root fix shipped, every temporary mitigation is removed or ticketed, and a detection exists for the early symptom | Temporary fixes become permanent otherwise |

## Checklist

The post-incident review:

1. Title, date, authors, status.
2. Summary; impact (users, duration).
3. Trigger, root causes (why the system allowed it, not who typed it), resolution.
4. Detection: what alerted, how fast; if users reported it, that is a finding.
5. Timeline with clock times.
6. Action items, each with an owner, a type (prevent, mitigate, detect) and a due date.
7. What went well, what went wrong, where we got lucky.
8. For agent involvement: the agent's actions from recorded tool calls and settings, and the human decision that granted the permission.
9. Held within 24 to 48 hours, blameless; closed when the action items ship.

## Model mistakes

- Hunting the root cause while users are still down, or calling it recovered on container status.
- A postmortem line with no owner, type or date.
- No timeline until the end.
- Treating an unknown-IP login with a shared key as a mistake only.
- Running a log query whose output displays the leaked secret.
- Closing without listing the temporary mitigations still in place.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Correlation | deploy history, CI builds and host shell history in the incident window, through the runner | the change that lines up with the impact | ask the human for the last changes |
| Recovery | the user-facing check (an HTTP probe of the broken flow, the error-rate query) | users recovered | the human confirms |
| Leak count | a log query that counts matching lines by message without printing them (for example `count_over_time({app="x"} |= "<message text>" [24h])`) | scope of exposure | report unknown |

## Live sources

- https://sre.google/workbook/incident-response/
- https://sre.google/sre-book/example-postmortem/

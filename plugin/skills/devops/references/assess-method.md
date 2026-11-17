# Assess method

For assess: audit a project's infra against a live framework or benchmark, with evidence-ranked findings. The domain content comes from the other references; this file is the procedure and the output shape.

Derived from: `review-against-the-live-framework-with-canonical-ids-only` (AWS's `aws-well-architected-review` skill: live framework, canonical ids only, five statuses, impact by likelihood, calibration), `devops-standards-drift-check-the-version-before-citing`.

## Decision table

| Step | Do | Why |
|---|---|---|
| Scope | Name the workload, its criticality (low, standard, critical) and what was read. Calibrate: single-region and single-node are findings for "critical", not automatically for "low" | Manufactured critical findings bury real ones |
| Framework | Fetch the framework or benchmark this run (Well-Architected pillar pages, the CIS benchmark version a scanner implements). Cite only ids read this run; otherwise say "Cannot Determine" and what data is needed | Recalled ids are wrong or from another version |
| Shared CI or deploy code | When one pipeline setup serves several products (one shared deploy library, separate stacks), write one finding per shared cause that lists the affected products as the shared files name them, with the fix in the shared code; give a status per product only where the products differ, as `Not Implemented (A), Partially Implemented (B)` | One fix closes a shared cause, and repeating it per product inflates the count |
| Status per item | Exactly one of Implemented, Partially Implemented, Not Implemented, Not Applicable, Cannot Determine, per item, or per product where a shared finding's products differ | Separates "absent" from "not looked at" |
| Evidence | Each finding cites `path:line`, a command output, or "based on description"; each unknown names the read that would settle it | A finding without evidence is an opinion |
| Ranking | Rank by impact (Minor, Moderate, Severe) times likelihood (Low, Medium, High), and write both words next to each finding, with one line of why | Severity labels alone hide the reasoning and cannot be challenged |
| Team drift | Compare the written team standard with the practised one (`team-standards.md`, the project's `devops-standards.md`) and report the mismatch as a question, not a verdict. When the project has no `devops-standards.md`, offer to draft it | The team picks the side |

## Checklist

The assess output:

1. Scope, criticality, what was read, what was not.
2. Findings table: id, title, status, impact, likelihood, evidence, fix, verify command.
3. Unknowns, each with the read that would settle it.
4. Top three actions by risk removed per effort.
5. Questions for the team.

## Model mistakes

- Severity labels without impact and likelihood.
- Citing a Well-Architected or CIS id that was not fetched this run.
- Treating "not found in the files given" as "not implemented".
- Reporting one shared CI cause once per product, or one status for products that differ.
- A short review that covers a subset and reads as complete; say what was out of scope.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Framework ids | fetch the pillar or benchmark page; quote the id with its title | the id exists in the current version | "Cannot Determine" |
| Host benchmark | `lynis audit system`, `usg audit <profile>` or `ssh-audit`, with the benchmark version they implement stated | a scanner, not memory, scored it | report not scanned |
| Live state | runner reads (`live-sources.md`) | the finding is current | mark from files only |

## Live sources

- https://docs.aws.amazon.com/wellarchitected/latest/framework/ (pillars and best-practice ids)
- https://www.cisecurity.org/cis-benchmarks (benchmark versions; Ubuntu 24.04 is v2.0.0 as of the June 2026 update, checked 2026-11-17)

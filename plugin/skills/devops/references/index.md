# Reference index

Which reference to read, by mode and by the stack the project map declares. Route by the map's `deploy` block (runtime, CI, cloud, hosting); when the map declares no stack, detect it from the repository files and say which files decided it, or ask. Never assume a stack.

Provider and stack files cover AWS, Docker Swarm and Compose behind Traefik, Jenkins, GitHub Actions, AWS Amplify, Vercel, GCP Cloud Run, Kubernetes with Helm, Terraform/IaC, and OWASP web perimeter controls. Other providers and stacks (Azure, Cloudflare, Netlify, GitLab CI, other GCP services) get their own files, in the same five sections, when a project needs them; until then, say the stack has no reference and apply only the stack-neutral files.

## Decision table

| File | Kind | Modes | Read when |
|---|---|---|---|
| `team-standards.md` | stack-neutral | all | always first; it says how to read `<profile>/projects/<map>/devops-standards.md` or draft it |
| `live-sources.md` | stack-neutral | all | before stating a version, default, id or price |
| `validators.md` | stack-neutral, rows per tool | build, review | before calling an artifact valid |
| `assess-method.md` | stack-neutral | assess | every assess |
| `architecture-method.md` | stack-neutral, AWS examples | design | every design |
| `incident.md` | stack-neutral | incident | every incident |
| `operate.md` | stack-neutral | operate | every operate run: the runner forms, the writes, the prod refusals and the report |
| `observability-and-alerts.md` | stack-neutral, Prometheus examples | assess, review, build | monitoring or alert changes |
| `swarm-and-docker-host.md` | stack: Docker Swarm, Compose, Traefik | assess, build, review, operate | the map declares Swarm or Compose |
| `cicd-and-supply-chain.md` | stack: Jenkins, GitHub Actions, AWS Amplify | build, review, operate | the map declares Jenkins, GitHub Actions or Amplify, or any pipeline change |
| `web-perimeter-owasp-2025.md` | stack-neutral, edge/WAF/ingress/HITL scripts | assess, design, build, review | proxy, WAF, TLS, CORS/headers, egress SSRF, or HITL secret script changes |
| `terraform-and-iac.md` | stack: Terraform / OpenTofu | design, build, review, operate | the repository holds `.tf` files or IaC state/module changes |
| `aws-iam-backup-and-dr.md` | provider: AWS | assess, design, review, operate | the map declares AWS, or any backup question |
| `vercel.md` | stack: Vercel | operate, review | the map declares Vercel |
| `gcp-cloud-run.md` | provider: GCP Cloud Run | incident, operate, review | the map declares Cloud Run |
| `kubernetes-and-helm.md` | stack: Kubernetes, Helm | review, build, assess | the map declares Kubernetes or Helm, or the repository holds a chart or manifests |

## Checklist

1. Name the stack the map declares, or the files that showed it.
2. Read `team-standards.md`, then the project's `devops-standards.md` if it exists.
3. Read the mode's method file, then the stack and provider files that match.

## Model mistakes

- Applying a Swarm, AWS or Vercel rule to a project that runs another stack.
- Skipping the project's standards note.

## Validators

The file names above exist in this folder; a missing file is reported, never guessed.

## Live sources

- The project map's `deploy` block.

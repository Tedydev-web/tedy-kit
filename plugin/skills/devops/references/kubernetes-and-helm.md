# Kubernetes workloads and Helm charts

For review, build and assess on Kubernetes manifests and Helm charts. It holds what a no-reference run got wrong; probes, PDBs, secrets, image tags, security contexts and config checksums were already handled and are assumed.

Derived from: `review-against-the-live-framework-with-canonical-ids-only`; the Kubernetes Pod QoS doc (checked 2026-11-17).

## Decision table

| Situation | Do | Why |
|---|---|---|
| `resources: {}` or no requests | Say the pod is QoS BestEffort, evicted first under node pressure and scheduled with no reservation. Propose starting numbers, labelled to tune from metrics (for example `requests: {cpu: 250m, memory: 256Mi}`, `limits: {memory: 512Mi}`), never only "set requests" | A reviewer who names no number leaves the author with nothing to apply |
| Writing a finding | Every finding names its file and key or line (`values.yaml:21 pdb.minAvailable`); a missing field names the file and the object it belongs in (`templates/deployment.yaml`, `spec.template.spec.containers[0].securityContext`) | The author fixes what is located, and skips the rest |

## Checklist

1. Each workload has requests and a memory limit, with numbers.
2. Every finding carries a file and a key or line.

## Model mistakes

- "Set requests and limits from metrics" with no starting values and no QoS consequence.
- Findings for missing fields with no file or object.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Chart | `helm lint <chart>`; `helm template <release> <chart> -f <values> \| kubeconform -strict -summary` | the chart renders to schema-valid objects | `kubectl apply --dry-run=server -f -` against a non-prod cluster |
| Change against the cluster | `helm diff upgrade <release> <chart> -f <values>` (helm-diff plugin) | what the install changes | `helm upgrade --dry-run` |

## Live sources

- https://kubernetes.io/docs/concepts/workloads/pods/pod-qos/ (BestEffort pods are evicted first; checked 2026-11-17)
- https://github.com/yannh/kubeconform (`-strict`, `-summary`) and https://github.com/databus23/helm-diff (`helm diff upgrade`), checked 2026-11-17

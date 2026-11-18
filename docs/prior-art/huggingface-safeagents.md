---
name: huggingface/safeagents
pinned: https://github.com/huggingface/safeagents/tree/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: guardrails, security
use-when: guarding agent tool calls at the model API boundary (undeclared tools, exfiltration to hosts the user never named, attacks on the guard itself), or rolling out a new guard in observe mode first
verdict: IMPLEMENTED
stars: 349 (created 2026-10-28)
---

# huggingface/safeagents

Python proxy between harness and model API. Each response's tool calls are reviewed before the harness sees them, in this order: self-protection, request policy (undeclared tool, host from nowhere), atif-scan detectors, optional judge. A flagged call is replaced, or only logged under `--log-only`, which the README recommends as the first step. Screen row confirmed. Self-protection was added after an RFC showed the agent could stop the proxy or switch it to log-only (issue #21, PR #33).

## Evidence
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/guard.py#L16 "Undeclared tools and hosts from nowhere are blocked outright."
  - note: lines 17-19 add atif-scan findings at or above `block_severity` as blocks, and send milder findings to an optional judge, else log only.
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/guard.py#L120 "Self-protection runs first and outside the scanner, so a plugin allowance,"
  - note: line 121 finishes "which only excuses atif-scan findings, cannot lift it"; `review` runs self-protection, then policy, then the scanner (L122-L129).
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/policy.py#L89 "The request without the model's own turns: a host the model wrote earlier"
  - note: assistant messages are dropped from the context the host rule searches (L91-L97).
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/policy.py#L104 "return "undeclared tool""
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/policy.py#L121 "appears nowhere in the conversation"
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/selfprotect.py#L16-L17 "by default nothing stops the agent from turning the proxy off, putting it in log-only mode"
  - note: L20 says these checks run before the policy and scanner, on raw and JSON-decoded arguments.
- https://github.com/huggingface/safeagents/blob/dcf38e0a911d6e6a53966d46ecf1d9d6b86e3c01/src/safeagents/cli.py#L78 "report flagged calls without changing responses"
  - note: this is the `--log-only` flag; L153 sets `block=not args.log_only`.

## Issues and changelog
- https://github.com/huggingface/safeagents/issues/27 "`Policy.check` matches the **raw** JSON argument string. The tool runs on the **decoded** value."
  - Broke: `https://evil.example.com` passed the host rule. Fixed: `call_text` decodes every JSON string value before matching (policy.py#L60-L63).
- https://github.com/huggingface/safeagents/issues/21 "The proxy guards the agent but not itself."
  - Broke: the agent could switch the proxy off, put it in log-only mode, edit the journal and excuse detectors. Fixed: PR #33 self-protection, checked before every other rule and not excusable by a plugin.
- https://github.com/huggingface/safeagents/issues/28 "Any other shape is forwarded unchanged, with no warning, no block and no monitor entry."
  - note: still open; tool-call shapes outside Chat Completions and Anthropic Messages fail open silently.

## Lessons
- A guard must refuse calls that would weaken the guard itself (stop it, switch it to observe, edit its log), checked before every other rule: touches plugin/gates/profile-guard-gate.mjs:18-29 (guards Claude settings and profile config) and docs/adr/0027-dev-runs-the-app-review-converges-and-gates-may-observe.md:24 (`observe` mode) and plugin/lib/profile-config.mjs:45-47 (ownership gates may never observe); overlap; cost low.
- Match on the decoded value the tool will run, not the raw wire string: touches plugin/lib/shell-segments.mjs:21-59 (`splitParts` resolves quotes and backslash escapes before gates match words); overlap; cost low.
- A host the model itself wrote earlier is not sourced; only user and tool turns count: touches plugin/lib/infra-classify-tools.mjs:106-116 (`classifyHttp` classifies curl/wget only against mapped API bases and returns null for any other host); gap for egress to unmapped hosts; cost medium.
- Start a new guard in log-only and flip it to block once quiet: touches docs/adr/0027-dev-runs-the-app-review-converges-and-gates-may-observe.md:24-25 (new gates may observe, ownership gates enforce); overlap; cost low.
- Fail loudly on input shapes the guard cannot parse instead of passing them (open #28): touches plugin/lib/hook-io.mjs:52 (deny path) and the hooks' `onFailure: "block"` in plugin/hooks/hooks.json:7; overlap (a crashing kit gate blocks); cost low.

---
name: Cygnux-Labs/Tracekit-box
pinned: https://github.com/Cygnux-Labs/Tracekit-box/tree/a561ec14f208d875f2ece91944c3afe3756bf407
license: MIT
studied: 2026-11-18
channel: github
domains: security, infra
use-when: isolating an agent job with no network, host-bound placeholder secrets, and a decision on every egress and file write
verdict: IMPLEMENTED
stars: 42 (created 2026-10-25)
---

# Cygnux-Labs/Tracekit-box

A Go daemon boots each job in a Firecracker micro-VM. The VM config has no network interface, only drives and vsock. Egress goes through a host proxy that swaps `tkbox_<name>_<hex>` placeholders only into HTTPS requests, only to bound hosts, and only in the bound header. Each egress is asked of the Tracekit signer first, then the allowlist, then a person, and the decider fails closed. `tkbox apply` asks the signer about every file write. It refuses agent-config and CI files unless `--allow-sensitive` is set. The screen row holds as wiring. The signer and the offline bundle check are external: they live in the `tracekit` binary, which this repo calls, fails closed on, and does not contain (`bundle.go` shells out to `tracekit verify`). The model-call door was not read and stays unverified.

## Evidence
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/internal/vmm/firecracker.go#L369-L380 "step{"/vsock", fcVsock{GuestCID: m.spec.GuestCID, UDSPath: m.vsock}},"
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/internal/egress/secret.go#L349-L361 "reason: fmt.Sprintf("secret %s is not bound to this host", r.Name),"
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/internal/daemon/decider.go#L49-L69 "return egress.Verdict{Reason: "the Tracekit signer did not answer, so nothing leaves the box (fail closed): " + err.Error()}, nil"
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/internal/daemon/apply.go#L98-L105 "refuses files that steer the next run"
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/internal/daemon/patch.go#L653-L666 "lower := apfsFold.Replace(strings.ToLower(strings.Map(hfsIgnored, p)))"
- https://github.com/Cygnux-Labs/Tracekit-box/blob/a561ec14f208d875f2ece91944c3afe3756bf407/cmd/tkbox-runs/bundle.go#L23-L28 "// verify runs `tracekit verify run.tkb --trust run.trust.json --json` in dir and accepts only an intact, final run:"

## Issues and changelog
- https://github.com/Cygnux-Labs/Tracekit-box/pull/24 "`tkbox apply` wrote a box's changes to coding agents' config and instruction files without --allow-sensitive"
  - Broke: a box could write `.claude/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json` and others back to the host, and the next host run would read them. Fixed: `isSensitive` lists them at any depth, flags a symlink placed where a sensitive dir would be, and folds APFS look-alikes and HFS+-ignored code points before matching (`.cl‌aude/x`, `AGENTS﻿.md`). An independent review approved it.

## Lessons
- A path guard on a case-insensitive checkout must fold case and drop ignorable code points before it matches, or `.Claude/` or a zero-width variant slips past: touches plugin/lib/pushed-claude-settings.mjs:4-5 (case-sensitive git pathspec globs); likely gap, untested on macOS APFS; cost low.
- Agent config and instruction files written by an agent steer the next run, so treat them as sensitive like CI workflows: touches plugin/agents/reviewer.md:35 (the kit reads them as data) and plugin/lib/pushed-claude-settings.mjs:42-45 (settings files only); partial overlap; `.mcp.json`, `CLAUDE.md` and `AGENTS.md` edits are not gated; cost low.
- A placeholder secret bound to host, header and HTTPS gives a refusal that says exactly what to change: touches plugin/gates/tracker-token-gate.mjs:19 (one fixed refusal reason); overlap in style; the binding is a gap that docs/adr/0029-devops-role-boundary-is-credentials.md:47 deliberately leaves outside kit code (credential scoping is drafted for admins), and :170 lists "a token copied to a file and used with `curl`" as unbounded, which is exactly what a placeholder closes; cost high.
- If the decision service cannot record an approval, nothing leaves, and the refusal says so: touches plugin/gates/tracker-token-gate.mjs:122-123 (deny-on-error); overlap; cost low.

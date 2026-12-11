---
name: vercel-labs/portless
pinned: https://github.com/vercel-labs/portless/tree/3c0b980c9122a5dd987aa1fc35cb775a0952b0a4
license: Apache-2.0
studied: 2026-12-11
channel: github
domains: infra, testing
use-when: dual-stack IPv4/IPv6 port availability probing, PID-reuse tombstones, and deciding between .localhost proxies and named real-domain slot pools
---

# vercel-labs/portless

Portless assigns dynamic local ports behind a `.localhost` reverse proxy, probing all four loopback/wildcard addresses (`127.0.0.1`, `::1`, `0.0.0.0`, `::`) to detect hidden IPv4/IPv6 listeners and recording dead-owner tombstones to defeat PID reuse. Issue #58 documents that strict OAuth/callback providers reject `.localhost` domains, showing why named real-domain slot pools are required for OAuth/Mini-App flows.

## Evidence
- https://github.com/vercel-labs/portless/blob/3c0b980c9122a5dd987aa1fc35cb775a0952b0a4/packages/portless/src/routes.ts#L54-L66 "for (const host of ["
- https://github.com/vercel-labs/portless/blob/3c0b980c9122a5dd987aa1fc35cb775a0952b0a4/packages/portless/src/routes.ts#L107-L114 "/** Set when a write keeps this record after its owner died, so a reused PID cannot make it active again. */"

## Issues and changelog
- https://github.com/vercel-labs/portless/issues/58 "Google's OAuth console does not accept"
  - Broke: Strict OAuth and Mini-App webhook providers reject `.localhost` callback domains. Fixed: closed with guidance that providers requiring public TLDs need real-domain routing rather than `.localhost`.

## Lessons
- Probe all four bind hosts (`127.0.0.1`, `::1`, `0.0.0.0`, `::`) before claiming a local port so IPv4-only and IPv6-only listeners cannot collide silently: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.
- Pair local ports with user-configured named slot pools (`<profile>/runtime-pools.json`) carrying real HTTPS tunnel URLs and per-slot metadata instead of forcing a `.localhost` reverse proxy: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.

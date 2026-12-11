---
name: dmno-dev/varlock
pinned: https://github.com/dmno-dev/varlock/tree/590cf73e60ae90bd994ce2fe83907847a9d07da9
license: MIT
studied: 2026-12-11
channel: github
domains: security, guardrails, infra
use-when: letting AI coding agents inspect environment configuration and run commands without exposing secret values in model context or transcripts
---

# dmno-dev/varlock

Varlock separates `.env` schemas from secrets using `@env-spec` annotations, provides `varlock load --agent` to print resolved configuration with `@sensitive` values redacted for AI tools, and executes child processes via `varlock run -- <cmd>` with log redaction.

## Evidence
- https://github.com/dmno-dev/varlock/blob/590cf73e60ae90bd994ce2fe83907847a9d07da9/README.md#L18-L22 "> AI-safe .env files: Schemas for agents, Secrets for humans."
- https://github.com/dmno-dev/varlock/blob/590cf73e60ae90bd994ce2fe83907847a9d07da9/README.md#L83-L93 "If you need to pass resolved env vars into another process, you can run:"

## Issues and changelog
- https://github.com/dmno-dev/varlock/issues/1360 "Adds a warning when a non-sensitive item resolves to a URL with a password in it"
  - Broke: URLs marked non-sensitive can still embed userinfo passwords into logs and diagnostics. Fixed: open tracking issue to detect embedded credentials in URLs.
- https://github.com/dmno-dev/varlock/pull/1359 "Plugin errors can forward text from an underlying library that echoes a credential back."
  - Broke: runtime library errors echoed credentials into `varlock load` output. Fixed: merged PR scrubbing sensitive values from resolution errors.

## Lessons
- Default-sensitive classification that separates safe structural config (ports, booleans, credential-stripped URIs) from redacted secrets lets agents reason about `.env` without reading plaintext values: touches plugin/lib/env-safe.mjs:1; gap; cost low.
- Always parse and strip userinfo credentials and sensitive query params from connection URIs even on non-sensitive-looking keys, and scrub error messages as well as stdout: touches plugin/lib/env-safe.mjs:1; gap; cost low.

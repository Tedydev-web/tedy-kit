---
name: renovatebot/renovate
pinned: https://github.com/renovatebot/renovate/tree/2fc142d54ed67c75f1ae6515400f48ecc5ee8d34
license: AGPL-3.0
studied: 2026-11-16
channel: github
domains: platform, product-pm
use-when: you put several hosts or trackers behind one interface and let some of them lack an operation
---

# renovatebot/renovate

A dependency-update bot that runs on GitHub, GitLab, Bitbucket, Gitea and more. Every host is a module under `lib/modules/platform/<name>/` implementing one `Platform` interface; operations a host cannot do are optional members, and the caller checks for them.

## Evidence
- https://github.com/renovatebot/renovate/blob/2fc142d54ed67c75f1ae6515400f48ecc5ee8d34/lib/modules/platform/types.ts#L245 "export interface Platform {"
- https://github.com/renovatebot/renovate/blob/2fc142d54ed67c75f1ae6515400f48ecc5ee8d34/lib/modules/platform/types.ts#L257 "getVulnerabilityAlerts?(): Promise<VulnerabilityAlert[]>;"

## Lessons
- One interface per kind of host, with optional members for what not every host supports, keeps the core free of host names. Touches plugin/lib/tracker.mjs and plugin/trackers/; taken as the tracker port with optional runtime functions.

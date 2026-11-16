---
name: git-bug/git-bug
pinned: https://github.com/git-bug/git-bug/tree/f48b4e439c39189b30c5772fda93b3bf9fa4198d
license: GPL-3.0
studied: 2026-11-16
channel: github
domains: platform, product-pm
use-when: you bridge one local model of work items to several external trackers
---

# git-bug/git-bug

A distributed issue tracker stored in git, with bridges to GitHub, GitLab, Jira and Launchpad. A bridge that cannot export simply has no exporter, and the core returns a named "not supported" error instead of failing deep inside.

## Evidence
- https://github.com/git-bug/git-bug/blob/f48b4e439c39189b30c5772fda93b3bf9fa4198d/bridge/core/bridge.go#L418 "if exporter == nil {"
- https://github.com/git-bug/git-bug/blob/f48b4e439c39189b30c5772fda93b3bf9fa4198d/bridge/core/bridge.go#L419 "return nil, ErrExportNotSupported"

## Lessons
- A missing capability is the absence of a member plus one named refusal at the call site, not a separate manifest. Touches plugin/lib/tracker.mjs; taken: the `none` adapter has no runtime, and status scripts say so in one line instead of failing.

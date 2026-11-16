---
name: github/spec-kit
pinned: https://github.com/github/spec-kit/tree/2ee2b1e8005905db05f5717300a469b3068b908f
license: MIT
studied: 2026-11-16
channel: github
domains: agent-skills, product-pm
use-when: an agent kit must stay tracker-neutral while some projects add a tracker
---

# github/spec-kit

GitHub's spec-driven development kit for coding agents. The core names no tracker; the GitHub issues integration is an optional extension, and presets change how existing commands behave.

## Evidence
- https://github.com/github/spec-kit/blob/2ee2b1e8005905db05f5717300a469b3068b908f/docs/presets/overview.md#L6 "Extensions add capabilities; presets change how existing"

## Lessons
- Capability (a tracker pack) and process (how a project uses it) are separate layers. Touches plugin/trackers/ and the map's `tracker.flow`; taken: the pack holds tracker facts, the map holds the project's process, the profile rules hold the user's policy.

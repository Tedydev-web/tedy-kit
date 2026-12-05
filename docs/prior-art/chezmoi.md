---
name: twpayne/chezmoi
pinned: https://github.com/twpayne/chezmoi/tree/f887d2a3a8094101d73089668dcfc241a101d40b
license: MIT
studied: 2026-12-05
channel: github
domains: release, platform, governance
use-when: you synchronize compiled host configurations and plugin bundles across developer machines and detect manual drift without fragile nested symlink farms
---

# twpayne/chezmoi

Studied on 2026-12-05 at `f887d2a3` while designing `plugin/lib/host-sync.mjs` and `plugin/lib/tedy-cli.mjs` (`tedy init` and `tedy sync --check`). `chezmoi` compares `actualContentsSHA256` on disk against desired target-state SHA256 hashes and persisted state rather than relying on nested symlinks into source checkouts.

## Evidence
- https://github.com/twpayne/chezmoi/blob/f887d2a3a8094101d73089668dcfc241a101d40b/internal/chezmoi/targetstateentry.go#L233-L237 "if actualContentsSHA256 == contentsSHA256 {"

## Lessons
- Record SHA256 hashes of deployed host files (`<state>/target-hashes.json`) and verify both file integrity and T3 provider links in `tedy sync --check`: touches `plugin/lib/host-sync.mjs:21` and `plugin/lib/tedy-cli.mjs:109`; gap closed in ADR 0071; low cost.

---
name: titanwings/distilly
pinned: https://github.com/titanwings/distilly/tree/0afc45c29c360ba7bc8260f1bb0bf34e9155f4fa
license: MIT
studied: 2026-12-18
channel: github
domains: research, agent-skills
use-when: you screen primary sources mechanically and reject generic hub URLs, challenge pages, or ungrounded synthesis
---

# titanwings/distilly

Studied on 2026-12-06 and re-verified on 2026-12-18 at `0afc45c2`. Source-grounded skill distillation toolkit whose `tools/research/quality_check.py` rejects generic landing/search URLs (`GENERIC_URL_PATHS`) and counts primary-source markers, contradictions, and explicit gaps before accepting a draft.

## Evidence
- https://github.com/titanwings/distilly/blob/0afc45c29c360ba7bc8260f1bb0bf34e9155f4fa/tools/research/quality_check.py#L13-L20 "GENERIC_URL_PATHS = {"

## Issues and changelog
- Automated research pipelines silently accept generic hub/index URLs (`/`, `/search`, `/topic`, `/video`, `/article`) as primary sources unless URL specificity is verified mechanically before accepting a citation.

## Lessons
- Reject generic non-specific landing/search URLs mechanically via `isGenericNonSpecificUrl` (`plugin/lib/prior-art-sweep.mjs`) before accepting a web or social hit as a primary source: touches `plugin/lib/prior-art-sweep.mjs`; gap closed in ADR 0076; low cost.
- Not taken: `merge_markdown_patch` clobber semantics and persona distillation; `tedy-kit` uses explicit structured cards verified by `prior-art-verify.mjs`.

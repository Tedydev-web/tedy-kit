---
name: titanwings/distilly
pinned: https://github.com/titanwings/distilly/tree/0afc45c29c360ba7bc8260f1bb0bf34e9155f4fa
license: MIT
studied: 2026-12-06
channel: github
domains: research, agent-skills
use-when: you screen primary sources mechanically and reject generic hub URLs, challenge pages, or ungrounded synthesis
---

# titanwings/distilly

Studied on 2026-12-06 at `0afc45c2`. Source-grounded skill distillation toolkit whose `tools/research/quality_check.py` rejects generic landing/search URLs (`GENERIC_URL_PATHS`) and counts primary-source markers, contradictions, and explicit gaps before accepting a draft.

## Evidence
- https://github.com/titanwings/distilly/blob/0afc45c29c360ba7bc8260f1bb0bf34e9155f4fa/tools/research/quality_check.py#L13-L20 "GENERIC_URL_PATHS = {"

## Issues and changelog
- Automated research pipelines silently count HTTP-200 HTML bot-challenge pages or retracted preprints as valid primary hits unless response bodies and retraction flags are verified at ingest time.

## Lessons
- Reject non-Atom HTML-200 arXiv responses (`<!DOCTYPE html>` challenge pages) and `is_retracted: true` OpenAlex works in `prior-art-sweep.mjs`: touches `plugin/lib/prior-art-sweep.mjs:230`; gap closed in ADR 0076; low cost.

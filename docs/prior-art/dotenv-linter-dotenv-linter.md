---
name: dotenv-linter/dotenv-linter
pinned: https://github.com/dotenv-linter/dotenv-linter/tree/68abff5e1c0644651aec83618632d5a941fa1827
license: MIT
studied: 2026-11-19
channel: github
domains: infra, testing
use-when: env files must be compared key by key, or linted for duplicates and ordering
---

# dotenv-linter/dotenv-linter

A Rust linter for `.env` files that can also diff the keys of two env files. Studied for ADR 0033 because a key diff between files is the established shape of an env drift check; it compares files with files, not the names code reads with an example.

## Evidence
- https://github.com/dotenv-linter/dotenv-linter/blob/68abff5e1c0644651aec83618632d5a941fa1827/README.md#L130 "In addition, `dotenv-linter` can compare `.env` files with each other and output the difference between them:"

## Lessons
- A file-to-file key diff misses a name the code reads that no env file lists yet.

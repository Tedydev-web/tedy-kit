---
name: cskwork/ssh-llm-connect
pinned: https://github.com/cskwork/ssh-llm-connect/tree/7df8a0f62d5fae3b9bdfc96d1985b92bd6aeb023
license: MIT
studied: 2026-12-27
channel: github
domains: guardrails, infra
use-when: you want to see how a read-only mode over ssh treats curl
verdict: REFERENCE
stars: 0 (created 2026-05-18)
---

# cskwork/ssh-llm-connect

A shell script for agents that runs commands on several servers and has a mode that only reads. Read on 2026-12-27: the function that checks a command in that mode.

## Evidence
- https://github.com/cskwork/ssh-llm-connect/blob/7df8a0f62d5fae3b9bdfc96d1985b92bd6aeb023/bin/connect.sh#L98 "BLOCK: curl write method (POST/PUT/PATCH/DELETE or -o/-O)"
- https://github.com/cskwork/ssh-llm-connect/blob/7df8a0f62d5fae3b9bdfc96d1985b92bd6aeb023/bin/connect.sh#L84 "output redirect disallowed in readonly mode"

## Issues and changelog
- none (no issue and no pull request on 2026-12-27)

## Lessons
- `curl` is a read only while it sends nothing and writes no file. Touches plugin/lib/infra-classify-host-forms.mjs; gap closed there; cost: one function.
- A pattern over the whole text misses letters that stand together: by the text of its rule `curl -sX POST` goes through. So does `curl -d a=1`, because the pattern names `--data` and not `-d`. The kit had the first gap for Jenkins and Cloudflare. Touches plugin/lib/infra-classify-tools.mjs; gap closed by reading the letters one by one.

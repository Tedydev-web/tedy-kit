---
name: kaminski-dev/dk-agent-kit
pinned: https://github.com/kaminski-dev/dk-agent-kit/tree/1af4a8a9210add7af9809cea6f54c2191ed145ea
license: MIT
studied: 2026-12-26
channel: github
domains: guardrails
use-when: you judge a push that stands behind a branch switch in the same command, clean up worktrees that hold ignored files, or weigh what one more guard rule costs
verdict: IMPLEMENTED
stars: 0 (created 2026-10-10)
---

# kaminski-dev/dk-agent-kit

One person's Claude Code setup: a `PreToolUse` guard of 2,244 lines in Python for Bash, a push gate that runs the checkout's own tests, a clean-up of merged worktrees, and a case matrix taken from real incidents. Read on 2026-12-26: the README, the functions of the guard that follow a branch switch, the list of shapes it leaves out on purpose, issue 162 and the pull request that closed it.

## Evidence
- https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/README.md#L16 "one that may not have run leaves both branches possible"
- https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/plugins/dk-guard/scripts/guard-bash.py#L1043-L1045 "None for one the guard cannot read. A switch replaces the branch when the"
- https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/README.md#L16 "since `git worktree remove` deletes ignored files without asking"
- https://github.com/kaminski-dev/dk-agent-kit/blob/1af4a8a9210add7af9809cea6f54c2191ed145ea/.out-of-scope/unhit-guard-shapes.md#L7 "one guard issue took 13 commits, four review rounds and 81 findings, while its own replay over 84,159 past calls changed no verdict"

## Issues and changelog
- https://github.com/kaminski-dev/dk-agent-kit/issues/162 "A call that switches that checkout to main and then pushes is judged by the old branch, so it passes"
  - Broke: `git checkout main && git push` was judged by the branch the checkout was on before the command. Fixed: in pull request 220, merged as the pinned commit; a switch in front of `&&` replaces the branch, any other adds its branch to the possible ones, and a name the guard cannot read asks.

## Lessons
- A push is judged by the branch the checkout will be on when it runs, and a switch that may not have run leaves two branches possible. Touches plugin/gates/git-gate.mjs (`pushRisk`); gap closed; cost: a small reader of `checkout`, `switch`, `branch -m`, `symbolic-ref` and `rebase`.
- A clean-up of worktrees keeps one that holds ignored files, because git deletes them without a word. Touches plugin/gates/git-gate.mjs (`sharedLocalState`); gap closed for `plans/` only; their list of folders that may go is not needed for that.
- A shape that no past command hit is written down and left out. Touches plugin/skills/advisor/references/kit-and-model-evolution.md; overlap with the replay on real commands; cost none.

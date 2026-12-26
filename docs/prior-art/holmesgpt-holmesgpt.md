---
name: HolmesGPT/holmesgpt
pinned: https://github.com/HolmesGPT/holmesgpt/tree/0075c46b02737230c01892eed41b365e27b7b441
license: Apache-2.0
studied: 2026-12-27
channel: github
domains: guardrails, infra
use-when: you let an agent run some shell commands without a question and have to say which arguments turn such a read into a write
verdict: REFERENCE
stars: 4237 (created 2024-05-30)
---

# HolmesGPT/holmesgpt

An agent that looks into incidents, a sandbox project of the CNCF. Read on 2026-12-27: the list of commands its shell tool may run without a question, the rules for their arguments, and the pull request that brought those rules.

## Evidence
- https://github.com/HolmesGPT/holmesgpt/blob/0075c46b02737230c01892eed41b365e27b7b441/holmes/plugins/toolsets/bash/command_arg_rules.py#L3-L5 "Prefix allow-listing validates only a command's *name*."
- https://github.com/HolmesGPT/holmesgpt/blob/0075c46b02737230c01892eed41b365e27b7b441/holmes/plugins/toolsets/bash/command_arg_rules.py#L103 "a 2nd positional is an output file,"
- https://github.com/HolmesGPT/holmesgpt/blob/0075c46b02737230c01892eed41b365e27b7b441/holmes/plugins/toolsets/bash/command_arg_rules.py#L15 "are intentionally NOT in the builtin"
- https://github.com/HolmesGPT/holmesgpt/blob/0075c46b02737230c01892eed41b365e27b7b441/holmes/plugins/toolsets/bash/common/default_lists.py#L5 "read-only commands safe on the CLI and in containers"

## Issues and changelog
- https://github.com/HolmesGPT/holmesgpt/pull/2388 "could still be asked to write a file or launch another program through certain argument forms"
  - Broke: a command on the list of reads was let through by its name, also when an argument made it write a file or start a program. Fixed: a rule for each of `find`, `sort` and `uniq`, with shortened long options and joined short ones, and a question when an argument is a variable or a substitution.

## Lessons
- A list of names is not enough; every program on it needs a look at the options that write. Touches plugin/lib/infra-classify-host-forms.mjs; gap closed there; cost: one line for each program.
- An argument that is not written out cannot be judged. Touches the same file; gap closed: such a word counts as a change for every program that has an option which writes.
- Not taken: `hostname` and `date` without a rule. Both change the machine when they get a name or a time.

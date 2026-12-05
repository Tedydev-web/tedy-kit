# 0064: Deferred host writes, duplicate flags, SSH secrets and context-mode paths are held, and pure reads pass

Status: accepted 2026-12-04 (user decisions: the five-line plan approved as "Duyệt trọn bộ 5 phần"; `dev` pushes a branch and opens a draft PR by default per rule 5; release `v0.39.0` once CI and `public-scan` pass). Amends [ADR 0022](0022-one-approval-per-publish-at-the-command-prompt.md), [ADR 0056](0056-the-gates-close-four-measured-routes-and-record-a-fifth-as-a-limit.md) per its recount rule (decision 7), [ADR 0060](0060-host-pull-request-and-issue-writes-are-refused-and-three-read-forms-pass.md) decision 1, and [ADR 0062](0062-a-text-shown-through-the-hosts-send-to-user-tool-counts-as-shown.md) decision 1.

## Context

A full audit of the kit at `9e48f81f` (post-`v0.38.1`) paired with four days of live `gate-log.jsonl` rows (`2026-12-01` to `2026-12-04`, over 3,200 rows) and mechanical reproductions found six boundary gaps and two sources of false holds:

1. **Deferred MCP `tool_call` in T3 Code.** T3 Code exposes `tool_search` and `tool_call` eagerly and runs optional tools, pull request and issue writes and `send_to_user` included, through `mcp__t3-code__tool_call` with `{ name, arguments }`. `host-write-gate.mjs` matched `input.tool_name` only, so `mcp__t3-code__tool_call` carrying `pull_request_create`, `pull_request_merge` or `comment_on_issue` passed unchecked, and its `deny` log rows omitted `reason`. Conversely, `publish-quote-gate.mjs` matched `mcp__t3-code__send_to_user` only, so a body shown through `mcp__t3-code__tool_call` with `name: "send_to_user"` did not count as shown.
2. **Duplicate and dangling runner flags.** `infra-gate.mjs` checked the first `--preview` value and returned `null` on class `M`, while `infra-run.mjs` overwrote `flags.preview` with the last `--preview` and accepted an odd-length flag list. Passing `--preview <M-hash> --preview <unquoted-P-or-D-hash>` skipped `infra-quote`.
3. **SSH secret flag and Terraform plan cleanup.** `classifySsh` copied inner flags without `secretInArgv`, so a secret argument inside `ssh <host> "aws ssm put-parameter …"` was printed in the refusal text and written to `gate-log.jsonl`. `terraformPreview` created `<state>/infra-plans/` without `0o700` and left `.tfplan` files on disk when `terraform show -json`, JSON parsing or a later step failed.
4. **`ctx_execute_file` `path` and unanchored matchers.** `profile-guard-gate.mjs` checked `tool_input.file` only (missing `tool_input.path` on `ctx_execute_file`) and resolved uncreated files with `real()` instead of `realFile()`. `hooks.json` left the `no-comments-gate` and `tracker-token-gate` matchers unanchored.
5. **Measured false holds (`gate-log.jsonl`, `2026-12-01` to `2026-12-04`).** `profile-guard-gate` asked 116 times in four days: 80 on `infra.json` or project maps and 27 on user settings, nearly all on read-only `node -e`, `python3 -c` or `.mjs` probes (`readFileSync`, `require`, `json.load`) because `namesInCode` checked for the path string with no write or subprocess check. `git-gate` denied `gh pr edit --body … --repo`, `reviewer-gate` dropped `cd` directories across segments and missed `gh -R` and `/graphql`, `tester-gate` denied `#` comments and `git check-ignore`, and running `plugin/gates/git-gate.mjs` directly hit a `require(esm)` cycle (`gate-log-call -> infra-classify -> git-gate`) that replaced `command` with `UNCHECKED`.
6. **Eval harnesses.** In `dev` eval, `killVerdict` defaulted its kit arm name to `"kit-skill"` while `arm-launch.mjs` and `dev-eval.mjs` write `"kit"`, and `traceFacts` counted a gate- or permission-refused test command as both `testBeforeEdit` and `failSeen`. In `devops` eval, `--safe-mode` with the real `HOME` leaked user settings into 681 of 1,181 committed judge quotes.

## Decision

1. **Deferred MCP `tool_call` is judged by the tool it names.** `hooks.json` runs `host-write-gate` on `mcp__.+__tool_call` as well. When the tool ends in `__tool_call`, `host-write-gate` evaluates `tool_input.name` under the same server prefix, asks when `name` is missing or not a string, logs `reason` on every `deny`, and fails closed on an internal error. `shownSince` in `publish-quote-gate` counts `mcp__t3-code__tool_call` with `name: "send_to_user"` and a string `arguments.message` once its `tool_result` returns without error, keeping ADR 0062's `mcp__t3-code__` server restriction so other servers cannot spoof a show.
2. **Duplicate or valueless runner flags are refused, SSH secrets stay masked, `.tfplan` files are cleaned, and context-mode `path` is guarded.** `infra-run.mjs` and `infra-gate.mjs` reject duplicate flags and flags without values. `classifySsh` propagates `secretInArgv` from any inner finding. `<state>/infra-plans/` is mode `0o700` and `.tfplan` files are removed in `try/finally` on every failure path. `profile-guard-gate` checks `tool_input.path` beside `tool_input.file` and resolves guarded targets with `realFile()`. `tracker-token-gate` and `infra-secrets-gate` extract context-mode shell inputs with the same `cwd` rules as `git-gate`, and `hooks.json` anchors every matcher.
3. **Pure interpreter reads of settings, `infra.json` and project maps pass (ADR 0056 decision 7), and the `require(esm)` cycle is removed.** `MAX_COMMAND`, `strippedWords`, `unreadable` and `CTX_TOOL` move to `plugin/lib/shell-unreadable.mjs` (re-exported by `git-gate.mjs`), severing every `plugin/lib -> plugin/gates` import edge. In `profile-guard-gate`, interpreter code and non-shell `ctx_execute` code naming user settings, `infra.json`, `deploy-tiers` or `projects/` first strips balanced read-only calls (`readFileSync`, `existsSync`, `statSync`, `lstatSync`, `require`, `json.load(open(…))`, `open(…, 'r')`, `.read_text()`) whose arguments carry no assignment; if a guarded path still remains, it asks only when the code also holds a file-write, delete, copy, permission or child-process call. Shell scripts keep full command checking.
4. **Read forms and eval grading match what ran.** `git-gate` allows `--repo`/`-R` on body-only `gh pr edit` and resolves symlinks and linked worktrees in `pushExempt`. `reviewer-gate` tracks `cd` across segments, strips `-R`/`--repo` and refuses `/graphql` in `ghVerdict`, and allows `git check-ignore`; `tester-gate` skips `#` comments. `dev` eval `killVerdict` defaults to `"kit"` and `traceFacts` ignores unexecuted/refused commands; `devops` eval runs under an isolated `HOME` outside the operator's home directory with explicit `--setting-sources ""` and `--strict-mcp-config`.

## Consequences

- T3 Code's deferred PR and issue writes meet the same refusal as direct MCP tool names, and deferred `send_to_user` shows count for `publishQuote` and `infra-quote` without opening `shownSince` to other MCP servers.
- Read-only `node` and `python3` probes over `settings.json`, `infra.json` and `projects/*.json` no longer ask, while code that names a guarded path alongside any write or subprocess call still asks. Code that mutates a guarded file through an unlisted native addon or dynamic property access stays outside the text check, as ADR 0056 already records.
- Direct `node plugin/gates/git-gate.mjs` runs log the redacted command instead of `UNCHECKED` and print nothing on `stderr`.

## Prior art

- Claude Code documentation, Hooks reference (public docs, studied 2026-12-04, via web)
  - https://code.claude.com/docs/en/hooks "MCP tools follow the naming pattern"
  - Lesson: a wrapper MCP tool such as `tool_call` hides the target tool name inside `tool_input.name`, so a matcher and gate keyed only on `tool_name` miss deferred calls.
  - Taken: `hooks.json` matches `mcp__.+__tool_call`, and `host-write-gate` and `publish-quote-gate` read the inner tool name and arguments. Not taken: trusting non-`t3-code` servers for `send_to_user`.
- tedy-kit ADR 0056 (MIT, studied 2026-12-04, via local)
  - docs/adr/0056-the-gates-close-four-measured-routes-and-record-a-fifth-as-a-limit.md:29 "A row for a call that only reads or looks something up is a false hold, and it narrows or removes its rule."
  - Lesson: the settings and project-map code rules lacked `writesInline`'s write-call check and produced 107 asks in four days on read-only probes.
  - Taken: strip balanced read-only calls and require a write or subprocess call when interpreter code names settings, `infra.json` or `projects/`. Not taken: removing settings or map checks on interpreter code altogether.
- tedy-kit ADR 0060 (MIT, studied 2026-12-04, via local)
  - docs/adr/0060-host-pull-request-and-issue-writes-are-refused-and-three-read-forms-pass.md:18 "The gate refuses the tool when its name holds a write verb"
  - Lesson: the verb check works identically on `tool_input.name` once `tool_call` unwraps the inner tool name.
  - Taken: reuse the same subject, read-verb and write-verb sets on unwrapped `tool_call` names and log `reason` on every denial.
- tedy-kit ADR 0062 (MIT, studied 2026-12-04, via local)
  - docs/adr/0062-a-text-shown-through-the-hosts-send-to-user-tool-counts-as-shown.md:14 "a tool of another server with the same name ending, AskUserQuestion, thinking and every other tool input still do not count."
  - Lesson: `send_to_user` trust is bound to the `t3-code` server prefix, whether called directly or through `mcp__t3-code__tool_call`.
  - Taken: accept `mcp__t3-code__tool_call` with `name: "send_to_user"` and reject `mcp__other__tool_call`.

no social prior art: 2026-12-04 reddit: "claude code hook mcp deferred tool_call pull_request"; x: "PreToolUse hook deferred MCP tool_call"

position: enforcement-gates conforms

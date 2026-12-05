# 0060: Host pull request and issue writes are refused, and three read forms pass

Status: accepted 2026-12-01 (user decisions: the gate batch of the plan for the remaining audit batches, approved at the prompt with the other four, one release after all five; "Chặn và chỉ sang lệnh gh" for the host's pull request tools). Reverses the user decision of 2026-11-25 to add no gate on these tools until their first call was counted. The question that led to decision 1 did not say so; told afterwards, the user chose on 2026-12-01 to keep the block ("Giữ chặn"). The recount set for 2026-12-02 now counts this gate's refusals and reads each for a false hold. Amended in decision 1 by [ADR 0064](0064-deferred-host-writes-duplicate-flags-ssh-secrets-and-ctx-paths-are-held-and-pure-reads-pass.md) (deferred `ToolSearch` / `tool_call` host write routes).

## Context

An audit of the kit on 2026-12-01, re-checked on v0.36.2, found four gaps.

- A host can give the agent its own MCP tools that write to GitHub. T3 Code's `pull_request_create`, `pull_request_merge`, `pull_request_review`, `comment_on_issue` and `set_issue_state` are examples, and T3 tells the agent to use them instead of `gh`. No hook row matched them. The gates that keep a PR a draft, make it point at its work item, and hold a publish until the user sees the quoted text all read `gh` and the kit's scripts, so none applied to this route.
- `git config --get core.hooksPath` was refused as unreadable, because the gate refused any `git config` that names an `alias.` or `core.` key, read or write alike.
- `node -e` code that read `.github/workflows` was refused, because the gate refused interpreter code holding the letters `github` anywhere.
- A command no gate can read was refused by the git gate and by the infra gate, and each wrote a log row, so every such refusal counted twice.

## Decision

1. **A host write to a pull request or an issue is refused.**
   - A hook row matches MCP tools whose name holds `pull_request`, `issue`, `review` or `comment`.
   - The gate refuses the tool when its name holds a write verb (create, merge, update, review, respond, comment, set, add, close and the like) and no read verb (read, list, get, search, view, show, find).
   - The refusal names the command the gates check: `gh pr create --draft`, `github-write.mjs`, `gh pr merge`, and the tracker reference's script.
   - Input the gate cannot read asks.
2. **A `git config` read of an alias or core key passes.** `--get`, `--get-all`, `--get-regexp`, `--list`, the `get` and `list` subcommands, and a key with no value are reads. A value, `--add`, `--unset`, `--replace-all`, `--edit`, the `set` and `unset` subcommands, and every `-c alias.` or `-c core.` stay refused.
3. **A `.github` path is not GitHub.** Interpreter code is refused when it names `gh`, or `github` anywhere once each `.github` path (after a space, a quote, a bracket, `=`, `,` or `/`, and before `/`, a quote, a space, `)` or `,`) is set aside.
4. **A refusal is logged once.** When the infra gate refuses a command only because no gate can read it, it still refuses, but it writes no log row, because the git gate refuses the same command and logs it.
5. **Kept refused, with a test each:** a config write chained after a read, `-c core.hooksPath=…`, an alias set through `--git-dir`, `api.github.com`, `github.com` and an enterprise `api.github.<host>` in interpreter code, `gh` in interpreter code, a `githubToken` word, `GITHUB_TOKEN`, and a `.github` read next to a GitHub call.

## Consequences

- In T3 Code an agent that follows the host's advice meets a refusal and goes to `gh`. That costs one call each time. The host's PR reading tools still work.
- The refusal text speaks of a pull request, an issue, a review or a comment, so it also fits a tracker's comment tool, which the same words match.
- A host tool named outside these words, such as one that pushes files, is not matched. A tool named with a read verb and a write verb passes, because a read verb wins.
- The gate trusts the tool name. The hooks docs advise basing trust on the server's `source`; this gate only decides by what the tool does, so the source does not change the answer.
- Code that reaches GitHub with no `github` or `gh` in its text, such as an Octokit call with no URL, still passes the interpreter rule, as before.
- Counts that read the gate log by hook see each unreadable refusal under `git-gate` only from this release on.

## Prior art

- Claude Code documentation, Hooks reference (public docs, studied 2026-12-01, via web)
  - https://code.claude.com/docs/en/hooks "MCP tools follow the naming pattern"
  - https://code.claude.com/docs/en/hooks "matches any tool whose name starts with"
  - https://code.claude.com/docs/en/hooks "Base trust decisions on `source` rather than on `name`"
  - Lesson: a `PreToolUse` matcher reaches MCP tools by name pattern across servers, and the docs warn that the name says nothing about who defined the server.
  - Taken: one row that matches the PR and issue words of any server, and a decision by the verb in the tool name. Not taken: a decision by server source, since a write by a trusted host still skips the kit's gates.

- tedy-kit git gate (MIT, studied 2026-12-01, via local)
  - plugin/gates/git-gate.mjs:105 "const CONFIG_READ = /^(?:--get(?:-all|-regexp|-urlmatch)?|-l|--list)$/;"
  - Lesson: the gate already told a config read from a write for push keys and did not use it for alias and core keys.
  - Taken: the same read test for alias and core keys. Not taken: letting a config write of a core key ask instead of refuse.

no social prior art: 2026-12-01 reddit: "claude code hook block mcp github create pull request tool"; x: "PreToolUse hook block MCP pull request merge tool"

position: enforcement-gates conforms

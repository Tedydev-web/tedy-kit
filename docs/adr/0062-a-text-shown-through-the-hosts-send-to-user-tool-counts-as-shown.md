# 0062: A text shown through the host's send_to_user tool counts as shown

Status: accepted 2026-12-02 (user decisions: "Gate tính send_to_user", then the five-line plan approved as "Duyệt cả 5 dòng"). Amends [ADR 0022](0022-one-approval-per-publish-at-the-command-prompt.md), whose publish-quote gate counted only text blocks of the main thread's replies. Keeps ADR 0022's one approval per publish, at the command's permission prompt. Held until a live check showed that prompt in T3 (Context), then confirmed by the user on 2026-12-02: no typed go word in a new prompt, the approval method left to best practice, for publish, merge and release. Amended by [ADR 0064](0064-deferred-host-writes-duplicate-flags-ssh-secrets-and-ctx-paths-are-held-and-pure-reads-pass.md) (decision 1) and [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) (replaces the command permission prompt with `[AP-<8hex>]` `AskUserQuestion` / `ask_question` grants while keeping `send_to_user` quote counting).

## Context

- On 2026-12-01 two sessions in T3 Code met 5 publish-quote refusals in three turns, all of the kind "no part of it is in the chat". In none of them were the comment bodies shown anywhere: one turn held 567 characters of status text, one held no text, and the third sent a summary through T3's `send_to_user` tool that did not contain the bodies. This change would have passed none of the five.
- T3 Code tells the agent that text written before a tool call may reach the user only as a one-line summary, and to use `send_to_user` for what the user must read in full. The gate trusted exactly the channel the host says may be cut, and ignored the one it says is shown as written.
- The agents then ended the turn with the bodies in the final reply and asked the user to type "đăng" (post). The next turn passed the gate, and git-gate returned `ask` for the command (25 publish-batch asks in the gate log since 2026-12-01). Both sessions ran in `bypassPermissions` mode. A live check on 2026-12-02 in a T3 thread in the same mode found that a `permissions.ask` rule (`gh pr merge --help`) and a hook `ask` (a dry-run push to `main`) each raised a T3 approval request that held the call until the user answered it: 2.3 s and 3.5 s, against 0.2 s and 0.95 s for the same commands without an ask. The user saw the prompts. The publish command matches a kit ask rule, so the typed word was most likely a second approval on top of the prompt. The user asked for the earlier flow back.
- The infra gate's preview check (infra-quote) reads the same function, so a devops preview in T3 had the same gap.

## Decision

1. **A `send_to_user` message counts as shown.** `shownSince` adds the `message` of each `mcp__t3-code__send_to_user` call since the draft's last change whose tool result is in the transcript without an error. A call with no result yet, a failed call, a tool of another server with the same name ending, AskUserQuestion, thinking and every other tool input still do not count. publishQuote and infra-quote both read it.
2. **The pages say how to use it.** `decision-points.md` gains a rule: where the host shows text before a tool call only as a summary, show each item's line and full text through `send_to_user`, each body whole in one call of at most 4,000 characters, then run the command in a later message of the same turn. The user is never asked to type a word to publish, merge or release: each command's own prompt is its approval. `draft-format.md`, devops `operate.md`, pm `comment-channels.md`, the devops skill and both refusal texts say the same.
3. **The approval stays at the command.** The user asked for an approval with no typed word and left the method to best practice. Agent SDKs hold a tool call that needs approval and ask about that call itself, so the kit keeps ADR 0022's prompt on the command. It does not bring back an AskUserQuestion approval that a gate would have to tie to a later command, the answer mode ADR 0022 removed.

## Consequences

- In T3 a publish is one approval again: the show, then the command and its prompt, in one turn. The pages, not the gate, stop the typed word, since the gate change would have passed none of the five refusals; this holds once a T3 publish has run it.
- Merge and release already take their approval at the command's prompt, through a hook ask: git-gate's for `gh pr merge`, profile-guard's for `release.mjs`. The hook path rests on four live asks in one T3 thread, one from git-gate and three from profile-guard. The rule path, which the publish command takes, is documented for the Agent SDK and was seen once live.
- A body longer than 4,000 characters cannot be shown through one call. Each body must sit whole inside one message, so such a body must still go in a reply text block.
- The gate trusts T3's tool name and its result, not what the screen drew. A host that names a show tool differently is not covered until it is added.
- The hooks docs say the transcript may lag the conversation. A show made in the same turn can, rarely, be missing when the gate reads; the refusal then names it, and running the command again is the fix.

## Amended 2026-12-03, after the first T3 publish

The first tracker publish in T3 after the release did not hold. Two turns ended after the preview with a request to type "ok", once after `publish-batch.mjs --summary` and once after the tracker preview alone; the publish ran only after the user typed it in a third turn. Neither turn called `send_to_user` or AskUserQuestion, and the new start date and a source mismatch were asked in prose. The rule in `decision-points.md` never reached the model: it read that page in pieces after the output was cut, and no line of the transcript holds the rule. The Stop nudge that turns a prose question into AskUserQuestion skipped every session that was not the CLI, so it passed 583 of 606 stops in the gate log, all from T3. Replayed through the new decision on transcripts since 2026-11-15, 42 of 5,956 T3 turns previewed a kit write and ended without running it, and 20 of them were followed by a typed go.

1. **A turn that previews a kit write and ends without running it is nudged.** The Stop hook compares the last preview (`openproject.mjs preview`, `github-write.mjs … --dry-run`, `publish-batch.mjs … --summary`) with the last publish attempt (`publish-batch.mjs … --shows|--moves`, `openproject.mjs apply`, a `github-write.mjs` write) in the turn, in Bash and in context-mode shell code. A later preview gets additional context: ask an open decision with AskUserQuestion, show each item (through `send_to_user` in T3), run `--summary`, then its `--shows`; end as it is only for a draft-only request, a hold, or a question this turn left unanswered. An attempted publish counts, so a "No" at the prompt is not nudged, and an AskUserQuestion after the preview does not excuse the unrun publish.
2. **The prose-question nudge runs in T3 Code too** (user decision 2026-12-03, "Bật cho T3"). Other non-CLI entrypoints stay skipped, since nobody answers a headless run. Replayed, it would have fired on 449 of the 5,956 T3 turns, against 309 of 6,004 CLI turns where it already runs.
3. **The pages name it where the model reads them.** The pm publish step asks open decisions first and shows through `send_to_user`; review-pr's names `send_to_user`; the pm row and the tracker style row that read as "the user says to create" now say the command's prompt is the approval.

Consequences: the nudge is additional context, not a block, and `stop_hook_active` keeps it to once per stop. A T3 delegate child is likely to carry the same entrypoint, which the hook input cannot tell apart (not checked), so a child that ends on a prose question may be nudged too; delegates do not publish, so the publish check does not reach them.

## Prior art

- Claude Code documentation, Hooks reference (public docs, studied 2026-12-02, via web)
  - https://code.claude.com/docs/en/hooks "The transcript file is written asynchronously and may lag the in-memory conversation"
  - Lesson: a hook that checks what the user saw reads a file that can trail the turn by a message, so a check that needs a fresh show must tolerate a rare miss.
  - Taken: the show and the command go in separate messages, and a refusal names what is missing so a rerun settles a lag. Not taken: waiting or polling inside the gate.

- Claude Agent SDK documentation, Permissions (public docs, studied 2026-12-02, via web)
  - https://code.claude.com/docs/en/agent-sdk/permissions "for confirmation, even in `bypassPermissions` mode"
  - Lesson: in a host built on the Agent SDK, a matching ask rule hands the call to the host's approval callback even in bypass mode, so the kit's publish prompt reaches the user in a T3 thread that runs in that mode.
  - Taken: the command's prompt stays the one approval in T3. Not taken: an in-turn question as a substitute for it.

- OpenAI Agents SDK, Human-in-the-loop guide (public docs, studied 2026-12-02, via web)
  - https://openai.github.io/openai-agents-js/guides/human-in-the-loop/ "If approval is required and no decision is stored yet, the tool call does not execute."
  - Lesson: an agent SDK binds the approval to the tool call itself, held before it runs, not to an earlier chat answer the runtime must match to a later call.
  - Taken: the approval stays on the command. Not taken: an AskUserQuestion approval tied to the command by its summary line.

- tedy-kit ADR 0022 (MIT, studied 2026-12-02, via local)
  - docs/adr/0022-one-approval-per-publish-at-the-command-prompt.md:19 "counts only text blocks of the main thread's replies since the draft's last change"
  - Lesson: the gate's rule was written for a terminal where every reply text block is drawn in full; it assumed the host shows text the same way everywhere.
  - Taken: the same since-last-change window and the same exclusions, with one more channel the host draws verbatim. Not taken: counting any tool input.

no social prior art: 2026-12-02 x: "T3 Code send_to_user tool text before tool call summary"; youtube: "claude code hook check transcript user saw message before tool call"

position: enforcement-gates conforms

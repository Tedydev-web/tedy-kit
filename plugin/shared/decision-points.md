# Decision points

How every `/tedy:*` skill hands a decision to the user. The user's rules say when to ask; this file says how. The user never has to type a command. Options cover the usual answers, and the "Other" field takes a free value when one is needed.

## Asking

- Write the short analysis in the reply first: what you found, the options, and which one you recommend and why. The question then refers to analysis the user has already seen.
- One `AskUserQuestion` call per topic, 1–4 questions per call, 2–4 options per question, header at most 12 characters.
- The recommended option comes first with `(Recommended)` in its label. Every option description states its consequence: what happens next and what it costs.
- Options come from what you found (draft numbers, PR numbers, file paths, map values), not from generic placeholders. The automatic "Other" field is where the user pastes a URL, a path or a sentence; mention that in the question when a free value is expected.
- Use `multiSelect: true` only when choices are independent, such as which draft comments to drop.
- A subagent cannot ask. The skill asks, then passes the answer on.
- When the user's answer settles a point that could come back (a source conflict resolved, a review comment cut, a rebut claim declined, a reconcile or pm gap dismissed), record it right after with `review-calibration.mjs record`, as `<plugin>/shared/standing-decisions.md` says, and name the item in the reply. A recommended option taken on a timeout is not the user's answer and is not recorded.
- On the user's yes to running another role's skill, run it in this session through the Skill tool (`tedy:dev`, `tedy:reconcile`, `tedy:setup`, `tedy:pending`, `tedy:pm`, `tedy:review-pr`, `tedy:tester`, `tedy:devops`) and follow it from its first step; never ask the user to type the slash command themselves. Without that yes, name the skill and ask first.
- Publishing is never asked with `AskUserQuestion`. Lint the text. For a review post, run `github-write.mjs post <draft> --dry-run --repo <owner/repo>` from the reviewed repo and fix every refusal it prints before the show: it rechecks the lint, the PR head, the PRD and SPEC quotes word for word, the comments already on the PR and the pins, and writes nothing, so its prompt, if one comes, approves no publish. `reply` and `edit` take no `--dry-run` (only `post` and `pr-body` do), so their lint is the check. Then show in the reply's own text, for each item the command publishes, one line naming where it goes, such as `PR #965 · 3 comments (head 788ac98f)`, `WP #21298 · comment` or `Figma <file> · reply`, then its full text verbatim: each review comment as `` **1.** `path:line` `` on its own line, then its body exactly as in the draft, the sentence and the PRD quote's `> ` lines as they are, with no added blockquote level or other wrapping; a ```` ```text ```` fence around a body is allowed. Below the items put the lint's `warning:` lines, if any. Leave out the command line, the `pinned:` and `notice:` lines and any job or card path: the permission prompt shows the command. Show the text in a message that ends with the `publish-batch.mjs <batch.json> --summary` call, which writes nothing, and run the publish command in a later message of the same turn: the transcript is written asynchronously, so text in the command's own message may not be on disk yet when the publish-quote gate reads it. Its permission prompt (the kit's `permissions.ask` rules, or a git-gate ask) is the one approval (ADR 0022), so the reply is what the user reads. A "No" at the prompt with a typed note, or a request in chat, is how the user rewords, trims or holds: edit, lint, show it again and run again.
- Where the host shows text written before a tool call only as a summary (T3 Code), show each item's line and full text through `send_to_user` instead, each body whole in one call of at most 4,000 characters, then run the command in a later message of the same turn. The gates count a `send_to_user` message that returned without an error as shown. Never end the turn to ask the user to type a word to publish, merge or release: each command's own permission prompt is its one approval.
- Every kit write goes out through `publish-batch.mjs`, all writes of one turn in one batch, so every client's prompt shows what is published and the user approves the turn once. Write `batch.json` with the Write tool: `{ "items": [["github-write.mjs", "reply", "<pr>", "<comment id>", "--body-file", "<file>", "--repo", "<owner/repo>"], …] }`, each item the write command the skill names, without `node` and the path (any `github-write.mjs`, tracker CLI (its reference names it), `figma-comments.mjs`, `gdoc-comments.mjs` or `doc-comment-file.mjs` write; apply verbs keep `--apply`). Run `node <plugin>/scripts/publish-batch.mjs <batch.json> --summary`, which writes nothing and prints one summary line and the command; quote every item's full text as above in the message that runs `--summary`, then, in a later message, run that command, `publish-batch.mjs <batch.json> --shows "<the summary line>"`, unchanged. The script and git-gate refuse a `--shows` that is not the batch's summary. It runs the items in order, each with its own checks, and stops at the first that fails, naming the items that ran.
- When a kit write is refused, fix what its refusal names (its last line names the check that refused: `refused by github-write`, `refused by pins`, `refused by publish-batch`), quote the text again and run the command again. On a `publishQuote` or `github-write` refusal, do all of it in the same turn: fix what the refusal names, rerun the dry run where one exists, show the corrected text as above with a new `--summary` run, then, in a later message, run the `--shows` command that `--summary` printed, since the summary can change with the text. Text shown earlier in the same turn counts, once it is in a message before the command's and while its draft or body file is unchanged: an edit discards every earlier show of that file, so after a fix show every body of the file again, not only the fixed one. End the turn and wait for the user only when the fix changes what a comment means, and say what changed. Never change the kit's approval settings (`profile.mjs publish-approval`) to get past a refusal.
- A write, a merge or a status move is reported as done only from its command's output, after it ran; text before the command says what it will do, never that it is done.
- Plan mode has its own approval flow; no menus there.

## Approval modes

`gates.approvals` in the profile config sets how often a skill stops for the user (ADR 0035). It is `standard` when unset, and SessionStart names it when it is anything else. A config the kit cannot read counts as `strict`.

- `standard`:
  - Ask only for what the user must decide: a source conflict, a scope cut, an approach that is costly to undo, another role's work. Put every open decision of the turn in one `AskUserQuestion` call.
  - Never ask before a command whose own permission prompt approves it (a publish batch, a push to an integration branch, a merge, `release.mjs`), except in `strict` mode below. The reply shows what the command does, and the prompt is the one approval.
  - Decide small, local, reversible choices yourself and say in the reply what you chose and why.
  - A finished unit of work ends with its summary and one recommended next step, written as a statement rather than a question, not a menu.
- `strict`: everything above, and also the next-step menu below, and one question before a push, a PR, a merge or a release.
- `light`: everything in `standard`, but questions are asked only for a source conflict or a scope cut. A batch whose every item only sets a tracker item's status or assignee runs as `publish-batch.mjs <batch.json> --moves "<the summary line>"` with no prompt; `--summary` prints that form when it applies. Every other publish still has its prompt.

## Labels

Headers and option labels in the skills are keys such as `next.header` or `run.all`. `node <plugin>/scripts/labels.mjs` prints each key with its label in the user's chat language (`language.chat` in the profile config); put the label in the question verbatim, never the key.

## The next step

In `standard` and `light`, a completed unit of work (a draft written, a review posted, a reconcile table produced) ends with its summary and one line naming the recommended next step and its consequence, written as a statement rather than a question; the user types the next request. In `strict` it ends with one question, header `next.header`:

1. The recommended next step, with its consequence (for example "Review PR #712, the next one waiting on the user").
2. One real alternative drawn from the current state.
3. `next.stop`: end the turn with a summary of at least 80 characters that names what was done and what is pending.

Skip the menu or the line when the user's request already named the next step.

## When the question times out

- Local, reversible choice: take the recommended option and open the next reply by naming the choice taken while the user was away (the user's rules may give the exact words).
- Publishing under the user's name, push, PR, merge, a scope cut: do nothing; list it as pending at the top of the next reply.
- Next-step menu: stop with the summary of at least 80 characters.
- Under Remote Control a question never times out and the session waits for the user. Do not ask there for a decision that should not wait: write it as a draft under `plans/drafts/` (`pending.mjs stub "<the question>"`), which `/tedy:pending` lists, and go on with the work that does not depend on it.

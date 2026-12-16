# Decision points

How every `/tedy:*` skill hands a decision to the user. The user's rules say when to ask; this file says how. The user never has to type a command. Options cover the usual answers, and the "Other" field takes a free value when one is needed.

## Presenting results

Lead with the outcome or blocker. Put the strongest evidence beside it, then the uncertainty that could change the decision. Respect the requested format, required approvals and exact quotes. Keep a status or SHA to one line. A coding task about charts alone needs no illustration.

Choose the form from the reader's next action without waiting for a request to visualize. Keep simple answers in text. For a richer reply read `<plugin>/shared/visual-replies.md` and use `studio.mjs reply` when it fits. A custom view is welcome for an unfamiliar task. Give one view one job. Put the decisive caveat outside every expandable section.

- Use labeled metrics for independent numbers, a short list for findings, parallel cards for concepts and status rows for separate decisions with reasons. Show a score only on a defined scale with its basis. Use a local checklist for personal tracking, expandable answers for selective reading and a control for a genuine what-if. A checkmark never grants approval or proves work done.
- Chart numeric trends over time with lines and compare amounts with bars from zero. Label units, source, period, denominator and series directly. Use a table for exact lookups or qualitative trade-offs. With incompatible samples or missing data, explain the gap and withhold the ranking.
- Diagram a dependency, handoff or failure path when it clarifies where to act. Show actual QA captures at matching states, mark missing evidence, and label mockups. Use working controls only for actions the reader can take locally. Keep the conclusion readable without interaction.
- For a visual in T3 use `html_preview` + `html_render`. Check the same self-contained HTML at phone and reply widths in light and dark, including labels, values, overflow, console and missing images. Fix errors, then render the checked page at its measured height (80–2000 px). Pass large files by absolute path. If too tall, preview a compact view and link the full report. Confirm the attachment. Keep sensitive data out. Never open a browser or server just to show it.
- If either tool is unavailable or blocked, deliver the conclusion in text with the values or a table and link any local report. State what could not be displayed. A request for a portable PNG or standalone file gets that file. Avoid repeating the entire visual in prose.

## Asking

- Write the short analysis in the reply first: what you found, the options, and which one you recommend and why. The question then refers to analysis the user has already seen.
- One `AskUserQuestion` call per topic, 1–4 questions per call, 2–4 options per question, header at most 12 characters.
- The recommended option comes first with `(Recommended)` in its label. Every option description states its consequence: what happens next and what it costs.
- Options come from what you found (draft numbers, PR numbers, file paths, map values), not from generic placeholders. The automatic "Other" field is where the user pastes a URL, a path or a sentence; mention that in the question when a free value is expected.
- Use `multiSelect: true` only when choices are independent, such as which draft comments to drop.
- Ask only frontier questions whose answers do not depend on an unanswered earlier question in the same card, wait for running read-only scouts to finish before asking so factual discoveries never ask the user what code already answers, and treat design-choice answers as inputs to the plan rather than approval to skip plan sign-off or `[AP-<8hex>]` gates.
- A subagent cannot ask. The skill asks, then passes the answer on.
- When the user's answer settles a point that could come back (a source conflict resolved, a review comment cut, a rebut claim declined, a reconcile or pm gap dismissed), record it right after with `review-calibration.mjs record`, as `<plugin>/shared/standing-decisions.md` says, and name the item in the reply. A recommended option taken on a timeout is not the user's answer and is not recorded.
- On the user's yes to running another role's skill, run it in this session through the Skill tool (`tedy:advisor`, `tedy:dev`, `tedy:reconcile`, `tedy:setup`, `tedy:pending`, `tedy:pm`, `tedy:review-pr`, `tedy:tester`, `tedy:devops`) and follow it from its first step; never ask the user to type the slash command themselves. Without that yes, name the skill and ask first.
- One-way external writes use a single `AskUserQuestion` action grant `[AP-<8hex>]` instead of raw shell popups (ADR 0067; kit scripts carry zero `permissions.ask` rules). Lint the text. For a review post, run `github-write.mjs post <draft> --dry-run --repo <owner/repo>` from the reviewed repo and fix every refusal it prints before the show: it rechecks the lint, the PR head, the PRD and SPEC quotes word for word, the comments already on the PR and the pins, and writes nothing, so it approves no publish. `reply` and `edit` take no `--dry-run` (only `post` and `pr-body` do), so their lint is the check. Then show in the reply's own text, for each item the command publishes, one line naming where it goes, such as `PR #965 · 3 comments (head 788ac98f)`, `WP #21298 · comment` or `Figma <file> · reply`, then its full text verbatim: each review comment as `` **1.** `path:line` `` on its own line, then its body exactly as in the draft, the sentence and the PRD quote's `> ` lines as they are, with no added blockquote level or other wrapping; a ```` ```text ```` fence around a body is allowed. Below the items put the lint's `warning:` lines, if any. Leave out the command line, the `pinned:` and `notice:` lines and any job or card path. Show the text in a message that ends with `publish-batch.mjs <batch.json> --summary`, which writes nothing and already pre-stages and prints `Approval token: [AP-<8hex>]` for `--shows` batches (do not run a redundant `outbox.mjs stage --` for the same batch; reserve `outbox.mjs stage --cmd "<command>"` for non-batch one-way doors or multi-command bundles): the transcript is written asynchronously, so text in the command's own message may not be on disk yet when the publish-quote gate reads it. For a moves-only batch in `standard` or `light`, run `--moves` directly in a later message of the same turn. For a `--shows` batch, ask once with `AskUserQuestion` including `[AP-<8hex>]` in the question text (option 1 `(Recommended)` approves, option 2 trims, rewords or holds); once `PostToolUse` mints the one-use SHA-256 grant, run the printed `--shows` command verbatim in a later message of the same turn (no `cd <other-dir>;`, `$(...)`, or redirect wrappers that change its fingerprint). An edit or hold choice, or a request in chat, is how the user rewords, trims or holds: edit, lint, show it again, stage a fresh `[AP-<8hex>]` and run again.
- Where the host shows text written before a tool call only as a summary (T3 Code), show each item's line and full text through `send_to_user` instead, each body whole in one call of at most 4,000 characters, before asking `[AP-<8hex>]` and running the command in a later message of the same turn. For multi-item batches exceeding 4,000 characters, send whole items across consecutive `send_to_user` calls (`<= 3,800` characters per call); only when a single body itself exceeds 4,000 characters, split it on a newline boundary across consecutive `<= 3,800`-character `send_to_user` calls without inserting part headers or ellipses inside the body so `publish-quote-gate` matches the joined stream verbatim. The gates count a `send_to_user` message that returned without an error as shown. Never end the turn to ask the user to type a word to publish, merge or release: when the user's own prompt already asked to `merge #<n>`, `ready #<n>` or `release vX.Y.Z`, `gate-dispatch.mjs` lets that command run directly with no extra question; otherwise stage `[AP-<8hex>]` and ask once with `AskUserQuestion` (for `infra-run.mjs run` on `dev` or `staging`, an option naming `30 min` grants a 30-minute environment lease).
- Every kit write goes out through `publish-batch.mjs`, all writes of one turn in one batch, so the user reviews the turn once. Write `batch.json` with the Write tool: `{ "items": [["github-write.mjs", "reply", "<pr>", "<comment id>", "--body-file", "<file>", "--repo", "<owner/repo>"], …] }`, each item the write command the skill names, without `node` and the path (any `github-write.mjs`, tracker CLI (its reference names it), `figma-comments.mjs`, `gdoc-comments.mjs` or `doc-comment-file.mjs` write; apply verbs keep `--apply`). Run `node <plugin>/scripts/publish-batch.mjs <batch.json> --summary`, which writes nothing and prints one summary line, the command, and (for `--shows`) its pre-staged `Approval token: [AP-<8hex>]`; quote every item's full text as above in the message that runs `--summary`, then, in a later message, run `publish-batch.mjs <batch.json> --moves "<the summary line>"` directly when `--summary` printed `--moves`, or ask once with `AskUserQuestion` carrying that `[AP-<8hex>]` token and run `publish-batch.mjs <batch.json> --shows "<the summary line>"`, unchanged. The script and git-gate refuse a `--shows` or `--moves` that is not the batch's summary. It runs the items in order, each with its own checks, and stops at the first that fails, naming the items that ran.
- When a kit write is refused, fix what its refusal names (its last line names the check that refused: `refused by github-write`, `refused by pins`, `refused by publish-batch`), quote the text again and run the command again. On a `publishQuote` or `github-write` refusal, do all of it in the same turn: fix what the refusal names, rerun the dry run where one exists, show the corrected text as above with a new `--summary` run, then, in a later message, run the `--shows` command that `--summary` printed, since the summary can change with the text. Text shown earlier in the same turn counts, once it is in a message before the command's and while its draft or body file is unchanged: an edit discards every earlier show of that file, so after a fix show every body of the file again, not only the fixed one. When re-staging an edited `[AP-<8hex>]` batch or changed option, show a concise `old -> new` diff line naming exactly what changed so the user does not re-read unchanged items from scratch. End the turn and wait for the user only when the fix changes what a comment means, and say what changed. Never change the kit's approval settings (`profile.mjs publish-approval`) to get past a refusal.
- A write, a merge or a status move is reported as done only from its command's output, after it ran; text before the command says what it will do, never that it is done. When a gate holds or refuses a one-way write, tell the user plainly that local drafts and changes remain untouched and nothing was published or pushed.
- Plan mode has its own approval flow; no menus there.

## Decision Brief Cards (`D<N>`)

For non-trivial architecture, scope, or trade-off decisions (not simple yes/no confirms), put compact numbered cards (`D1`, `D2`, ...) in the analysis immediately above `AskUserQuestion`:

- **Format per card:**
  - `D<N>` + one-sentence standalone question ending in `?` (readable without scrolling back).
  - **Why it matters / Stakes if wrong:** one line naming the concrete blast radius, rework cost, or user-visible failure if the choice misses.
  - **Effort (`human / AI`):** parallel rough estimate when choices differ materially in size (e.g., `human: ~2d / AI-assisted: ~25m` vs `human: ~4h / AI-assisted: ~10m`).
  - **Scope posture** (when choosing breadth): tag options with `EXPANSION`, `SELECTIVE`, `HOLD`, or `REDUCTION` (`<plugin>/skills/advisor/references/discovery-and-elicitation.md`).
- **Verb-led options:** Start every option label with a concrete action verb naming the choice and consequence (e.g., `(Recommended) Keep flat CLI and add --live flag` instead of `Option A`).

## Mid-task escape hatches (`/aside` & `/wait-what`)

Recognize two lightweight conversational escape hatches inside any active role without resetting the task or losing context:

- **`/aside <question>`:** Answer the side question concisely in read-only mode — edit zero files, run zero mutating commands, keep the active role/branch/draft state intact, and return to the interrupted step in one closing line.
- **`/wait-what`:** Pause immediately without modifying anything and re-pitch the unclear message in **7 plain-language lines** using project business terms (`GLOSSARY.md`, zero internal jargon): (1) plain restatement of what just happened; (2) what the app user or operator actually sees; (3) active role, branch/PR, and goal; (4) what is `OBSERVED` vs `UNVERIFIED:`; (5) the single decision (if any) waiting on the user; (6) why it matters if wrong; (7) the next safe step.

## Approval modes

`gates.approvals` in the profile config sets how often a skill stops for the user (ADR 0035). It is `standard` when unset, and SessionStart names it when it is anything else. A config the kit cannot read counts as `strict`.

- `standard`:
  - Ask only for what the user must decide: a source conflict, a scope cut, an approach that is costly to undo, another role's work, or a one-way door `[AP-<8hex>]` not already requested in the user's own prompt. Put every open decision of the turn in one `AskUserQuestion` call.
  - A batch whose every item only sets a tracker item's status, assignee or accountable or updates a PR body (`github-write.mjs pr-body`) runs as `publish-batch.mjs <batch.json> --moves "<the summary line>"` with no question (`--summary` prints `--moves`, and `undo.mjs` records rollback state). Dry runs, `infra-run.mjs read`, and `project-map.mjs get` run with no question.
  - Decide small, local, reversible choices yourself and say in the reply what you chose and why.
  - A finished unit of work ends with its summary and one recommended next step, written as a statement rather than a question, not a menu.
- `strict`: everything above, plus the next-step menu below, and `--moves` is disabled so status/assignee/accountable and PR-body batches also require `[AP-<8hex>]` through `--shows`.
- `light`: everything in `standard`, and pre-build questions are asked only for a source conflict, a scope cut or a `[AP-<8hex>]` one-way door.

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

## Continuity and visual risk maps

- **Resume or prior decisions:** When the user points at earlier work, resumes a branch/PR/QA run, or references past rulings, run `node <plugin>/scripts/tedy.mjs session search "<keywords>"` and `node <plugin>/scripts/handoff.mjs list` (run `node <plugin>/scripts/handoff.mjs check <file>` before relying on a handoff).
- **Pause mid-flight:** When stopping before a draft PR, review post, reconcile report, or blocked QA run finishes, write a validated continuation draft via `node <plugin>/scripts/handoff.mjs create --slug <slug> --next "<first safe step>"` (pass `--unverified "<hypothesis>"` for any open guess so it stays separate from settled decisions).
- **Visual PR Risk Map & Inline HTML Surfaces (`/tedy:dev` step 8, `/tedy:review-pr` step 7, `/tedy:advisor`):** Whenever a change crosses the lens threshold or `domain-check.mjs scan` reports hits, run `node <plugin>/scripts/studio.mjs risk-map --repo <worktree|reviewed-repo> --base <base> --head <head> --out <path>` (add `--t3-inline` for the chat copy only) — in `/tedy:dev`, run it before removing the worktree with `--out <paths[0]>/plans/reports/dev-<yymmdd-hhmm>-<slug>-risk-map.html` (expanded absolute path outside the worktree so `git status --porcelain` stays clean), and in `/tedy:review-pr`, pass `--repo <reviewed-repo>` with `--out <report-dir>/review-<yymmdd-hhmm>-pr<n>-risk-map.html` (using `<paths[0]>/plans/reports` for `readonly` repos). Include the standalone file link beside the report and PR. Use the delivery steps above for the inline copy.
- **Native Progress Checklists (`update_steps`):** On multi-step work (`3–12` ordered steps), keep the host's live checklist synced via `update_steps` whenever exposed, without duplicating verbose step narratives in prose.

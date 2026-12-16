# Running the app

How the flow a change affects is driven in the running app after dev step 6's scripted checks pass, and who drives it (Who runs it, below); review-pr, reconcile and devops use the same recipe (Other roles, below). Tests that pass say little about a screen nobody opened or an endpoint nobody called.

## Find the recipe

The recipe belongs to the repository being changed, not the folder the session started in: a session often starts in a project folder that holds several client repositories, and dev works in a worktree. Resolve the main checkout from the worktree:

```bash
git -C <worktree> rev-parse --path-format=absolute --git-common-dir
```

The main checkout is the parent of the printed `.git` folder. The recipe is `<main checkout>/.claude/skills/verify/SKILL.md` (the file Claude Code's `verify` skill records) or `<main checkout>/.agents/skills/verify/SKILL.md` (Antigravity's workspace skills folder). Without either, the first `<main checkout>/.claude/skills/run-<name>/SKILL.md` or `<main checkout>/.agents/skills/run-<name>/SKILL.md` by name is the recipe.

## Who runs it

Dev, the tester skill, review-pr and reconcile hand the run to the `tedy:test-runner` agent, spawned in the foreground: it starts from the task and the spec in a context that never saw how the change was built. Devops runs the steps below itself, and so does any role on a host with no agent tool.

For a reported bug, include the observed sequence from tracker media, source ids and timestamps, and any coverage gaps with the task. Reproduce those states and capture fresh evidence on the target commit. Keep private reporter media out of the run report.

- Spawn it only when the main checkout has a recipe and the change has a runtime surface. The no-surface record and "Without a recipe" stay with the role.
- When the main checkout's recipe contains `ios-safari: required` and the diff affects mobile UI, include the iOS checks in dev step 6 before the PR and in every tester run. Read `<plugin>/shared/ios-safari.md`. Pass the target host and device IDs, flow, acceptance criteria and evidence directory. Before accepting the report, the caller runs `node <plugin>/scripts/evidence.mjs check <evidence folder>/evidence.json --ios`, checks both appearances for every assigned device and checkpoint, and reports blocked steps explicitly.
- When the recipe or acceptance criteria require Android Light/Dark coverage, follow `<plugin>/shared/device-session.md`. Pass the device, scenario and checkpoints. The tester uses `--android` for evidence check and build. For combined coverage add `--ios` as well. The caller rechecks the final manifest with all required flags and verifies coverage against the assignments. Ordinary Android runs keep their existing checks.
- Before spawning a tester, follow **Local environment files** below. Before spawning a signed run, the main session completes **Reusable dev values** below for the exact app, bot and dev account. Use the recipe's resolver first. Verify readability before handoff. Pass only the required entry names and the choice of stored or one-run use. Never pass secret values, delivery paths or another session's files.
- Pass: `role`, the main checkout, the worktree, its commit SHA and base SHA, the work item's text and acceptance criteria, the PRD locators and Figma nodes of the screens it touches (a spec line you pass as text goes word for word, never as a summary; number them first, as the next bullet says), the evidence folder (`plans/reports/<report name>-evidence/` beside the role's report: the agent can write files only in a folder whose name ends in `-evidence`), the report language (the map's `language.pr_review`) and `<plugin>`. Pass nothing about how the change was built: no plan, no summary of the diff, no list of what you already checked. Give it no instruction on how to build the report either: the agent adds `--repo` itself for role `dev` or `tester`, and that record is how the run counts.
- Number what you pass: every acceptance criterion and every spec line gets an id (`S1`, `S2`, …), one requirement per id. A line that lists several requirements (after a colon, joined by commas or `and`) becomes several ids, each with the words of its own part. Write the numbered list to `spec.md` in the evidence folder before the spawn, each line starting with its id, and pass that same text.
- Before the spawn and after its report, run `git -C <worktree> status --porcelain` and `git -C <worktree> rev-parse HEAD`, check that the recipe's ports are free afterwards, and confirm `evidence.html` and every file it cites still exist after process teardown. A difference outside the evidence folder means the tester changed the code under test: discard its report, restore the worktree and tell the user.
- Its last line is `Tester: <n> pass, <n> fail, <n> not-run` or `Tester: blocked: <need>`. Copy that line into the role's report unchanged, beside the evidence path.
- When it returns, open `checks.md` in the evidence folder: the build has already refused an id of `spec.md` that the file lacks, so read where each id landed. An id under `Not checked`, and any criterion or spec line with no id at all, is named first in the role's report as not covered.
- An entry under `Unclear:` is an open question, not a pass: name it first in the role's report and reply, and never sum the run up as all pass while one stands.
- A verdict is a claim about what was seen. Open the evidence report and look at the media of every `fail` before acting on it; a `fail` you find wrong is written in the report as `disputed`, with what the media shows, and goes to the user with that media: the role that built or read the code does not settle it.
- `blocked`: settle what it names with the user, then spawn a fresh tester.
- `fail` in dev: fix it in a new commit and spawn a fresh tester on that commit. For bug fixes where a baseline check is practical, the caller (`/tedy:dev` or `/tedy:tester`, never `tedy:test-runner` inside a single read-only worktree) applies **`reproduce 2x` (baseline vs patched)**: confirm the defect reproduces on the base commit (or with the fix reverted during dev's red-green-revert proof) before accepting the target-commit pass. A second run with a `fail` ends the loop: show the user both reports. A run with a `fail` leaves no app-run record and removes the branch's earlier one, so a fix is never covered by the run that found the defect or by a run before it, and a role never records `none` on a branch whose last tester run had a `fail`. In review-pr a `fail` is a finding, and in reconcile a mismatch row, each citing the evidence path.

## With a recipe

Skip this section when the change has no runtime surface (docs, types only, configuration nothing reads at run time), say so in the report and record it (The app-run record, below).

1. Read the recipe and follow it to start what it starts (dev server, local service, simulator, browser driver), on the worktree's commit, never on the main checkout's branch. Before starting any local server, run `node <plugin>/scripts/tedy.mjs runtime ps` (and `claim --pool <pool>` or `claim` when the recipe supports dynamic/pooled ports) to see what other threads and projects are running on this machine, pick a free slot/port instead of colliding, register the started server PID via `runtime heartbeat <port> --pid <pid>`, and never kill another active thread's server within its TTL (only `own-thread`, `stale`/`orphan` worktrees, or `overstay` past TTL may be stopped via `tedy runtime stop`/`reap`). Before hitting any route or screen, enforce **server process sovereignty**: verify port ownership (`ss -ltnp` or `lsof -iTCP -sTCP:LISTEN`) confirms the listening process belongs to the worktree's cwd, fail loudly on `EADDRINUSE` instead of testing a stale server from another checkout, check `health.commit == HEAD` (or build marker/mtime newer than the latest source edit) when the app exposes a health endpoint, and stop what you started (plus `tedy runtime release <port>`) when the run ends.
2. Drive the flow the change affects, and the state it adds or fixes, the way a user or caller would on the worktree's commit without mutating git state. A backend change calls the changed route; a frontend change opens the changed screen. Guard against **causal upgrade**: an HTTP `200` or absence of crash is not proof of business correctness — verify the exact DOM state, payload field, or persisted record.
3. Record the evidence by explicit **evidence tier**: `Tier 1` (live rendered UI screenshot/video + DOM/API readback), `Tier 2` (real loopback HTTP response + persisted DB/file state), `Tier 3` (automated integration test output), `Tier 4` (static code read — never promote Tier 4 to Tier 1). Include what ran (the commands), what was seen (the response, the rendered state, the console or log lines that matter) and a screenshot path when there is one, which you open and look at before citing it. Screenshots and recordings become one file a teammate can open (Evidence report, below). It goes into the dev report, and a flow not run goes into the PR body's notes (`opening-the-pr.md`).
4. A run that cannot reach the flow (missing env, a service that will not start, a login the recipe cannot do) is not a pass. Record what stopped it, as `none: <reason>`, in the report and in the app-run record, and tell the user in the reply.

When the recipe drives a browser, `browser-driver.md` beside this file says how (`preview_*` shared browser first when the host exposes it, falling back to `agent-browser` with a named session per run, absolute paths, selective video recording, and saved sign-ins used by name so secrets never reach a command line). For Mobile Safari use `ios-safari.md` beside this file. For simulator or emulator UI follow `device-session.md` from `device_list` through claim, `device_open` and cleanup. Use the bound command and the returned pair for Device panel screenshots (`device_screenshot`). If unavailable, report the missing device coverage. For changed web or Telegram Mini App UI screens reachable without sign-in/auth redirect (unauthenticated routes, local dev/mock views, or standalone HTML deliverables), run `node <plugin>/scripts/ui-layout-check.mjs <url-or-html-file> --width 1280 --height 800 --json` (and `--width 390 --height 844 --tma --json` on mobile or Telegram Mini App screens) when Chrome/Chromium is installed (`<plugin>/shared/ui-craft.md`) to catch horizontal overflow, undersized/crowded tap targets (`24x24px` WCAG 2.2 or `44x44px` + `<8px` `--tma`), low `oklch`/sRGB WCAG contrast, unlabeled controls, duplicate IDs, dangling ARIA refs, skipped headings, and live-`Tab` focus-outline or keyboard-trap failures mechanically; record each failure as a `fail` item with its screenshot in `evidence.json`. Skip `ui-layout-check.mjs` on auth-gated or live `initData`-gated routes (its empty Chrome profile would hit a login redirect; never screenshot a sign-in screen) and note the skip beside the signed-in browser-driver evidence.

### Reusable dev values

1. Resolve only the exact app, dev API, bot and personal dev account needed for the approved flow. A server port alone does not identify a bot or account. Use the trusted main checkout and installed plugin. Never run `pass` yourself. `has` checks names only, even when it reports `ready`.
2. Before spawning a signed flow, run `node <plugin>/scripts/verify-secret.mjs probe verify/<entry> [...] --json` or the recipe's equivalent. It checks existing entries without prompting, exposing values or starting the app. For `readable` and `missing`, require each expected name exactly once across `present` and `missing`, with no other names. Continue on `readable` with exit 0 and no missing names. Only `missing` with exit 3 and a nonempty `missing` list permits a reusable-value prompt. A failed read hides missing names. On `locked`, check that `entry` is one of the expected names and `missing` is empty before proceeding to step 3. Never request a replacement after a read failure, even for one-run use.
3. On `locked` only, the main session unlocks the reported entry once. Use `node <plugin>/scripts/verify-secret.mjs unlock verify/<entry> --json` for a usable local GPG pinentry. On a headless host with private file delivery, request only the personal verification key passphrase through `request_secret` with `delivery: "file"` and use `node <plugin>/scripts/verify-secret.mjs unlock verify/<entry> --from <private-file> --json`. Keep the path within that session. Never pass the value in chat, argv or environment, persist it, change cache policy or send the user shell commands. On cancellation, failure, or no secure delivery route, report the blocker and stop. Never try other credentials.
4. After unlock, recheck the full set. Revalidate the same worktree, head, approval, account and bot, then resume only the blocked step with a valid owned lease. Keep completed checks. Never repeat a submitted PIN, OTP or side effect. If `run` fails before launching the helper, probe once to classify the failure. A cached read can expire. Only a fresh `locked` result allows the unlock path. A read failure never authorizes a new value request. Exit 2 from the kit is a refusal, exit 3 is unreadable and exit 1 with `the helper exited <n>` is a helper failure. A nested `pass exit` is diagnostic only.
5. For confirmed missing reusable items, offer encrypted personal storage, one-run use or skip once. File delivery alone does not persist values. If saving is approved, the main session alone uses `request_secret` with `delivery: "file"` for the missing items and `node <plugin>/scripts/verify-secret.mjs set verify/<entry> --from <file>` without `--update`. Confirm with a fresh `has --json` before spawning and repeat the readability probe. Report any remaining gap without collecting values again. Never save OTPs, recovery phrases, production or mainnet values. Never reuse another session's delivery.
6. For one-run use only the designated runner requests the approved missing names once via private file delivery. Pass only that choice and the names. On skip, do not ask or run the signed flow. With no private delivery route report a blocker. For stored values use `node <plugin>/scripts/verify-secret.mjs run --file <NAME_FILE>=verify/<entry> -- <the recipe's helper>`. A missing store, invalid output, wrong identity, tool error or refusal blocks the flow without a new prompt.


### Local environment files

For review worktrees, prepare local configuration only after the current head has a confirmed `run.app` answer. The main session runs the trusted main checkout recipe's preparation step for the selected app before spawning the tester. Review checkout disables Git hooks. Keep an existing ignored file. If a helper refuses, stop that flow and report its reason. Never substitute a manual copy, expose file contents or ask the user to run a copy command.

When a local or dev/staging test helper needs keys from a `.env` file (or you need to inspect `.env`/`.env.example` keys or copy a non-prod DB URI directly to the user's clipboard without printing secrets), use `node <plugin>/scripts/tedy.mjs env inspect|clip|run` (`<plugin>/skills/devops/references/operate.md`); `clip` and `run` work only on local non-prod `.env` files or mapped `dev`/`staging` SSH environments and scrub all secret variants from output.

Outside PR review, run the trusted main checkout recipe's setup helper for the selected app before any generic copy, including on feature branches and when a file already exists. Use the same validated settings for preflight, port allocation and launch. Pass the recipe's public configuration identifier to the tester if provided. When a recipe pins dev endpoints for a process, use its launcher and verify each destination that receives credentials, including sockets. On identity or configuration drift, repeat preflight before signing. Stop on refusal or an unknown destination. Never ask the user to edit or copy an environment file, change permissions or execute a workaround.

Only when the recipe has no setup helper, the main session may copy a missing non-production file from the main checkout into a trusted dev worktree. Check that both paths are Git-ignored, unlinked and explicitly intended for development. Create the destination privately without overwriting an existing file. Never copy production, mainnet or unknown settings. Keep an existing file intact. A repository can also list approved paths in a local, ignored `.worktreeinclude` for new Claude Code worktrees.

These are not evidence of the flow: a render in isolation, a mocked API, or a run against a shared environment that does not hold the branch's code.

## Evidence report

A run that produced a screenshot or a recording ends as one HTML file that opens without the repository. `<plugin>/scripts/evidence.mjs` builds it from a list you write, reads each file's size and save time itself, and refuses a claim the files do not back.

1. Make a folder beside the role's report, named after it: `plans/reports/<report name>-evidence/`. Save every item's screenshot and recording straight into it, never into `/tmp` (only the temporary `mark-<n>.png` check in `browser-driver.md` uses the system temp folder), because the save time shown under each one is read from the file.
2. Capture at the width the user sees: a phone-width viewport for a mobile or in-chat app. A check whose result is a change over time (rows narrowing, a panel opening, a header leaving on scroll) gets a video (`.webm` or `.mp4`) when the recipe's browser driver can record, with a still summary of it that you open, since a video cannot be opened the way a screenshot can; anything a screenshot settles gets a screenshot. A video is recorded to be used: each one is in the media of the check it proves, with a caption that says what to watch for and at which second, or it is deleted. Start recording after sign-in: no video, and no screenshot, of a sign-in, PIN, one-time code or recovery screen.
3. Write `evidence.json` in the folder, one item per flow or finding:

   ```json
   {
     "title": "<what was checked, on which commit>",
     "facts": [{ "name": "Commit", "value": "<short id>", "url": "https://…" }],
     "setup": ["<how the app was started and signed in, no secret>"],
     "items": [
       { "title": "…", "where": "<path:line>", "link": "https://…", "steps": ["…"], "expected": "…", "status": "seen", "seen": "<what the media shows>", "media": [{ "file": "after-save.png", "caption": "…" }] },
       { "title": "…", "steps": ["…"], "expected": "…", "status": "fail", "seen": "<what the media shows instead>", "media": [{ "file": "header-gone.png", "marks": [{ "x": 0, "y": 64, "width": 1440, "height": 48, "label": "<what is wrong at this spot>" }] }] },
       { "title": "…", "expected": "…", "status": "not-run", "derived": "<what reading the code suggests>", "reason": "<what stopped the run>" }
     ]
   }
   ```

   `steps` lists, in order, what was done to reach the state the media shows; every `seen` and `fail` item has them, whatever its media says. `seen` is only for what the listed media shows, and `fail` for media that shows something other than `expected`. A `fail` may carry a mark on a screenshot of the page, where a mark shows the spot better than the bare picture does: a box in that screenshot's pixels, read from the page at the scroll position of the capture, never estimated from the picture, around the spot that is wrong or the place where a missing thing should be, with a label that says what is wrong there. The page draws the box just outside those numbers with a number and prints the label under the picture. Nothing else is marked: the steps stay in `steps`, and an item that did not fail carries no mark. A flow the run did not reach is `not-run` with its reason; the page marks it as derived from code, and media on it as context. Text is plain, with backticks around code. Every text of the list (titles, steps, expected, seen, derived, reason, captions and the labels of marks) is in the report language, the one `--lang` names; words quoted from the app stay as the app shows them.
4. Build: `node <plugin>/scripts/evidence.mjs build <folder>/evidence.json --lang <the map's language.pr_review>` writes `evidence.html` beside it (`check` validates only). It refuses a `seen` or `fail` item without media or without steps, a `not-run` item without a reason, a missing file, text shaped like a secret (32 or more hex characters in a row count, so write a commit id or a transaction hash in its short form; a 40-character `0x` address is allowed), media above 25 MB in total, where a shorter video is the fix, and an id of `spec.md` that `checks.md` lacks. It puts a video that sits beside a cited contact sheet into the report, refuses a video in the folder that no item cites and a video without a caption, refuses a mark that reaches outside its screenshot, a mark on a contact sheet and a mark on an item that did not fail, and prints how many items carry a video. Correct the list and build again; never edit the HTML.
5. Open the HTML and look at it, then give its path in the report and the reply. Where an item carries a mark, look at the mark as the page draws it (`browser-driver.md`, "What proves a check", says how). Sending it to anyone is the user's step.

## The app-run record

Dev leaves one record per branch, so that opening the PR can tell whether the app run happened:

- For parallel assignments each tester omits `--repo` and returns a partial manifest. Only the caller records the combined run. The following rules apply to the final report.
- A run with evidence: add `--repo <worktree>` to the build command. It records the branch, its commit, how many items were seen and the report's path. A run in which a check failed leaves no record: the build writes none while an item is `fail`, and says so.
- No run (no runtime surface, or a run that could not reach the flow): `node <plugin>/scripts/evidence.mjs none --repo <worktree> --reason "<what stopped it>"`.

`gh pr create` in a repository with a recipe asks the user when the branch has no record on a commit under HEAD. A commit made after the run keeps the record; an amended or rebased branch needs a new one. The record says that a run or a reason was written down, not that the flow passed: the evidence path, or `none: <reason>`, still goes in the dev report. When the user declines that `[AP-<8hex>]` confirmation, run the app or record the reason, then open the PR again. A repository without a recipe is not asked. The check is on the PR, not on the role: any role that opens a PR from a branch in such a repository, a devops draft PR for one, records `none` with its reason first.

### Cite the run in the dev report

At step 8 run `node <plugin>/scripts/evidence.mjs status --repo <worktree>` before removing the worktree. Read the JSON alongside the tester's findings. For `status: report`, check `integrity` before citing the file.

- `verified` means the HTML matches the recorded SHA-256. Open it and cite its absolute path, seen and not-run counts, and any skipped checks. With zero seen, include `none: <reason from the report>`.
- `changed` means the HTML differs. Do not cite it as evidence for this run. Recover the original report or rerun the flow. If neither is possible, report the mismatch.
- `unverified` means the record predates HTML hashes. Cross-check the file against the tester's original output and disclose the missing hash when citing it.

For `skipped`, copy `none: <reason>`. For `commit: ancestor`, name the recorded SHA and say what changed afterwards. Never attribute the run to a later commit.

For `missing-report`, `no-record`, `detached` or `no-checkout`, consult the tester's original output and cite verified evidence or describe the gap. Preserve failures even if there is no record. File presence and the command's exit code say nothing about whether the app passed.

## Without a recipe

Ask once with `AskUserQuestion`: write a recipe now (recommended when the repository has a runtime surface), or go on without one. On a yes:

- Write it in the main checkout, never in a worktree, since the worktree is removed with its files once the PR is open.
- Keep it untracked: add `.claude/skills/verify/` (or `.agents/skills/verify/` on Antigravity) to `<main checkout>/.git/info/exclude`, so step 5's `git status --porcelain` stays clean and nothing reaches the team's repository. Committing it is the team's decision, not dev's.
- Write how to install, start, reach and stop the app, and how to sign in when the flows need it. Read secrets from the environment by name; never put a token, password or signing secret in the recipe.
- Then run it as above.

On a no, record `none: <reason>` in the dev report.

## Other roles

The same recipe serves every role; only the commit, the trigger and who runs it (Who runs it, above) differ. Without a recipe, these roles record `none: no verify recipe` and never write one: writing it is dev's step.

- **review-pr**: only under the run question's `run.app` answer for that head (`<plugin>/skills/review-pr/references/checkout.md`), on the review worktree's head. It is offered whenever the main checkout has a recipe and recommended when the PR changes code the app runs, or a finding needs the running app to settle. The run ends in an evidence report beside the findings file, and the findings cite what was seen and its path. The recipe's install step is part of running PR code, so it runs only under that answer.
- **reconcile**: on `origin/<integration branch>`, when code reading cannot settle an item (`<plugin>/shared/reconcile-flow.md` step 3); the report cites the evidence report's path.
- **devops**: after the smoke check of a promote, when the recipe names how to reach that environment's URL; it drives the same flow against the environment instead of a local server, and the report cites the evidence report's path. A recipe that covers local runs only is recorded as `none: recipe covers local runs only`.

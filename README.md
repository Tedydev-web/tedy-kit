# tedy-kit engine

A Claude Code plugin (`tedy`) for pull request review, development and project management that keeps every write behind a draft the user approves. It reconciles a scope across the PRD, the design, the backend, the contract and the frontend; drafts review comments, tracker items and Doc or Figma comments in the user's style and language; and adds hooks that stop the agent from publishing or pushing to an integration branch without asking.

The plugin holds no personal or project data. Everything that belongs to one user (rules, writing samples, project maps, gate switches) lives in their profile directory, which the plugin reads.

## Requirements

- Claude Code with plugin support.
- Node.js 20 or later, `git`, and the GitHub CLI `gh` logged in.
- Optional, per channel: an OpenProject API token in `~/.config/op/config.json`, a Figma token in `~/.config/figma/token`, and an `rclone` remote named `gdrive` for Google Doc comments. Tokens are read at run time and never printed.

## Install

```text
/plugin marketplace add Tedydev-web/tedy-kit#v0.12.1
/plugin install tedy@tedy-kit
```

The `#v0.12.1` pins a release: the plugin changes only when you move the pin and run `claude plugin marketplace update tedy-kit`.

### Local release worktree

A `directory` marketplace loads the plugin in place and ignores `version`, so the way to pin a local install is a git worktree checked out at a tag. Keep the development clone (here `~/Documents/workspace/tedy-kit`) for work, and point the marketplace at a release worktree:

```text
git -C ~/Documents/workspace/tedy-kit worktree add --detach ~/Documents/workspace/tedy-kit-release v0.1.0
claude plugin marketplace add ~/Documents/workspace/tedy-kit-release
claude plugin install tedy@tedy-kit
```

Write the tag to `<state>/release-tag` (`TEDY_STATE_DIR`, default `~/.local/state/tedy`) on each machine; `profile.mjs doctor` fails when the worktree is dirty or sits at another tag. Changing an existing marketplace path needs `claude plugin uninstall`, `claude plugin marketplace remove`, then the two commands above; editing the path in settings does not move the install.

Release steps:
1. Change on a branch in the development clone, and test with `claude --plugin-dir <clone>/plugin`.
2. Merge to `main`, and tag `vX.Y.Z` with `plugin.json` `version` equal to the tag.
3. Smoke the tag in a temporary worktree, then push the branch and the tag.
4. Write the tag to `<state>/release-tag`; it belongs to this machine's install, so it is neither committed nor synced with the profile.
5. `git -C ~/Documents/workspace/tedy-kit-release checkout --detach <tag>`; the profile guard asks first.
6. Run `/reload-plugins` in each open session.

## Set up your profile

Run `/tedy:setup` in a project; until you do, each session starts by saying there is no tedy profile. On the first run it creates your profile: it asks where (default `~/.config/tedy`, or `$XDG_CONFIG_HOME/tedy` when that is set, or another folder it then sets as `TEDY_PROFILE_DIR` in `~/.claude/settings.json`), asks whether your team keeps code free of comments or opens pull requests only as drafts, writes a `config.json` with `ghWrites` and `publishQuote` on plus the gate for each rule you keep, a starter `rules.md` and an empty `projects/` folder without overwriting anything, and asks before adding `@<profile>/rules.md` to `~/.claude/CLAUDE.md`, and backs that file up first. It then builds the project map. To create the profile by hand instead, run `node <plugin>/scripts/profile.mjs init`.

To change a kit file such as `plugin/shared/style/pr-comment.md`, put a file at the same path in your profile, preferably one that only adds a "Personal rules" section rather than a full copy. Run `profile.mjs pin <path>` once you have compared it with the kit's, so `profile.mjs doctor` can tell you when the kit file changes and `profile.mjs rebase <path>` can merge those changes in; without a pin, nothing is merged, because a guessed base once dropped a user's whole style (ADR 0026).

`profile.mjs doctor` shows what the plugin will read. The layout and every config key are in [`plugin/shared/profile-layout.md`](plugin/shared/profile-layout.md).

## Gates

The gates keep an honest but careless agent from publishing, merging, rewriting history or pushing to an integration branch without the user. They do not stop an agent set on getting around them: deliberate obfuscation is out of scope, and the forms still known to pass are listed under the table.

| Gate | Default | What it does |
|---|---|---|
| Integration-branch push | always on | Asks before a push to `main`, `master`, `dev`, `develop`, `production` or `staging`, unless the repository is in `gates.pushExempt` |
| History rewrite | always on | Asks before a force push, a deleting refspec or `--mirror` |
| Claude settings in a push | always on | Refuses, without asking the user, a push whose commits (those the target remote lacks) add or change a `.claude/settings.local.json` at any depth, or add a secret-looking value to a `.claude/settings*.json`; the reason names the file, never the value |
| PR merge and ready | always on | Asks before `gh pr merge`, `gh pr ready` and the equivalent `gh api` calls, in any form the gate can read |
| Work package in the PR body | always on in a project whose map has a `tracker` | Refuses `gh pr create`, and a `gh pr edit` body change, whose body carries neither the tracker's reference nor its no-item first line (OpenProject: `OP#<id>`, `OP#none: <reason>`; the user chose no work package). Where no map covers the directory, the PR goes through and the gate tells the agent that the check did not run |
| Unchecked publish | always on | Asks before a `node <script>` publish that no `permissions.ask` rule covers, or whose draft the gate could not read |
| Unreadable command | always on | Refuses, without asking the user, a command the gate cannot read (a command word built at run time or holding glob characters, `eval`, a shell or interpreter reading code from stdin, a heredoc, a pipe, `-`, `/dev/stdin` or a process substitution, a shell given `-c`, a globbed script path, an interpreter script path held in a variable whose arguments carry a kit publish verb, `find -exec`, `script`, `busybox` or `flock -c` carrying git, gh, a shell or an interpreter, over 10,000 characters, or nested too deep), and tells the agent to rewrite it as plain commands or a script file in the system temp directory run with `python3` or `node`, keeping every push, merge and GitHub write a plain command of its own. The gate reads quoted and escaped words the way the shell does, looks through wrappers such as `env`, `sudo`, `setsid`, `flock`, `timeout`, `nohup`, `xargs` and `npx` and through absolute paths such as `/usr/bin/git`, checks each command after a `;`, `&&`, `||`, `|` or `&` and inside a `( … )` subshell, and judges it in the directory that `cd`, `pushd` and `popd` leave it in. It does not read script files, so a push or merge placed inside one is not checked |
| Context-mode shell | always on | Checks shell code sent through any MCP server's `ctx_execute`, `ctx_execute_file` or `ctx_batch_execute` exactly like a Bash command, so every row above, the profile guard and the post-push report apply: `code` with `language: "shell"`, and every command in a batch. Each command is judged where context-mode runs it: in an absolute `cwd` (which `ctx_execute_file` ignores, as context-mode does), otherwise in `CLAUDE_PROJECT_DIR`; a relative `cwd` is refused, because context-mode resolves it against its own install directory. Code in another language there is not read, like a `python3 <file>` script. A kit-script publish sent this way is refused and the agent told to run it as a plain Bash command, because the `permissions.ask` rules ask only on Bash. A call whose fields the gate cannot read is refused |
| Monitor command | always on | Checks the `command` of a Monitor call exactly like the same Bash command, because Monitor runs it as Bash does, so every row above, the profile guard, the reviewer gate and the PR code run check apply. A WebSocket watch has no command and is judged as an empty one |
| Tracker token | always on | Refuses any tool call that reads the tracker token file or writes to the tracker host around `openproject.mjs` |
| Profile guard | always on | Asks before a write to the profile's `config.json` or `rules.md`, and before a checkout, reset or pull in the release worktree |
| Read-only reviewer | always on | In the `tedy:reviewer` subagent, refuses every Bash command except reads (git log, show, diff, blame and grep; rg, grep, cat, `sed -n 'N,Mp'`; `gh pr view` and `diff`, `gh api` GET; the kit's read scripts), and asks before `curl` or `git fetch`, because the reviewer reads untrusted PR text |
| PR code run in review | always on | Refuses `npm`, `pnpm`, `yarn`, `bun`, `npx`, `bunx` and `pnpx` (also through `corepack` and `volta run`), `make` and `gmake`, and `node` with no script file, with a script file inside the checkout, or with a `-r`, `--require`, `--import` or `--loader` value or a `--test` path inside it, in Bash or context-mode shell, run in (or moved by `env -C` or `sudo -D`, or pointed by `--prefix`, `-C`, `--dir`, `--cwd`, `--directory` or, for make, a `-f`, `--file` or `--makefile` file, before `--`, with or without a space after a short flag, at, or run as a program named by a path or found through a `PATH=` entry in) a PR review checkout whose head has no recorded run approval, and names step 3 of `/tedy:review-pr`. A review checkout is a worktree named `pr-<n>` under `.claude/worktrees/` or `.worktrees/` (the name `/tedy:review-pr` gives it), or a detached HEAD that a `refs/pr/<n>` ref points at; a dev worktree detached mid-rebase or bisect is not one unless its HEAD sits on a `refs/pr/<n>` sha, and a branch worktree the user named `pr-<n>` counts as one. An approving answer to the review's `run.header` question is recorded for its head sha under `<state>/review-runs/`, so a new head is refused until the user is asked again |
| `gates.noComments` | off | Blocks edits that add code comments and reports comments a push carries. `"observe"` logs each edit it would have blocked to the gate log as `observe` and lets it through; `"enforce"` and `"off"` equal `true` and `false` |
| `gates.draftPrOnly` | off | Refuses a pull request that is not a draft |
| `gates.ghWrites` | off | Refuses direct `gh` writes so that everything posted to GitHub goes through `github-write.mjs` after an approved draft. `gh pr close <pr>` passes; with `--comment` or `--delete-branch` it asks first. `gh pr edit <pr>` that only changes the body (`--body`, `--body-file`) passes; one that changes only the base (`--base`, `-B`, optionally with body flags and `--repo`) asks first, naming the PR and the new base |
| `gates.publishQuote` | off | Refuses a `github-write.mjs` post, reply or edit until the exact body was quoted to the user after its last change; for a subagent, only the main session's transcript counts, never the subagent's own |

Only `gates.noComments` may observe (ADR 0027). `draftPrOnly`, `ghWrites` and `publishQuote` stay `true` or `false`, because in observe the agent could do what belongs to the user, and the always-on gates take no key; `"observe"` on any of them is a config error that says so.

A broken `config.json`, or a profile with `rules.md` and no `config.json`, turns every personal gate on and is reported at session start until `profile.mjs doctor` reports it ok. The six PreToolUse gates run with `onFailure: "block"`: a gate that cannot start, crashes or times out stops the tool call. A gate that catches its own error does not pass the call silently, except the no-comments gate, which allows: tracker-token-gate, the reviewer gate and the review-run gate refuse, the profile guard asks, and git-gate refuses a command it cannot read and asks on any other error.

Known limitations, by design or left out by the threat model:

- An interpreter one-liner (`node -e`, `python3 -c`) is read only for `gh`, so a push inside one passes.
- A script file is not read, and a renamed copy or a symlink of a kit script is not seen as a publish.
- `bash <script> < file`, `bash <script> -s` and `bash <script> -c <arg>` are refused, although the script, not stdin, holds the code.
- A directory change other than `cd`, `pushd` and `popd` (`git --git-dir=…`, `GIT_DIR=…`, `env -C …`) is not followed, and a branch name built by brace expansion or read from stdin (`git push origin {main,}`, `echo main | xargs git push origin`) is not seen.
- Runners such as `su -c`, `ssh`, `watch` and `parallel` are refused only when their text mentions `gh` or `github`; a git push through them passes.
- The gates match any MCP server's `ctx_execute`, `ctx_execute_file` and `ctx_batch_execute`; a future server with those names and another input shape would be refused as malformed.
- A function defined as `f () { … }`, with a space before `()`, is not refused the way `f() { … }` is.
- The profile guard reads a plain `git` command word only, not one behind a wrapper, an absolute path, a variable assignment or a redirect. The tracker-token gate likewise reads the first word as written when it decides whether a command searches a folder.
- A redirect before the command word, between a wrapper and its program, before or after a `cd` or `pushd`, or among `git` and `gh` arguments (`2>&1 git push`, `timeout 30 </dev/null npm test`, `cd >/dev/null dir`, `git 2>&1 push`, `>| f git push`) is skipped. A quoted or escaped argument that looks like one (`--repo '>'`) stays an argument. A heredoc there (`<<EOF git push`) hides the command from the gates. A stdin redirect placed before an interpreter (`<x.py python3`) is not read as code on stdin, while `python3 <x.py` is.
- The review-run gate sees only the runners it names. `node <file>` passes when the file is a kit script or lies outside the checkout and no preload names a path inside it; a bare preload name such as `--import tsx` counts as the current directory. A tool under `node_modules/.bin` or a script file run directly, `tsx`, `ts-node`, `deno`, `python`, `script -c`, `find -exec` and JavaScript or Python in context-mode `ctx_execute` pass in a review checkout; eval, heredocs and command words in variables are refused by git-gate in any directory. It holds the approval per head, not per option, so a "typecheck and lint only" answer does not stop `npm test` at that head; the skill step does. A run-approval file written by hand or by a file tool counts as an approval. Short flags bundled together, such as `make -sC<dir>`, are not split, a preload in `NODE_OPTIONS` and a `--test-reporter` or `--test-global-setup` file are not read, and a relative second `env -C` resolves from the starting directory, not the first one. A bare `node -v` or `node --version` passes in a review checkout unless that node is named by a path inside it or a `PATH=` prefix on the same command names a directory inside it. Of a `PATH=` value it reads literal entries, an empty entry and a leading `$PWD`, `${PWD}` or `$(pwd)`; an entry built from another variable, a PATH set by an earlier `export` or command, and a program symlink outside the checkout that points into it are not read; `node -h` is refused, because it loads a `NODE_OPTIONS` preload. Inline code or a `data:` preload that imports a checkout file by its absolute path passes when run from outside the checkout.
- Value-taking flags are known for the shells, python and node only; another interpreter's flag that takes a separate value can hide a `-` after it.
- `env -S` strings are not unwrapped.
- Whether Claude Code's own `permissions.ask` matching sees a quoted subcommand was not tested; the gate asks when the raw text matches no rule.
- The approval is the `permissions.ask` prompt on the kit's publish scripts, plus git-gate's asks. A write that does not go through them (`gh` directly with `gates.ghWrites` off, `curl` to a tracker or design API, a copied script) meets only git-gate's asks and refusals; the prompt shows only the command, so the user reads the text in the reply's quote, and the publish-quote gate checks that quote only for `github-write.mjs post`, `reply` and `edit`.
- A PR body record or a sources record made by hand, with `cp`, `mv`, a script file or any other subprocess writing into the state folder, is out of the threat model.
- The Drive `files.export` reference does not say how it treats tabs, and Google's own Workspace Developers post says it does not support per-tab export ([issue 379170478](https://issuetracker.google.com/379170478)). On a real 10-tab Doc on 2026-10-23, a line taken from each of the 9 later tabs was found in the `text/plain` export, so a `via drive-export` pin covered every tab there; that was one Doc, read once.
- The Drive `text/plain` export holds the comments: an `[a]`, `[b]`, … marker at each anchor and an `[a]<text>` line per comment or reply after the body (seen on a real Doc on 2026-10-23: 294 of its 296 such lines equal, whitespace folded, the text of a comment or reply the Drive comments API lists; 2 match none). A `via drive-export` pin takes the export first, then lists the comments through the same token, and drops only the lines that equal a listed comment or reply, then every `[x]` marker; every other line, the 2 unmatched ones included, stays in the hash. A body line that starts with `[a]` therefore stays hashed unless its text equals a comment's; then deleting that line, and only that, goes unseen. A comment deleted or edited between the export and the list call, and any edit to a comment, stays in the hash and refuses. Literal `[a]`-style text in the body is dropped with the markers. Whether an export of a Doc with no comments ends exactly where the body of the same Doc with comments ends was not checked live.
- Git pins name no file: a moved repo refuses only when a changed path appears in the text being posted, by its file name when that has a dot and by its full path otherwise. A claim that rests on code the text never names (a behaviour, a field) posts with a `notice:` when that code changed; read the notice. A changed file with a common name (`index.ts`) refuses a text that names any file of that name.
- Read pins close the gap between reading and linting only when `pin-sources` ran before the read: a lint without read pins pins at lint time and its `warning:` names what it pinned, and so does a branch only an `@branch` token names, or a Doc or frame the read pins lack. Those warnings belong in the quote before the publish. Read pins are tied to a path and never expire; a draft path reused days later diffs from the old read, which refuses or notes more, never less. A read pin newer than the draft refuses the lint, a cheap guard against pinning again without re-reading; it reads the file's modification time only.
- A Figma link with no `node-id`, and a `figma-comment` lint without `--node` (which prints a `warning:`), pin the whole file by its `lastModified`, which moves on any edit to the file. Whether a comment moves `lastModified` was not checked, because checking it needs a post; with node pins it would only print a notice.

## Approval prompts

A publish is approved once, at the command's own permission prompt (ADR 0022). The skill lints the text, shows in its reply where each item goes (such as `PR #965 · 3 comments (head 788ac98f)`) and its full text verbatim, plus the lint's `warning:` lines, without the command line, the `pinned:` and `notice:` lines or any job or card path, and runs the command in the same turn; there is no AskUserQuestion menu before a publish. `permissions.ask` rules in `~/.claude/settings.json` that match the kit's publish scripts (`github-write.mjs`, `openproject.mjs … --apply`, `figma-comments.mjs`, `gdoc-comments.mjs`, `doc-comment-file.mjs post … --apply`) prompt before each write, and git-gate asks when no such rule matches the command. Every kit write goes out through `publish-batch.mjs`, all writes of one turn in one batch: `publish-batch.mjs <batch.json> --summary` prints one summary line (writer, target and first line of each item), and the publish runs as `publish-batch.mjs <batch.json> --shows "<that line>"`, so the command every client shows at its prompt says what is published. The script and git-gate refuse a `--shows` that is not the batch's summary; git-gate also judges each item as if it ran alone. Both prompts appear in an interactive session, including `bypassPermissions` mode and subagents. In a headless `claude -p` run nobody can answer, so the ask becomes a refusal. A "No" at the prompt with a typed note, or a request in chat, is how the user rewords or trims; the skill edits, lints, quotes again and runs again. Every `github-write.mjs` `post`, `edit`, `reply` and `pr-body` that writes names `--repo <owner/repo>`, so the prompt shows the target; without it the script refuses and writes nothing.


```bash
node <plugin>/scripts/profile.mjs publish-approval ask
node <plugin>/scripts/profile.mjs publish-approval
```

The first restores the 23 kit publish rules, removes the deny rule on the approval tickets (`approvals/`) that the retired answer mode added, keeps the deny rules on the kit's other records (`pr-bodies/`, `drafts/`, `review-runs/`) and drops an obsolete `gates.publishApproval` from `config.json`; the second prints how many rules are present and how many retired deny rules are left. Each write first copies `settings.json` to `settings.json.tedy-backup-<time>` with the same file mode and touches no other key; `Bash(gh pr merge*)` stays. A missing `config.json` is refused (run `profile.mjs init` first), and the profile guard asks before a session runs it. A config that still says `"answer"` is read as ask, and `profile.mjs doctor` prints one obsolete line until `publish-approval ask` runs; `publish-approval answer` is refused and writes nothing.

Every refusal says which check refused: a refused `github-write.mjs` run ends with `refused by github-write: nothing was written` or `refused by pins: nothing was written`, and the publish-quote gate's reason starts `tedy gate (publishQuote)`. Each is logged to the gate log with `"decision":"refused"` and its reason. When `github-write.mjs` fails, its last line says whether a write was sent.

## Pinned sources

A draft is only as current as the sources it was read from. The kit records them in its state directory, without reading cites out of the text, at two moments:

- Before the read, `draft-lint.mjs pin-sources <draft or ledger> [--pr <n> --repo <owner/repo>] [--branch <repo>:<branch>]… [--doc <id>] [--file <key> --node <node-id>,…]` records read pins for that path: every repo in the project map at the tip one `git ls-remote --heads origin` per repo returns (all repos are asked at the same time; an origin that cannot be reached fails the run and names the repo), each `--branch` a draft will cite outside the map's branch, with `--pr` the PR head at `refs/pull/<n>/head` of the repository it runs in (which covers a PR from a fork), and the Doc text and node hashes below. The kit treats each clone's `origin` as its upstream: the tips, the PR head and the `owner/repo` a PR pin records all come from `origin`, and a `--repo` that is not the checkout's `origin` fails. The branch is the map's `branch`, or `origin/HEAD` when it has none, the way `project-map.mjs doctor` reads it; a repo with neither fails, and so does a run from a folder no project map covers. It fetches when the commit is missing, then always moves `refs/remotes/origin/<branch>` (or `refs/pr/<n>`) to the pinned sha, so the read sees what was pinned; every later lint moves them again to the tip it pins, so read with `git show <sha>:<path>` using the sha the `pinned:` line prints in full. Every git call the pins make runs with `GIT_TERMINAL_PROMPT=0`, and `ls-remote` and `fetch` run ssh with `-o BatchMode=yes` added to the user's own ssh command (`GIT_SSH_COMMAND`, else the clone's `core.sshCommand`, else `ssh`), so an origin that asks for a password, a passphrase or a host key fails instead of waiting for an answer nobody gives. A `GIT_SSH` program with neither of those set is left to git as it is, without `BatchMode`, so whether it can prompt is up to that program. A new `pin-sources` for a draft path is a new read, so it also drops that draft's frozen original; the next clean lint freezes the redraft, which is how a review whose PR head moved is redrafted on the same path.
- At the lint, every lint below (with `--pinned-at <path>` when the read pins were taken for another path, such as a pm ledger) keeps the read pins and rechecks them with the publish rules as of the lint: a change that would refuse the publish fails the lint and asks for `pin-sources` again and a re-read, one that would pass prints a `notice:`. A git read pin is compared with the tip the lint just took, so origin is asked once per ref. Figma frames the read pins already cover are the exception: every Figma read is a Tier 1 call (20 a month on a View or Collab seat), so the lint keeps those read pins as they are without asking Figma, and the post or reply rechecks them with the one `/nodes` call it makes; a Doc the read pins hold is not read again for a fresh pin either, only for its recheck. Only the read pins of what that lint pins itself are kept, every git pin plus the Docs and Figma nodes it targets or its text links, so a designer's edit to node A does not stop a post on node B and a Doc change does not stop a Figma post that does not cite it. What the read pins lack is pinned at lint with a `warning:`.
- Every lint pins every repo in the project map, FE and BE alike, plus any branch a `path:line@branch` cite in its text names (an `@mention`, a mail address or a decorator is not a branch), and the Figma files and Docs its text links. `draft-lint.mjs pr-comment` also pins the head of the PR its header names, and `pr-reply` the head of `--pr <n>`; both take `--repo <owner/repo>` like `pin-sources`, and `--pr` without `--repo` fails. With a PR head pinned, the reviewed repo does not pin its own integration branch (the map's `branch`, else `origin/HEAD`) unless `pin-sources --branch <its map path>:<branch>` names it: the comments name the files the PR touches, which are the files other PRs keep merging into that branch, and the PR head pin already covers the code under review. A `path:line@<branch>` cite of any other branch, such as `@feature/x`, pins that branch in the reviewed repo too, and in every other repo that has it. A cite whose branch no repo pins prints a `warning: the cite @<branch> pins nothing: …` that names the reason and the `--branch` to add; like every `warning:` line it goes into the approval.
- `figma-comment <file> --file <key> --node <node-id>` pins the SHA-256 of the canonical (sorted-key) JSON of each node from one `GET /v1/files/<key>/nodes?ids=…`, no `version` parameter, plus the `lastModified` that call returns; Figma links add their nodes (`node-id=12-34`, `12:34`, `12%3A34`, `&amp;node-id=`, instance ids; `design`, `file`, `proto`, `board`, `slides`, `make`, `site` and `embed?url=` links; a `…/branch/<branch>/…` link pins the branch file). A run asks `/nodes` once per file for both the pin and the comment's position. A Figma 429 refuses at once with its `Retry-After`, without waiting.
- `doc-comment <file> --doc <id>` and `doc-comment-file.mjs` pin the Doc: through the Docs API, the SHA-256 of the canonical JSON of every tab and child tab read without suggestions, its body, headers, footers, footnotes, chips, rich links, images and formatting, leaving out only `revisionId`, named ranges, comment anchors, suggestion fields and an image's `contentUri`, a link that lives 30 minutes (`via docs-text`, own OAuth client), so a formatting change refuses too; else the SHA-256 of the Drive `text/plain` export without the comment section at its end (`via drive-export`): after the last blank line that is followed by a `[a]`-style label, each entry whose text is a comment or reply the Drive comments API lists and whose label also marks the body is taken out, with the body markers of those labels and no other bracketed text, and an entry whose label marks the body but whose text the API shows differently keeps its text under the label `[?]`, and so does each body marker of its label that is attached to the text before it, the way the export writes markers (a bracketed letter after a space is body text and stays), so a reply that re-letters the entries after it does not move the pin. A Docs API 403 falls back to the export, except a quota 403; any other Docs API error gives no pin. Doc links (`docs.google.com/document/d/<id>`, `/a/<domain>/…`, `/u/<n>/…`) add their Doc; a Drive link (`drive.google.com/open?id=<id>`, `docs.google.com/open?id=<id>`, `drive.google.com/file/d/<id>`, `docs.google.com/spreadsheets/d/<id>`, `docs.google.com/presentation/d/<id>`) is looked up with `files.get`, a shortcut followed to its target, and pins a Google Doc the same way, any other file (a PDF, an image, a video, a Sheet, a Slides deck) by its `md5Checksum`, or its `modifiedTime` when Drive keeps no checksum (for Sheets and Slides a comment may move `modifiedTime` too and refuse the next post; unverified); a Drive folder link (`drive/folders/<id>`, or an `open?id=` that is a folder) fails the lint, since nothing pins what is inside it; a published `/document/d/e/<id>/pub` link fails the lint. `doc-comment-file.mjs` pins the links in every card's comment too, and pins the Doc before it reads the tabs; with a read pin of the Doc it keeps that pin instead of reading the Doc again.
- `openproject.mjs preview` and the preview runs of `comment` and `comment-edit` (without `--apply`) count as lints here and take `--pinned-at <ledger>` the same way; a preview that fails on a read pin writes no locks or record.

Each pin prints a `pinned:` line, ending in `(read <time>)` for a read pin or `(at lint)`. The sources record also keeps every `warning:` line the lint printed and the file its read pins came from, and a refusal that asks for a new lint names `--pinned-at <that file>`. At publish, `github-write.mjs post`, `reply` and `edit`, the Figma and Doc writers, `doc-comment-file.mjs post --apply` and `openproject.mjs apply`, `comment --apply` and `comment-edit --apply` refuse a body with no sources record, one that cannot be read, one written for another file, or one edited since, then recheck every pin before they write, the way an HTTP `If-Match` precondition refuses a stale write ([RFC 9110 §13.1.1](https://www.rfc-editor.org/rfc/rfc9110#section-13.1.1)):

- A repo whose tip did not move passes. One that moved is diffed with `git diff --name-status --no-renames <pin> <tip>`, so a rename lists its old and new name; when any changed path appears anywhere in the text being posted (by its file name as a whole word, in any case, when that has a dot or a capital such as `Dockerfile`, else by its full path, or under a cited folder ending in `/`, also written `/…` from the repo root, `../<repo>/…`, `<repo>/…`, as the clone's absolute path or as a GitHub `/tree/<ref>/…` link, where every split after `/tree/` is tried because a ref may hold a slash and trailing punctuation is cut; inside code spans and fences, in a GitHub blob URL, percent-encoded or not, through markdown escapes and `_emphasis_`), it refuses with the files and the commits; otherwise it posts and prints a `notice:` line.
- A PR head that moved refuses, whatever the text names, for `post`, `reply` and `edit` alike; for a review draft whose new commits change no file it comments on or names, `draft-lint.mjs carry <draft> --repo <owner/repo>` moves the draft, its frozen original and its PR pin to the new head and keeps the draft's modification time, so the quote shown before still counts. All three also refuse unless the record holds a PR pin for exactly that `--repo` and PR (the draft's PR for `post`; `edit` reads it from the comment's `pull_request_url`) and `gh pr view` shows that PR at exactly the pinned head. Origins are asked once per repo, all repos at the same time.
- A Drive file pinned by checksum or modified time refuses on any change.
- A Figma node whose JSON hash changed or that is gone refuses; a moved `lastModified` with every pinned node unchanged posts with a notice; a file linked with no node refuses on any `lastModified` change, even when the read pins hold only some of its nodes.
- Any change to a Doc's pin refuses, `doc-comment-file.mjs post --apply` included.
- A deleted branch, a pinned commit missing from the clone, a `git`, `rclone` or API error, or a call that takes over 60 s (a stalled response body, token refresh or PRD tab export included) refuses.

A refusal writes nothing. A notice goes to the terminal only, so the text written is the text approved.

Every kit write to a PR, a work package, a project, a Doc or a Figma file holds a lock on that record from the recheck of its pins through the approval, the write and its read-back; a dry run or a preview takes none. A second writer on the same record refuses at once, names the process that holds it and since when, and writes nothing; run it again when that one finishes. The next writer breaks a lock whose process is gone; a lock from another pid namespace, or one that cannot be read, only after 30 minutes. Each write is also added to the record's write ledger. A write whose ledger line fails to append keeps its result and exits 0 with a warning (`warning: written, but the ledger line for <record> could not be appended …`).

Three gaps remain. A `path:line@<branch>` cite of the reviewed repo's own integration branch pins nothing in that repo, so a merge into it that changes the cited line still posts; the lint warns only when no other repo pins that branch either. A finding that cites such a line needs `pin-sources --pr <n> --repo <owner/repo> --branch .:<branch>` (with the reviewed repo's map path in place of `.`) before the read. After `pin-sources`, only the draft's modification time shows it was rewritten after the new read, so a redraft that moves its header to the new head sha and keeps the old body unchanged still lints and posts. And a Doc image replaced in place ("Replace image") that keeps its object id, size and crop is not seen, because its `contentUri` is left out of the pin; whether Docs keeps those fields on a replace is unverified.

## Rescue

- Roll the plugin back from a plain shell: `git -C ~/Documents/workspace/tedy-kit-release checkout --detach <previous tag>`, then `/reload-plugins` in each running session.
- Turn the plugin off: `claude plugin disable tedy@tedy-kit`. A session that is already running keeps the hooks it loaded until it reloads or restarts.
- From inside a Claude session, approving the profile guard's prompt is the only way to change the profile's `config.json` or `rules.md`, or to move the release worktree. A plain shell is not gated.

## Commands

| Command | Does |
|---|---|
| `/tedy:setup [update]` | Builds or updates the project map in your profile through guided questions |
| `/tedy:reconcile <scope>` | Cross-checks PRD, design, backend, contract, frontend and demo for one scope; writes a mismatch table and a raise list |
| `/tedy:review-pr <PR>` | Reviews a teammate's PR against the PRD, the design and the backend, drafts one-sentence line comments, posts after approval |
| `/tedy:dev <task>` or `rebut <review>` | Builds one task (reconcile, branch, verify on the commit, independent review, draft PR) or checks an external review claim by claim before any edit |
| `/tedy:pm <scope>`, `replies` or `tasks <scope>` | Drafts tracker items and Doc or Figma comments from a gaps ledger, publishes after approval, checks replies |
| `/tedy:pending [done <file> \| stub <action>]` | Lists what waits on you (drafts in `plans/drafts/`, stubs, unpushed branches, draft PRs) and archives a finished draft |


The independent review in `/tedy:review-pr`, `/tedy:dev` and `/tedy:reconcile` runs the `tedy:reviewer` agent on `claude-sonnet-5-5` without your `CLAUDE.md` files (ADR 0014). Its standards lens reads the repository's own `AGENTS.md`, `CLAUDE.md` and lint config. A personal rule from your user `CLAUDE.md` reaches it only when the calling skill passes that rule in the prompt.

`/tedy:review-pr` reads a PR in a sparse worktree made by `review-worktree.mjs`, which leaves the head's `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` and every `.claude/` folder off disk at any depth, so the PR's own agent instructions and nested skills are not loaded while the session reads its code; those files are read as data with `git show`. It needs git 2.35 or newer. Side effect: git sets `extensions.worktreeConfig=true` in the reviewed repo's `.git/config`, and it stays after the worktree is removed; the main checkout's working tree and its own checkout settings do not change.

A project's `review-calibration.md` items fire on the diff: `review-calibration.mjs match` prints only the items whose trigger a change hits, `stamp` dates them and `stale` lists those quiet for more than 90 days for you to remove (ADR 0027). `node plugin/scripts/lens-yield.mjs report` counts, per reviewer lens, how many findings reached a posted draft and how their threads ended; it reads local transcripts and drafts only.

Menus and table words come in the profile's chat language (`language.chat`, English and Vietnamese today); comments follow the language each project map sets for PR reviews, the prose of PR bodies, the tracker, and Doc and Figma.

## Roles

`/tedy:pm`, `/tedy:dev` and `/tedy:review-pr` run inline in the session you type into and ask you directly with AskUserQuestion. Work for another role is named in the reply, and the skill asks whether to run that skill now ([ADR 0023](docs/adr/0023-roles-run-inline-and-the-job-layer-is-removed.md)). The only subagent a skill starts is the read-only `tedy:reviewer`.

The job and card layer of v0.2.24 to v0.4.2 (job files, the cockpit, inbox cards, the role gate and the four job agents) was removed in v0.5.0; tag `archive/jobs-v0.4.2` holds it. Upgrading from v0.4.2: finish or drop each open job first. Old job files under `plans/jobs/`, cards in `plans/drafts/` and the state folders `jobs/` and `session-roles/` are no longer read; `/tedy:pending` lists the leftover cards as drafts, `pending.mjs done <file>` archives one, and the state folders can be deleted. A `gates.roleGate` key in `config.json` is ignored.

## Trackers

A tracker is a pack under `plugin/trackers/<type>/`, registered in `plugin/lib/tracker.mjs` (ADR 0025). OpenProject (`openproject.mjs`) is the only real pack today; a project without a tracker leaves `tracker` out of its map or writes `tracker: false`, and then no PR needs a reference. The port, the required and optional commands and the steps to add a tracker are in [`plugin/shared/tracker-contract.md`](plugin/shared/tracker-contract.md); `project-map.mjs doctor` reports a `tracker.type` no pack is registered for.

## Where data lives

| What | Where |
|---|---|
| Rules, style samples, project maps, gate switches | Your profile: `TEDY_PROFILE_DIR`, else `$XDG_CONFIG_HOME/tedy`, else `~/.config/tedy` |
| Gate log, draft snapshots, last reply check, review run approvals (`review-runs/`), record locks (`locks/`), write ledger (`records/`), the release tag doctor checks (`release-tag`) | `TEDY_STATE_DIR`, else `$XDG_STATE_HOME/tedy`, else `~/.local/state/tedy` |
| Release worktree the profile guard watches | `TEDY_RELEASE_DIR` or `~/Documents/workspace/tedy-kit-release` |
| `permissions.ask` rules git-gate checks a publish against | `TEDY_CLAUDE_SETTINGS` or `~/.claude/settings.json` |
| Tracker slug map | `~/.config/op/sync/` |

Uninstalling the plugin removes none of these.

## Development

The knowledge base in [docs/prior-art/index.md](docs/prior-art/index.md) holds what was learned from open source, docs, the community and experts, by domain; agents read it before they design. The canon standard, the literature-study toolchain and the eval and probe suites were archived on 2026-11-13: tag `archive/governance-v0.3.4` holds them, and `git checkout archive/governance-v0.3.4 -- <path>` brings one back.

```bash
claude --plugin-dir ./plugin
npm test
node plugin/scripts/public-scan.mjs tree . --denylist <your-profile>/public-denylist.txt
```

`plugin/gates/` holds the PreToolUse gates, `plugin/lib/` everything else, `plugin/tests/` the tests; each `plugin/scripts/<name>.mjs` is a two-line shim so older paths keep working. Terms are defined in [GLOSSARY.md](GLOSSARY.md), and decisions with their history in [docs/adr/](docs/adr/).

`--plugin-dir` replaces the installed `tedy` for that session only. `public-scan.mjs history <repo>` checks every object a push would publish for home paths, email addresses, secrets and the terms in your denylist. `public-scan.mjs file <path>` checks one file even inside an ignored folder.

Every ADR from 0009 on has a `## Prior art` section with pinned evidence, and every `feat`/`fix` commit since the latest tag carries an `ADR:` or `Prior-art:` trailer; `npm test` checks both, and [docs/prior-art/procedure.md](docs/prior-art/procedure.md) gives the formats and the card template. `prior-art-verify.mjs <file>` checks the pinned lines and issue states against GitHub (network, outside `npm test`). `npm test` also fails a release tag whose `plugin.json` names another version, a dead relative link, repository path or line number in the published docs, and any kit file that still names a file the kit retired.

Authoring rules for skills:
- Each SKILL.md opens with a persona, the iron laws and a "not for this skill" section naming the sibling that owns that work.
- Every role skill is model-invocable: none sets `disable-model-invocation`, so after the user's yes the agent runs another role's skill itself through the Skill tool. Switching to another role's work still needs that yes first (the user's rule 18 and the "On the user's yes to running another role's skill" bullet of `plugin/shared/decision-points.md`), and each description says when to use the skill and when not to, so it does not trigger on unrelated requests.
- Every step ends on a checkable completion criterion. Rules are stated positively with a one-clause reason.
- Menu labels are keys of `plugin/lib/labels.mjs`, never literal text.
- A description stays under 1,024 characters and must parse as plain YAML: no ` #` and no `: ` inside it.

## License

MIT, see [LICENSE](LICENSE).

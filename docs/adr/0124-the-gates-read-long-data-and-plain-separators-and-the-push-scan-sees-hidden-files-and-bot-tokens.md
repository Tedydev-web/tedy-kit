# 0124: The gates read long data and plain separators, and the push scan sees a file that attributes hide and a bot token in an address

Status: accepted 2026-12-26 (the maintainer approved it after the counts below). Extends [ADR 0117](0117-the-git-gate-reads-literal-heredocs-functions-and-case-branches-and-refuses-a-publish-verb-held-in-a-variable.md) and [ADR 0045](0045-a-push-that-carries-a-secret-looking-value-in-any-file-asks.md); narrows the refusal of virtual files from [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md). Extended by [ADR 0127](0127-only-the-user-answers-a-card-and-a-push-or-a-removal-is-judged-by-what-the-command-will-do.md) (a commit that the same command makes before it pushes). Amended by [ADR 0128](0128-codex-gets-the-skills-and-the-rules-and-no-gate-and-doctor-says-what-runs.md) (the sixth decision goes with the hooks of Codex).

## Context

All `8,652` distinct shell commands that a gate had judged on the maintainer's machine between 2026-12-12 and 2026-12-26 were judged again by v0.90.0. Three rules refused commands that were harmless when read by hand:

| Rule | Refused | What it was |
|---|---|---|
| longer than `10,000` characters | `53` | nearly always one heredoc that writes a report, a script or a card. The code around it is a few hundred characters |
| "ANSI-C escape can hide command names" | `12` | `$'\t'` right behind `-F`, `-d` or `-t`, and `IFS=$'\n'` |
| the context firewall on `/dev`, `/proc` and `/sys` | `37` | ordinary files under `/dev/shm`, and facts of the kernel such as `/proc/<pid>/cmdline` |

- **A refused long command is written again.** In 15 days `14` of them were refused while the kit was on. The model then wrote the same `204,755` characters once more: nine times whole, four times in parts, once as small edits.
- **The limit guards time, not content.** Its reason is that a hostile command could keep the reader busy until the hook times out. That holds for code. The text of a heredoc is passed over in one step by the reader of the shell, and read once more for each `git commit` in the command, for the check of the commit trailers.
- **A hook that runs out of time is not the same on every host.** Claude Code gives it 60 seconds and then refuses the call (`onFailure: "block"`). Codex gave it 15 seconds and then ran the call, because the entry did not say `onFailure`. Antigravity gives it 60 seconds and then runs the call ([ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md)).
- **The push scan trusted git to show a file.** It reads `git log -p`. One line `*.js -diff` in `.gitattributes` turns the change into "Binary files differ", and a key in that file was pushed without the question. Proven with a test on v0.90.0; none of `160` merged pull requests did it.
- **A bot token in an address was not seen,** by the masking of texts and by the push scan alike: in `…/bot<token>/sendMessage` and behind `BOT_` the pattern asked for a word boundary in front of the digits. `32,372` real commands hold four such addresses, all with the token in a variable.

## Decision

1. **Only code counts against the limit of `10,000` characters (`plugin/lib/shell-unreadable.mjs`).** `tooLongToCheck` adds up the parts that the reader treats as code. The text a heredoc writes does not count, nor do the separators and the blanks around a part. A heredoc inside `$( )` or `<( )` does count, and so does one that a program runs (`bash <<'EOF'`, `python3 - <<'EOF'`), which is judged by the rules it already had. The refusal says so. The whole command may be `40,000` characters. The infra gate uses the same function.
2. **`$'\t'`, `$'\n'` and `$'\r'` pass where they can only be a separator:** as the value of `IFS=` at the start of a command, and glued to `-d`, `-t` or `-F` (`-t$'\t'`). Everywhere else, also after a space, an escape in `$'…'` is refused as before.
3. **The context firewall lets ordinary files under `/dev/shm/` and a fixed list of kernel facts pass (`plugin/gates/context-firewall-gate.mjs`).** `environ`, `maps`, `fd`, `root`, `cwd`, the devices, `/dev/tcp` and `/sys` stay refused.
4. **The push scan reads a hidden change once more (`plugin/lib/pushed-claude-settings.mjs`).** It runs the command it always ran. When git answers `Binary files … differ`, it reads the change a second time with the attributes of an empty tree (`GIT_ATTR_SOURCE`, git 2.41 or newer) and of no file of the user. A file that is binary by its content stays out, as before. When the second read is too large, the places the first one found are still named. The names in the push are read as commits, so a branch called like a folder is scanned; a name git does not know sends nothing. **When the same command moves branches before it pushes (`git checkout -b fix/new && git push`), or the name is a variable, the gate does not guess.** It reads `HEAD`, the names in the push, and the commits named by the git calls before it that can move a branch; a call that only lists or deletes branches or restores files moves none. A name held in a variable is not followed. With nothing found this check lets the push through, and the question about a branch name in a variable stays as it was. With something found the call is refused and says so: the push then runs as a command of its own, where it is judged by what it really sends. A push that only deletes branches sends nothing either and is not scanned. Four settings of the user (`log.showRoot`, `diff.relative`, `diff.interHunkContext`, `core.bigFileThreshold`), `git replace` and the folder the push starts in no longer change what the scan sees. `plugin/agents/reviewer.md` tells the reviewer what `Binary files … differ` on a source file means and which command shows it.
   The question about a push keeps every place it names and its last sentence, up to `1,200` characters; before, it was cut after `180`. The text of a commit that comes from a file (`git commit -F msg.txt`) is also read from the heredoc of the same command that writes to exactly this file.
5. **A bot token is found wherever its shape stands (`plugin/lib/secret-redact.mjs`),** eight to ten digits, `:AA` or `%3AAA`, and 33 characters, also right behind a letter.
6. **A gate that fails or runs out of time refuses the call on Codex too:** `onFailure: "block"` in `plugin/lib/codex-build.mjs`, read by Codex 0.173 and newer. The slow shapes the readers found are gone: empty lines and blanks are read once, and the text of a commit once for each command, not for each `git commit`; a word is compared with a guarded file only when it can lead to the folder of that file, and one whose open `[` would then take too long counts as a match (`plugin/lib/bounded-glob.mjs`); the first part of an address and of a signed token have a limit, 31 and 2,000 characters (`plugin/lib/secret-redact.mjs`).

Rejected:

- **A plain limit of `40,000`.** Commands built to be slow then ran 30 to 73 seconds in the reader, past the limit of every host.
- **Working out where a new branch starts from the git calls before the push.** Built twice, and both times a reader found forms that sent a secret without a word: a name written in full (`refs/tags/v1`), `git branch -u` behind the call that makes the branch, a merge in between, `HEAD`. Of `308` real pushes `11` stand behind such a call. That does not pay for a small copy of git.
- **`$'\t'` anywhere.** The first pattern, written by the readers who attacked the plan, had `60` holes in a fuzz of `48,552` variants: a separator between two words of a command is a way to write that command.
- **`git log --text` for the push scan.** Built first. Real binaries then hold strings that look like a secret: `24` of `47` `.wasm`, `10` of `29` `.node`, `18` of `600` `.so` and `12` of `382` `.ttf` files asked a false question, and a video of 70 MB was "too large to scan".
- **Every cookie in the shared masking.** Built first. It erased ordinary fields of log lines (`cookie=absent method=POST …`). Rules for whole headers belong to the one report that prints them.

## Trial

Unmodified and changed copies side by side, in a sandbox without a network:

- **The same `8,652` commands:** `102` refusals leave their rule. `93` of them pass (`48` length, `12` escape, `33` firewall) and nine are refused by another rule. No other verdict changed. `12` of the `93` were in the client's project.
- `1,908` pairs of a long command and the same command with its data cut short get the same verdict, but for one, which is stricter.
- A fuzz of `48,552` and `18,872` escape variants, each really run in `bash` and `zsh`: no variant runs a command that the gate lets pass and v0.90.0 refused.
- **Two readers then attacked the finished change and found what it had made worse,** all repaired before the merge:
  - A heredoc of `39,000` empty lines and many `git commit` kept the gate busy for `19` to over `60` seconds, and a real Codex 0.180.0 then ran the forced push behind it. v0.90.0 refused it at once for its length. It takes half a second now.
  - A hidden file with one line of `1 MB` took the scan `12` to `97` seconds, depending on the text of that line, because the pattern for a password in an address had no limit on its first part. On v0.90.0 a quarter of that line took `7` seconds in a file that is not hidden. It takes `0.1` seconds now.
  - A hidden file above 64 MB made the question drop the places already found.
- **A third and a fourth reader attacked these repairs.** One repair had made a new fault: a clean branch that the command itself creates was judged by the branch it leaves, so `git checkout -b fix/new origin/main && git push -u origin fix/new` was refused for a `settings.local.json` it does not send. `115` pushes were judged by three versions and then really run against a local remote. They also showed gaps that v0.90.0 has too, closed here because it took a word each: from a folder below the top the scan did not see a `.claude/settings.local.json` at the top, `git replace` hid the original of a commit, and a line of `224 KB` that repeats the start of a signed token took over a minute.
- The fourth reader looked for commands that keep the gates busy and found two more. A commit text of `signed-off-by` and `37,500` blanks before a hundred `git commit` took `60` seconds, because decision 1 lets a text of that length in; it takes less than a second now, with the same answer on `3,000,000` texts put together at random. A word with thousands of `[` took `20` to over `60` seconds, on v0.90.0 as well, and the first repair had caught only the plainest form of it.
- **A fifth and a sixth reader attacked the second repairs, one with pushes and words, one with the sentences of this text.** Nine things were new faults or false sentences of these repairs:
  - A harmless `curl -d '{"points":[[0,0],…]}'` with `126` pairs or more was refused as a read of the secrets folder. The limit counted every comma as a brace group and every closed `[a,b]` as an open bracket. It counts what really costs time now: the heaviest of `22,860` words from real commands has a fourteenth of the limit, and all of them get the answer of v0.90.0, but for a pattern Node cannot read, which v0.90.0 refused in every folder. Of `27,000` patterns put together at random, the slowest under the limit took `0.8` seconds.
  - The guess about new branches was wrong in more forms than two repairs had covered. `3,975` pushes were judged and then really run: v0.90.0 sent a secret or a local settings file without a word in `1,412`, the second repair in `577`. Without the guess it is `42`: `40` with `git fetch . a:b`, two with a new branch whose start is held in a variable. v0.90.0 named a secret that was not sent in `123`, the second repair in `234`, now `4`. The price: `1,088` harmless ones of these made-up pushes have to run by themselves.
- **A seventh reader read only this last repair and found six faults, all of them new.**
  - One word that git cannot resolve ended the whole lookup. `git rebase @{u}; git push` on a branch without an upstream then sent a secret without the question that v0.90.0 asks. Such a word costs only itself now.
  - A call that only lists branches (`git branch --list 'w*'`, or `2>/dev/null` behind `git branch --show-current`) turned the question into a refusal with a reason that was not true.
  - One `$` in an earlier call made the gate read every local branch: a clean push was refused for a branch it does not send, and `150` branches took `2.2` seconds instead of `0.02`.
  - A heredoc that only mentions the file of the commit text was read as that text, the hint for separators did not name its three flags, and decision 4 promised more than the code did.

  All six are taken back or made smaller, each with a test that was red before. **No reader has read this last step.** It was compared with v0.90.0 and with the version before it on the made-up pushes and on the cases of the reader, and with the version before it on `22,011` real commands: no verdict changed, and `28` refusals carry the corrected hint.
- What is still slow: `900` lines `git push` take `14` seconds, `11` on v0.90.0. No real command comes near.
- A hook that sleeps past its limit or ends with an error, on a real Codex 0.180.0 with a scripted model: without `onFailure` the command ran, with it the call was refused.
- `57` ways to hand a heredoc to a shell: the same verdicts in both. `at now`, `batch`, `crontab -`, `parallel`, `su`, `nsenter`, `script` and `screen` pass in both; none was used in `32,372` commands.
- The hidden file and the bot token were pushed without a question on v0.90.0 and ask now; a real font with a token-like string inside does not ask. A reader compared both versions on `117` small repositories: the new one asks nowhere less.
- On v0.90.0 the new tests are red: the length, the separators, the firewall, the hidden file and the bot token.

## Prior art

- Dicklesworthstone/destructive_command_guard issues 684, 341 and 555 (GitHub issues, studied 2026-12-26, via github)
  - card: dicklesworthstone-destructive-command-guard
  - https://github.com/Dicklesworthstone/destructive_command_guard/issues/684 "Only the bytes of that body become inert; lines after the terminator and other pipeline stages stay scanned."
  - https://github.com/Dicklesworthstone/destructive_command_guard/issues/341 "That body is document text being written to a file, not a command to execute."
  - https://github.com/Dicklesworthstone/destructive_command_guard/issues/555 "If a body that is quoted-heredoc data (never executed) could be skipped cheaply, the 300-line case might drop toward the short-command baseline."
  - Lesson: another command guard went the same way in three steps: text for a file is no command, its size must not cost time, and only the body itself is let off.
  - Taken: the body leaves the count, all that stands around it stays in it. Not taken: a list of programs whose input is data; the reader of ADR 0117 already knows which programs run what they are fed.
- gitleaks/gitleaks at `5f6ec56c` (MIT, studied 2026-12-26, via github)
  - card: gitleaks-gitleaks
  - https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/cmd/generate/config/rules/telegram.go#L35 "URL containing token TODO add another url based rule"
  - Lesson: the best known scanner has the same gap, because its rule asks for the word "telegr" and an assignment in front of the token.
  - Taken: the address is a case of its own in the tests. Not taken: five to sixteen digits in front of the colon; eight to ten are what the kit had, and a shorter number matches harmless text.
- Kelven Galvao, guardrails for coding agents (blog, studied 2026-12-26, via web)
  - https://kelvengalvao.com/blog/guardrails-for-coding-agents "which blinds any diff-based scanner"
  - Lesson: a scanner that reads a diff sees what the attributes of the repository let it see, and the change that hides a file can be in the same pull request.
  - Taken: the scan reads the change without the attributes of the repository. Not taken: reading them from the base branch, which matters for a check that runs on a server.
- Hermes Agent Lab, a guard that reads heredocs (blog, studied 2026-12-26, via web)
  - https://hermes-agent-lab.com/blog/hermes-command-guard-heredoc-fix/ "widen only where the body is provably data"
  - Lesson: a repair of a false refusal is reviewed for what it opens; there an independent reader found forms that ran the body.
  - Taken: two readers attacked the plan before it was built, and each opened form was run in real shells.

no social prior art: 2026-12-26 x: "coding agent command guard heredoc text counted as shell code false positive"; reddit: "coding agent command guard heredoc text counted as shell code false positive"
sweep-receipt: sha256:fbda62f6e992ba7f37fca79e43bc1812221c6ec2c66fdf56828ed821a33fe026 (github, x:need_login, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, 46 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A report of up to about `39,000` characters can be written with one heredoc. For longer ones the refusal names the Write tool.
- A push that holds a real bot token in an address now asks. A push of a made-up one asks as well, like every other test value ([ADR 0045](0045-a-push-that-carries-a-secret-looking-value-in-any-file-asks.md)).
- A file hidden by `.git/info/attributes` is still not seen. That file never leaves the machine, so it hides nothing from the reader of the pull request. With a git older than 2.41 the scan works as before.
- A text file above 64 MB that `-diff` hides is now "too large to scan" and asks.
- **On Codex a hook runs only after the user has trusted it (`/hooks`), and once more after every change of it.** Until then Codex skips it without a word. On the maintainer's machine none of the kit's hooks was ever trusted, so no gate has run there in `17` sessions. They should stay so for now: the check for the user's words does not read the transcript of Codex, and with trusted hooks a typed "merge #12" was refused there. That repair is a change of its own.
- On Antigravity a command that keeps a gate busy still gets through when the 60 seconds are over: the kit's own limit of 3 seconds covers waiting, not computing.
- Old gaps of the scan, left as they were: a secret that only the resolution of a merge adds; one in the message of a commit or a tag; a tag on a file; a commit that the same command makes before it pushes (closed in part by [ADR 0127](0127-only-the-user-answers-a-card-and-a-push-or-a-removal-is-judged-by-what-the-command-will-do.md)); the commits of a submodule; commits another remote already has (`remote.pushDefault`); a push without a name where `push.default` is `matching` or `remote.<name>.push` is set, which sends other branches than `HEAD`; a branch that the same command fetches under a new name (`git fetch . a:b`); a new branch whose start stands in a variable or in `$( )` (`git checkout -b new "$start" && git push -u origin new`); and a file whose name holds a quote, a tab, a newline or a backslash.
- Known and left as it was: a command in `at`, `batch` or `crontab -` is not read, and a script file is not opened.

**Kill criterion.** Take back the form (long data, separator, `/dev/shm`) at the first push, merge or kit publish that runs through it without its question. Count the refusals of the three rules again on 2027-01-25: when fewer than ten commands in 30 days used the longer limit, it goes back to `10,000` in total.

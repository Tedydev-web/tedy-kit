# 0124: The gates read long data and plain separators, and the push scan sees a file that attributes hide and a bot token in an address

Status: accepted 2026-12-26 (the maintainer approved it after the counts below). Extends [ADR 0117](0117-the-git-gate-reads-literal-heredocs-functions-and-case-branches-and-refuses-a-publish-verb-held-in-a-variable.md) and [ADR 0045](0045-a-push-that-carries-a-secret-looking-value-in-any-file-asks.md); narrows the refusal of virtual files from [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md).

## Context

All `8,652` distinct shell commands that a gate had judged on the maintainer's machine between 2026-12-12 and 2026-12-26 were judged again by v0.90.0. Three rules refused commands that were harmless when read by hand:

| Rule | Refused | What it was |
|---|---|---|
| longer than `10,000` characters | `53` | nearly always one heredoc that writes a report, a script or a card. The code around it is a few hundred characters |
| "ANSI-C escape can hide command names" | `12` | `$'\t'` right behind `-F`, `-d` or `-t`, and `IFS=$'\n'` |
| the context firewall on `/dev`, `/proc` and `/sys` | `37` | ordinary files under `/dev/shm`, and facts of the kernel such as `/proc/<pid>/cmdline` |

- **A refused long command is written again.** In 15 days `14` of them were refused while the kit was on. The model then wrote the same `204,755` characters once more: nine times whole, four times in parts, once as small edits.
- **The limit guards time, not content.** Its reason is that a hostile command could keep the reader busy until the hook times out. That holds for code. The text of a heredoc is passed over in one step.
- **The push scan trusted git to show a file.** It reads `git log -p`. One line `*.js -diff` in `.gitattributes` turns the change into "Binary files differ", and a key in that file was pushed without the question. Proven with a test on v0.90.0; none of `160` merged pull requests did it.
- **A bot token in an address was not seen,** by the masking of texts and by the push scan alike: in `…/bot<token>/sendMessage` and behind `BOT_` the pattern asked for a word boundary in front of the digits. `32,372` real commands hold four such addresses, all with the token in a variable.

## Decision

1. **Only code counts against the limit of `10,000` characters (`plugin/lib/shell-unreadable.mjs`).** `tooLongToCheck` adds up the parts that the reader treats as code and leaves out the text a heredoc writes. The whole command may be `40,000` characters. A heredoc that is run (`bash <<'EOF'`, `python3 - <<'EOF'`) is judged by the rules it already had. The infra gate uses the same function.
2. **`$'\t'`, `$'\n'` and `$'\r'` pass where they can only be a separator:** as the value of `IFS=` at the start of a command, and glued to `-d`, `-t` or `-F` (`-t$'\t'`). Everywhere else, also after a space, an escape in `$'…'` is refused as before.
3. **The context firewall lets ordinary files under `/dev/shm/` and a fixed list of kernel facts pass (`plugin/gates/context-firewall-gate.mjs`).** `environ`, `maps`, `fd`, `root`, `cwd`, the devices, `/dev/tcp` and `/sys` stay refused.
4. **The push scan reads a hidden change once more (`plugin/lib/pushed-claude-settings.mjs`).** It runs the command it always ran. When git answers `Binary files … differ`, it reads the change a second time with the attributes of an empty tree (`GIT_ATTR_SOURCE`, git 2.41 or newer) and of no file of the user. A file that is binary by its content stays out, as before. `plugin/agents/reviewer.md` tells the reviewer what `Binary files … differ` on a source file means and which command shows it.
5. **A bot token is found wherever its shape stands (`plugin/lib/secret-redact.mjs`),** eight to ten digits, `:AA` and 33 characters, also right behind a letter.

Rejected:

- **A plain limit of `40,000`.** Commands built to be slow then ran 30 to 73 seconds in the reader. The hook has 60, and on Claude Code it refuses when they are over, but the user waits a minute for it.
- **`$'\t'` anywhere.** The first pattern, written by the readers who attacked the plan, had `60` holes in a fuzz of `48,552` variants: a separator between two words of a command is a way to write that command.
- **`git log --text` for the push scan.** Built first. Real binaries then hold strings that look like a secret: `24` of `47` `.wasm`, `10` of `29` `.node`, `18` of `600` `.so` and `12` of `382` `.ttf` files asked a false question, and a video of 70 MB was "too large to scan".
- **Every cookie in the shared masking.** Built first. It erased ordinary fields of log lines (`cookie=absent method=POST …`). Rules for whole headers belong to the one report that prints them.

## Trial

Unmodified and changed copies side by side, in a sandbox without a network:

- **The same `8,652` commands:** `102` refusals leave their rule. `93` of them pass (`48` length, `12` escape, `33` firewall) and nine are refused by another rule. No other verdict changed. `12` of the `93` were in the client's project.
- `1,908` pairs of a long command and the same command with its data cut short get the same verdict, but for one, which is stricter.
- A fuzz of `48,552` and `18,872` escape variants, each really run in `bash` and `zsh`: no variant runs a command that the gate lets pass and v0.90.0 refused.
- The time for each command is that of v0.90.0. Three shapes with many unclosed `[` take over 60 seconds in both.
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

- A report of up to about `39,000` characters can be written with one heredoc. The advice to use the Write tool still stands for longer ones.
- A push that holds a real bot token in an address now asks. A push of a made-up one asks as well, like every other test value ([ADR 0045](0045-a-push-that-carries-a-secret-looking-value-in-any-file-asks.md)).
- A file hidden by `.git/info/attributes` is still not seen. That file never leaves the machine, so it hides nothing from the reader of the pull request. With a git older than 2.41 the scan works as before.
- A text file above 64 MB that `-diff` hides is now "too large to scan" and asks.
- Old gaps of the scan, left as they were: a secret that only the resolution of a merge adds, and a file whose name holds a quote, a tab, a newline or a backslash.
- Known and left as it was: a command in `at`, `batch` or `crontab -` is not read, and a script file is not opened.

**Kill criterion.** Take back the form (long data, separator, `/dev/shm`) at the first push, merge or kit publish that runs through it without its question. Count the refusals of the three rules again on 2027-01-25: when fewer than ten commands in 30 days used the longer limit, it goes back to `10,000` in total.

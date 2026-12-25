# 0118: The reviewer gate lists the read flags it allows, and refuses words the shell builds

Status: accepted 2026-12-25 (the maintainer approved a five-line plan after the count below; `+0` changes to any `SKILL.md` or agent file). Extends [ADR 0109](0109-full-12of12-gate-mutation-radar-reviewer-git-remote-and-live-preskill-smoke.md).

## Context

The reviewer subagent reads text that other people wrote: a pull request, its files, its comments. Its gate lets it run read commands only, so that an instruction hidden in that text cannot write or run anything. For each program the gate named the options that write or run something and allowed the rest.

1. **The refused names were not all the spellings.** On `v0.87.1`, `10` of `19` forms passed the gate and took effect when run in a scratch repository. `sort --compress-program=X`, `rg --hostname-bin=X` and `tree -o` were never listed. `git grep --open=X`, `git grep -iOX` and `sort --outp=F` are shortened or bundled spellings of options that were. `uniq a b` writes to `b` with no option at all.
2. **More were found while writing the fix.** `find … -rm` deletes: inside Claude Code `find` is `bfs`, which has that test. `tree -R -L 1 -H .` writes a file into each folder. `cat a 1<>b` writes to `b`. The shell can also build the option: `find sub ${Y:--delete}`, `find sub {-name,x,-delete}`, and `sort $'\x2doOUT' a`.
3. **A pull request can plant the option as a file name.** The shell puts file names where a pattern stood, and a name may begin with `-`. `rg needle */*.ts` runs a script of the pull request when it holds a folder named `--pre=d`. `sed -n 1p *` edits files in place when a file is named `-i`, and runs a command when one is named `-e1e <command>`. The reviewer's command is an ordinary one in these cases, so no instruction has to reach it. The `grep` function that Claude Code `2.1.358` puts in its shell refuses this itself ("a file here has the name of this option; put ./ before file names"); `rg`, `sed`, `sort`, `find` and `git` have no such guard.
4. **The same gate alone let `gh api -iXPOST` through.** The git gate refuses it in the same dispatch, so no write was open there.
5. **An independent review of the first version, by a model of another vendor, found more, all older than this change.** `echo hi > '&1'` writes a file named `&1`. `printf -v PATH .; ls` runs a program of the pull request. `$''{-name,x,-delete}` and `{"a b",-o,-delete}` passed the new brace rule. `rg needle *.14` runs `z.14` through a planted `--pre=python3.14`, because `python3.14` is a program in `PATH`. `review-calibration.mjs match --base --output=OUT` wrote a file. Each was run in a scratch repository before it was fixed.

No sign was looked for that anyone used these. Limits: one machine, Linux, `bash` and `zsh`.

## Decision

1. **Allowed flags are listed for the programs that can write or run something (`plugin/lib/read-only-flags.mjs`):** `sort`, `uniq`, `tree`, `base64`, `file`, `rg` and `git grep`, and the tests of `find`. A long flag must be spelled in full. Letters in a bundle are read one by one, and a flag that takes a value takes the rest of its word or the next word, as the program does.
2. **`uniq` reads standard input only**, because its second file name is its output.
3. **The other git reads keep a list of refused options.** This departs from the approved plan, which named them too. `3,420` runs of `19` read subcommands with every shortened spelling of ten risky options found one that writes a file outside `git grep`: `--output`, spelled in full, which was refused already. The runs had no program configured, so they missed `git cat-file --textc` and `git diff --no-index --ext-d`, which run a program the repository's own config names; every spelling of the two is now refused. Plain `git diff` runs the same program, so they opened nothing new. A list of allowed flags would need about `350` names.
4. **A word the shell builds is refused when it could become an option.** A variable is refused unless it sits inside double quotes after literal text; `$?` passes. `${(` and `${${` are refused everywhere, because zsh can run the value of those. A brace at the start of a word or inside a flag's name is refused whatever it holds, and so is `$'…'` with an escape. A pattern (`*`, `?`, `[`) at the start of a word or inside a flag's name is allowed only for programs on a list that have no option that writes or runs something, such as `ls`, `cat`, `head` and `wc`; `./*` passes for all. `rg x *.ts` passes, as do the endings of other source and text files, because `rg` looks a program without `/` up in `PATH` and none of the `2,485` names there has such an ending; `*.14` and `*.so` are refused. `test` and `printf` evaluate a name such as `w[$(command)]`, so they take no pattern except after `./`.
5. **`<>` is a write**, and `&1` or `&2` is a stream only when it is unquoted and joined to its `>`. An operator inside quotes is text, so `rg '>[A-Z]' src` passes; the old gate refused it.
6. **`gh api` options bundled behind `-i` are read** as the git gate reads them. `printf -v` is refused, and `review-calibration.mjs` passes its two revisions to git after `--end-of-options`.
7. **The refusal names the option** and says to spell a read flag in full, pipe into `uniq`, or start a pattern with `./`.

The tester gate shares the git part, so it uses the `git grep` list too.

## Prior art

- GMO Flatt Security, "Pwning Claude Code in 8 Different Ways" (security research, studied 2026-12-25, via web)
  - card: flatt-pwning-claude-code
  - https://flatt.tech/research/posts/pwning-claude-code-in-8-different-ways/ "because Git parses abbreviated arguments, it was possible to bypass this filtering"
  - Lesson: Claude Code's own read check had the same fault with the same programs, and its fix replaced refused patterns with allowed ones.
  - Taken: a list of allowed flags for programs that can run something. Not taken: a list for every program; `ls`, `cat`, `wc` and the like have no such option.
- Imbad0202/academic-research-skills at `96b59ed8` (source, studied 2026-12-25, via github)
  - card: imbad0202-academic-research-skills
  - https://github.com/Imbad0202/academic-research-skills/blob/96b59ed8bc5454e3409c4c475c612df37d47d083/scripts/ars_write_scope_guard.py#L21 "DENIED WHOLESALE. A single-phase agent may not run any Bash;"
  - Lesson: after six review rounds its author holds that no check of a command string proves a read, and refuses the shell to its fenced agents.
  - Taken: the statement that this gate lowers the risk and does not remove it. Not taken: refusing the shell, because a review reads history, blame and other revisions through git.
- ahmad_dogar, "Is Bash(git *) safe?" (blog post with test results, studied 2026-12-25, via web)
  - https://dev.to/ahmad_dogar_7d098f5e48f72/is-bashgit-safe-i-tested-the-git-allowlists-of-claude-code-codex-and-an-mcp-shell-server-1m7h "It asks about anything it cannot read."
  - Lesson: eleven commands, five of them risky git ones, against three allowlists; one `git log` option wrote a file through a rule that named the subcommand. The author's hook lists options and stops at variables and patterns.
  - Taken: refusing words the shell builds. Not taken: a question to the user, because a subagent cannot ask.

no social prior art: 2026-12-25 x: "coding agent read-only shell command allowlist bypass flag"; reddit: "coding agent read-only shell command allowlist bypass flag"

Neither network could be read that day (X asked for a login, Reddit answered 403); the web fallback for both returned blog posts only.

sweep-receipt: sha256:f76442d8d73aad2cfa02fdd7ce4945f80676e2a8ff6a3332257b178e0ffd8514 (github, x:need_login, x_fallback, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv:error, openalex, lobsters, 63 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A read flag that is missing from a list is refused until it is added. The refusal costs the reviewer one more call.
- This is not a sandbox. A folder in a pull request laid out as a bare git repository carries its own git config, and `git -C <that folder> diff` runs the program it names. That was confirmed in a scratch repository, is not a matter of flags, and stays open.

**Checked, 2026-12-25.**

- `plugin/tests/reviewer-gate-flag-lists.test.mjs`: `53` forms are run in `bash` and `zsh`, must take effect in at least one, and must be refused; `39` of them passed the gate of `v0.87.1`. `12` commands are run in a folder with a planted file name, must take effect, and must be refused; all `12` passed. `40` further spellings are refused, `36` of which passed. `46` ordinary reads pass.
- Every flag the lists mark as taking a value is run with a risky option as its next word, for `sort`, `rg`, `git grep` and `file`; none takes effect.
- All `12,234` distinct shell commands of `483` reviewer runs on the maintainer's machine, old gate against new: `11,299` were allowed and all still are, and `6` reads that were refused for a `>` inside quotes now pass. The first version of decision 4 refused `53` of them; each was read, all were harmless, and the rule was narrowed. `10,399` distinct tester commands are judged as before.
- Eight new source mutants are killed, eleven in the group.

**Kill criterion.** Widen or drop a list when the gate log shows more than `10` refusals of real reads by it in 30 days. Replace the lists with a refusal of the shell for this agent at the first command that writes or runs a program through this gate.

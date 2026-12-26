# 0117: The git gate reads literal heredocs, functions and case branches, and refuses a publish verb held in a variable

Status: accepted 2026-12-24 (the maintainer chose "loosen and tighten together" after the counts below; `+0` changes to any `SKILL.md` or agent file). Extends [ADR 0111](0111-gate-false-denies-on-valid-reads-tester-temp-helpers-and-headless-eval-grading.md), whose first context item left the unreadable-code refusals for a separately approved plan. Extended by [ADR 0124](0124-the-gates-read-long-data-and-plain-separators-and-the-push-scan-sees-hidden-files-and-bot-tokens.md).

## Context

The git gate refuses a command it cannot read, without asking, because the user cannot check that form either. The refusals of 2026-12-16 to 2026-12-24 on the maintainer's machine were taken from the session transcripts and read again.

1. **How many, and what they were.** `129` refusals in nine days, `56` of them inside subagents. A random sample of `30` was read by hand: `30` were harmless and `0` carried a push, a merge or a publish.
2. **Three spellings make most of them.** One heredoc with a quoted tag on `python3` or `node` (`52`), a shell function (`34`), a glob pattern in a `case` branch (`7`) and `command -v "$x"` (`2`). In each the whole text is in the command and only the reader could not follow it. The next group, a command word held in a variable (`11` with a literal value), needs the value of a variable and is left alone.
3. **The refusal sent the agent to a less visible form.** Its advice is a script file run as `python3 <file>`. The gate does not read script files, so the same code moved from a place the gate can read to one it cannot.
4. **The same reader let real writes through.** Probing the forms found holes on `v0.87.0`: a function written with a space before or inside its parentheses (`f () { git push origin main; }; f`) passed with no question, so did a push in a `trap` handler, so did a push whose words carry escaped quotes inside `bash -c "…"`, and so did a kit publish script whose write verb or `--apply` sat in a variable (`V=post; node …/github-write.mjs $V draft.md`). No real command of the period used either.

Limits. One machine and one client. The gate log counts `161` refusals for the same days against `129` in the transcripts; the difference was not explained.

## Decision

1. **A quoted heredoc is the code after `-c` or `-e` (`plugin/lib/shell-segments.mjs`).** When a line holds exactly one heredoc operator, its tag is quoted and it feeds the standard input of `python` or `node`, the reader rewrites that command to the inline form, so every gate judges the body under the rules it already has for one-liners. The code is placed directly after the program name, so an option in between that takes a value cannot hide it. The rewrite is refused, and the old refusal stays, for an unquoted tag, a body whose closing tag is missing, a second heredoc, a heredoc on another descriptor, a later stdin redirect, a pipe, `xargs`, and any shell (`bash <<'EOF'`).
2. **A function body is ordinary commands, and each call is judged with its own arguments (`plugin/lib/shell-function-calls.mjs`).** The head `name() {` is set aside and the body is judged as written, where `$1` counts as an unknown value like any variable. Every call in the same command then adds the body again with that call's literal arguments in place of `$1`, `$@`, `$*`, `${@:2}` and `${1:-x}`, through nested calls and after a `shift`. A call is refused when the body cuts, slices or defaults an argument in any other way (`${1#x}`, `${*:2}`, `${1-}`), because the gate would have to compute the value. A body belongs to the function that holds it; where the end of a function is unclear it belongs to every function defined before it. More than `400` added bodies or `20,000` characters is refused, which bounds a function that calls itself.
3. **Two things stay closed after a definition.** An interpreter or a shell that reads its standard input is refused, because a call may feed it. A `cd`, `pushd` or `popd` is refused, because the gate cannot tell in which order the body runs.
4. **A `case` pattern is not a command.** Patterns made of plain or quoted words are dropped; a pattern that holds a substitution is kept and judged, and so are the branches.
5. **`command -v` and `command -V` are lookups.**
6. **A publish verb must be literal.** A kit publish script is refused when its write verb is held in a variable, when `--apply` reaches it through one, or when both the script name and its first argument are variables and a kit publish script is named in an assignment of the same command (`T=…`, `for`, `set`, `read`, an array). The name or the flag in a search or a printed text does not count. A read verb, an id or a file in a variable passes as before.
7. **A `trap` handler is commands.** The first argument of `trap`, after the shell's own quoting is resolved, is judged like the rest of the line, in every spelling (`trap f\ -X\ POST EXIT`, a redirect after it, `command trap`). A push in it asks and a call to a function in it is followed; `trap 'rm -rf "$d"' EXIT` passes. Without this a function would have opened a way to a push that the old refusal of every function closed, and written bare it passed already.
8. **The string of `bash -c` is decoded before it is read, and three more leading words are seen through.** `bash -c "\"git\" push origin main"` asks; before, the escaped quotes stayed on the word and the push passed. `noglob`, `nocorrect` and `coproc` in front of a push hid it as well. All four holes were already on `v0.87.0`.
9. **The advice names the heredoc.** The refusal text now offers one quoted heredoc next to the script file.
10. **Not done.** Following a variable to its value and reading script files. A write flag that reaches `gh api` or `python3 -c` through a variable is not seen, inside a function or outside one, as before. Neither is a flag built by a brace expansion (`{-X,POST}`, or a publish verb in one) or a command string given to `compgen -C`.

## Prior art

- Dicklesworthstone/destructive_command_guard issue 674 (GitHub issue, studied 2026-12-24, via github)
  - card: dicklesworthstone-destructive-command-guard
  - https://github.com/Dicklesworthstone/destructive_command_guard/issues/674 "The heredoc delimiter is quoted, so the shell passes the body to `node` untouched, and `node` runs it as JavaScript."
  - Lesson: another command guard met the same refusals and closes them one receiver at a time; an option after `node` was enough to lose the receiver, and a search for "heredoc" finds `195` issues there.
  - Taken: only a quoted tag, and the receiver is found with the parser the gate already uses for interpreter options. Not taken: analysing the body by language with a time limit; the existing one-liner rules are applied instead.
- openai/codex at `c38deaad` (source, studied 2026-12-24, via github)
  - card: openai-codex
  - https://github.com/openai/codex/blob/c38deaad741577294d6fc4769532ec6c3d07dc79/codex-rs/shell-command/src/bash.rs#L131 "for identifying dangerous literal commands, but must not be used to prove"
  - Lesson: a reader that allows by proof lists the syntax it accepts and rejects the rest; a reader that only looks for danger may skip what it does not know.
  - Taken: each new form has a narrow accepted shape and falls back to the refusal outside it. Not taken: a tree-sitter grammar, which would be the kit's first runtime dependency.
- anthropics/claude-code issue 104458 (GitHub issue, studied 2026-12-24, via github)
  - card: claude-dev-rethinking-best-practices
  - https://github.com/anthropics/claude-code/issues/104458 "Hand-written parsers get heredocs, quoting, `$()` and compound commands wrong."
  - Lesson: the reporter dropped text matching after nine false refusals in one day. The host does not hand its own parse to a hook, so a gate that must read the command keeps its own reader.
  - Taken: the change is checked against real shells and against every real command on hand, not only against written cases. Not taken: moving the check to branch protection, which cannot see a comment or a tracker write.
- oraios/serena issue 2204 (GitHub issue, studied 2026-12-24, via github)
  - card: oraios-serena
  - https://github.com/oraios/serena/issues/2204 "The snapshot silently never happened, and we only noticed later."
  - Lesson: a refusal drops the whole command, including the parts that were fine.
  - Taken: fewer harmless commands are refused. Not taken: turning the refusal into a note, because this gate guards writes the user answers for.

no social prior art: 2026-12-24 x: "coding agent hook denies heredoc and shell function commands it cannot parse"; reddit: "coding agent hook denies heredoc and shell function commands it cannot parse"
sweep-receipt: sha256:9fc9fa27cb8246860ed3bc47ee2728843c0933516eee1796d20f338833471796 (github, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 62 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A quoted heredoc, a function and a `case` now cost no rewrite. The code they carry is judged by the gate, where the script file it used to become is not.
- A push in a function body asks like a bare push, where it used to be refused. Its question shows the command as typed, so a target held in `$1` is shown as `$1` with the call beside it.
- The gates that share the reader see more: the tester gate and the review-run gate now find a push or an `npm test` inside a function body. Both missed it before, and the git gate's refusal hid that.
- The reviewer gate still refuses functions and heredocs.

**Checked, 2026-12-24.**

- `plugin/tests/git-gate-literal-shell-forms.test.mjs`: `17` of the first `53` cases red on `v0.87.0` (`12` readable forms refused, `5` writes let through), all green after. The cases added while hunting bypasses of the new reading are in the same file.
- `107` forms added to the real-shell oracle (`320` in all, `bash` and three `zsh` modes): `104` of them really run the marked command, and none of those passes the git gate or the reviewer gate. On `v0.87.0` `16` of the new forms ran and passed.
- The real refused commands replayed through the full dispatcher: `91` of `134` pass, where `0` did (the list grew by five during the day).
- All `15,641` distinct shell commands of those transcripts, judged by the old and the new reader across seven gates: `120` go from refused to allowed in the git gate and `0` from allowed to refused. None of the `120` holds a git write, a `gh` write or a kit publish. One harmless function that uses `${2:+$2}` is now refused by the tester gate too; the git gate refused it already.
- `946` pairs of a function argument and an ordinary variable in the same position: the function is never judged more loosely, and `4` pairs are judged more strictly.
- One adversarial review found six defects after these checks first passed: four forms that ran a push without a question (an option with a value before the heredoc, a heredoc with no closing tag, a cut argument, a function called from a `trap`) and two needless refusals. Each is closed at its cause and pinned by a test. The first repair of the `trap` case matched one spelling and left `19` others open; they were found by running each spelling in a real shell, and the reader now takes the handler from the parsed words. The repairs had no second review.
- Eight source mutants of the new reading are killed by the mutation audit.

**Kill criterion.** Remove the form (heredoc, function or `case`) at the first push, merge or kit publish that runs through it without its question. Count the refusals again after 30 days of use: if they are not under half of the `14` a day measured here, the reading is not worth its size and the variable case is the next question.

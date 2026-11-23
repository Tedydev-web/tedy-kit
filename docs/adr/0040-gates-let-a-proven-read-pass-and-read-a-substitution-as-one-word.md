# 0040: Gates let a proven read pass, and read a substitution as one word

Status: accepted 2026-11-23 (user decisions: the five-step plan of the base audit's gate package approved; "fix the shell reader at its root" chosen over a narrower patch).

## Context

The base audit of 2026-11-23 replayed 14 days of shell calls, about 31,000 commands, through the gates of v0.21.0. It found two costs and one hole:

- **The profile guard asked about reads.** It asked on 375 calls. Most only read the profile config, the rules or the user settings (`cat`, `rg`, `jq`, `git diff`), which the guard exists to protect from writes.
- **The git gate refused plain reads.** 286 commands were refused as unreadable. In 155 of them the command word was "not literal", and 94 of those were an assignment from a substitution with more than one word, such as `f=$(ls docs | head -1); sed -n 1,4p "$f"`.
- **The same misreading hid a push.** The tokenizer split `X=$(echo a b)` at its blanks into `X=$(echo`, `a` and `b)`. The gate skipped the first word as an assignment and judged `a` as the command, so the command after it was never judged. `X=$(echo a b) git push origin main` was allowed unasked. So was a push after a `#` comment that holds a quote, because the quote swallowed the next line. A probe of 40 such forms found 22 allowed.

One cause sits under the second and third finding: the shell reader in `plugin/lib/shell-segments.mjs` knew where a substitution ends when it split a command into segments, and forgot it when it split a segment into words.

## Decision

1. **The profile guard lets a proven read pass.** A command passes when its program only reads and no redirect writes into a guarded file:
   - the plain readers (`cat`, `head`, `wc`, `jq`, `stat`, `ls`, `diff` and the like), but not `less` or `more`, which can write a log file;
   - `rg` without `--pre` or `--hostname-bin`, `find` without `-delete`, `-exec`, `-ok`, `-fprint` or `-fls`, and `sed` without `-i`;
   - `git log`, `show`, `diff`, `status`, `blame`, `ls-files`, `grep`, `rev-parse` and `shortlog`, without `--output`, `--ext-diff`, `-O` or `--open-files-in-pager`.
   Everything else that names a guarded file asks as before, including `git add` and `git commit`.
2. **One scanner finds where a substitution or an expansion ends**, for `$(…)`, backticks, `${…}`, `<(…)` and `>(…)`. It follows nested ones, quotes, plain parentheses, comments and heredocs inside them, and it does not recurse. The segment splitter, the tokenizer and `substitutions()` all use it, so the three agree. A substitution or an expansion stays one word, whether quoted or not. A backslash inside `$'…'` is read as an escape, so `$'it\'s'` ends where the shell ends it.
3. **A comment ends its line, and its text is still judged.** An unquoted `#` at the start of a word ends the line for the splitter, so a quote inside the comment cannot swallow the next line, and its text does not count when the splitter looks for a heredoc. The git gate and the infra gate still judge the comment's text as commands, which can only make the verdict stricter. The reviewer gate skips it. A `#` inside open parentheses or square brackets is refused like text that never closes: there the shell may read it as arithmetic or a glob (`(( 1 # 2 ))`, `$[ #a ]`, zsh `*(#qN)`), and the gate cannot tell which.
4. **Text that never closes is refused.** When a quote, a substitution or an expansion has no end, the git gate, the infra gate and the reviewer gate refuse the command, as they do for substitutions nested past 20 levels. A backtick pair with another unescaped backtick inside it counts as never closing: bash ends the pair at the first backtick, zsh reads the quotes inside first, and the gate does not pick a side.
5. **The body of a substitution is judged as commands by every gate.** `walkSegments` and `splitSegments` now return the bodies too, and the profile guard walks them. The gates that scan words for a path or a kit script used to see those words only because the tokenizer split the body by accident. The same holds for a heredoc with an unquoted tag: the shell expands a `$(…)` or a backtick pair in its body, so the splitter returns their commands too. A heredoc tag that is not one plain or fully quoted word (`<<"E"OF`, `<<E$X`), and a `<<` inside open parentheses or square brackets, are refused like text that never closes, because the gate cannot tell where the body ends.
6. **A git subcommand built at run time is unreadable**, like a command word built at run time: `git $(echo push) origin main` is refused.
7. **The reviewer gate also checks each segment for a substitution** after comments are split off, so a quote inside a comment cannot hide one.
8. **A word full of braces is not matched as a path glob.** The token gate and the secrets gate turn each word that holds glob characters into a pattern and ask `path.matchesGlob` whether it names the guarded file. Brace expansion doubles the work with every `{a,b}` group, so a `node -e` one-liner of 245 characters kept both gates busy until the hook timed out and blocked the call. A word with more than 16 braces, or whose braces and commas could expand to more than 1,000 paths, now counts as no match.

## Consequences

- **Fewer false refusals.** On the same 14 days, commands refused as unreadable fall from 286 to 176, and the profile guard's asks fall from 375 to 306 before the reader change.
- **Hidden pushes are judged.** On the probe lists, a push after a hidden word is allowed in 0 of 40 forms (22 before), a push inside a substitution or a heredoc body in 0 of 22 (11 before), and a word built at run time in 0 of 16 (4 before). The profile-guard probe of 232 write forms shows no write that asked before and passes now, and 68 that passed before and ask now.
- **Checked against real shells.** A probe runs 213 forms in bash, zsh, zsh with `extendedglob` and zsh `eval`, with the push replaced by a marker file. The marker was written while the git gate allowed the form in 92 cases on v0.21.0 and in 3 now. For the reviewer gate, with a write in place of the push, the count falls from 42 to 0. The probe covers these forms and these shells, not every form a shell accepts.
- **What stays open.** The three remaining forms put a heredoc before the command word (`<<EOF git push origin main`). The git gate does not skip a heredoc there, as the README lists among its limits, and this ADR does not change that.
- **New refusals.** `"$(cat <<'EOF' … EOF)"` with the closing parenthesis on the tag's line is refused as never closing. bash accepts it with a warning and zsh rejects it; the form with the parenthesis on its own line passes. A comment inside a subshell or an array (`(cd a # note`, then the next line) is refused too; a comment after the closing parenthesis passes. In the 14-day replay that rule changed no verdict.
- **A looser spot, taken on purpose.** A path that reaches the guarded file only through more than 1,000 brace alternatives is no longer caught by the token gate or the secrets gate. Before, such a word did not get an answer either: the hook timed out. A numeric range such as `{1..1000000}` can still stall the match; the hook timeout then blocks the call as before.
- **The gate is still not a boundary.** It reads command text. A script file, or a form crafted against the reader, still passes. The threat model stays a model's honest mistake, as position `enforcement-gates` records.
- **The reader has a growth test.** `regex-backtracking-probe.mjs` feeds it 200,000 characters of nested expansions, backticks, comments, hashes and parentheses, and fails when CPU time grows faster than linear.

## Prior art

- POSIX Shell Command Language, Token Recognition (The Open Group, studied 2026-11-23, via web)
  - https://pubs.opengroup.org/onlinepubs/9699919799/utilities/V3_chap02.html "The characters found from the beginning of the substitution to its end, allowing for any recursion necessary to recognize embedded constructs, shall be included unmodified in the result token"
  - https://pubs.opengroup.org/onlinepubs/9699919799/utilities/V3_chap02.html "If the current character is a '#', it and all subsequent characters up to, but excluding, the next <newline> shall be discarded as a comment."
  - Lesson: the shell itself keeps a whole substitution inside one token and drops a comment before it splits words; a reader that does neither sees different commands from the shell.
  - Taken: decisions 2 and 3. Not taken: a full shell grammar; the reader still refuses what it cannot read.
- affaan-m/ECC (MIT, studied 2026-11-03, via github)
  - card: affaan-m-ecc
  - https://github.com/affaan-m/ECC/blob/b38be6a7f6350964d59328b52f0624e1d1d552d1/scripts/hooks/gateguard-fact-force.js#L1028 "fails closed: a guard that allowed it would be bypassed by one more level."
  - Lesson: a guard that cannot see the whole request refuses it.
  - Taken: decision 4, the refusal of text that never closes.
- u/Far_Business4773 on r/ClaudeCode (Reddit post, studied 2026-11-23, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1wg1vky/i_tried_40_ways_to_make_my_coding_agent_rewrite/ "40 tool calls, fed to the hook the way Claude Code feeds them (JSON on stdin), no model, no native deny list, just the script."
  - Lesson: a command hook is measured by replaying crafted calls through it with no model involved (there, 11 of 40 got through), and a text hook never reads an opaque script.
  - Taken: the probe lists and the old-against-new replay as the check of this change. Not taken: a claim that the gate bounds crafted input.

position: enforcement-gates conforms

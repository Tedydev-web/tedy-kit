# 0045: A push that carries a secret-looking value in any file asks

Status: accepted 2026-11-23 (user decision: the three-commit plan approved, this one as a question that names `file:line` and never the value. Added while building, not yet read by the maintainer: the question for commits too large to read, the commit named beside each place, and the review date). Reviewed 2026-12-24: the question stays as it is, with no exemption for test folders (see Review below). Extended by [ADR 0124](0124-the-gates-read-long-data-and-plain-separators-and-the-push-scan-sees-hidden-files-and-bot-tokens.md) and by [ADR 0127](0127-only-the-user-answers-a-card-and-a-push-or-a-removal-is-judged-by-what-the-command-will-do.md).

## Context

The git gate already reads the commits a push sends that the target remote lacks, and refuses the push when they add a secret-looking value to a `.claude/settings*.json` (ADR 0002). Every other file passed unread. The same pattern list checks the whole tree at release time (`public-scan.mjs`, ADR 0042) and a teammate's change in a review, but not the user's own push from a project repository.

On 2026-11-23 the remote-ref reflogs of the repositories on the maintainer's machine gave 695 recorded pushes with a known before and after. Replayed through the patterns, 25 of them (3.6%) add at least one matching line, at 74 places. In 12 of the 25 every matching file is a test or fixture file, in 3 every one is a document, and 10 touch at least one source or config file; none touches a dotenv file. Whether any of the 25 is a real secret was not determined, because the values were not read. One push was too large to read. The first push of a new branch leaves no before, so those are not in the count.

Hosting-side protection is not known to cover this. GitHub documents push protection for users as "on by default for public repositories" (https://docs.github.com/en/code-security/secret-scanning/working-with-secret-scanning-and-push-protection/push-protection-for-users); the user's project repositories are private, and whether their owners enabled it was not checked.

## Decision

1. **Every file is scanned, and a match asks.** For a push, the gate reads the added lines of the commits the target remote lacks and asks when one matches the pattern list the public scan uses. The question names up to five places as `file:line (commit <short sha>)` and counts the rest. It never shows the value.
2. **It asks, it does not refuse.** A pattern list cannot tell a test fixture from a live key, and in about half of the replayed questions every match sits in a test file. The user answers; no allow list, ignore file or inline marker is kept.
3. **The settings refusal stays a refusal.** A match in a `.claude/settings*.json` is still refused before this question is reached.
4. **A push too large to read asks.** When the patch of the outgoing commits passes 64 MB the gate asks instead of passing them unscanned. Any other failure to read them (no repository, no commits) passes, as it does for the settings check: such a push fails on its own.
5. **Always on**, with no setting. Another reason to ask about the same push is shown beside this one.
6. **Review on 2026-12-21.** Count this question in the gate log and how often the user allowed it. If nearly every one is a fixture under a test folder, weigh leaving test folders out on that evidence, not before.

## Consequences

- A push that carries a test fixture shaped like a token now asks. In the kit's own repository 9 of 255 recorded pushes would have asked, all for test files.
- The line number is the line in the commit that added the value. A later commit in the same push may have moved or removed it, so the commit is named too.
- A value added and removed again inside the pushed commits still asks: the history carries it.
- Not read: commit messages, pull request text, the changes a merge commit makes on its own, and a push written inside a script file. A push that only deletes a remote branch is scanned as if it sent the current branch.
- Cost per push: one more `git log -p` over the outgoing commits. A whole history of 26 MB took under one second here; a history over the limit was stopped in under five seconds, inside the hook's 60 seconds.
- The oracle test replays its 213 command forms with a feature-branch push whose commits carry a matching value. Wherever bash or zsh runs the push, the gate holds it, except the three heredoc forms already known.
- No eval measures whether the question changes what gets pushed. The replay counts questions, not leaks prevented; no leak through a push is recorded on this machine.

## Review, 2026-12-24

Counted in the gate log on the maintainer's machine. The log rotates at 5 MB and held 2026-12-16 to 2026-12-24, 8 days of the 31 since the decision.

- 6 rows asked this question, for 2 pushes. The user allowed both.
- One push carried its matches in one test file. Leaving test folders out would have removed that question.
- The other push synced a fork with its upstream. The question counted 40 places and showed 5, all in test files. The same scan run again on that branch against the fork's main branch finds 87 places in 42 files, 68 under a test path and 19 outside (translation files, stylesheets, workflow files, docs, an example env file, source). That range is wider than the pushed one, so 19 is an upper bound and the 35 places not shown at the time are not known.
- Each push was asked 3 times: the approval is bound to the exact command text, and the retried command differed from the approved one.

"Nearly every one is a fixture under a test folder" is not shown by 2 pushes, and one of them has matches outside test paths in the rescan. The maintainer kept the question unchanged on 2026-12-24. No behaviour changes with this review.

Limits. Questions asked between 2026-11-23 and 2026-12-15 are not counted: the log had rotated, and a search of the session transcripts on this machine found only the two questions of the second push. Whether the 19 places are fixtures or public values was not read.

Open, with no plan: a push asked three times because the approved command and the retried one differ in text.

## Prior art

- GitHub Docs, About push protection (vendor documentation, studied 2026-11-23, via web)
  - https://docs.github.com/en/code-security/secret-scanning/introduction/about-push-protection "push protection blocks pushes that contain secrets before they reach your repository"
  - https://docs.github.com/en/code-security/secret-scanning/introduction/about-push-protection "anyone with write access to the repository can bypass push protection by specifying a bypass reason"
  - Lesson: the vendor stops the secret at the push, not after it, and lets the person who pushes pass a match by giving a reason.
  - Taken: decisions 1 and 2, the check at the push and a question a person can answer. Not taken: reliance on the hosting side, which is documented as on by default for public repositories only.
- gitleaks/gitleaks (MIT, studied 2026-11-23, via github)
  - card: gitleaks-gitleaks
  - https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/README.md#L177 "You can configure the behavior of `git log -p` with the `log-opts` option."
  - https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/README.md#L488 "If you are knowingly committing a test secret that gitleaks will catch you can add a `gitleaks:allow` comment to that line"
  - https://github.com/gitleaks/gitleaks/issues/579 "I can see the situation where a secret could be found during the pre-commit hook routine"
  - Lesson: the standard scanner reads `git log -p` over a commit range, and a scanner that refuses had to grow an inline marker, an ignore file and a baseline for values that are not secrets.
  - Taken: the patch of a commit range as the thing to read. Not taken: the binary, which every machine would have to install while the kit already ships a pattern list; and the allow list, which the question replaces.
- u/utilstudios on r/ClaudeAI (Reddit post, studied 2026-11-23, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1mdk90e/watch_out_claude_code_casually_commits_keys_and/ "Claude Code will sneakily add a password or API key or Auth token directly into a script or a markdown documentation file"
  - Lesson: a coding agent writes the value into ordinary scripts and documents and commits it, and the author caught it only by reading every commit.
  - Taken: decision 1, every file and not only settings files. Not taken: a second model pass that reviews each commit for secrets.

position: enforcement-gates conforms

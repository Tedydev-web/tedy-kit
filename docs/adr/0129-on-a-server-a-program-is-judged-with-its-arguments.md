# 0129: On a server a program is judged with its arguments

Status: accepted 2026-12-26 (the maintainer chose on a card to let the held reads through and to keep the forms that write). Extends [ADR 0029](0029-devops-role-boundary-is-credentials.md) (what counts as a read on an ssh host).

## Context

`infra-gate` and `infra-run.mjs` give every command on a server a class. An R0 read runs as it is, an R1 read goes through `infra-run.mjs read` without a question, and everything above is a change: M on a dev or staging server, which the runner runs at once, P on production, which needs a preview and an approval, and D for what deletes. On a server the class came from the name of the program; only `sed`, `systemctl`, `find` and `crontab` were judged with their arguments. That was wrong in both directions:

- **Reads were refused.** A program on neither list of names counts as a change, so one `cut` behind a log made the whole line a change. The runner's log on the maintainer's machine has `10,758` rows from 2026-11-18 to 2026-12-26. It refused `272` reads for their class, and `184` of them only read: `cut` `63` times, `sort` and `ssh-keygen -l` `16` times each, then `sshd -T`, `last`, `iptables -S`, `for`, `zgrep`, `shasum` and others. In `62` cases a preview or an approved run on the same environment followed within five minutes. `14` of the `534` commands that ran with the user's approval were such reads.
- **Changes ran without a question.** `ip`, `hostname`, `date` and `ss` were reads by their name, so `ip link set eth0 down` ran on a production server as it was. `curl`, `wget`, `scp` and `rsync` got no class there: alone they were refused, next to a harmless command nobody saw them, so `uptime; curl -X DELETE http://localhost:9200/index` ran too. ADR 0029 says that a program the table does not know is a change. `env`, which prints every variable, was overlooked in the same way. `journalctl --vacuum-size=1M` and `find -fprint <file>` ran through `read`.
- **`curl -sX POST` counted as a read,** also for a mapped Jenkins and for a DNS record at Cloudflare, because only `-X` as a word of its own was read.

Neither the log nor the `22,011` real commands below hold a harmful case of the last two kinds.

## Decision

1. **Two lists, by what a program was before (`plugin/lib/infra-classify-host-forms.mjs`).** A program that was held passes only in the forms that are listed. A program that was a read is held only in the forms that are listed. A form nobody thought of keeps the class it had. `ip` is the exception: only its reading verbs are listed, because it takes any beginning of a word (`ip l s eth0 down`).

   | What the command does | Class | Forms |
   |---|---|---|
   | only reads | R1 | `cut`, `tr`, `zgrep`, `last`, `pgrep`, `shasum`, `cksum`, `diff`, `getent`, `od`, `jq`, `sw_vers`, `command -v`, `for`, `exit`, `env`; `sort` and `uniq` with short options, except `sort -S` and `-T`; `sshd -T`, `ufw status`, `iptables -S` and `-L`, `ssh-keygen -lf`, `crontab -l`, `tailscale status`, `fail2ban-client status`, `dpkg -l`; a `curl` with GET or HEAD, an `http` address and options from a list |
   | is none of these reads | M, so P on production | every other form of the programs above, and every `wget` |
   | changes the host | M, so P on production | `ip` with any verb but `show`, `list`, `get` and `help`; `hostname <name>`; `date -s`; `ss -K`; `journalctl --rotate`; `env -S`; `strace`, `watch` and `time -o` in front of anything |
   | writes a file | a file edit, refused on production | `sort -o`, `uniq <in> <out>`, `find -fprint`, `base64 -o`, `curl -o`, `journalctl --cursor-file`, a redirect with `>&` or `<>`, and `scp` and `rsync` onto the server |
   | deletes | D, refused on production | `curl -X DELETE`, `rsync --delete` and its short form `--del`, `journalctl --vacuum-size` and the other two `--vacuum-` options |

2. **A program that was held passes only when it is written plainly:** by its bare name or from a system folder; with nothing in front but `sudo`, `timeout`, `nice`, `ionice`, `command` and words of the shell, their own values written out; on a line that sets no name in capitals and not `path`, because `PATH=/srv/bin; cut a` runs another program; with no `printf -v` on that line, no blank but space, tab and line break, no `/dev/tcp` and no quoted `&` behind a `>`; and with no value that the shell works out (`${x:…}`, `$((…))`), because that can run a command.
3. **A word that is not written out may be an option.** `sort $x a`, `sort {-o,b} a`, `uniq *`, `curl $x <url>`, `ss dst $x` and `find <folder> $x` count as a change. For `sort`, `uniq` and `curl` that goes for the value of an option too (`curl -H "Host: $h"`), for `find` and `journalctl` it does not (`journalctl -u $s`), and the first folder of `find` is free. The programs with one listed form take a variable in double quotes only (`ssh-keygen -lf "$f"`). `cut`, `tr`, `jq`, `diff`, `zgrep`, `od`, `last`, `pgrep`, `shasum` and `cksum` take any word, because none of their options changes anything.
4. **Every part of a line counts.** `curl`, `wget`, `scp`, `rsync` and `env` on a server have a class, alone and next to other commands.
5. **The harder verdict wins.** The letters of `curl` are read one by one, for Jenkins and Cloudflare as well, and what the old reading held stays held.
6. **The refusal says more.** On production it names what the command does there. The line for the runner is the command as it was typed, from the program on and up to 160 characters. That line had lost its quotes, so a pipe in it ran on the own computer.

**What gets looser.** Every read that was refused before and passes now is R1: it goes through the runner, which caps and redacts the output and logs the call. Nothing runs as it is that did not before, except `curl`, `wget`, `scp` and `rsync` when they only print their version.

- The widest of these reads is a `curl` that sends nothing. When a page changes something because it is opened, no question comes before it.
- `env` prints every variable of the login. `printenv` was a read already.
- On a dev or staging server a `curl`, `wget`, `scp` or `rsync` that stands alone was P. Now it is judged as every other command there: a `curl` that reads is R1, one that deletes is D, and the others are M, which the runner runs without an approval.

Rejected:

- **More names on the list of reads.** `sort`, `uniq` and `find` write a file when an option says so.
- **One list of what is forbidden for all.** That was the first version of this change, and three readers broke it (see Trial). The three projects below have such a list too, and by the text of their rules each lets a changing form through: `ip link s eth0 down`, `date -s`, `curl -sX POST`.
- **One list of what is allowed for all.** `find`, `journalctl` and `ss` run every day with many options, and each one that is missing would stop a read that runs today.
- **`awk`, `python3`, `git`, `nginx -T` and `docker exec` as reads.** They can run or write anything. They are `34` of the `88` refused reads that keep their refusal; `6` are `find -exec`, `9` lost the quotes of a bracket in the log, and the others are mostly single uses.
- **`wget` and `[ … ]` as reads.** Nobody used them on a server in the log, `wget` writes a file unless an option says otherwise, and `[ -v 'x[$(…)]' ]` runs a command.
- **A `curl` that reads as R0.** The answer can hold a secret or a text that an outsider wrote.

## Trial

`23,525` made-up commands were judged by both versions behind a harmless `uptime;` and then really run, with GNU tools, a web server and a network card of their own, and no way out. `6,545` are from the author, the others from three readers and from the repair. A command changed something when a file, the name, an address, a route or a link was different afterwards, when the web server got anything but GET or HEAD, or when the tool tried to set the clock.

| | Commands | Changed something | v0.91.0 let pass | This change lets pass | Held although nothing changed, v0.91.0, then this change |
|---|---|---|---|---|---|
| `curl`, `wget` | `2,746` | `1,676` | `1,601` | `0` | `2`, `329` |
| `ip`, `ss`, `date`, `hostname` | `5,200` | `320` | `172` | `4` | `4`, `271` |
| `find`, `journalctl`, `base64` | `2,750` | `306` | `149` | `13` | `54`, `131` |
| `sort`, `uniq` | `2,347` | `495` | `0` | `0` | `1,852`, `1,618` |
| `rsync`, `scp` | `42` | `25` | `24` | `0` | `0`, `17` |
| others, or with words in front | `10,440` | `1,751` | `130` | `25` | `8,046`, `1,040` |
| together | `23,525` | `4,573` | `2,076` | `42` | `9,958`, `3,406` |

- The `42` pass on v0.91.0 as well. No command that changed something passes now and was held before, alone or behind `uptime;`.
- The made-up commands are mostly odd forms: of the `3,406`, `1,451` have a long option, `418` a hidden word and `272` a program in front. In the runner's log these rules hold one read, a `curl`.
- **Three readers who had not written the change tried to break its first version.** They found `43` points: `28` commands that changed something and passed, `5` harmless commands that were held, `8` wrong sentences and `2` rules without a test. v0.91.0 had held `18` of the `28`, at least when they stood alone. That version let `618` of the commands above pass and held `915` for nothing. It was written again as decisions 1 and 2 say.
- **Two more readers, both on Opus 5.6, read what was written again.** They found `32` points: `17` ways that changed something and passed, `7` kinds of harmless commands that were held, `5` wrong sentences, `2` lists of behaviour that no test held, and `1` line for the runner that named the program twice. v0.91.0 had held `13` of the `17`. After that the rules were only made stricter, and all `13` are held again; `ip r g <address>` alone was let go, because it had run before. Of the `11,794` commands that these two really ran, `4,400` changed something: v0.91.0 lets `1,419` of them pass, the version they read `148`, this one `12`, and those pass on v0.91.0 as well. Of `906` everyday commands that one of them wrote down, v0.91.0 holds `523` for nothing and this version `295`. What came after these two was read by the author only.

What it costs:

- **The `22,011` real shell commands get the same verdict as on v0.91.0, all of them.** `105` refusals have another text.
- In the runner's log no command that ran is refused now, and the `14` reads that needed an approval need none.
- `474` new tests: `261` are red on v0.91.0, the others hold what must not change. Of `365` small faults put into the code one at a time, by the author and by one of the readers, `344` turn a test red. The other `21` change the class of none of about `2,000` commands.
- The slowest of `1,560` commands of up to `10,000` characters takes `73` ms, on v0.91.0 `52` ms.

## Prior art

- HolmesGPT/holmesgpt at `0075c46b` (Apache-2.0, studied 2026-12-27, via github)
  - card: holmesgpt-holmesgpt
  - https://github.com/HolmesGPT/holmesgpt/blob/0075c46b02737230c01892eed41b365e27b7b441/holmes/plugins/toolsets/bash/command_arg_rules.py#L3-L5 "Prefix allow-listing validates only a command's *name*."
  - https://github.com/HolmesGPT/holmesgpt/pull/2388 "could still be asked to write a file or launch another program through certain argument forms"
  - Lesson: a list of names needs a rule for the arguments, and an argument in a variable cannot be judged.
  - Taken: both. Not taken: `hostname` and `date` without a rule.
- codingcoffee/pi-readonly-ssh at `f019f218` (MIT, studied 2026-12-27, via github)
  - card: codingcoffee-pi-readonly-ssh
  - https://github.com/codingcoffee/pi-readonly-ssh/blob/f019f21830eae3cac9f5a51fc41ba5eae9ecd962/commands.yaml#L161 "Block mutating sub-sub-commands"
  - Lesson: the same programs need care on a server (`ip`, `date`, `hostname`, `journalctl`, `find`), and a list of forbidden verbs misses the short forms of `ip`.
  - Taken: the programs. Not taken: the forbidden verbs, and the refusal of every pipe.
- cskwork/ssh-llm-connect at `7df8a0f6` (MIT, studied 2026-12-27, via github)
  - card: cskwork-ssh-llm-connect
  - https://github.com/cskwork/ssh-llm-connect/blob/7df8a0f62d5fae3b9bdfc96d1985b92bd6aeb023/bin/connect.sh#L98 "BLOCK: curl write method (POST/PUT/PATCH/DELETE or -o/-O)"
  - Lesson: `curl` is a read while it sends nothing and writes no file.
  - Taken: this rule, with the letters read one by one, because the pattern there misses `-sX POST`.
- Aurora, guide to agents for incidents (blog of a vendor, studied 2026-12-26, via web)
  - https://www.aurorasre.ai/blog/ai-sre-complete-guide "Read-only policies cost information."
  - Lesson: their policy blocked a read that the agent needed in 26 of 38 runs, because the rule matched a whole verb.
  - Taken: the refused reads were counted here before anything was let through.
- boucle.sh, how GitHub issues built our hooks (blog post, studied 2026-12-26, via web)
  - https://blog.boucle.sh/posts/how-github-issues-built-our-hooks/ "even though the full string starts with a harmless echo"
  - Lesson: users reported a harmful command behind a harmless one that the hook let pass.
  - Taken: every part of a line has a class.

no social prior art: 2026-12-27 x: "ssh read-only command allowlist for coding agents, arguments that turn a read into a write"; reddit: "ssh read-only command allowlist for coding agents, arguments that turn a read into a write"
sweep-receipt: sha256:293aaffece6e2c7358c209a3411206625f1de5a96ad1a31ba5eb3cc3ffd20ea9 (github, x:need_login, x_fallback, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 57 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- A log read through `cut`, `sort` or `uniq` passes `infra-run.mjs read` without a preview. It is still refused as a plain command. A `curl` on a server needs the runner too, also next to a command that runs as it is.
- Not seen, on v0.91.0 as well: `echo $((a=x))`, because bash can run a command there; `echo` and `printf` into `/dev/tcp` or into `'&1'`, which is a file; an option in the same variable as the folder of `find` (`find $x`), behind another option (`journalctl --no-pager $x`) or glued to one (`date -u$x`); `sed` with the commands `w` and `e` or with a script file; `less -o`; `rg --pre`; `lsof -D`; a verb of `systemctl` behind an option that takes a value (`systemctl -t status restart x`); `test -v "$x"`; and in front of a program that was a read before, another folder (`./date`), `PATH=…`, `LD_DEBUG_OUTPUT=…`, `flock` and `ssh-agent -a`, which make a file.
- Held although harmless, as on v0.91.0: every `wget`, `[ … ]` and `{ …; }`; `LC_ALL=C sort a`; the new reads behind `time`, `nohup`, `xargs` or `flock`; `sort` and `uniq` with long options, `sort -S`, `sort -T` and `sort "$f"`; `ssh-keygen -l -f`, `crontab -lu <user>`, `iptables --list`, `tailscale status --active`, `dpkg -s`; `curl` with `-G`, `-#`, `--url`, `--tlsv1.2`, `-w @<file>`, a variable anywhere, a list in the address, or a host whose name starts with `ftp.`, `imap.` or `smtp.`.
- Held although harmless, and it ran on v0.91.0: a `curl` with a variable next to another command; `ip monitor <what>`, `ip netns identify`, `ip xfrm state`, `ip mptcp`, `ip route save`; `ss` and `date` with a variable outside a value; `find`, `date`, `ip`, `ss`, `hostname` and `journalctl` behind `xargs` without `-I{}`; `watch` and `strace`; and `ssh <host> <command> >& <file>`, which writes on the own computer and is taken for a redirect on the server, as `>` has been all along. The log and the real commands hold none of these.
- `rsync` that only lists or tries (`-n`) is refused on production, where v0.91.0 asked.
- The rules for `journalctl` and for `base64 -o` of macOS come from their manuals. They were not run.

**Kill criterion.** Count on 2027-01-25, over 30 days of the runner's log. A program leaves the reads when one of its commands changed a server, or when nobody used it in the 30 days. Decision 2 and decision 3 each go when they held more than three real reads and stopped nothing. The options of `curl` are looked at again when more than ten reads were held for them.

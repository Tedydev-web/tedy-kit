# 0053: A verify recipe reads its secrets from a personal pass store through one command

Status: accepted 2026-11-26 (user decisions: keep the sign-in value and the PIN of the user's own development account in a personal store between sessions; the store a team shares stays out of reach); adds one path beside the infra gate's rule that a session reads a pass entry only through `infra-run.mjs` for a mapped secret sync; amended 2026-11-30 (user decision: the kit's command creates the store and writes an entry, so the user runs no `pass` command), which reverses the first form of decision 1, the last sentence of decision 2 and "No write path" in decision 6; amended again 2026-11-30 for v0.35.1 (user decision: the personal store uses only a gpg key the user named `personal-verify`); amended 2026-12-01 (user decision, the tester batch of the whole-kit audit: a helper that fails exits 1, decision 8); extended by [ADR 0094](0094-env-safe-blind-broker-and-canonical-ap-wrappers.md) (`tedy env` blind `.env` inspection, clipboard handoff, and execution alongside personal pass verification)

## Context

- A signed app run through a project's verify recipe needs values only the user holds. Measured on one project since 2026-11-17: 38 secret prompts in 11 sessions; the recipe asks for two per signed run.
- The infra gate refuses every direct `pass` command. `infra-run.mjs` reads an entry only for a secret sync a map names, from the one store `infra.json` names.
- That store is a git repository a team shares, so a personal value written there is committed and reaches the team. The user asked to reuse the password store with isolation from it.
- A file delivered by the host's secret prompt already gives the session a readable path for the length of a run. What the prompt adds is that the user acts every time.
- A setting in `infra.json` can be edited from a session: the edit check on that file looks for lowered tiers only.

## Decision

1. **One personal store at a fixed path.** `~/.password-store-personal`. The path is a constant, because a setting could be pointed elsewhere from a session. First form, 2026-11-26: created by the user with `PASSWORD_STORE_DIR=<that path> pass init <their key>`. Since 2026-11-30 `verify-secret.mjs init` creates it: only when nothing exists at the path, not even a link that points nowhere; never where the store would be, hold or sit inside the shared store, or in a git repository with a remote, or while `infra.json` cannot be read; for the one secret key whose user id is exactly `personal-verify`, which the user makes with `gpg --quick-generate-key personal-verify default default never`; refused when gpg lists none or several keys of that name, or when that key is expired, revoked, disabled or cannot encrypt; with `pass init <that key's fingerprint>` under that path. The form released in v0.35.0 took the one secret key gpg lists, whatever it was. On the maintainer's machine that was a key the maintainer says a team shares, so everyone who holds it could read the store. Nothing on a machine says which key only the user holds, so the user marks it by its name. It prints its own line only, never the key or what `pass` says.
2. **One command reads it.** `verify-secret.mjs run --file <NAME_FILE>=verify/<entry> [--file …] -- <program> <args…>` reads each entry with `pass show` under that store, writes each value to a 0600 file under `<state>/infra-secrets/`, gives the child the file's path in the named variable, removes the files when the child ends, and masks each value and its base64 and URL-encoded forms in the child's output. First form: the kit writes nothing to the store. Since 2026-11-30 it writes only through decisions 1 and 7.
3. **Refusals, exit 2.** An entry outside `verify/` or with a segment that starts with a dot or a dash; a variable name that does not end in `_FILE`; a store that is, holds or sits inside the store `infra.json` names or the default `~/.password-store`; a store inside a git repository with a remote; an entry file that resolves outside the store; an `infra.json` that cannot be read; since v0.35.1 a personal store in which a `.gpg-id` file names a key with another name or a key gpg does not know.
4. **Unreadable, exit 3.** A missing store, a missing entry, a `pass show` that fails or passes 60 seconds, an empty entry. The recipe then asks the user as before.
5. **The infra gate is unchanged.** Every direct `pass` command stays refused, and the files sit in the folder where the secret-files gate already refuses Bash, Monitor, Read, Grep and context-mode calls. `pass` runs without the caller's `PASSWORD_STORE_*` variables, and the child gets none of them.
6. **Left out.** No audit line, no approval per read or per write, no binding of an entry to one helper, no overwrite, no delete, no listing of entries. First form: no write path at all.
7. **One command writes a new entry (2026-11-30).** `verify-secret.mjs set verify/<entry> --from <file>` takes one line from the file and gives it to `pass insert -m` on standard input, never as an argument. It refuses an entry outside `verify/`, an entry that exists, a path that resolves outside the store, a file that is empty or holds more than one line, and every store `run` refuses. It prints `wrote verify/<entry>` and nothing `pass` says. A missing store exits 3; a `pass` or gpg that fails exits 1.
8. **A helper that fails exits 1 (2026-12-01).** `run` gave back the helper's own exit code, so a helper that exited 3 read as a store that is missing or locked, on which the recipe asks the user for the value, and one that exited 2 read as a refusal. `run` now exits 0 when the helper does and 1 otherwise, after the line `verify-secret: the helper exited <n>`. Exit 2 and exit 3 are the command's own. On the maintainer's machine no verify recipe read the helper's code through `run`.

## Consequences

- While the user's gpg key is unlocked, any session on the machine can obtain a `verify/` value without the user acting. The user accepted this for a development account.
- The child can be any program, and one that transforms a value before printing it defeats the masking. The command stops an accident, not a hostile session.
- Since 2026-11-30 any session can create the store and add `verify/` entries without the user acting. It cannot change or remove one through this command.
- `set --from` copies one line of any file the session can name into a store that a child of `run` can read. What keeps a secret file out is the gates on the path in the command, not this command.
- The name marks the key and proves nothing about who holds it. A user who gives that name to a shared key, or hands the key to others, defeats it.
- A store that v0.35.0 made on another key is refused from v0.35.1 on. The user removes the folder and runs `init` again; the kit deletes nothing.
- Tried first and dropped (2026-11-30): leaving out the keys the shared store's `.gpg-id` names. On the maintainer's machine that file names a key whose secret part is not on the machine, so the check did not catch the key in question.
- The shared store is kept out by path checks only; its keys are not looked at.
- Every `run` and `set` asks gpg about the keys in the store's `.gpg-id` files, one more gpg call per read.
- A value shorter than 4 characters is not masked.
- A run killed before its cleanup leaves its files until a later run sweeps folders older than 15 minutes. The cleanup on SIGTERM and SIGINT has no test.
- The path is fixed, so a user who wants the store elsewhere cannot have it.
- The tests run against a stand-in for `pass`. On the maintainer's machine (2026-11-30) `init` created the store and `set` wrote an entry with the real `pass`, and a second `set` of that entry was refused. The read of that entry exited 3 while the desktop was locked (`pass` exit 2, not timed, no display named). A confirmation asked through the same gpg agent then failed in 0.5 s with `Inappropriate ioctl for device`, with and without the desktop's display named in the environment: the window fell back to a terminal, which a session does not have. Both ran with the screen locked, so they do not tell a locked screen from a session shell that has no display. The maintainer then unlocked the key from their own terminal on that machine, and two reads passed with exit 0. In the first (0.4 s) both streams held `***` where the child printed the value, and the SHA-256 the child printed came back as `***` too: the output filter masks any run of 32 or more hex characters, so that read showed the masking and not the equality. In the second (not timed) the child compared the value with the hash of the one written and printed that they are equal, with the same masking. Not shown: a passphrase window raised from a session on an unlocked desktop. Until it is, a locked key means exit 3 and the recipe asks the user; a store that stays locked exits 3 after at most 60 seconds.
- With the rule of v0.35.1, on the same machine and day: `run` refused the store v0.35.0 had made (exit 2). After the maintainer made the key named `personal-verify` and the old folder was removed, `init` and `set` exited 0, and a read passed with the key unlocked from the maintainer's terminal: exit 0 in 0.5 s, the child found the value equal to the one written, both streams masked. The new entry has one recipient, read from the entry without decrypting it: the key named `personal-verify`. The machine's other secret key is not a recipient.

## Prior art

- u/nabsha on r/AI_Agents (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/AI_Agents/comments/1vc9iu3/how_are_you_handling_secrets_when_an_agent_has/ "That injects them into the child process and prints nothing."
  - https://www.reddit.com/r/AI_Agents/comments/1vc9iu3/how_are_you_handling_secrets_when_an_agent_has/ "It stops accidents, not attacks — anything that can read the key file can open the vault."
  - Lesson: a practitioner keeps secrets in a local vault outside the repository and hands them to a child process through one command, and says plainly that this bounds mistakes only. Only the excerpt the search returned was read, not the 21 comments.
  - Taken: one command that runs a child with the value and prints nothing of it; the limit is written into the consequences. Not taken: injecting the value into the child's environment, because the recipe's helpers already read a file and a file can sit in a folder the gates keep tools out of.
- u/Over_Technology_1764 on r/PasswordManagers (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/PasswordManagers/comments/1x2nzhp/i_built_a_way_for_my_ai_agent_to_use_my_passwords/ "the broker plugs the secret in for that one command and hides it in whatever comes back."
  - https://www.reddit.com/r/PasswordManagers/comments/1x2nzhp/i_built_a_way_for_my_ai_agent_to_use_my_passwords/ "For the important ones,I get a Touch ID prompt every time."
  - Lesson: a broker names the secret, supplies it for one command, masks it in the output and can ask the user per use. Only the excerpt the search returned was read.
  - Taken: the entry is named, supplied for one command and masked in what comes back. Not taken: a prompt per use, because removing the prompt is what the user asked for; a limit on what each secret may be used for.
- pass, the standard unix password manager (GPL-2.0-or-later, studied 2026-11-26, via local)
  - `man pass` (pass 1.7.4) "Overrides the default password storage directory."
  - `man pass` (pass 1.7.4) "If the specified gpg-id is different from the key used in any existing files, these files will be reencrypted to use the new id."
  - Lesson: `PASSWORD_STORE_DIR` selects a second store, and an `init` that lands in the wrong store re-encrypts it.
  - Taken: a second store selected by that variable, set by the command itself on every read, on `init` and on `insert`; `init` runs only where no store exists, so it re-encrypts nothing.
- tedy-kit infra gate (MIT, studied 2026-11-26, via local)
  - plugin/gates/infra-gate.mjs:20 "the runner reads a pass entry itself only for a secret sync the map pairs with it, and writes one only through pass insert -m"
  - Lesson: the kit already lets a session use a pass value only through a program that reads it itself and never prints it.
  - Taken: the same shape for a second store, with the value file under the folder the secret-files gate guards.

position: enforcement-gates conforms

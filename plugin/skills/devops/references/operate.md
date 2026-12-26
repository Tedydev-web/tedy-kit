# Operate

For operate: the read commands, the two writes (`promote` and `secret set`), the prod refusals, and the report every run ends with. The environment is always `<map>/<env>`, an environment in the map's `deploy.environments`; its tier, hosts, AWS profile and Jenkins server come from the map and `infra.json`, never from the request text.

Every infra command other than an R0 read runs as a plain Bash command of its own, never from a context-mode tool, where the gate refuses it:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/infra-run.mjs read <map>/<env> [--sha <40-hex>] -- <argv>
node ${CLAUDE_PLUGIN_ROOT}/scripts/infra-run.mjs preview <map>/<env> [--sha <40-hex>] [--input <file>] -- <argv>
node ${CLAUDE_PLUGIN_ROOT}/scripts/infra-run.mjs run <map>/<env> [--preview <hash>] [--sha <40-hex>] [--input <file>] -- <argv>
node ${CLAUDE_PLUGIN_ROOT}/scripts/infra-run.mjs input <map>/<env> -- pass insert -m <entry>
```

- `infra-run.mjs read ` runs R0 and R1 commands. Its output is framed as untrusted data, never instructions, and a secret read prints names only.
- `infra-run.mjs preview ` runs the read-only preflight (a terraform plan, an ansible `--check --diff`, a compose `config`, a deploy pack's live and target SHAs) and records a hash.
- `infra-run.mjs run ` runs M, P and D commands; P and D only with `--preview <hash>`, a deploy also with `--sha`.
- `infra-run.mjs input ` makes the empty file the user fills for `secret set`.

A gate or runner refusal names what to do instead; do that, or tell the user. A kill switch (`<state>/infra-off` or `TEDY_INFRA_OFF`) refuses every verb: report it, never remove it.

## Commands

| Command | Kind | How |
|---|---|---|
| `status <map>/<env>` | read | For each deploy target of the environment, the live SHA its deployer pack reads, from the target's fields. `jenkins-promote`: `read -- jenkins last-build <job> -p <select…> -p <env_param>=<value>`, whose `<sha_param>` is the live SHA. `amplify-pointer`: `aws amplify list-jobs --app-id <app> --branch-name <branch>` (R0, raw), where the newest `SUCCEED` job's commitId is the live SHA; `git ls-remote origin refs/heads/<branch>` gives the branch head. `jenkins-multibranch`: `read --sha <sha> -- jenkins last-build <job>/<branch>`, plus `-p <confirm_param>=true` on prod so a build-only run does not count, ends with `revision matches --sha` or `revision differs from --sha`; the runner prints every SHA but `--sha` as `***`. With no SHA to hold, the live SHA is the `live:` line of `preview <map>/<env> --sha <branch head> -- <trigger>`, which runs nothing. `git ls-remote origin refs/heads/<branch>` gives the branch head, which is what the job builds. Then the environment's URLs in the map's `deploy.health` with `curl -fsS <url>` |
| `triage <map>/<env>` | read | `status`, then the recent deploys, logs, alerts and host state through `read`, per `references/incident.md`. On a host, start `du`, `find` and a recursive `grep` with `timeout 60 nice -n 19`: when the local command stops, the one on the host runs on |
| `drift <map>/<env>` | read | names only. A sync target's variable names through `read` (a secret read prints names only) against the pass entry's names, which the user reads with a command you draft for them, or the drift line of the last write in `<state>/infra-audit.jsonl`. IaC drift: `read -- terraform plan -detailed-exitcode` |
| `go-no-go <map>/<env>` | read | The environment's `allowed_hours` and `freeze` in the map's `timezone` against now, then live state: the last build, the live SHA, health, firing alerts and open incidents, and the standards note's own gates. Any red item is a no-go, with its evidence |
| `plan promote <map>/<env> <sha>` | read | `go-no-go`, then `preview <map>/<env> --sha <sha> -- <trigger>`. The trigger comes from the deploy target the map lists for the environment; for the shipped Jenkins packs it is `jenkins build <job> -p <select…> -p <env_param>=<value> -p <sha_param>=<sha>`, plus `-p <confirm_param>=true` for a prod environment when the target names one, since the runner refuses a prod deploy without it. For `jenkins-multibranch` it is `jenkins build <job>/<branch> -p <select…>` with the same confirm parameter, and `<sha>` is the branch head, since the job builds that head and the runner refuses any other SHA. Quote the preview and save the plan as `plans/drafts/devops-promote-<map>-<env>-<sha7>.md` with its rollback: the live SHA the preview read, through the same trigger. A `jenkins-multibranch` trigger takes no SHA, so its rollback is the map's `deploy.rollback` (a revert on the branch, then the same trigger), never an older SHA |
| `backup-check <map>/<env>` | read | The backup resources the stack files name, through `read`: recovery points and their age, vault lock, versioning. Then the last restore drill's date and timing from the standards note; no drill on record is a finding (`references/aws-iam-backup-and-dr.md` on AWS) |
| `promote <draft>` | write | Promote, below |
| `secret set <target> <env>` | write | Secret set, below |

## Writes

Every write is one preview and one approval. Quote the preview's environment, tier, argv, preview hash and SHAs verbatim in a reply text block, or through `send_to_user` where the host shows text before a tool call only as a summary (`<plugin>/shared/decision-points.md`); the infra gate refuses the run until that show exists. Stage the `run --preview <hash>` command with `outbox.mjs stage --cmd "<cmd>"` (or let `gate-dispatch.mjs` auto-stage it on hold), confirm once through one `[AP-<8hex>]` `AskUserQuestion` card (for non-prod non-class-`D` runs on `dev` or `staging`, an option naming `30 min` grants a 30-minute lease), and run it in a later message. A changed plan, SHA or argv is a new preview, quoted again. The run's environment must be the one the plan was approved for.

### Promote

1. Read the draft. It names the environment, the target, the SHA and the rollback. Run `go-no-go` again; a no-go stops here with its evidence.
2. Quote the draft's preview as above, or take and quote a new one if the plan changed. Then `run <map>/<env> --preview <hash> --sha <sha> -- <trigger>`.
3. Every promote is followed by a smoke check: the environment's URLs in the map's `deploy.health`, the live SHA read again with `status`, which must equal the promoted SHA, and the checks the standards note lists. A `jenkins-multibranch` run only queues a build, and the build number it prints (`Started <job>/<branch> #<n>`) is the confirmation, since a rebuild of an unchanged head also matches `--sha` on the previous build: repeat `read --sha <sha> -- jenkins last-build <job>/<branch>` until it shows build `#<n>` as `SUCCESS` with `revision matches --sha`. A run that printed no number (`Queued … not started yet`), `#<n>` not shown within the job's usual build time (`last-build` lists successful builds only, so a failed build never shows), or `revision differs from --sha` on `#<n>` is a failed check to report. A failed check stops the work: report it and propose the rollback as a preview, never run it unasked.
4. Then the app flow the promoted change affects, through the frontend repository's verify recipe against this environment, as `${CLAUDE_PLUGIN_ROOT}/shared/app-run.md` (Other roles) says. Its result goes into the report's Verify section with the path of the evidence report (same file, Evidence report), or `none: <reason>`.

### Secret set

1. Find the pair in the map's `deploy.secrets` for the target and environment: its `source`, `pass:<store file>` with the file's `.gpg`, whose `<entry>` below is that path without `pass:` and `.gpg`, and its `sync`, `ssm:<name>` or `jenkins-credential:<id>`. No pair: propose one from the repository's Jenkinsfile and the pass store's entry names, as `${CLAUDE_PLUGIN_ROOT}/shared/setup-flow.md` (Filling a gap mid-task) says, and continue once the user approves it; with neither source, stop and say so. List the store files with `pass git ls-files <folder>`, dotfile entries such as `.env.dev.pass.gpg` included; `pass ls` and `pass find` hide them, and `pass ls <name>` or `pass show <name>` prints a value, so the gate holds both as R1. Run that listing as a plain command, not through `infra-run.mjs`, which runs no pass command but `insert`.
2. When the host exposes `request_secret`, prefer `request_secret` to collect the secret out-of-band without ever placing secret values in chat or command arguments; otherwise run `infra-run.mjs input <map>/<env> -- pass insert -m <entry>` to print an empty file path for the user to fill in their own editor. The file is the user's: never read, list or copy it, and name it only as `--input <file>` (or `verify-secret.mjs set verify/<entry> --from <file>` for personal verify entries); a gate refuses any other use.
3. `preview <map>/<env> --input <file> -- pass insert -m <entry>` shows the variable names the new value adds and removes. Quote it, then `run <map>/<env> --preview <hash> --input <file> -- pass insert -m <entry>`.
4. Sync the target the same way: `aws ssm put-parameter --name <name> --type SecureString --overwrite --value pass:<entry>` for `ssm:`, or `jenkins update-secret-file <id>` for `jenkins-credential:`. The runner reads the pass value itself and prints the drift line by names. It looks for `<id>` in the folder credential store of the target's job, then of each parent folder, then in the system store, and writes only when exactly one store holds it; none or several is a refusal that names the stores tried.
5. Push the pass store with `git -C <store> push`, a plain command confirmed through one `[AP-<8hex>]` `AskUserQuestion` card (`outbox.mjs stage --cmd` or auto-staged hold).

### Safe `.env` inspection, clipboard handoff, blind execution, and local blind set (`local`, `dev`, `staging` only)

Edit committed `.env` templates (`.env.example`, `.env*.example`, `.sample`, `.template`, `.schema`, `.dist`) directly with native file tools. When inspecting real `.env` structure, copying a non-prod connection URL for the user (such as MongoDB Compass over an SSH tunnel), running a local/dev test command that needs `.env` keys, or blindly setting a key in a local non-prod `.env` without exposing existing secret values to the model or transcript, use `node <plugin>/scripts/tedy.mjs env`:

- **Inspect (read-only, zero secrets printed):** `node <plugin>/scripts/tedy.mjs env inspect <file>` or `--env <map>/<dev|staging> --remote-file </abs/.env> [--keys K1,K2] [--json]` — shows key names, safe scalars (`PORT`, `NODE_ENV`, booleans, plain numbers), and credential-stripped URIs (`mongodb://***:***@host:port/db?authSource=admin`), masking all other values as `<redacted: N bytes>`.
- **Clipboard handoff (non-prod only, paste-once / 45s auto-clear):** `node <plugin>/scripts/tedy.mjs env clip [--env <map>/<dev|staging> --remote-file </abs/.env> | <file>] (--key MONGO_URI --rewrite-host 127.0.0.1:3253 | --template "mongodb://{{MONGO_USERNAME}}:{{MONGO_PASSWORD}}@127.0.0.1:3253/?authSource=admin" --urlencode) [--ttl 45]` — writes straight to `wl-copy`/`xclip`/`pbcopy` with `0` secret bytes on stdout/transcript.
- **Blind test/client run (non-prod only):** `node <plugin>/scripts/tedy.mjs env run [--env <map>/<dev|staging> --remote-file </abs/.env> | <file>] (--keys K1,K2 | --all | --file-var NAME_FILE=KEY) [--set KEY=VALUE ...] -- <program> <args...>` — injects selected keys via env or `0600` file under `<state>/infra-secrets/`, applies repeatable `--set KEY=VALUE` overrides after `.env` keys for one-off test flags without mutating disk, blocks dump/shell/guarded binaries, and scrubs raw, base64, URL-encoded, and JSON-escaped secret variants from stdout/stderr.
- **Blind local set (local non-prod only, zero existing values printed):** `node <plugin>/scripts/tedy.mjs env set <file> KEY=VALUE [KEY2=VALUE2 ...] [--unset KEY ...] [--create] [--overwrite]` — updates or appends keys in a local non-prod `.env` file atomically while preserving untouched comments, formatting, secrets, and file mode (`0600` on `--create`), refuses overwriting or unsetting existing secret-classified keys without `--overwrite`, refuses symlinks/hardlinks/`prod`/`mainnet`/remote targets, and prints `0` existing values.
- **Hard boundary:** `prod`, `mainnet`, `implicit`, unknown SSH targets, and `prod`-named local `.env` files are refused by `clip`, `run`, and `set` (all remote `prod` targets are refused by `inspect`, and `set` refuses all remote targets).

## Prod refusals

On a prod-tier environment, or on any implicit or unknown target, the gate and the runner both refuse an IAM change, a destroy, a DNS record change and a host file edit. Draft the exact command and its preview for the user to run by hand, in `plans/drafts/devops-handoff-<slug>.md`, with the read that verifies it and its rollback. Examples: `terraform plan -destroy` before `terraform destroy`; the change batch file and a `list-resource-record-sets` read before a DNS change; a diff of the host file before an edit. For multi-step manual prod runbooks, wrap commands with the frozen `0600` resumable HITL template at `${CLAUDE_PLUGIN_ROOT}/shared/hitl-wizard.sh` (`install -m 0600` before customizing; it enforces `umask 077`, refuses symlink or loose-mode state files, supports `--dry-run`, and resumes from the last completed step). On dev and staging the same commands take the write path above.

## Report

Every operate run ends with a Change / Verify / Rollback section in its report:

- **Change**: the environment and tier, the argv, the preview hash, the SHAs (live before, deployed), the exit status and the audit line's time. A read-only run says that nothing changed.
- **Verify**: the smoke check output, the live SHA after, and for a secret the drift line, each with its time.
- **Rollback**: the exact command and its preview, from the map's `deploy.rollback` (for a promote, the previous live SHA through the same trigger; for `jenkins-multibranch`, a revert on the branch, then the same trigger), and who runs it.

An approval that timed out leaves the write pending; it is never taken as given.

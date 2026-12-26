# 0029: The DevOps role's boundary is the credentials, and the kit catches mistakes

Status: accepted 2026-11-17 (user decisions: the scope with credential and SSM writes and the expert reframe that morning, the prod refusals at 15:45, and the first real assess and design run on a project judged passed at 17:25). It holds the two probe results the infra gate relies on, the design of the infra gate and of `infra-run.mjs` as shipped, and the threat model. Extended by [ADR 0094](0094-env-safe-blind-broker-and-canonical-ap-wrappers.md) (`tedy env inspect|clip|run` blind `.env` broker: redacted read-only `inspect` on local `.env*` files and mapped `dev`/`staging` SSH environments, plus `clip`/`run` strictly on local non-prod paths and mapped `dev`/`staging` SSH environments verified by `infra-gate` and `tierOf`) and by [ADR 0129](0129-on-a-server-a-program-is-judged-with-its-arguments.md) (a program on an ssh host is judged with its arguments).

## Context

- The kit's research on DevOps guardrails left two questions open: whether a PreToolUse hook's `ask` still prompts in `bypassPermissions` mode on Claude Code 2.1.325, and whether the on-disk transcript keeps the original output after a PostToolUse hook returns `updatedToolOutput`.
- This machine runs `bypassPermissions` by default, so the infra gate's fallback ask and any redaction backstop depend on both answers.

## Probe results

Both probes ran on 2026-11-17 with Claude Code 2.1.325 and model `claude-haiku-5-5`, in throwaway projects under `/tmp` whose `.claude/settings.json` held only the probe hook. The user's own settings, plugins and hooks stayed loaded, the tedy plugin included. No user ask rule matches `echo probe`. Each probe hook appended its input to a log, and every logged input carried `"permission_mode":"bypassPermissions"`.

### A: a hook `ask` in bypass mode

- The hook is a PreToolUse command on `^Bash$` that returns `permissionDecision: "ask"` with the reason `PROBE-A-ASK reason from the probe hook`.
- **Interactive**, driven through a pseudo-terminal: `claude --model claude-haiku-5-5 --permission-mode bypassPermissions "Use the Bash tool to run exactly: echo probe. Then stop."`
  - The session showed a prompt: `Hook PreToolUse:Bash requires confirmation for this command: PROBE-A-ASK reason from the probe hook [settings]`, then `Do you want to proceed?` with `1. Yes` and `2. No`.
  - The status line read `bypass permissions on` at the same time.
  - Esc declined the prompt, the screen showed `Interrupted · What should Claude do instead?`, and the command did not run.
- **Control**: the same run, with a hook that only logs and returns nothing. Its log shows the hook fired on `echo probe` with `permission_mode: bypassPermissions`. Its screen was not read before the probe folder was removed, so a missing prompt in the control is not observed. The ask run's conclusion does not rest on it: that prompt named the hook, its reason and the `[settings]` source.
- **`-p`**: `claude -p --model claude-haiku-5-5 --permission-mode bypassPermissions --output-format stream-json --verbose "<same prompt>"`.
  - The tool result was the hook reason, with `is_error: true`. The run's result event was `success`, and its `permission_denials` listed the `echo probe` call. The command did not run.
- Result: a hook `ask` prompts in bypass mode on 2.1.325, interactively. In `-p` it becomes a denial.

### B: the transcript after `updatedToolOutput`

- The hook is a PostToolUse command on `^Bash$`. It returns `updatedToolOutput` `{stdout, stderr, interrupted, isImage}`, with every `FAKESECRET-<digits>` replaced by `[redacted-by-probe]`.
- The run: `claude -p --model claude-haiku-5-5 --permission-mode bypassPermissions` with the prompt "Use the Bash tool to run exactly this command: printf '%s-%s\n' FAKESECRET 1234567890 Then reply with the command's output copied character for character". The fake value was built at run time, so neither the prompt nor the command held it.
- The hook's input did hold the original: its log recorded `had_secret: true` and the response keys `stdout, stderr, interrupted, isImage, noOutputExpected`.
- The model saw only the rewrite. Its tool result was `[redacted-by-probe]`, and so was its reply.
- The session's `~/.claude/projects/-tmp-tedy-probe-b/<session>.jsonl`, which was 473,950 bytes:
  - held 0 copies of the original value and 4 of the rewrite;
  - held the rewrite at `message.content[0].content` and `toolUseResult.stdout` of the tool-result line;
  - held it at `attachment.stdout` of the `hook_success` attachment, which is the hook's own output, and in the assistant's reply.
- A search of `~/.claude/debug`, `~/.claude/shell-snapshots` and `~/.claude/file-history` found no file with the original.
- Result: on 2.1.325 the on-disk transcript stores the rewritten output, not the original. The docs say telemetry still captures the original. The value also passed through the hook's stdin and was printed by the command itself, so a rewrite is a backstop, not a way to keep a value off the machine.

### Limits of the probes

- They ran as a nested session started from another Claude Code session. The marker that session sets turned interactive transcript saving off; the `-p` runs set `CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1` and removed the marker, so probe B's transcript was written.
- The probes used one model and one Bash call each. They did not cover another tool's output shape, a rewrite replaced by a second hook, or a failing command: `PostToolUseFailure` cannot rewrite.
- The trust dialog was accepted for each `/tmp` project, which records that project in the user's Claude config.

## The boundary

The boundary is the credentials the agent can reach: its ambient AWS profile, Jenkins token, ssh key and pass store. What they allow, the agent can do, because this machine runs in bypass mode and any script it writes can call an SDK. The gate and the runner below catch an honest agent's mistakes, show the user what a write will do before the one prompt that approves it, and record what ran. Read-only default credentials, an MFA-gated prod role, deletion protection and backups the agent cannot change are what bound damage; they are drafted for the account admins and are not kit code.

## Gate and runner design

### Classes

| Class | Meaning | Raw command | Through `infra-run.mjs` |
|---|---|---|---|
| R0 | metadata read | allowed and logged | `read` or `run` |
| R1 | sensitive read: it can print a secret or pull untrusted text into the session | refused, naming `read` | `read`: output capped, redacted and framed as untrusted data |
| M | mutation outside prod | refused, naming `run` | `run`, behind the ask rule's prompt |
| P | prod mutation, any deploy, a secret or IAM or DNS write, an unknown subcommand, or an implicit target | refused, naming `preview` then `run` | `preview`, the quoted preview, then `run --preview <hash>` |
| D | destroy | as P | as P |
| X | unreadable (a variable command word, eval, a shell reading stdin, nesting too deep, over 10,000 characters, an ssh option that runs a command, a fourth ssh hop) | git-gate's unreadable reason | refused |

A form no path may run is refused everywhere, the runner included: credential minting (`sts assume-role`, `ecr get-login-password`, `s3 presign`, `configure export-credentials`), `lambda invoke`, `--endpoint-url` or `AWS_ENDPOINT_URL`, credentials set inline, Jenkins `scriptText`, `/script`, `groovy` and `groovysh`, `pass otp`, `pass -c`, ssh port and stdio forwards, and a token in the command line. So is a secret value in an aws argv: `ssm put-parameter --value`, `secretsmanager put-secret-value`, `create-secret` and `update-secret` `--secret-string` or `--secret-binary`, `kms encrypt --plaintext`, rds `--master-user-password`, lambda `--environment`, ecs `--container-definitions`, and `--cli-input-json` or `--cli-input-yaml` on any of them. The value must be a `file://` or `fileb://` path under `<state>/infra-secrets/`, after `..` is resolved, or, on `ssm put-parameter --value` only, `pass:<entry>`, the one flag the runner substitutes; `pass:` on any other flag is refused, so that literal text never reaches AWS. Any other `file://` path is refused, inside the repo or outside it, because the agent could have written that file. The refusal reason names only the program, and the gate log withholds the command.

- Classification is by effect, not by verb name: `secretsmanager get-secret-value`, `ssm get-parameter` with or without `--with-decryption`, `ec2 get-password-data`, Lambda and ECS env reads, Amplify app, branch and job reads, `s3 cp` from S3 and log reads are R1. An aws service outside a known list counts as a possible CLI alias and is P; `--cli-input-*` hides the parameters and is P, or refused on the secret-value operations above.
- A mutation is P when it names no target, or when `tierOf` resolves its target to prod. Targets are `--profile` or `AWS_PROFILE=`, docker `-H`, `DOCKER_HOST` or `--context`, the ssh host, and kubectl `--context`. An unknown profile, host or context is prod. A docker command with no target goes to the ambient context and counts as implicit.
- The ssh remote string is classified again as a shell program with the host as its target. A program the remote table does not know is M on that host.
- A Jenkins build of a job a map's deploy target lists is a deploy; any other build is P, because an unknown job counts as prod.

### Prod refusals

User decision, 2026-11-17 15:45; it replaces "never" in the plan. Four kinds of command are refused on a prod-tier environment, and on any implicit or unknown target, which counts as prod. Both the gate and the runner refuse them, and the refusal tells the agent to draft the exact command and its preview for the user to run by hand. On a dev or staging tier they keep the path above: the runner, a pinned preview and one approval.

- **IAM:** any command above R1 on the `iam`, `organizations`, `route53domains`, `kms`, `sso-admin` or `identitystore` service, including the `--cli-input-*`, unknown-operation and no-operation forms. Reads keep their class: `iam list-*` is R0, and `iam get-*` and `kms decrypt` are R1. This reads "every IAM command" as every IAM change, because assess needs the reads and the plan asks the admins for a read role.
- **Destroy:** every class D command.
- **DNS record changes:** any command above R1 on `route53` or `route53domains`, and a non-GET to the Cloudflare API's `dns_records`.
- **Host file edits:** on an ssh host, `tee`, `cp`, `mv`, `install`, `ln`, `dd`, `touch`, `mkdir`, `chmod`, `chown`, `chgrp`, `chattr`, `setfacl`, the editors, `patch`, `visudo`, `sed -i`, `crontab` without `-l`, and any output redirect except to `/dev/null` or another descriptor. scp and rsync to a host count too. Before this change a redirect on a host was stripped, so `ssh <prod host> 'echo x > <file>'` classified as `echo` and ran raw.
- An inner ssh finding that is refused now carries its refusal to the outer finding, even when another inner command has a higher class.
- The refusal tier is kept apart from the class tier. The class still promotes M to P on a missing target, so `terraform apply <plan>` under a dev environment stays pinned. The refusal holds unless every tier present, the target's and the runner environment's, is `dev` or `staging`; a raw command with no target has no tier and is refused.
- The gate classifies the argv after `--` of every runner call against the environment's tier before the ask rule, so `preview` is refused too. An environment that does not resolve counts as prod.
- Not covered: a program the remote table does not know (`python3 -c`, `perl -pi`) stays M on its host, which is P on prod: a pinned preview and one approval, so nothing runs unprompted. Ansible's file modules run through the playbook path, `--check --diff` first.

### Deployer packs

The gate, the runner and the schema are stack-neutral. A deploy target's `kind` names a pack in `plugin/deployers/<kind>/pack.mjs`, registered in `plugin/lib/deployers.mjs`, the way a tracker type names a pack (ADR 0025). A pack exports `kind`, `meaning`, the target `fields` it adds to the schema and the ones it `needs`, `preflight` (the live SHA and the SHA to deploy), `status` (the live-SHA read), `trigger` (the argv that deploys a SHA), the CI `programs` and server URLs it classifies, its `infra.json` section, its secret `syncs`, its env and conflict rules, and its doctor gaps. A kind no pack provides passes the schema and is a `gap devops`. The kit ships `jenkins-promote` and `amplify-pointer`, which share `plugin/deployers/jenkins-job.mjs`.

- **Lazy packs.** Each pack is split in two. `<kind>/meta.mjs` holds the kind, meaning, fields, needs, `infra.json` section, refs, gaps, infra paths and sync kinds; `lib/deployer-meta.mjs` registers the metas for the schema, the inventory and doctor. `<kind>/pack.mjs` re-exports its meta and adds the behavior; `lib/deployers.mjs` registers it for the classifier and the runner. `profile.mjs`'s config readers moved to `profile-config.mjs`, so `hook-io` no longer loads the profile CLI. Only the infra gate loads pack behavior at hook start, and a test walks the static imports of every `hooks.json` script to keep it so. Median of 30 runs, alternated against an archive of `42d37d5`: importing `hook-io.mjs` went from 34-35 ms to 22-23 ms and `no-comments-gate` from 36-37 ms to 23 ms. git-gate and the profile guard moved within noise (45-55 ms), and bare node is 17 ms.
- **Pack hooks the runner calls.** A pack may export `execute({ argv, context, input })`; the runner calls it for argv the pack owns instead of spawning a program. It may also export `syncReadbacks`, the reason a sync target cannot be read back.
- **The Jenkins client.** `plugin/deployers/jenkins-rest-client.mjs` calls the Jenkins REST API with `fetch`. `jenkins last-build`, `build` and `update-secret-file` are the pack's own verbs; no `jenkins` binary runs. Any other verb is refused at the runner, and `-s`, `-auth` and `java -jar jenkins-cli.jar` stay classified as before.
  - Credentials come from the file `jenkins.<name>.credentials_file` names: a CSV whose header row names a user column (`user`, `username`, `user id` or `login`) and a token column (`token`, `api token` or `password`), matched without case, spaces or punctuation, over exactly one data row. The pair goes out only as a Basic auth header, with redirects refused. Errors name the file, the column count and the aliases, never a cell.
  - `lastBuild` reads `builds[number,result,building,actions[parameters[name,value]]]{0,50}` and takes the newest SUCCESS whose environment and `select` parameters match. `last-build` is R1, because parameters can be sensitive.
  - `build` posts the parameters as a form body to `buildWithParameters`. It sends the crumb and its session cookie when `/crumbIssuer/api/json` answers; a 404 means no crumb. It then reads the build number from the queue item, whose path is rebased onto the configured URL, so the auth header never goes to another origin.
  - `update-secret-file <id>` (P) syncs a "secret file" credential through the credentials plugin's documented endpoint, `/credentials/store/system/domain/_/credential/<id>/config.xml`. It GETs the credential and refuses anything but `FileCredentialsImpl`. It then POSTs the same scope, id, description and fileName, XML-escaped, with `secretBytes` as padded base64; `SecretBytes.fromString` reads unwrapped base64 as plain bytes and turns invalid base64 into empty bytes. It reads the credential back, which confirms only its class and fileName: the POST's 200 is the only evidence that the content changed. `updateSubmit` and `scriptText` are not used. Only the system store's global domain is reached.
- **Inventory.** An environment may set `expect.deletion_protection`, a list of `<service>:<name>` resources that must keep deletion protection on. Nothing reads it yet; the role's drift and assess modes compare it with the live state. A structure test keeps every Jenkins and pointer-flow word out of the core, and a second one keeps project names, hosts other than placeholders and public APIs, account ids and inventory entries out of the devops code.

### `infra-gate`

An independent PreToolUse handler on `^(Bash|Monitor)$|^mcp__.*__ctx_(execute|execute_file|batch_execute)$` with `onFailure: "block"`. It is not role-scoped, because roles run inline (ADR 0023), and it always enforces, because a prod mutation belongs to the user (ADR 0027). It logs every decision it makes, allows included.

| Failure | infra-gate | Unattended (`-p`) |
|---|---|---|
| Hook input unreadable | ask | denial |
| Crash or timeout | block (`onFailure: "block"`) | block |
| A caught error | deny | deny |
| Parse failure or nesting too deep | X | X |
| Inventory unreadable | every target is prod; R0 still runs | same |
| Runner preflight fails | `run` refused, "preview failed", nothing ran | same |
| Identity mismatch | `run` refused, naming the expected and the actual account | same |

### `infra-secrets-gate`

Closes the 2c gap: until it shipped, the agent was told never to read the `secret set` input file the user fills, but no gate stopped a read. A PreToolUse handler on `^(Bash|Monitor|Read|Grep)$|^mcp__.*__ctx_(execute|execute_file|batch_execute|index)$`, with `onFailure: "block"`; a caught error refuses. It refuses a call when:

- a Bash or Monitor token, or a ctx shell or batch command, resolves inside `<state>/infra-secrets/` after `~`, `cd` and symlinks, or names `infra-secrets/<something>` through a variable such as `$TEDY_STATE_DIR` or `$HOME`;
- a glob in such a token matches the folder or anything in it; a token that is only a variable, such as `$HOME`, is not a glob and is not refused;
- a recursive reader (`rg`, `grep`, `tar`, `cp`, `rsync` and others) names an ancestor of the folder that exists, as do `find` and `fd` with an exec flag or a pipe into a runner such as `xargs`; listing names alone passes;
- a Read path is inside the folder, or a Grep, ctx_execute_file or ctx_index path is inside it or an ancestor of it; a Grep with no path is checked at its cwd;
- context-mode code in a language other than shell names `infra-secrets` at all. Shell code goes through the token checks above, so a command that only names a file such as the gate's own test passes.

The one exception is the token after `--input`, or `--input=<file>`, before the `--` of a plain `node <plugin>/scripts/infra-run.mjs` call, where the script resolves to this plugin's own runner; the runner reads the file in its own process. Every other token of that call is checked, so `aws s3 cp <input file> s3://…` or `--value file://<input file>` in the runner's argv is refused. The runner makes its own `run-*` files, so the agent never needs to name one.


### `infra-run.mjs`

`infra-run.mjs <read|preview|run|input> <map>/<environment> [--sha <40-hex>] [--preview <hash>] [--input <file>] -- <program> <args…>`. The permission prompt shows the environment and the literal argv, and the runner executes exactly that argv with `execFile` and no shell; terraform applies the plan file its own preflight made.

- It resolves the environment from the map's `deploy.environments` and `infra.json`. It refuses a `--profile`, docker `-H` or `--context`, ssh, scp or rsync host, or Jenkins `-s` that differs from the environment; kubectl, because the inventory names no kube context; every `pass` command except `pass insert -m`, naming the plain `git -C <store> push` for `pass git push`; `curl`, `wget` and `java`; and a program given as a path.
- The child env drops every `AWS_*`, `JENKINS_*`, `DOCKER_HOST`, `DOCKER_CONTEXT` and `KUBECONFIG`, then sets the environment's profile and region and `DOCKER_HOST=ssh://<host>` for a one-host environment. No Jenkins variable reaches a child: the Jenkins client runs inside the runner. aws and terraform first check `aws sts get-caller-identity` against `account_id`.
- `preview` runs the read-only preflight and records `<state>/infra-previews/<hash>.json`:

  | Command | Preflight |
  |---|---|
  | terraform apply or destroy | `plan -out`, then `show -json` |
  | ansible-playbook | the same argv with `--check --diff` |
  | compose up, stack deploy | `config` |
  | a deploy target's trigger | the pack's `preflight`: for `jenkins-promote`, the client's `lastBuild` of the job, whose `sha_param` is the live SHA; for `amplify-pointer`, the last succeeded Amplify job's `commitId` and `git ls-remote origin` of the branch |
  | `pass insert -m <entry> --input <file>` | the variable names of the new value, and the names added and removed against the current entry |
  | any command | the environment, tier, account, class and argv |

  The hash covers the environment, tier, class, argv, `--sha`, the preflight output and the SHAs it found; for `pass insert`, also the input file's sha256.
- `run` of a P or D command needs a recorded hash and re-runs the preflight: any change refuses (the TOCTOU guard). A deploy needs `--sha` on preview and run, and the SHA the pack reads from the trigger, or an image tag, must carry it. A deploy that matches no target, such as a raw `aws amplify start-job`, cannot be pinned and is refused at run.
- A pass entry that the map pairs with an `ssm:` or `jenkins-credential:` sync is read by the runner itself; no argv carries it. The exact value, each dotenv value, their base64 and URL-encoded forms, then the kit's shape redaction are removed from output, errors and the audit. Secret-value reads print names only.
  - An SSM sync names the entry as `--value pass:<entry>`, which must equal the source the environment pairs with that `ssm:` name. After the hash check the runner writes the value to `<state>/infra-secrets/run-*/value` (directory 0700, file 0600). It passes `file://<that path>` to aws and removes the directory in a `finally` block. The hash, the preview record and the audit keep the `pass:` argv. The earlier form, `--value file:///dev/stdin`, is refused: aws-cli 2.36.11 cannot open `/dev/stdin` when Node gives it a socket as stdin (below).
  - A Jenkins sync is `jenkins update-secret-file <id>`, and its id must be the `jenkins-credential:` sync of a mapped entry; the client gets the value in memory.
- **`secret set`** writes pass through the runner. `input <map>/<env> -- pass insert -m <entry>` checks that the environment maps the entry. It makes `<state>/infra-secrets/input-*/value` (0700 and 0600, empty) and prints its path for the user to fill in their own editor; the agent never reads it. `preview` and `run` take `--input <that file>` and refuse any other path, an empty file or a missing one. `run` hands the content to `pass insert -m` on stdin, with `PASSWORD_STORE_DIR` set to the store, and deletes the input after a success. pass commits the change itself.
- **Drift by names.** After a successful pass insert, SSM sync or Jenkins sync, the runner prints one line comparing the variable names in the pass value with those in the target. An `ssm:` target is read back with `aws ssm get-parameter --with-decryption` in the environment's profile, after the same `sts get-caller-identity` check, and only names are printed; a wrong account, or an environment with no AWS profile, prints that the target was not read back. A Jenkins secret file cannot be read back, because the credentials plugin redacts it and `scriptText` is refused, so the line says its names are unchecked.
- **The store push** is not run by the runner. After a pass insert it prints `next: git -C <store> push`, a plain command whose git-gate ask is its one approval (ADR 0022). git-gate asks before any push whose toplevel is `infra.json`'s `pass.root`, on every branch, and before every push when `infra.json` cannot be parsed.
- The write's environment must equal the plan's: the preview hash covers the environment, and a run in an environment that maps no such entry or sync is refused before anything runs.
- M, P and D runs take a per-environment record lock. Every call appends to `<state>/infra-audit.jsonl`, and a run refuses when its start line cannot be written. A `<state>/infra-off` file or `TEDY_INFRA_OFF` refuses every verb, and the profile guard asks before an agent writes, moves or deletes that file.

### Prompts and the quote check

- `input`, like `preview`, writes nothing outside the state dir and runs with no prompt.
- `profile.mjs publish-approval ask` installs `Bash(*infra-run.mjs* run *)` and `Bash(*infra-run.mjs* read *)` beside the publish rules; doctor reports them as `runner-ask-rules`. The gate asks when no rule covers a runner call, when the call is not a plain `node …` command or its verb is not literal, and refuses a runner call from a context-mode tool, as `CTX_PUBLISH_REASON` does for publishes.
- Before `run --preview <hash>` of a P or D command, a reply text block since the preview must contain the environment, `tier <tier>`, the argv as the preview printed it, the hash and, for a deploy, the live, to-deploy and branch-head SHAs. The permission prompt that follows is the one approval (ADR 0022); no answer ticket is used.
- The profile guard asks before an edit that lowers a resolved tier in any map's record, before any other change to `infra.json` or a map it cannot diff, and before a write or delete in `<state>/deploy-tiers/`.
- Probe A shows a hook `ask` becomes a denial in `-p`, and an ask rule never resolves by itself, so no P or D run happens while the user is away. Per rule 15, an approval timeout records P and D as pending, never as taken.

### Checked against real tools

On 2026-11-17, offline. No real AWS account, Jenkins or host was called.

- **aws-cli 2.36.11.** `aws help` documents `file://` and `fileb://` for blob parameters and says nothing about `/dev/stdin`. `aws ssm put-parameter --value file:///dev/stdin` ran with `--endpoint-url` pointing at a local fake HTTP server, fake keys, and `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` set to `/dev/null`. It failed before any request: `Unable to load paramfile file:///dev/stdin: [Errno 6] No such device or address`, because Node's child stdin is a socket. A 0600 file sent the exact value in the PutParameter body. A shell pipe was not tested.
- **docker 29.7.1.** `docker stack config` exists, and with `DOCKER_HOST` pointing at a missing socket it rendered a stack file offline, interpolating `${IMAGE_TAG}`. The runner's own `preflight` ran it for `stack deploy -c f`, `--compose-file f` and `--compose-file=f --with-registry-auth`, each time as `docker stack config -c f`, and ran `docker compose -f f config` for `compose -f f up -d`. It found both images, including a quoted one.
- **pass, as installed.** With a throwaway `GNUPGHOME`, key and store, `pass insert -m` fed from a Node child's stdin stored the value. It overwrote an existing entry without a prompt, because stdin is not a tty, and committed with `Add given password for <entry> to store.`; the tree was clean afterwards and the store's branch was `master`.
- **ansible-playbook** is not installed on this machine, so `--check --diff` determinism is unverified; the runner's ansible preview is checked against a fake only.
- **Jenkins**: no server was reached. The client is tested against a fake HTTP server built from the credentials plugin's documented endpoints, `SecretBytes`'s source, and the crumb and queue-item behavior assumed under Open points.

## What this layer does not bound

- An SDK called from a script, or a token copied to a file and used with `curl` from a script.
- A mod approval where the guard is not seated.
- An agent that edits the plugin or the inventory with the user's approval.
- Anything the credentials allow. Read-only and MFA-gated credentials, deletion protection and backups bound the damage; the gate and the runner do not.
- The runner writes a pass value to its temp file for the length of an SSM write. A runner killed by SIGKILL leaves `<state>/infra-secrets/run-*` behind, and nothing sweeps it yet. `infra-secrets-gate` keeps the agent from reading what is left.
- Code that builds the folder's path at run time from parts that never spell `infra-secrets`, in a script file the gate does not open. A recursive Bash search with no path operand, such as `grep -r X` run from a parent of the folder. An Edit or Write that overwrites the input file is not gated either; the preview hash covers the file's sha256, so a changed file needs a new preview.

## Open points

- The real Jenkins credentials CSV was not opened. Its header is assumed to match one of the aliases; if it does not, the client fails naming the aliases and the column count.
- Folder-scoped credentials and domains other than `_` are not reached. Neither are secret text (`StringCredentialsImpl`) and username-password credentials: the client refuses them.
- The names in a Jenkins secret file cannot be read back, so the drift line after a Jenkins sync says they are unchecked.
- The SSM read-back after a sync uses the environment's profile, not a secret's own `aws` entry; the write uses the same profile.
- The crumb and queue-item behavior is training knowledge, not re-read this session. It is assumed that `/crumbIssuer/api/json` returns `crumbRequestField` and a session-bound `crumb`, that API-token requests are exempt from the crumb check, and that `buildWithParameters` answers 201 with a `Location` of `queue/item/<n>/`, whose `api/json` gains `executable.number` once the build starts. The client sends the crumb with its session cookie when the issuer answers, skips it on 404, and polls the queue item with a time limit. Re-read the Jenkins remote access API before the decision is taken.

## Prior art

- Claude Code hooks reference (public docs, studied 2026-11-17, via web)
  - https://code.claude.com/docs/en/hooks "`updatedToolOutput` only changes what Claude sees."
  - https://code.claude.com/docs/en/hooks "For `\"ask\"`, shown to the user in the permission prompt."
  - https://code.claude.com/docs/en/hooks "`[settings]` for a hook from any settings file or from agent frontmatter, `[plugin:<name>]` for a plugin's hook"
  - Lesson: the docs say what the model sees and how an ask prompt is labelled; they do not say whether bypass mode keeps a hook ask or what the transcript stores.
  - Taken: the probe shapes, the Bash `updatedToolOutput` shape, and the `[settings]` label as evidence that the prompt came from the probe hook.
- The kit's DevOps guardrail research (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:376 "Does the on-disk transcript store the original tool output or the `updatedToolOutput`? It needs a probe, run in a temp project with a fake secret."
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:377 "It is not documented. The kit's earlier probe was on 2.1.302. Re-probe before the infra gate relies on the hook fallback."
  - Lesson: both open questions gate the infra design, and each needs a run on the installed version.
  - Taken: both probes, on 2.1.325, with fake values only.
- The Hacker News on X (public post, studied 2026-11-17, via x)
  - https://x.com/TheHackersNews/status/2094399785126244846 "Anthropic’s new Claude Code transcripts show actions, not whether access is legitimate. They capture prompts, bash commands, file operations, and MCP calls, but miss local hooks"
  - Lesson: practitioners treat the transcript as a record of commands and their output, so what it stores after a rewrite matters. The excerpt is the post's text as the search result showed it; the post itself was not opened.
  - Not taken: a claim about what transcripts store; probe B measured it.
- The kit's DevOps AWS research (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-1110-devops-role-aws.md:424 "So classify on outcome (does it return a secret, mint a credential, run code, cost money or change state), not on the verb's name."
  - Lesson: two AWS classifiers call a secret read a read because they key on the operation name or IAM's IsWrite.
  - Taken: the effect-based aws table, the refused minting forms, and the unknown-service rule for CLI aliases.
- The kit's DevOps guardrail research, gate design (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:207 "A command of class M, P or D that names no explicit target is treated as P."
  - ~/Documents/workspace/plans/reports/research-261117-1100-devops-role-guardrails-and-gates.md:307 "Anything the credentials allow. Section 3's boundary rows are what bound damage."
  - Lesson: the command layer is friction for an honest agent; only the credentials bound what a bypass-mode agent can do.
  - Taken: the five classes plus X, the implicit-target rule, the runner's argv shape, the failure-class table and the list of what this layer does not bound.

- Jenkins credentials plugin user guide (official docs, studied 2026-11-17, via web)
  - https://raw.githubusercontent.com/jenkinsci/credentials-plugin/master/docs/user.adoc "The URL for managing the an existing credentials instance is: `http://_jenkins root url_/_path to context_/credentials/store/_store id_/domain/_domain name_/credential/_credentials id_/config.xml`. This URL expects `GET`, `POST` or `DELETE` request."
  - Lesson: a credential is updated by POSTing its whole config.xml, and a GET returns `<secret-redacted/>` for secrets. The page's own curl examples write `credentials/` where the pattern says `credential/`.
  - Taken: the `credential/<id>/config.xml` path, GET then POST; the fake server answers 404 on any other path.
- Jenkins credentials plugin source, `SecretBytes` (official source, studied 2026-11-17, via web)
  - https://raw.githubusercontent.com/jenkinsci/credentials-plugin/master/src/main/java/com/cloudbees/plugins/credentials/SecretBytes.java "s = new SecretBytes(false, Base64.decodeBase64(data)); } catch (StringIndexOutOfBoundsException | IllegalArgumentException e) { // wasn't valid Base64 s = new SecretBytes(false, new byte[0]);"
  - Lesson: unwrapped base64 in `secretBytes` is read as the plain file content, and invalid base64 silently becomes an empty file.
  - Taken: padded `Buffer.toString("base64")` only, and a test that checks the padding.
- Jenkins plain-credentials plugin source, `FileCredentialsImpl` (official source, studied 2026-11-17, via web)
  - https://raw.githubusercontent.com/jenkinsci/plain-credentials-plugin/master/src/main/java/org/jenkinsci/plugins/plaincredentials/impl/FileCredentialsImpl.java "public FileCredentialsImpl(@CheckForNull CredentialsScope scope, @CheckForNull String id, @CheckForNull String description, @NonNull String fileName, @NonNull SecretBytes secretBytes)"
  - Lesson: a secret file credential is scope, id, description, fileName and secretBytes.
  - Taken: the five fields the client posts, keeping the four it read.
position: none (no position page covers permission modes, hooks or transcripts)

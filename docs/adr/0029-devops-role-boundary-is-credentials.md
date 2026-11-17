# 0029: The DevOps role's boundary is the credentials, and the kit catches mistakes

Status: draft 2026-11-17. It holds the two probe results the infra gate relies on, the design of the infra gate and of `infra-run.mjs` as built on `feat/devops-role`, and the threat model. The decision is taken when the role ships.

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

A form no path may run is refused everywhere, the runner included: credential minting (`sts assume-role`, `ecr get-login-password`, `s3 presign`, `configure export-credentials`), `lambda invoke`, `--endpoint-url` or `AWS_ENDPOINT_URL`, credentials set inline, Jenkins `scriptText`, `/script`, `groovy` and `groovysh`, `pass otp`, `pass -c`, ssh port and stdio forwards, and a token in the command line.

- Classification is by effect, not by verb name: `secretsmanager get-secret-value`, `ssm get-parameter` with or without `--with-decryption`, `ec2 get-password-data`, Lambda and ECS env reads, Amplify app, branch and job reads, `s3 cp` from S3 and log reads are R1. An aws service outside a known list counts as a possible CLI alias and is P; `--cli-input-*` hides the parameters and is P.
- A mutation is P when it names no target, or when `tierOf` resolves its target to prod. Targets are `--profile` or `AWS_PROFILE=`, docker `-H`, `DOCKER_HOST` or `--context`, the ssh host, and kubectl `--context`. An unknown profile, host or context is prod. A docker command with no target goes to the ambient context and counts as implicit.
- The ssh remote string is classified again as a shell program with the host as its target. A program the remote table does not know is M on that host.
- A Jenkins build of a job a map's deploy target lists is a deploy; any other build is P, because an unknown job counts as prod.

### Deployer packs

The gate, the runner and the schema are stack-neutral. A deploy target's `kind` names a pack in `plugin/deployers/<kind>/pack.mjs`, registered in `plugin/lib/deployers.mjs`, the way a tracker type names a pack (ADR 0025). A pack exports `kind`, `meaning`, the target `fields` it adds to the schema and the ones it `needs`, `preflight` (the live SHA and the SHA to deploy), `status` (the live-SHA read), `trigger` (the argv that deploys a SHA), the CI `programs` and server URLs it classifies, its `infra.json` section, its secret `syncs`, its env and conflict rules, and its doctor gaps. A kind no pack provides passes the schema and is a `gap devops`. The kit ships `jenkins-promote` and `amplify-pointer`, which share `plugin/deployers/jenkins-job.mjs`. A structure test keeps every Jenkins and pointer-flow word out of the core, and a second one keeps project names, hosts other than placeholders and public APIs, account ids and inventory entries out of the devops code.

### `infra-gate`

An independent PreToolUse handler on `^(Bash|Monitor)$|^mcp__.*__ctx_(execute|execute_file|batch_execute)# 0029: The DevOps role's boundary is the credentials, and the kit catches mistakes

Status: draft 2026-11-17. It holds the two probe results the infra gate relies on, the design of the infra gate and of `infra-run.mjs` as built on `feat/devops-role`, and the threat model. The decision is taken when the role ships.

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
 with `onFailure: "block"`. It is not role-scoped, because roles run inline (ADR 0023), and it always enforces, because a prod mutation belongs to the user (ADR 0027). It logs every decision it makes, allows included.

| Failure | infra-gate | Unattended (`-p`) |
|---|---|---|
| Hook input unreadable | ask | denial |
| Crash or timeout | block (`onFailure: "block"`) | block |
| A caught error | deny | deny |
| Parse failure or nesting too deep | X | X |
| Inventory unreadable | every target is prod; R0 still runs | same |
| Runner preflight fails | `run` refused, "preview failed", nothing ran | same |
| Identity mismatch | `run` refused, naming the expected and the actual account | same |

### `infra-run.mjs`

`infra-run.mjs <read|preview|run> <map>/<environment> [--sha <40-hex>] [--preview <hash>] -- <program> <args…>`. The permission prompt shows the environment and the literal argv, and the runner executes exactly that argv with `execFile` and no shell; terraform applies the plan file its own preflight made.

- It resolves the environment from the map's `deploy.environments` and `infra.json`. It refuses a `--profile`, docker `-H` or `--context`, ssh, scp or rsync host, or Jenkins `-s` that differs from the environment; kubectl, because the inventory names no kube context; `pass`, `curl`, `wget` and `java`; and a program given as a path.
- The child env drops every `AWS_*`, `JENKINS_*`, `DOCKER_HOST`, `DOCKER_CONTEXT` and `KUBECONFIG`, then sets the environment's profile and region, `DOCKER_HOST=ssh://<host>` for a one-host environment, and `JENKINS_URL` with `JENKINS_CREDENTIALS_FILE`, a path the kit never opens. aws and terraform first check `aws sts get-caller-identity` against `account_id`.
- `preview` runs the read-only preflight and records `<state>/infra-previews/<hash>.json`:

  | Command | Preflight |
  |---|---|
  | terraform apply or destroy | `plan -out`, then `show -json` |
  | ansible-playbook | the same argv with `--check --diff` |
  | compose up, stack deploy | `config` |
  | a deploy target's trigger | the pack's `preflight`: for `jenkins-promote`, `jenkins last-build <job> -p <env_param>=<value> --sha-param <sha_param>`, a call the kit defines for the `jenkins` command; for `amplify-pointer`, the last succeeded Amplify job's `commitId` and `git ls-remote origin` of the branch |
  | any command | the environment, tier, account, class and argv |

  The hash covers the environment, tier, class, argv, `--sha`, the preflight output and the SHAs it found.
- `run` of a P or D command needs a recorded hash and re-runs the preflight: any change refuses (the TOCTOU guard). A deploy needs `--sha` on preview and run, and the SHA the pack reads from the trigger, or an image tag, must carry it. A deploy that matches no target, such as a raw `aws amplify start-job`, cannot be pinned and is refused at run.
- A pass entry that the map pairs with an `ssm:` or `jenkins-credential:` sync is read by the runner and handed to the child on stdin only; aws must name `--value file:///dev/stdin`. The exact value, each dotenv value, their base64 and URL-encoded forms, then the kit's shape redaction are removed from output, errors and the audit. Secret-value reads print names only.
- M, P and D runs take a per-environment record lock. Every call appends to `<state>/infra-audit.jsonl`, and a run refuses when its start line cannot be written. A `<state>/infra-off` file or `TEDY_INFRA_OFF` refuses every verb, and the profile guard asks before an agent writes, moves or deletes that file.

### Prompts and the quote check

- `profile.mjs publish-approval ask` installs `Bash(*infra-run.mjs* run *)` and `Bash(*infra-run.mjs* read *)` beside the publish rules; doctor reports them as `runner-ask-rules`. The gate asks when no rule covers a runner call, when the call is not a plain `node …` command or its verb is not literal, and refuses a runner call from a context-mode tool, as `CTX_PUBLISH_REASON` does for publishes.
- Before `run --preview <hash>` of a P or D command, a reply text block since the preview must contain the environment, `tier <tier>`, the argv as the preview printed it, the hash and, for a deploy, the live, to-deploy and branch-head SHAs. The permission prompt that follows is the one approval (ADR 0022); no answer ticket is used.
- The profile guard asks before an edit that lowers a resolved tier in any map's record, before any other change to `infra.json` or a map it cannot diff, and before a write or delete in `<state>/deploy-tiers/`.
- Probe A shows a hook `ask` becomes a denial in `-p`, and an ask rule never resolves by itself, so no P or D run happens while the user is away. Per rule 15, an approval timeout records P and D as pending, never as taken.

## What this layer does not bound

- An SDK called from a script, or a token copied to a file and used with `curl` from a script.
- A mod approval where the guard is not seated.
- An agent that edits the plugin or the inventory with the user's approval.
- Anything the credentials allow. Read-only and MFA-gated credentials, deletion protection and backups bound the damage; the gate and the runner do not.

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

position: none (no position page covers permission modes, hooks or transcripts)

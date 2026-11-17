# DevOps standards: <project> (eval fixture)

Test data for the with-references arm: the shape of a `<profile>/projects/<map>/devops-standards.md` note, with every project, person, host and id replaced by a placeholder.

The team's own deploy, secret, runtime and ownership rules, as found in its repositories on 2026-11-17. Two sets exist and they disagree: the documented set (the team's Ansible platform repo, its runbooks and the CI/CD scaffold template) and the practised set (the trunk-plus-promote pipelines written by <ci-owner>). Every entry carries a status, so an aspirational rule is never presented as current practice.

Status values: **aligned** (written and practised), **diverged** (written one way, practised another), **aspirational** (written, no sign of practice), **dead** (practised once, stopped), **practised-only** (in the pipelines, never written down).

## Decision table

Which deploy model applies:

| Files in the repository | Stack | Deploy model | Rollback |
|---|---|---|---|
| `Jenkinsfile` + `Jenkinsfile.promote` + `jenkins/deploy-lib.groovy`, `docker/{local,dev,staging,main}/` | trunk-plus-promote backend | Trunk `main` builds one image per exactly 12-character SHA and deploys dev. A separate promote job (Pipeline from SCM, outside the multibranch job, so PR builds never see staging or prod credentials) deploys an existing image: `PROJECT`, `IMAGE_TAG`, `PROMOTE_TO` (`staging` or `main`, where `main` is prod), `CONFIRM_PROD`. Each deploy appends a line to `.deploy-history` on the host | Promote the older SHA, run by the user |
| `apps/<app>/`, one `amplify.yml` with an `appRoot` per app, an SSM build-env script under the repository's scripts folder, `Jenkinsfile.promote` | trunk-plus-promote front-end monorepo | Deploy moves the branch `deploy/<env>` to a SHA (12 to 40 characters) and calls each selected app's Amplify webhook. Parameters `PROMOTE_TO`, `SHA`, `APPS`, `CONFIRM_PROD`, `ALLOW_REWIND` (required when the target runs a newer or diverged commit) | Promote the older SHA with `ALLOW_REWIND`, or Amplify "Redeploy this version" for a no-rebuild rollback |
| `Jenkinsfile` with `DEPLOY`, `SOURCE_SHA`, `CONFIRM_SHA`, `VERIFY_BUILD`; prod `docker-compose.yml` with digest pins | legacy branch-cutover stack | Manual build of the `production` branch with `DEPLOY=true`; plain Compose on the prod host with `--env-file compose-runtime` | Cut over the previous verified build |
| `templates/cicd/` of the scaffold skill | scaffold template | `DEPLOY=true` on the prod branch, tags `:<env>-<yyyymmdd-hhmmss>`, env as a Docker secret named by content hash | For new repositories only |

Names that differ by stack (translate, never assume):

| Stack | Env names | Prod is called | Image tag |
|---|---|---|---|
| trunk-plus-promote backend | `dev`, `staging`, `main` | `main` | exactly 12-character SHA, plus registry aliases `:<env>` |
| trunk-plus-promote front end | `dev`, `staging`, `prod` (branches `deploy/<env>`) | `prod` | 12 to 40-character SHA |
| legacy branch-cutover | `dev`, `production` | `production` | digest pins; 40-character `SOURCE_SHA` |
| Ansible runbooks | `dev`, `staging`, `production` | `production` | `production-{SHA7}`, `hotfix-{SHA7}` |

Traps that only the house files show:

| Fact | Consequence | Status |
|---|---|---|
| The backend promote runs `make swarm-remove` before `make swarm-deploy` on prod (`deploy-lib.groovy:193-199`, shop `:220-229`) | Every prod promote is a full outage of that product; no Swarm rolling update happens | diverged from "rolling deploy" |
| `PROJECT` defaults to `all` while its help text says "prefer one project per run, since each swarm redeploy is a full outage" | One click takes every product down at once | practised-only |
| `CONFIRM_PROD` is a checkbox; no `input` or `submitter` in any promote job | Anyone with build rights approves prod; the approval binds to no person | practised-only |
| The front-end monorepo has one `deploy/prod` branch for every app; the promote job moves it, then calls webhooks only for the selected apps | Promoting one app moves the pointer for all apps; an Amplify app with auto-build on `deploy/prod` ships the new SHA too, and the others ship it on their next build | practised-only |
| Backend env reaches the host as a bind-mounted `.env` copied from a Jenkins Secret File credential | An env change does not trigger a Swarm service update by itself | practised-only |
| The data services float (`mongo:7.0`, `redis:6`, `rabbitmq:3-management`) while app images are pinned by SHA | A re-pushed tag changes the database binary on redeploy | app aligned, data diverged |
| Both backend deploy libraries use `StrictHostKeyChecking=no`; the legacy stack pins a known-hosts credential | Host impersonation receives the prod `.env` | practised-only |
| Jenkins runs on the shared, memory-starved dev host and holds every product's prod ssh keys and env files | The dev host is the prod control plane | practised-only |

Secret flow (names only, never values):

| Secret | Source of truth | Sync target | Sync |
|---|---|---|---|
| Backend env | pass store `projects/<repo>/.env.<env>[-<project>].pass.gpg` | Jenkins Secret File `<project>-<repo>-env[-shop|-signer]-<env>`, or the server's own `envCredential` | by hand, pass to Jenkins (`make update_env ENV=<env>-<project>` overwrites the credential) |
| Front-end build env | pass store `projects/<hosting>/<app>/deploy/<env>/dotenv.pass.gpg` | SSM SecureString `/amplify-app/<app>/deploy/<env>/dotenv` (derived from `AWS_BRANCH`; `SSM_ENV_PARAMETER` can override it) | by hand; the build refuses an empty parameter or keys missing from `.env.example` |
| Ansible host secrets | Ansible Vault `vault.yml` | host files 0600 | playbook |
| Vault password, age key | Bitwarden escrow | none | none |

One credential can serve two services: the admin backend reads the wallet backend's env credential. Before a write, list every reader of that credential.

## Checklist

Before any change, try to answer these from the repositories and read-only live state, then ask the user the ones still open. Each comes from a written-versus-live mismatch; the role records them and does not pick a side.

1. **Prod runtime.** Written: "prod always runs Docker Swarm" (2026-09-29; template `Jenkinsfile:4`; Ansible `06-swarm.yml`). Live: the legacy stack's prod deploys with plain Compose (`Jenkinsfile:494-503`, no `docker stack`). Which governs this change?
2. **Update strategy.** Written: Swarm rolling update (`runbook-forbidden-ops.md:19`). Live: the promote removes the stack first. Is the outage accepted, or are rolling updates wanted?
3. **Approver.** Who approves a prod promote for this product, and who else could click it at the same time (a duplicate cutover happened on 2026-11-07)?
4. **Secret source of truth.** For this env, which copy is authoritative (pass, Jenkins, SSM, Ansible Vault), and which other services read the same credential?
5. **Staging soak.** Written: 24 hours on staging (`runbook-deploy.md:13,66`). Live: no such gate in the promote job, by decision (`Jenkinsfile.promote:144-145`). Which applies?
6. **Ansible on live hosts.** Written: Ansible only for new VPS (`cicd-template-rollout.md:20`). Live: the runbook and the drift cron run it on the running host. May it run here, and in check mode only?
7. **Backups.** Does the tools (backup) stack run on this prod server? It is not in the promote path. Which retention is right: 7 days, 30 days or 7 copies (written three ways)? Which S3 prefix: `backup/<project>/` or `backup/<project>-prod/`? When was a restore last tested?
8. **CI file ownership.** The trunk-plus-promote pipeline files belong to <ci-owner> (most commits on them). A change is a pull request or a written proposal for that owner; the user merges.
9. **Front-end prod path.** Some apps have no prod in the deploy library's `apps()` while their Amplify app has `deploy/prod`; others have prod in code and no Amplify app in the list seen. How does each reach prod today?
10. **Monitoring and on-call.** The trunk stack ships Prometheus, Loki and Grafana in the repository but no alert rules or receiver; the monitoring stack is not in the promote path. Where does it run, and who receives alerts?
11. **Agent access.** Which identity is for read-only Jenkins, AWS and ssh, and which writes may run without asking each time?
12. **Comment rule.** The team rule allows English WHY comments (`team-coding-rules.md:7-15`); the user's profile forbids comments in source. Which wins in team-owned repositories?
13. **Registry.** Two registry hostnames appear (Ansible vars and the trunk stack). Are they one Harbor?
14. **Ansible CI.** The Ansible repo's lint workflow runs on `main` and one project branch, while its pull requests merged into `dev`. Is that intended?
15. **Time zones.** Three are configured (`Asia/Saigon`, `Asia/Ho_Chi_Minh`, `Asia/Singapore` in the AWX schedules; Singapore is UTC+8, so "04:00" there is 03:00 Saigon time). Which is meant?

Process rules that hold today:

- The user decides prod. Prepare the promote, quote its parameters, and wait for the one approval; say before triggering a build.
- Rollback is "promote the older SHA"; the user runs it. Record the SHA each target runs before the promote, in the plan.
- A prepared promote leaves `CONFIRM_PROD` unset; it is set only in the run the user approved.
- After a credential or SSM write: compare variable names (never values) between the pass copy and the target; keep the previous version as the rollback; the backend reads its env only at deploy, so a redeploy of that env follows, with its own approval.
- Never `docker stack rm` the Traefik stack: it owns `traefik-public`. Datastores deploy first, in their own stack.
- One product per prod run.
- Forbidden: `docker compose up` on a legacy prod host without `--env-file compose-runtime` (2026-09-21 outage); a hand edit on a host that the next cutover overwrites (2026-09-23 CORS, 2026-11-07 Traefik logging); a second trigger while one runs (2026-11-07); a credential write into an env other than the approved one (2026-11-17).
- `git pull` on a prod host is written as forbidden (`runbook-forbidden-ops.md:61-63`); status diverged in letter: the trunk backend deploy runs `git fetch` plus `git checkout --detach <sha>` on the host and refuses a dirty tracked tree (`deploy-lib.groovy:154-161`), which keeps the intent.
- Reports carry a Change / Verify / Rollback table. Chat with the user in Vietnamese; artifacts in English.

## Model mistakes

- Treating the backend promote as a rolling update. It is a remove then deploy.
- Writing an env change into Jenkins only. The next `update_env` from pass erases it (2026-11-17: the pass copy lacked 7 new variables).
- Writing into the `-main` credential because the product's name matched. Check the env segment and every reader of the credential.
- Calling a front-end prod issue a code bug before comparing the served Amplify job commit with trunk (2026-11-06: two prod front ends served a 2026-10-23 build because nobody promoted).
- Running `amplify start-job` or pushing `deploy/<env>` by hand instead of the promote job.
- Presenting a runbook rule (24-hour soak, monthly restore drill, rolling deploy) as practice.
- Assuming one name for prod across stacks.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| What each env runs (backend) | read `.deploy-history` on the host through the kit runner; the promote build's parameters through the Jenkins API | the SHA per env and who promoted it | ask the user for the last promote build number |
| What each env runs (front end) | the kit helper that prints Amplify job id, status, commit and time per `deploy/<env>`; `git ls-remote origin refs/heads/deploy/<env>` | stale prod and pointer position | never `amplify get-app` or `list-apps` raw: they return env vars |
| Secret drift | compare variable names between the pass copy and the Jenkins credential or SSM parameter, through the runner | the source and target match by name | report "Cannot Determine" and name the missing read |
| Promote plan | `Jenkinsfile.promote` parameters quoted in the plan; the target env equals the approved env | one approval binds one env and one SHA | none: no plan, no trigger |

## Live sources

- The project map's `deploy` block and the profile's `infra.json` (owners, environments, targets, secret pairs). They override this file when they disagree; report the difference.
- The repository files cited above, at the ref being deployed; re-read them, since the pipelines changed between 2026-11-05 and 2026-11-17.
- Checked on 2026-11-17 against local remote-tracking refs, without a fetch; two refs were possibly stale.

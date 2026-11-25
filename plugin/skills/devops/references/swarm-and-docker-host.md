# Swarm, Compose and the Docker host behind Traefik

For assess, build, review and operate on a Swarm or Compose production host fronted by Traefik. It holds what a no-reference run got wrong and the Traefik exposure default; Docker and Traefik basics that run already handled (published ports bypassing ufw, the socket, start-first against stop-first, healthcheck plus rollback) are assumed.

Derived from: `swarm-production-quorum-raft-backup-and-rollback-defaults`, `docker-host-exposure-defaults-ufw-bypass-and-traefik-expose-all`, `ci-built-images-deploy-by-digest`, `small-prod-ha-needs-data-owner-not-orchestrator`, `docker-build-context-ignore-file-and-json-file-log-rotation`.

## Decision table

| Situation | Do | Why |
|---|---|---|
| Traefik's Swarm or Docker provider | `exposedByDefault` defaults to `true`: every service Traefik can reach gets a route. Flag it when the static config does not set `--providers.swarm.exposedByDefault=false` (or `providers.docker`), and label only the public services `traefik.enable=true` | Docs default, checked 2026-11-17; an internal admin or broker UI becomes public by omission |
| A service has no `update_config` | Say the defaults apply: `failure_action: pause`, `monitor: 0s`, `order: stop-first`. A bad image is never rolled back by Swarm itself | Docs defaults, checked 2026-11-17 (`live-sources.md`) |
| Database or broker service | A healthcheck too (`mongosh --eval 'db.adminCommand("ping")'`, `redis-cli ping`, `rabbitmq-diagnostics -q ping`), not only on the app | Dependants start against a dead store otherwise |
| Image references | Data-service images by digest (`mongo:7.0@sha256:...`), never a floating `7.0`, `6` or `3-management`, even when the app images are already pinned by SHA | A re-pushed tag silently changes the binary that opens the data files |
| Datastore credentials | Swarm secrets mounted at `/run/secrets/<name>` with the image's `*_FILE` variables (`MONGO_INITDB_ROOT_PASSWORD_FILE`); env vars only with a stated reason | Env vars show in `docker inspect` and in crash dumps |
| A diff adds a datastore or moves one to a new server | Ask for its backup path (the backup stack deployed there, bucket and prefix, last restore test) and the cut-over and rollback plan for the data | A new datastore without a backup is a silent gap |
| A Dockerfile copies the whole folder (`COPY . .` or `ADD . `) | Read the `.dockerignore` beside the build context. Flag it when the file is missing or lists no `.env*` line; `.git` and `node_modules` belong there too | Every file in the context that is not ignored is sent to the builder and copied into a layer, a local dotenv file included; docs, checked 2026-11-25 |
| A service logs through `json-file` with no `max-size` | Ask for `logging.options` with `max-size` and `max-file` on the service, unless the host's `daemon.json` sets them as `log-opts`; read the host file through the runner before flagging | Docs default, checked 2026-11-25: no log rotation, so one noisy container can fill the disk |
| A stack change is ready | Validate the file (`docker compose -f <file> config --quiet`, `docker stack config -c <file>`), then prove the rollout on staging (deploy, break a task, watch it roll back) before prod | Reading a stack file proves nothing |

## Checklist

1. Every service, datastores included, has a healthcheck; every service states its `update_config`, or the answer says the defaults pause.
2. Data-service images pinned by digest.
3. Datastore credentials through Swarm secrets, or a stated reason.
4. A new or moved datastore has a backup path and a data cut-over plan.
5. The stack file is validated and the rollout proven on staging.
6. Traefik runs with `exposedByDefault=false` and opt-in `traefik.enable=true` labels.
7. A Dockerfile that copies the whole folder has a `.dockerignore` with a `.env*` line.
8. `json-file` logs have a size limit, on the service or in the host's `daemon.json`.

## Model mistakes

- Reviewing Traefik labels without checking `exposedByDefault`.
- Recommending `update_config` without stating that the current defaults already pause instead of rolling back.
- Leaving data-service tags floating while pinning app images.
- Missing healthchecks on the datastores because the app has one.
- Going from a reviewed stack file straight to prod.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Stack file | `docker compose -f <file> config --quiet`; `docker stack config -c <file>` (both present with Docker 29.7.1 and Compose v5.3.1; `docker stack config --help` checked 2026-11-17) | interpolation, schema | none needed where Docker is installed |
| Live rollout settings | `docker service inspect --format '{{json .Spec.UpdateConfig}}' <svc>` through the runner | what is really configured | report "Cannot Determine" |

## Live sources

- https://docs.docker.com/reference/compose-file/deploy/ (update and rollback defaults, checked 2026-11-17)
- https://docs.docker.com/build/concepts/context/ (`.dockerignore` excludes files from the build context, checked 2026-11-25)
- https://docs.docker.com/engine/logging/configure/ (no log rotation by default for `json-file`, checked 2026-11-25)
- https://docs.docker.com/engine/swarm/secrets/
- https://docs.docker.com/engine/swarm/admin_guide/
- https://doc.traefik.io/traefik/reference/install-configuration/providers/swarm/ (`exposedByDefault` default `true`, checked 2026-11-17)

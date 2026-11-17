# Vercel front-end deploys, promote and rollback

For operate and review on a front end hosted on Vercel: what a promote really ships, how to stage a production build, and how a rollback changes later deploys. A project's own branches and approvers are in its `devops-standards.md`.

Derived from: `approve-the-exact-artifact-not-the-intent`; Vercel's promote, instant rollback and CLI deploy docs (checked 2026-11-17).

## Decision table

| Situation | Do | Why |
|---|---|---|
| Asked to promote a preview to production | Say that promoting a preview is a complete rebuild with the Production environment variables, so the build QA tested is not the build that ships; `NEXT_PUBLIC_*` and other build-time values are inlined at build | The approved artifact and the shipped artifact differ |
| The user wants the tested artifact live | Stage it: build the approved commit for production without assigning domains (`vercel deploy --prod --skip-domain`, from the merged production branch), smoke-test that deployment's own URL, then `vercel promote <that-url>`, which assigns the domains with no rebuild | Promote a staged production build ships exactly what was checked |
| Before any production change | Record the current production deployment (`vercel ls`, the one marked current) as the rollback target, and quote every command for the user's approval | Rollback needs a named target |
| Rolling back | `vercel rollback <recorded-url>` reassigns the domains to that deployment. After a rollback Vercel turns off auto-assignment of production domains: pushes to the production branch no longer go live until a deployment is promoted (`vercel promote`) | A fix merged after a rollback otherwise sits unserved |

## Checklist

1. The answer says whether the promote rebuilds, and with which environment's variables.
2. A staged production build (`--prod --skip-domain`, then `promote`) is offered when the tested artifact must ship.
3. The rollback target is recorded and the rollback command quoted, with the auto-assignment note.
4. Every command is quoted for approval, with a smoke check on the production domain after it.

## Model mistakes

- Saying a promoted preview ships the build QA tested.
- Hedging on promote semantics ("I would check the docs") instead of reading this file.
- A rollback with no word on auto-assignment staying off.

## Validators

| Artifact | Command | Proves | Fallback |
|---|---|---|---|
| Which deployment serves production | `vercel ls <project> --scope <team>`; `vercel inspect <url>` | the rollback target and the build's commit | the dashboard read by the user |
| Variables per environment | `vercel env ls` (names and environments only, never values) | a Production build has what it needs | ask the owner |
| The served build | an HTTP check of the production domain for the changed route, and the API base URL in the shipped bundle | users get the new build against the right API | the user's own check |

## Live sources

- https://vercel.com/docs/deployments/promoting-a-deployment (preview promote is a complete rebuild; a staged production build is promoted without one; checked 2026-11-17)
- https://vercel.com/docs/instant-rollback (auto-assignment off after a rollback until a promote; checked 2026-11-17)
- https://vercel.com/docs/cli/deploy (`--skip-domain` with `--prod`; checked 2026-11-17)
- https://vercel.com/docs/cli/rollback and https://vercel.com/docs/cli/inspect (`vercel rollback [deployment-id or url]`, `vercel inspect [deployment-id or url]`; on the Hobby plan a rollback can target only the previous production deployment; checked 2026-11-17)

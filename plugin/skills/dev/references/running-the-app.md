# Running the app

How dev step 6 drives the flow the change affects in the running app, after the scripted checks pass; review-pr, reconcile and devops use the same recipe (Other roles, below). Tests that pass say little about a screen nobody opened or an endpoint nobody called.

## Find the recipe

The recipe belongs to the repository being changed, not the folder the session started in: a session often starts in a project folder that holds several client repositories, and dev works in a worktree. Resolve the main checkout from the worktree:

```bash
git -C <worktree> rev-parse --path-format=absolute --git-common-dir
```

The main checkout is the parent of the printed `.git` folder. The recipe is `<main checkout>/.claude/skills/verify/SKILL.md`, the same file Claude Code's own `verify` skill records.

## With a recipe

Skip this section when the change has no runtime surface (docs, types only, configuration nothing reads at run time) and say so in the report.

1. Read the recipe and follow it to start what it starts (dev server, local service, simulator, browser driver), on the worktree's commit, never on the main checkout's branch. Use the ports and commands the recipe names; stop a process the recipe left running before starting another, and stop what you started when the run ends.
2. Drive the flow the change affects, and the state it adds or fixes, the way a user or caller would. A backend change calls the changed route; a frontend change opens the changed screen.
3. Record the evidence: what ran (the commands), what was seen (the response, the rendered state, the console or log lines that matter) and a screenshot path when there is one, which you open and look at before citing it. It goes into the dev report, and a flow not run goes into the PR body's notes (`opening-the-pr.md`).
4. A run that cannot reach the flow (missing env, a service that will not start, a login the recipe cannot do) is not a pass. Record what stopped it, as `none: <reason>`, and tell the user in the reply.

These are not evidence of the flow: a render in isolation, a mocked API, or a run against a shared environment that does not hold the branch's code.

## Without a recipe

Ask once with `AskUserQuestion`: write a recipe now (recommended when the repository has a runtime surface), or go on without one. On a yes:

- Write it in the main checkout, never in a worktree, since the worktree is removed with its files once the PR is open.
- Keep it untracked: add `.claude/skills/verify/` to `<main checkout>/.git/info/exclude`, so step 5's `git status --porcelain` stays clean and nothing reaches the team's repository. Committing it is the team's decision, not dev's.
- Write how to install, start, reach and stop the app, and how to sign in when the flows need it. Read secrets from the environment by name; never put a token, password or signing secret in the recipe.
- Then run it as above.

On a no, record `none: <reason>` in the dev report.

## Other roles

The same recipe serves every role; only the commit and the trigger differ. Without a recipe, these roles record `none: no verify recipe` and never write one: writing it is dev's step.

- **review-pr**: only under the run question's `run.app` answer for that head (`<plugin>/skills/review-pr/references/checkout.md`), on the review worktree's head. Recommend it when a finding or an edge case needs the running app to settle; the findings cite what was seen. The recipe's install step is part of running PR code, so it runs only under that answer.
- **reconcile**: on `origin/<integration branch>`, when code reading cannot settle an item (`<plugin>/shared/reconcile-flow.md` step 3).
- **devops**: after the smoke check of a promote, when the recipe names how to reach that environment's URL; it drives the same flow against the environment instead of a local server. A recipe that covers local runs only is recorded as `none: recipe covers local runs only`.

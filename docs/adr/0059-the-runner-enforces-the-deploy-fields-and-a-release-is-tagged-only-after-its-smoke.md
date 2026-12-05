# 0059: The runner enforces the deploy fields, and a release is tagged only after its smoke

Status: accepted 2026-12-01 (user decisions: the infra batch of the plan for the remaining audit batches, approved at the prompt with the other four, one release after all five; "Runner thi hành cả bốn" for the deploy fields nothing enforced). Reverses no earlier decision; amends the release tagging order of [ADR 0038](0038-release-script-bumps-writes-notes-into-the-tag-and-rolls-back-with-ci-running-the-tests.md).

## Context

An audit of the kit on 2026-12-01, re-checked on v0.36.2, found that four deploy fields of the project map were in the schema and the docs but in no code. `approval: user` was read only by the schema, `allowed_hours` and `freeze` by the schema and the devops go/no-go text, and `confirm_param` only by the deployer meta. An environment marked "only the user runs it" ran through `infra-run.mjs` like any other.

The same audit found three more faults on that path:

- A Jenkins job was matched to a deploy target by exact text, while the client drops empty path parts. `Shop/api-promote/` reached the promote job and was not seen as a deploy, so the `--sha` rule and the preview's SHA pin did not apply.
- Two project maps with one `name` both loaded. `<map>/<env>` and the tier lookup took whichever file the directory listing gave first.
- `release.mjs` tagged before its smoke run, so a failed smoke left a local tag to delete by hand. `--check` did not fetch, did not check that `main` fast-forwards origin, and did not check that the release worktree is clean. A dirty release worktree meant `main` and the tag were public while the plugin ran the old code. `release()` had no test.

## Decision

1. **The runner enforces the four fields on every write.** For `preview`, `run` and `input` of a class other than R0 and R1:
   - `approval: user` refuses and prints the command for the user to run in their own terminal. A process cannot tell who started it, so the runner does not try to.
   - `freeze` refuses from the first to the last day of a range, read in `deploy.timezone`, and names the range and its reason.
   - `allowed_hours` refuses outside every window, such as `Mon-Thu 09:00-16:00`. A day range may wrap over the weekend.
   - Either field without `deploy.timezone`, or with a zone that does not exist, refuses.
   - A prod deploy whose target has `confirm_param` refuses when the command does not set that parameter.
   - Reads run as before.
2. **One job name for both sides.** The deploy match and the Jenkins client normalise a job path the same way: empty parts are dropped.
3. **A map name is unique.** When two maps share a name, the infra inventory is not read, so every `<map>/<env>` refuses and names both files. Map doctor fails with the same names.
4. **A release is tagged only after its smoke.**
   - The smoke worktree is `HEAD`. The tag is made after the smoke passes.
   - The tag is written to `<state>/release-tag` last, after the live root moved.
   - `--check` and the release fetch `origin main`, refuse a `main` that does not fast-forward it, and refuse a release worktree with local changes.
   - `release()` takes the smoke step as an argument, and tests run it on temporary repositories with a bare origin.

## Consequences

- A map that already lists these fields now blocks writes at the times and on the environments it names. A map without them changes nothing.
- The `confirm_param` check reads `<param>=` anywhere in the command words, so a value that merely contains that text counts as set.
- A Jenkins job reached with a stray slash now meets the deploy rules that the clean name meets.
- A machine with two maps of one name cannot run infra commands until one is renamed.
- A failed smoke still leaves the version bump commit on local `main`, and the next run reuses it.
- `--check` now needs the network to fetch.

## Prior art

- GitLab Docs, Releases (public docs, studied 2026-12-01, via web)
  - https://docs.gitlab.com/user/project/releases/ "Deploy freezes help reduce uncertainty and risk when automating deployments."
  - https://docs.gitlab.com/user/project/releases/ "creates an environment variable named"
  - https://docs.gitlab.com/user/project/releases/ "The release is created only if the job processes without error."
  - Lesson: GitLab states a freeze as data and leaves each job to read the variable it sets; the release itself comes only after the job passed.
  - Taken: a freeze and a window that the one program that starts writes reads, and a tag made after the checks passed. Not taken: a variable each command must remember to read, which is the state the map fields were in.

- tedy-kit infra runner (MIT, studied 2026-12-01, via local)
  - plugin/lib/deploy-schema.mjs:21 "user: only the user runs it"
  - Lesson: the schema promised what no code did, and the devops pages repeated the promise.
  - Taken: the runner refuses where the schema said the agent may not run. Not taken: deleting the fields and calling them notes.

no social prior art: 2026-12-01 reddit: "deploy freeze window enforced by deploy script not just documented"; x: "release script tag before tests pushed broken tag"

position: enforcement-gates conforms

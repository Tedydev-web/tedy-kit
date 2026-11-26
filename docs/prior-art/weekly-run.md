# Weekly agenda run

A schedule starts this run once a week, and nobody is watching it (ADR 0049). One run works one agenda row. `<kit>` is the main checkout of this repository.

## Rules for the whole run

- Never ask a question and never wait for an approval. When something needs the maintainer (a decision, a login, a rate limit, a command a gate would ask about), write it under "Needs you" in the summary and go on with what does not depend on it, or end.
- Write only these: notes in `<kit>/docs/prior-art/private/notes/`, the one agenda row, the private index, files under `<kit>/plans/` and scratch files under `/tmp`.
- Never edit a tracked file, commit, push, release, open a pull request, post anywhere, install anything or change the profile.
- Stop after about 90 minutes, or earlier when the stop rule of procedure step 7 is met.

## Steps

1. **Check the pile.** Count the files in `<kit>/plans/drafts/` whose text starts with `weekly-run:`. With three or more, do no research: write one stub `weekly-run kill: three summaries wait unread, pause the schedule or archive them` unless one exists, and end.
2. **Record the state.** Save the output of `git -C <kit> rev-parse HEAD origin/main`, `git -C <kit> worktree list` and `git -C <kit> status --short`.
3. **Pick one row** from `<kit>/docs/prior-art/private/agenda.md`:
   - among rows that are not `answered` or `rejected`, the one whose `next` date passed longest ago, lowest id on a tie;
   - when none is due, the open row with the nearest `next` date, lowest id on a tie;
   - rows whose `next` is `release`, `model` or `failure` wait for their own trigger.
4. **Research that row** by steps 2 to 8 of `docs/prior-art/procedure.md`. Start with one canary query per lane and name any dead lane. Read sources in full where the row depends on them, and keep a list of what was found and not read.
5. **Write the results.**
   - Each finding becomes a note with its `tier`. A card is a tracked file, so during a run a GitHub source also becomes a note, with its pinned commit, and the summary lists it as a card to write.
   - Read the agenda again, then change only the picked row, by exact replacement of that one line: its status, tier, answer and `next`. If the line changed since step 3, read it again first.
   - Run `node plugin/scripts/prior-art-index.mjs write` and `check` from `<kit>`.
   - Write `<kit>/plans/reports/weekly-run-<yymmdd>.md`, one page: the row and why it was picked; what was read, in counts; the findings with their tiers; at most two trial-lane candidates, each with the kit file it would touch and a removal criterion; "Needs you"; what was not read.
   - From `<kit>`, run `node plugin/scripts/pending.mjs stub "weekly-run: plans/reports/weekly-run-<yymmdd>.md"`.
6. **Prove nothing else moved.** Run the commands of step 2 again and put both outputs at the end of the summary. If they differ, say so in the summary's first line.

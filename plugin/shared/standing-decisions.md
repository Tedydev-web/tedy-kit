# Standing decisions

What the user settled once is not asked again in any role while its source still reads the same. The ledger is the project's `review-calibration.md`, next to its map; the item format is the Calibration section of `<plugin>/skills/review-pr/references/stack-checks.md`. A `decision` is the user's answer to a source conflict; a `dismissal` is a point the user said is not to be raised; a `lesson` is how the stack really works.

## Before raising a point or asking the user

- For a point that rests on the PRD or Figma, run `node <plugin>/scripts/review-calibration.mjs match --source "<term>[; <term>]"` in the repository first, one term per source the point rests on: `prd:<use case id> [locator]` as `prd-section.mjs find` takes it, and `figma:<node id>`. A point that rests on code reads the diff match the review already runs (`match --base <base> --head <head>`); whenever that diff match emits `Prior ruling applied: <title> (<date>)` for a non-pinned `decision` or `dismissal`, surface that line and its quoted decision in the chat/report rather than applying it silently.
- `live:` the item still holds. Apply it and surface the BE's `Prior ruling applied: <title> (<date>)` line plus its quoted decision in the chat language (in Vietnamese: `đã chốt <date>: …`) so the user sees which prior ruling fired rather than applying it silently; do not ask it again unless a later run reopens it. A live dismissal is not raised; the report lists it as cited.
- `reopen:` the source changed since the decision. Show the old decision beside the new source text, both quoted, and let the user choose (`decision-points.md`); never apply it silently.
- `unverified:` the source could not be read. Ask as for a reopen, and name the read error.
- `unsettled:` the ruling carries trust or `Depends-on` metadata that is not settled (`agent-reviewed`, `unreviewed`, `unknown`, demoted `reviewed`, or transitively depending on an unsettled/cyclic/missing/duplicate premise). Never apply it silently; ask the user or record valid human review proof first.
- `pinned:` on the diff path: a fired item carries a PRD or Figma pin. Run the `match --source` it names before applying that item.
- Keep the `pin:` lines the run printed; recording the user's answer needs them.

## After the user settles it

- Record the answer right after the user gives it: a source conflict resolved is a `decision`; a review comment the user cut, a rebut claim the user declined and a reconcile or pm gap the user dismissed are `dismissal`s. One answer is enough, because it is the user's own.
- Run it in the repository:

  ```bash
  node <plugin>/scripts/review-calibration.mjs record --kind decision --title '<the point, in a few words>' --trigger 'prd:<use case id> <locator>; figma:<node id>' --decision '<the user's answer>' --source '<where it was settled>, <YYYY-MM-DD>' --pin 'prd:<use case id> <locator> <pin>; figma:<node id> <pin>' --trust reviewed --reviewed-by '<human reviewer>' --reviewed-on <YYYY-MM-DD> --review-evidence '<quote or ref>' --reviewed-diff-hash <hex> [--revisit <YYYY-MM-DD>]
  ```

- Put every value in single quotes, so a `$` or a backtick in the user's answer or a pasted claim stays text instead of running in the shell; write a single quote inside a value as `'\''`.
- `--trigger` takes bare terms separated by `; `: `prd:…`, `figma:…`, a path glob, or an added-line pattern between slashes; the record adds the backticks. A point about code takes the path glob of the file the finding sat on.
- `--pin` takes the `pin:` lines of the `match --source` run made before asking, one per `prd:` or `figma:` term, without the backticks. A term whose pin was `gone` or `unreadable` cannot be recorded: re-read the source first.
- `--revisit` is the date the user names for checking the decision again, when they name one.
- The reply names the item from the `recorded:` line, so the user can undo it.
- Never for a lesson: a lesson needs two real occurrences, a trigger and the user's yes, and is then written into the file by hand.
- A refusal because an item already has the trigger: show that item and ask whether to change it. Changing or deleting an item needs the user's yes.

## Global 6-state trust & anti-laundering (all projects, including `web2`)

Every calibration ruling and evidence manifest uses the closed 6-state trust model (`unreviewed`, `agent-reviewed`, `reviewed`, `enforced`, `proved`, `unknown`) enforced globally across every project:

- Free-form values outside those 6 states normalize to `unknown` (never settled).
- `agent-reviewed` is never settled and never emits `Prior ruling applied:` or `live:`.
- `reviewed` requires all 4 human-verification fields (`--reviewed-by`, `--reviewed-on YYYY-MM-DD`, `--review-evidence`, `--reviewed-diff-hash <hex>`) from a non-agent reviewer; missing/invalid fields auto-demote `reviewed` to `unreviewed`, and agent self-certification auto-demotes to `agent-reviewed`.
- Audit the ledger at any time with `node <plugin>/scripts/review-calibration.mjs trust [--strict]` to distinguish `clean` from `trusting (N unsettled)` including transitive `--depends-on` chains (legacy unannotated items without trust fields remain `unreviewed` in `trust --strict` until upgraded with explicit proof fields).

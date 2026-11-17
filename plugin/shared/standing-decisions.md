# Standing decisions

What the user settled once is not asked again in any role while its source still reads the same. The ledger is the project's `review-calibration.md`, next to its map; the item format is the Calibration section of `<plugin>/skills/review-pr/references/stack-checks.md`. A `decision` is the user's answer to a source conflict; a `dismissal` is a point the user said is not to be raised; a `lesson` is how the stack really works.

## Before raising a point or asking the user

- For a point that rests on the PRD or Figma, run `node <plugin>/scripts/review-calibration.mjs match --source "<term>[; <term>]"` in the repository first, one term per source the point rests on: `prd:<use case id> [locator]` as `prd-section.mjs find` takes it, and `figma:<node id>`. A point that rests on code reads the diff match the review already runs (`match --base <base> --head <head>`).
- `live:` the item still holds. Apply it and cite it with its date and the quoted decision in the chat language (in Vietnamese: `đã chốt <date>: …`); do not ask it again unless a later run reopens it. A live dismissal is not raised; the report lists it as cited.
- `reopen:` the source changed since the decision. Show the old decision beside the new source text, both quoted, and let the user choose (`decision-points.md`); never apply it silently.
- `unverified:` the source could not be read. Ask as for a reopen, and name the read error.
- `pinned:` on the diff path: a fired item carries a PRD or Figma pin. Run the `match --source` it names before applying that item.
- Keep the `pin:` lines the run printed; recording the user's answer needs them.

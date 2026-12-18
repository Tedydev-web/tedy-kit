# Review-PR Anti-Rationalization Cases

| Thought | What happened |
|---|---|
| The findings are solid; posting now saves a round trip | The user reads the draft first; value comes from reading closely, not posting fast |
| Showing the fix helps the author | Teammates debug the problem themselves; spelling out the fix removes that |
| More detail makes the comment clearer | The user wants shorter comments |
| It matches the PRD; saying so is enough | Anything touching the PRD quotes it |
| The draft I wrote is the draft to post | The user edits the file; re-read it before posting |
| The author says it is resolved | A teammate said a thread was resolved while the code still showed the problem; check the code |
| Every finding deserves a comment | The user drops findings that are not worth a comment |
| The backend does X, so the frontend must do X | FE follows BE + contract in form, and BE + contract must match PRD + Figma; raise the mismatch instead of picking a side |
| Adding a stricter caller precondition makes the bug unreachable | Narrowing an unguaranteed precondition launders a reachable defect instead of fixing it; triage 5-way (`real-bug / spec-gap / caller-bug / unreachable / inconclusive`) first |
| The new unit test is green, so the invariant is covered | Ask what trivial or broken implementation still passes the test (dual non-vacuity) and confirm the guard/premise is actually reachable |
| The happy-path single-threaded test passed and an agent reviewed it | `agent-reviewed` is never settled; shared async state (`await` interleaving), 5-mode dependency faults, and kill-switch combinations still fail silently unless explicitly exercised |

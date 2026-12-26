# 0130: The tester acts as a user does, at the height a page gets

Status: accepted 2026-12-26 (the maintainer chose on a card: click for real instead of by script, measure at the height of a real screen, and about 15 small corrections, knowing that the benefit could not be measured beforehand). Extends [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) (how the tester acts and what a check says) and [ADR 0126](0126-the-tester-measures-the-screen-it-has-open-and-a-result-no-picture-can-show-is-cited-as-text.md) (the size of a phone). Amends [ADR 0042](0042-a-release-stops-on-a-public-scan-hit-that-is-not-on-the-known-list.md) (the scan before a release reads the commit messages too) and [ADR 0055](0055-dev-settles-a-plausible-reviewer-finding-by-one-check-and-shows-an-open-finding-by-its-consequence.md) (one more reader for a repair of the kit's own gates, masks and checkers).

## Context

Counted on the maintainer's machine, in the tester runs that were still stored on 2026-12-26:

- **A click by script reaches what no user can.** In `33` of `194` runs with a browser the tester clicked at least once through `eval` and `.click()`. `18` of these reports were read, and none says so. No false `pass` was proven.
- **A phone was measured at a height no page gets.** `186` runs set the width of a phone, `184` of them with a height of 812 px or more, which is the whole display. The bars of Safari take 180 to 193 px of it. One report says a page fits one screen because it is exactly 844 px tall.
- **A check named a place and not a state.** `161` of `209` check lists name a neighbouring state. In a sample of `22` about half say only that it "looks unchanged". `39` of `146` waits waited for words that already stood on the screen.
- **Rules for every run stood under the heading of another subject.** What is no evidence of a flow stood under "Local environment files", and how to wait stood at the end of "What proves a check". `148` of `162` runs waited by time.
- **The repair of a gate was read by nobody.** On the two pull requests of v0.91.0 the repair after the first reading brought `4` new faults, and the repair of these `15`. The rule until now was one round of readers.

## Decision

1. **The tester acts with `click`, `fill` and `press` (`plugin/shared/browser-driver.md`, "Driving the page").** The tool refuses a control that is covered, hidden or outside the page, and the tester looks at it, because that may be the defect. `Done` says only that the click was sent. `eval` with `.click()` is left for reaching a starting state, and the item names it.
2. **A phone screen is 390x664 (`plugin/agents/test-runner.md`, `plugin/shared/ui-craft.md`, and the default of `--tma` in `plugin/lib/ui-layout-check.mjs`).** The whole display or a design frame (`390x844`, `402x874`) is left for a picture that is compared with the design and for a window the task names; a recipe that names one changes nothing. The height inside Telegram is not known: the tester looks again at 844 at what is cut at 664, and what is whole there is a remark with both heights. A height that was read on a phone and stands in the recipe settles it.
3. **A check says the state it starts from, the action and what must be seen,** a neighbouring state too. For a check of an action the tester cites what stood there before it, and waits for what the action brings.
4. **A replaced API answer, the app's demo data or a part rendered alone proves the screen for that data and is no `pass` for the flow** (`plugin/shared/app-run.md`). The item says what was replaced.
5. **Rules for every run stand where every run reads them:** how to act and how to wait under a heading of its own, and what proves a flow where the evidence is recorded.
6. **A repair that changes what a gate, a mask or a checker lets through, refuses or calls clean gets one more reader (`plugin/skills/advisor/SKILL.md`, step 4).** That is the kit's reviewer with the lens for bugs. The reader gets the repair and the commit before it and says only what the repair made worse. That part is taken back or made smaller, no pattern is added, and there is no third reader. The pull requests of a client keep the one round of ADR 0055.
7. **The scan before a release reads the commit messages since the last tag (`plugin/lib/release.mjs`),** by the rules for files without the one for long hex, because a message names commits. A hit that shall stay is a line `commit:<12 hex> <rule> 1` in `docs/public-scan-known.txt`, and a line for a commit in any other form is an error. A pushed message cannot be taken back, so `AGENTS.md` asks for a scan by hand before the commit.
8. **Small corrections, each from one finding of the same research:**

   | Where | What is new | Why |
   |---|---|---|
   | `plugin/lib/secret-redact.mjs` | no regex modifier in the pattern for passwords | Node 22 cannot parse it, so no gate of v0.91.0 loads there. The kit asks for Node 24; nobody was hit |
   | `plugin/lib/kb-search.mjs` | says when its folder holds no private notes and another one does | in a worktree a search answered 0 matches for what the main checkout knows |
   | `plugin/lib/kit-checks.mjs` | a file whose deletion is only staged counts as retired; a renamed one still does not | the list came from the history, so the check turned red one commit too late |
   | `scripts/probe-box.sh`, `AGENTS.md` | a probe that deletes files or tries to get out runs without network and home folder | elsewhere a subagent ran such tests on the real machine |
   | the reviewer on Antigravity | takes line numbers from `rg -n` | `read_file` prints none since 1.6.1 |
   | `plugin/shared/visual-replies.md`, `docs/specs/cross-host.md` | the sentences about `<agent-embed>` are gone | wrong since Antigravity 1.6.2, used once |
   | `plugin/skills/dev/SKILL.md`, step 6 | break each condition the change adds, one by one, three at most | a test can stay green while one of them is wrong; `21` of `91` threads did it |
   | `plugin/skills/dev/references/opening-the-pr.md` | `gh` and the kit's scripts for pull requests, also where the host offers its own tools | the gate refuses the writes of those tools |
   | `plugin/skills/devops/references/validators.md` | what `ansible-playbook --check` leaves out | it skips tasks, and `check_mode: false` changes the host |
   | `plugin/skills/devops/references/operate.md` | `du`, `find` and a recursive `grep` on a server start with `timeout 60 nice -n 19` | the command on the server runs on when the local one stops |
   | `plugin/skills/advisor/references/kit-and-model-evolution.md` | a deleted name is searched in the user's rules and memory too; a rule nobody asked for goes on a list, and the user decides; a required action is a direct order | an old memory line kept a deleted page alive; a model obeys rules it wrote itself; a ban hides the action |

Rejected:

- **A gate that refuses `eval` with `.click()`.** It has a right use, and a gate cannot tell the two apart.
- **`--observe` of agent-browser, or a minimum version of it.** From 0.43.0 to 0.45.0 a click lands beside its target while a video is recorded at double pixel density, and still reports success. The update is the user's.
- **A height for Telegram.** Its header takes another part than Safari's bars, and nobody has read the number on a phone. A recipe may name it.
- **New kinds of fault in the page check,** such as a fixed bar over a button at the end of the scroll. The rules that were tried had been adjusted on the same pages.
- **A shorter window for the open keyboard, and long names put into the page.** Both need a replay on real screens first.
- **A second reader for every repair.** The counts are about code that recognises something. In a client's product code nothing shows the same.

## Trial

Ten buttons on one page at 390x664. A user can reach two of them, one after a scroll. The others lie under a sheet or under a fixed bar at the end of the page, are hidden in two ways, disabled, without a size or outside the page, or take no pointer.

| | The two a user can reach | The eight no user can |
|---|---|---|
| `agent-browser click` (0.41.2) | fired on both | refused `7` and said why; `Done` without any effect on `1` (`pointer-events: none`) |
| `eval` with `.click()` | fired on both | fired on `7`, on all but the disabled one |

- The new pattern for passwords and the one of v0.91.0 gave the same result on `3,000,000` made-up strings, `87,359` of them masked. A reader's own `3,000,000` differ only where a long s (`U+017F`) or a Kelvin sign (`U+212A`) stands: the old pattern took them for s and k, the new one does not. On Node 22 `105` of `184` modules of v0.91.0 do not load; now all do.
- A command stopped on the near side of an ssh connection ran on at the far side, and with `timeout` in front it did not (a private sshd).
- `18` new or changed tests are red on v0.91.0. Of `103` small faults put into the code one at a time, `102` turn a test red; the other one changes no outcome.
- **No model has been tried on the new sentences.** That they help is a guess from the counts above and from the studies below.

Two independent readers got the first version: one the code (Opus 5.6, `16` points), one the texts (Sonnet 5.6, `15`). The worst were a box that showed the home folder again when `node` lay in `~/bin`, and that no test held its two main promises. All are settled. Left as they are: the two rare signs above, a renamed file that does not count as retired, a pattern for passwords that is slow on a very long run of `pass=pass=…` as before, and what `AGENTS.md` says about hard links and socket files.

A third reader (Opus 5.6) got only the repair of the code, as decision 6 asks, and found `5` points. Three were made by the repair: a fake tool in front of the real one was passed over, a `node` behind a link to a file of another name was not found, and the tests of the box failed where `/var/tmp` cannot be written. They are taken back. The same reading of the repair in pull request 105 found `4`, two of them made by it. Nobody has read these last steps.

## Prior art

- Shopify, mobile end-to-end testing (engineering blog, studied 2026-12-26, via web)
  - https://shopify.engineering/mobile-e2e-testing "Our old API would have been able to click on this cell and incorrectly pass."
  - https://shopify.engineering/mobile-e2e-testing "an assertion must be false before the action, and true afterwards"
  - Lesson: a tap that skips the checks of a real one passes on a screen where a user is stuck, and a sign that was there before proves nothing.
  - Taken: both. Not taken: a runner that refuses such an assertion by itself.
- microsoft/playwright at `e37c0154` (Apache-2.0, studied 2026-12-27, via github)
  - card: microsoft-playwright
  - https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/docs/src/input.md#L358 "If you are not interested in testing your app under the real conditions and want to simulate the click by any means possible"
  - https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/packages/isomorphic/deviceDescriptorsSource.json#L1196 ""height": 664"
  - Lesson: the display of a phone and the space a page gets are two numbers.
  - Taken: the second one, for an iPhone 14. Not taken: the library.
- gbchill/layout-check at `0eb8a4e6` (MIT, studied 2026-12-27, via github)
  - card: gbchill-layout-check
  - https://github.com/gbchill/layout-check/blob/0eb8a4e66b0caef201f642ca3200fe1babdbca93/skills/layout-check/scripts/check.mjs#L34 "The space a page really gets: the screen without the browser's own bars."
  - Lesson: another check of layout chose the same height for the same reason.
  - Taken: the height. Not taken: its further rules, see Rejected.
- vercel-labs/agent-browser at `d52a5e90` (Apache-2.0, studied 2026-12-27, via github)
  - card: vercel-labs-agent-browser
  - https://github.com/vercel-labs/agent-browser/blob/d52a5e90c372ec4710c69adc3837ac14bbd852aa/skill-data/core/references/commands.md#L94 "Clicks fail before dispatch when another element covers the target's click point."
  - https://github.com/vercel-labs/agent-browser/issues/1971 "reports success but the trusted pointer/touch event lands"
  - Lesson: the tool the tester already has refuses what a user could not do, and its `Done` is no proof of an effect.
  - Taken: both.
- A study of coding agents that look for bugs in 110 desktop apps (arXiv preprint, studied 2026-12-26, via web)
  - https://arxiv.org/abs/2612.23840 "Revealing the functional area raises the discovery rate of the target bugs from nearly zero to 17%–25%; further providing the triggering scenario makes it jump to 71%–92%."
  - Lesson: a tester that knows only the place finds little; with the state and the action it finds most.
  - Taken: a check names both. Not taken: the numbers, because there the scenario came from people who knew the bug.
- suwa_nobu, where a rule stands in CLAUDE.md (blog post with 144 runs, studied 2026-12-26, via web)
  - https://qiita.com/suwa_nobu/items/75bc70f265d7096ae799 "ルールがどの見出しの下にあるか"
  - Lesson: a rule for everything that stands under the heading of one part is read as a rule of that part.
  - Taken: the lines on driving the browser stand under a heading of their own.
- crichter.io, a review loop with Claude Code (blog post, studied 2026-12-26, via web)
  - https://www.crichter.io/blog/claude-code-review-loop/ "Over all of !74, 23 of the 26 findings in rounds 2 to 5 point at lines the previous fix had changed"
  - Lesson: a repair is new code that nobody has read, and round after round reads the last repair.
  - Taken: one reader for the repair, who may only take back. Not taken: a loop until nothing is found.
- anthropics/claude-code issues 119923 and 104388 (GitHub issues, studied 2026-12-27, via github)
  - card: claude-dev-rethinking-best-practices
  - https://github.com/anthropics/claude-code/issues/119923 "The subagent ran them on my real Mac"
  - https://github.com/anthropics/claude-code/issues/104388 "It stopped the bash shell only."
  - Lesson: tests that delete need a box, and a stopped command may leave its child running.
  - Taken: both, as one script and one line of text.
- A study of four wordings of one rule in instruction files (arXiv preprint, studied 2026-12-26, via web)
  - https://arxiv.org/abs/2611.04367 "Writing style affected compliance, and Conditional was followed less often than Prescriptive and Explanatory in every combination where styles differed."
  - Lesson: Sonnet 5 followed a direct order in 71.6% of the cases and the same rule as a ban in 17.3%, Opus 5 in 78.0% and 70.7%.
  - Taken: the advice for new rules. Not taken: rewriting the old ones.
- drsprime, a test that stays green (blog post, studied 2026-12-26, via web)
  - https://zenn.dev/drsprime/articles/421df419099996 "完了の判定が壊れてもテストは通ってしまいます"
  - Lesson: taking the whole change back turns some test red and hides that one condition has no test.
  - Taken: each added condition is broken by itself, three at most.
- Ansible, check mode (docs, studied 2026-12-26, via web)
  - https://docs.ansible.com/ansible/latest/playbook_guide/playbooks_checkmode.html "set check_mode: false"
  - Lesson: a check run is no full picture and not always a read.
  - Taken: one cell of the table of validators.
- Anthropic, system card of Claude Opus 5.6 and Sonnet 5.6 (docs, studied 2026-12-26, via web)
  - https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card "to remove the rules that it has created for itself in its memory, codebase, skill files, or similar systems"
  - Lesson: a rule the model wrote comes back into every session as if the user had asked for it.
  - Taken: such rules go on a list. Not taken: deleting them without the user.

no social prior art: 2026-12-27 x: "browser testing agent real click instead of element.click in page script, phone viewport height without browser bars"; reddit: "browser testing agent real click instead of element.click in page script, phone viewport height without browser bars"
sweep-receipt: sha256:fb330392c380ea490cf868fa2d508602966c32bc2240e545752b271117744c98 (github, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 43 hits)

position: test-proof conforms

## Consequences and kill criterion

- Pictures of a phone are shorter than before and no longer match the frame of a design. A picture that is compared with the design is taken once more at the size of the frame.
- A control that `agent-browser` refuses wrongly costs the tester a few turns.
- Text a tester reads at the start: `+604` characters in `test-runner.md`, `+574` in `browser-driver.md`, `+117` in `app-run.md`.
- Every release needs a clean scan of its commit messages. A clean fork without a denylist runs the built-in rules only.
- Not covered: the height inside Telegram, the open keyboard, a tag's own text and the body of a pull request, which `AGENTS.md` leaves to the scan by hand.

**Kill criterion.** Count after the next 20 tester runs, on 2027-03-31 at the latest. Decision 1 is written again when more than two of the 20 click by script during a check without a word about it. Decision 2 goes back when a defect was missed because the window was shorter. Decision 5 is settled as no cause when still nine in ten runs wait by time. Decision 6 goes when fewer than two of the next five repairs of a gate, a mask or a checker show the reader a fault.

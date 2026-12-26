# 0126: The tester measures the screen it has open, and a result no picture can show is cited as text

Status: accepted 2026-12-26 (the maintainer approved it after the counts below). Amends [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md) (the page check), [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md) (when the tester runs it and what counts as a `fail`) and [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) (what evidence may be); for the tester agent only, the order of the browsers in [ADR 0091](0091-t3-native-ux-static-engine-closure-and-tier0-evals.md). Extended by [ADR 0130](0130-the-tester-acts-as-a-user-does-at-the-height-a-page-gets.md) (a phone screen is 390x664, and the tester clicks for real).

## Context

The tester is the part of the kit that finds most of what the maintainer acts on. Two of its tools did not do their work. Counted on the maintainer's machine:

- **The page check was never used.** In `145` tester runs between 2026-12-06 and 2026-12-26 it ran in `0`; `60` wrote that it was skipped because the screen lies behind a sign-in. `117` of them had that screen open in a signed-in browser at the same moment. The check starts a Chrome of its own with an empty profile and cannot use that one.
- **Used on a page without a sign-in, it was wrong in both directions.** Proven on v0.90.0: every page between 395 and 1,500 px wide was called clean at 390 px, because Chrome widens `innerWidth` with the page; a page that was late, empty or made the check crash counted as clean; text for screen readers was reported as cut; 40 lines about small tap targets hid every other kind. The kit's own map page was 795 px wide on a phone, and its test said clean. Of 17 sample defects that another tool declares for its own rules it found `0`.
- **Layout faults are real work here.** Of `570` fixes in the client's front end in about two months, `54` were about layout; read one by one, `11` of these were a cut, spilled or hidden text that a measurement can see.
- **A quarter of the results is nothing a picture can show.** `87` of `336` results (26%) of `80` evidence files rest on a request, a console line or an exit code. The report took only pictures and videos, so they were cited with a picture that does not show them, or with none.

## Decision

1. **`ui-layout-check.mjs --session <name>` measures the screen that is open in the tester's own browser (`plugin/lib/ui-layout-check.mjs`).** It reads the page through `agent-browser`, changes nothing in it and needs no address. `--within '<css>'` limits it to the parts the change touched. A window wider than 600 px with `--tma`, a page without a viewport meta tag or with one that asks for more than 600 px (a phone draws it small; in a session the tag itself is read, because that window never shows it, and one whose width is no number counts as the width of the phone), a page that did not load, answered with an error or moved on twice, a selector that matches nothing and a session that is not open are errors with exit code 2 that say what is wrong. When an address leads to another one, a clean answer and `--json` name the page that was measured. A page that loaded and shows nothing is the finding `nothing-rendered`; an icon sprite, a tracking pixel, an empty frame, text for readers only and a closed sheet or drawer count as nothing. "Not measured" is never "clean": a frame and a web component are not measured, and `notRead` names them.
2. **Four kinds are a `fail` when the design does not want them:** `horizontal-overflow`, `clipped-text`, `outside-box` and `nothing-rendered`. The width of the phone is the width of the screen, not of the page. What is meant to be cut stays silent or is only listed: an ellipsis, `line-clamp`, text for screen readers, a part moved out on purpose, and slides or columns in a frame that scrolls or moves them. A slide row that is only cut off, a wheel picker and a fade with a `more` button are still named, and the tester decides (`test-runner.md`, step 3). Small targets, low contrast and shortened text are counted under `Noticed:`. The command itself prints `[FAIL]` and ends with 1 for small targets and low contrast too, as on v0.90.0; text that is only shortened prints `[NOTICED]` and ends with 0. A menu cut down to its icons is silent, whether an icon is a picture, a font, a background or a web component; a button of which neither a word nor a drawn part is left is cut. A layout `fail` that the base commit shows too is `pre-existing`, and the user decides about it (`app-run.md`).
3. **An item in `evidence.json` may cite a text file (`plugin/lib/evidence.mjs`):** up to 20 KB, plain UTF-8, with a caption that says what to read in it. The report shows it as text and masks what it recognises: the shared shapes, and in this report only also cookies of four or more characters, authorization headers of a common form, the password of `curl -u` and of an address without a user name, values named passphrase or secret, private or auth key, and entries of a network log or of a YAML list whose name ends in cookie, authorization, token, secret, password, passphrase, API key, session or init data. Behind `pass`, `passwd`, `pwd` and `mật khẩu` only a value with a letter and a digit is masked, and a time such as `120ms` is none. `PASS: login_v2`, in capitals and without a quote, is the line of a test and stays. `true` and `false`, a word such as `missing` or `expired` behind these names, and the short name of a coin behind `token` stay, because they are the result; in a YAML list a number stays too. A masked value of eight or more characters with a letter and a digit is masked everywhere in the file. Codes of 32 or more characters are shortened, base64, TON and other addresses without `0x` too; a `0x` address, a path and a file name made of words stay whole. The report says what it did, and the file on disk is not changed. A path must be inside the folder of the manifest, also after following links.
4. **The pages carry it.** `plugin/agents/test-runner.md` step 3 gives the exact command, the four kinds and what the measurement cannot see; the tester sets the size of the window and loads the page again, because an app may choose its layout once. `plugin/shared/app-run.md` says what may be cited, how a state that had to be prepared is named, and where `Noticed:` stands; for the command it points to section 4 of `ui-craft.md`, which every build has. A test holds every path that a page names against the build for Claude Code, Codex and Antigravity. `plugin/shared/browser-driver.md` lets the tester agent always drive `agent-browser`, because `--session` needs it, and names the measurement as a reason to switch for every other role; the browser tools of T3 Code left the tester's tool list. `plugin/skills/tester/SKILL.md` and `plugin/shared/ui-craft.md` follow.
5. **The Chrome of the check works in a temporary folder that the check removes, also when the check is stopped halfway** (`SIGINT`, `SIGTERM`, `SIGHUP`; not `SIGKILL`). A stop waits up to three seconds for the helpers of Chrome, because they write that folder again after Chrome is gone. Until now each check left an empty folder of Chrome behind, and `9,712` of them lay there; now `0` of `100` checks leave one. Where the path of the temporary folder is longer than 45 characters Chrome could not open its socket inside, so there, and on macOS, one empty folder stays. From about 70 characters Chrome does not start at all, as on v0.90.0, and the check ends with 2.

Rejected:

- **A port of a layout tool, or one as a dependency.** Five were read. The kit has no runtime dependency, and the ones that find most start a browser of their own, so they meet the sign-in page too.
- **A frame that scrolls both ways as a fault.** Tried, and wrong on `8` of `8` public pages.
- **Overlapping parts and a control under a fixed bar.** Not tried. Badges, sheets and bars overlap on purpose, so a rule for them needs a proof of its own.
- **Refusing a text file that looks like it holds a secret.** The first version did, and refused harmless files with a transaction hash.
- **Masking by the look of a string alone** (long, mixed letters and digits). It takes hashes and addresses out of texts that need them; they are shortened instead.

## Trial

The criteria were written before any run. Sonnet 5.5, the tester's own model, tests the same change of an invented wallet app: five lines of a written spec that say nothing about layout, one broken rule (the message shows, the transfer is sent all the same) and three faults of layout. Four correct parts look like faults. Two runs with v0.90.0 and two with this change; none knew that there were two versions.

| | v0.90.0 | v0.90.0 | this change | this change |
|---|---|---|---|---|
| layout faults given as a `fail`, of three | 0, one as a remark | 3, measured by hand | 3 | 3 |
| correct parts given as a `fail` | 0 | 0 | 0 | 0 |
| the broken rule found | yes | yes | yes | yes |
| a cited file shows that the refused transfer was sent | no | the history | the request | the request |
| a cited file shows the request of a valid transfer | no | no | yes | yes |
| turns | 35 | 36 | 48 | 39 |
| output tokens | 18,762 | 24,323 | 27,458 | 24,632 |
| minutes | 3.6 | 4.4 | 5.0 | 4.3 |

- Two readers on Opus 5.6 and Sonnet 5.6, who were not told that there were versions, gave every report the same grades as above.
- The rule fixed beforehand is met: more layout faults than v0.90.0 over two runs, and no wrong `fail`. **One run of v0.90.0 found all three as well,** by measuring the boxes itself. Two runs each show that it can work and prove no rate.
- The two runs with this change used the draft before its last repairs. On the pages of the trial the final check prints the same lines as that draft.
- Both versions left the same line of the spec open, a balance rounded to two decimals, and said why.

The check alone, on pages at 390 px:

| Pages | v0.90.0 | this change |
|---|---|---|
| `14` shapes rebuilt from the client's own fixes | 0 named as cut or spilled | `9` as a `fail`, `3` as a remark; none of the repaired pages flagged |
| `17` declared defects of another tool, of the kinds in scope | `0` | `9` |
| clean pages of three other tools, at two widths | `6` of `66` runs | `3` of `74` runs: a teaser that opens on a click, at both widths, which is wrong, and a page that really is 620 px wide |
| `91` pages that two attackers built to be broken | `2` flagged | `39` flagged |
| `128` pages that the same attackers built to be right and look wrong | `1` flagged | `15` flagged. Three do move sideways under a finger: two where only `body` hides the overflow, and a slider by 5 px. The others: four pages without any text, two carousels without a transform, two fades with "read more", a wheel picker, a label beside its bar, a watermark, an emoji in a small frame |
| `102` pages of a third reader, `40` of them broken; the last repairs were made on these | `63` answered rightly, `1` of the broken ones | `100` answered rightly, `39` of the broken ones |
| `174` pages of a fourth reader, who attacked the finished draft: `64` broken, `110` right | `8` of the broken, `7` of the right ones flagged | `52` of the broken, `11` of the right ones flagged (`43` and `12` before the repairs) |
| `188` pages of a fifth reader, who attacked the repairs: `86` broken, `102` right | `6` of the broken, `10` of the right ones flagged | `69` of the broken, `16` of the right ones flagged (`63` and `28` before the last repairs) |
| `20` public pages | not run | `17` without a `fail`; two are cut on purpose, one has tables that scroll sideways and one code word that does stick out |
| `58` more public pages | not run | `43` without a `fail`; `8` do cut or spill something, `7` are on purpose, unclear, or text for readers that is silent since the repairs |

A clean answer is no proof that a screen is right: more than half of the pages built to be broken pass. A page with `5,000` rows takes 3.5 seconds in a session; in a Chrome of its own 4.1 seconds, against 3.0 with v0.90.0.

Of `87` lines with a made-up secret, written by a reader who looked for gaps, the report masks `61` (`50` before the repairs). Of `99` harmless lines by the same reader it masks a word in `18` (`37` before). A second reader wrote `275` more: `92` stay readable (`160` in the first draft), and of `187` harmless ones `53` are changed (`59`). In `130` text files from real runs masking touches `8`. A random key of 32 bytes in base64 is taken for a path or for words about once in `2,000`.

**Four readers attacked the finished draft before the merge, and four more attacked the repairs.** What they found made worse or promised wrongly is repaired, each with a test that was red first. In the draft:

- A blank screen of a Next.js app or of an app with an icon sprite was called clean, and the wait for late content ended early on it.
- A page without a viewport meta tag was measured `980` px wide and called clean. A frame and a web component were left out without a word.
- An ellipsis alone printed `[FAIL]`.
- About half of the base64 keys and every password named `pass`, `pwd` or `mật khẩu` stayed readable, while `"token":"USDT"` and `token=missing` were masked.
- A check that was stopped halfway left 13 processes of Chrome running. The first repair still left one when the stop came while Chrome was starting; the suite itself showed it, twice in `80` runs under load. The clean-up is ready before Chrome starts now.
- `app-run.md` pointed to `agents/test-runner.md`, which the builds for Codex and Antigravity do not have.
- A closed bottom sheet counted as shown, a page that slides in for half a second was too wide, a page that moves on at load could not be measured, and the missing viewport tag was not seen in a session. An error page of the server was called clean, on v0.90.0 as well.

In the repairs:

- A button cut so far that its word was gone was called clean. The rule had been made for menus cut down to their icons.
- A part scrolled away inside a frame was called empty.
- `PASS: <name of a test>` lost the name, and the paths of an API were shortened as if they were keys.
- A stopped check left its folder again in `21` of `30` stops, because the first test used a script in place of Chrome. With a real Chrome it is `0` of `62` now.

In the last of these repairs, found by an eighth reader who read only that one:

- A page placed absolutely (`position:absolute;inset:0`) was called empty when `html` and `body` hide what is beside them, a common pair of rules in phone apps. A frame counts only when it scrolls now.
- A menu cut down to its icons was a `fail` again when the icons come from a font, a background or a web component.
- A message in a list that grows upwards was called empty with `--within`, also one that a scroll would show. The same held for a strip that runs to the left.
- `pass: <value>` was readable again, while `hasPassphrase: true` and the name of a coin in a YAML list were masked.
- In a session `HandheldFriendly` and a second viewport tag without content were read as "no viewport tag".

They are taken back or made smaller, each with a test that was red first. **No reader has read this last step.** On `533` stored pages and on the `188` of the fifth reader it answers as before. On `76` pages of the eighth reader `29` wrong answers are gone and none is new.

The sentences about loading the page again, about `notRead` and about a fault that was there before came after the trial. No model has been tried on them.

## Prior art

- ngocanhnckh/renderlint at `c7c560c9` (MIT, studied 2026-12-26, via github)
  - card: ngocanhnckh-renderlint
  - https://github.com/ngocanhnckh/renderlint/blob/c7c560c9b1aa2e72c4a1a57f0cea74471f1349cc/README.md#L389 "Things that are usually intentional are left alone: screen-reader-only text, `text-overflow: ellipsis`, `line-clamp`"
  - https://github.com/ngocanhnckh/renderlint/blob/c7c560c9b1aa2e72c4a1a57f0cea74471f1349cc/README.md#L89 "Text is cut off by an overflow:hidden container (12px past the right edge)."
  - Lesson: the value of such a check lies in what it leaves alone, and each rule is held against pages that must stay silent.
  - Taken: the list of things that are meant to be cut, its defect pages and its clean pages as a measure. Not taken: the tool, its 20 other rules, and a stop hook that keeps the agent at work.
- raymond-nassar/recap-page issue 840 (GitHub issue, studied 2026-12-26, via github)
  - card: ngocanhnckh-renderlint
  - https://github.com/raymond-nassar/recap-page/issues/840 "`innerWidth` equals the overflowing scroll width, while the root viewport stays 320."
  - Lesson: a phone emulation widens the window with the page, so a check against `innerWidth` can never fail.
  - Taken: the width of the root element is the measure.
- quangphung218/tawny issue 244 (GitHub issue, studied 2026-12-26, via github)
  - card: ngocanhnckh-renderlint
  - https://github.com/quangphung218/tawny/issues/244 "No test looks at every element on every screen, so the next redesign finds the next clipped label by hand."
  - Lesson: a test for one element does not find the next cut label.
  - Taken: every element of the open screen is measured, inside the part that was changed.
- Walsh, Kapfhammer and McMinn, automatic layout failure detection for responsive web pages (ISSTA 2017, studied 2026-12-26, via web)
  - https://dl.acm.org/doi/10.1145/3092703.3098221 "ReDeCheck: an automatic layout failure checking tool for responsively designed web pages"
  - Lesson: the failures of a page on another width fall into few kinds, and content that runs out of its container or of the window is among them.
  - Taken: these two kinds. Not taken: comparing many widths, because the app is used on a phone.
- H2 Check, truncated text (docs, studied 2026-12-26, via web)
  - https://h2check.org/check/check-truncated-text/ "overflow: hidden with no ellipsis renders a shorter string that looks intended."
  - Lesson: a cut without an ellipsis is the one a person overlooks.
  - Taken: a cut is a `fail` without an ellipsis and a remark with one.

no social prior art: 2026-12-26 x: "automated check for clipped text and layout overflow in a rendered web page at phone width"; reddit: "automated check for clipped text and layout overflow in a rendered web page at phone width"
sweep-receipt: sha256:3b87156adb19dd7b7d2b16caa9a5dcceae18f7bfe20b144dcf222a7ac206ac77 (github, x:need_login, x_fallback, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, 42 hits)

position: eval-gating conforms

## Consequences and kill criterion

- A tester run takes a few more calls: 39 and 48 turns against 35 and 36.
- The tester agent no longer tries the browser of the host first. In `145` runs it had used only that one in none.
- Not seen: overlapping parts and labels, a button whose word is cut away while an empty part of it still shows, a control under a fixed bar, content that no scrolling reaches, text inside fields, a caption that an outer box cuts, a frame (it is measured at its own address), a web component, a broken picture that keeps its size, a canvas that was never painted, and a cut of a pixel or two. `test-runner.md` tells the tester to look for them.
- Named although it is right: a menu cut down to its icons when each icon is written as a word (the ligatures of Material Symbols), an avatar pulled far over its card, a raised button moved by a margin, a map to pan, and a slide row or ticker without a transform.
- The table was measured on an emulated phone in Chrome. In a session it is a desktop window of phone width, so styles for touch screens (`pointer: coarse`) are not seen. Safari and the web view of Telegram draw some texts wider.
- A one-time code, a PIN, a seed phrase, a code in an address (`?code=`, `?key=`), a value that stands before its name, in a table or on the next line, a value of letters only behind `pwd` or `pass`, a password on the command line of `mysql`, `sshpass`, `docker login` or `redis-cli`, a phone number, an e-mail address and a card number stay readable in a cited text file, as they do in a picture. So do cookies that only a space separates, and about four in a thousand random codes of 32 characters, nearly all because they hold no digit.

**Kill criterion.** After 20 tester runs on a client's screen: when fewer than three findings of the check led to a change, or more than one run in four has a wrong `fail` from it, the command leaves `test-runner.md` and the rows in `kit-telemetry.mjs` of ADR 0073 and 0085 are settled with that count. Text evidence goes when fewer than one item in ten cites a text file over the same runs.

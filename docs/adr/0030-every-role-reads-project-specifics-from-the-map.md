# 0030: Every role reads project specifics from the map, and a PRD not split by epic gets its own header

Status: accepted 2026-11-17 (user decision, 13:50); amends decisions 1 and 2 of [ADR 0028](0028-lint-rules-read-the-map-and-install-state-leaves-the-profile.md) and extends the map-driven PRD format of [ADR 0024](0024-the-map-fits-projects-without-a-prd-figma-or-a-work-package-per-pr.md); amended 2026-11-17: a Google Doc PRD without tabs is served by every reader and writer, and the PRD header is refused in both directions (section "Amended 2026-11-17").

## Context

- The kit's roles (`/tedy:dev`, `/tedy:review-pr`, `/tedy:pm` and the coming `/tedy:devops`) are meant for any project. A test kept one project's process out of the shared markdown, but not out of the code, and its list of banned terms was narrow.
- draft-lint counted the PRD places a Doc or Figma comment cites with one fixed vocabulary: step n, BRn, AFn, EFn, `Description`, `Precondition`, `Postcondition`. A PRD that labels its places another way was never held to the at-most-three rule.
- task-lint took the task ceiling from the map (ADR 0028) but kept the 180-word user story and 300-word epic ceilings in code.
- The PR comment header was `PRD EPIC <nn> · <id> <locator>:` only. A PRD that is one document, or is not split by epic, had to invent an epic number. That morning the user had chosen to keep the epic form only; at 13:50 they reversed it.

## Decision

1. **No project in shared code.** `project-rules-stay-in-maps.test.mjs` also reads every file under `plugin/lib`, `plugin/scripts`, `plugin/gates`, `plugin/trackers`, `plugin/agents` and `plugin/hooks`. Its terms add client and person names and any IPv4 address outside loopback, `0.0.0.0` and the RFC 5737 documentation ranges. A tracker pack may name its own tracker product, never a client project. Project and team specifics live only in the profile: the map, and the files beside it.
2. **`prd.locators`**, a list of regex strings, one per kind of label the PRD uses. draft-lint and the Doc comment file count their matches for the at-most-three rule. Unset, the list is the old vocabulary as whole words, and it counts the same places. The regexes take no flags and are read in Unicode mode. A bad one fails naming its index. `[]` turns the count off. This amends ADR 0028 decision 1, "The locator vocabulary (step, BR, AF, EF and the field names) is unchanged".
3. **`tracker.story_word_ceiling` and `tracker.epic_word_ceiling`**, whole numbers from 1, default 180 and 300, checked like `task_word_ceiling`. This amends ADR 0028 decision 2, "The story and epic ceilings stay in code".
4. **`PRD · <id> <locator>:` cites a PRD that is not split by epic.**
   - The map's shape picks the form, so no key is added. With `prd.tabs`, the header is `PRD EPIC <nn> · …`, unchanged. Without tabs, it is `PRD · …`.
   - github-write checks the id with `prd.heading` against the whole Doc when `prd.doc` is set, else against the `prd.files` markdown, and checks the quote there too.
   - A `PRD ·` header on a map with tabs is refused, and the refusal names the epic form.
   - This amends ADR 0028 decision 1, "and so is the epic-tab layout".

Rejected:
- A `prd.epics: false` key. ADR 0028 rejected a second source for one fact, and `prd.tabs` already says whether the PRD is split.
- Wrapping user locators in a fixed `\b…\b`. It cannot match a label that starts with a non-ASCII letter, so each pattern carries its own boundary.
- A plain text search for the no-epic id. That is the loose check ADR 0028 left for `prd.files`, and the new form is held to `prd.heading`.

## Consequences

- The client project's map needs no change: it has `prd.tabs`, and the defaults equal the old values.
- A user profile that overrides `style/pr-comment.md` keeps the old one-form wording until `profile.mjs rebase` runs after the release.
- As first shipped, only one direction was refused, and a tab-less Doc was not served by the rest of the kit (`prd-section.mjs`, Doc comments, doctor). The amendment below closes both.
- Live, a Google Doc export without a `tab` parameter has not been checked on a Doc that has several tabs; the tests use a fake export. The export URL is undocumented: Google's Drive `files.export` has no per-tab export, and the `tab` parameter is described as undocumented by a Google Workspace developer post (Prior art). What the URL returns without `tab` for a Doc with several tabs is neither documented nor observed.

## Prior art

- Vale vocabularies documentation (public docs, studied 2026-11-17, via web)
  - https://vale.sh/docs/keys/vocab "Vocabularies allow you to maintain custom lists of terminology independent of your styles."
  - https://vale.sh/docs/keys/vocab "The entries are evaluated as case-sensitive (except for rules extending spelling, as mentioned above) regular expressions, with two allowances for how terms are written."
  - Lesson: a shared linter keeps its rules generic and reads each project's terms as a list of regular expressions from that project's config.
  - Taken: `prd.locators` as a list of regex strings in the map, with the shared rule (at most three places) unchanged in code.
- mattpocock/skills (MIT, studied 2026-11-13, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/4ae2317ddb22b046e26455e4f9c9b3aaaf62212d/.agents/adr/0001-explicit-setup-pointer-only-for-hard-dependencies.md#L8 "If the docs aren't there, the skill still works; output is just less sharp."
  - Lesson: a shared skill runs on any project and sharpens with that project's own docs and config.
  - Taken: defaults that keep today's behaviour, with the map refining them.
- Daniel San on X (public post, studied 2026-11-17, via x)
  - https://x.com/dani_avila7/status/1998600207487918380 "Drop your code style, testing conventions, and security requirements as .md files."
  - Lesson: practitioners put a project's conventions in that project's config, not in the shared tool.
  - Taken: project specifics only in the profile's map. Not taken: rules inside each repository, which ADR 0026 rejected for client names.
- The plan for the DevOps role (kit plan, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/261117-1205-kit-devops-role/plan.md:16 "Every role becomes neutral (user, 2026-11-17 13:50)."
  - ~/Documents/workspace/plans/261117-1205-kit-devops-role/plan.md:19 "A PRD without epic tabs gets a `PRD · <id> <locator>:` header."
  - Lesson: the user's decision sets the scope of this ADR.
  - Taken: items 1 to 3 of 5b. Not taken: the GitHub Issues tracker pack, which is a separate item.
- Google Docs API, Work with tabs (public docs, studied 2026-11-17, via web)
  - https://developers.google.com/workspace/docs/api/how-tos/tabs "If `includeTabsContent` is not provided, then in documents containing a single tab, any internal links to bookmarks or headings within that singular tab continue to be exposed as `link.bookmarkId` and `link.headingId`."
  - https://developers.google.com/workspace/docs/api/how-tos/tabs "Accessing all tabs in a document requires traversing the "tree" of child tabs."
  - Lesson: a Doc the user never split still has one tab in the API, and a search of the whole Doc walks the tab tree, each tab with its own indexes.
  - Taken: an anchor without a tab id searches every tab and child tab and anchors in the one tab that holds the quote.
- Exporting individual tabs from Google Docs as PDFs (Google Workspace developer post, studied 2026-11-17, via web)
  - https://dev.to/googleworkspace/exporting-individual-tabs-from-google-docs-as-pdfs-2903 "Since this is undocumented, it could change."
  - Lesson: the `export?tab=` URL the kit reads is not a documented API, and `files.export` cannot export one tab.
  - Taken: the caveat in Consequences names the export of a Doc with several tabs as undocumented and not observed. Not taken: switching the reader to the Docs API, which needs the user's own OAuth client.

position: none (no position page covers config placement or lint rules)

## Amended 2026-11-17: a Doc without tabs is served end to end, and the PRD header is refused both ways

Status: accepted 2026-11-17 (user decision: the closures listed in Consequences of the first version, asked for in the same session).

1. **`prd-section.mjs` reads the whole Doc when the map has `prd.doc` without `prd.tabs`.** `index <doc> [<tab>]` takes the tab by arity, so it works before a map exists, as setup's discovery needs. `find` leaves the tab out only on such a map, because only the map can tell a tab id from a query word. `source-access.md` and `setup-flow.md` say so.
2. **Doc comments on such a map anchor by their quote in the whole Doc.** `doc-comment-file.mjs` counts each passage in the whole Doc export, and an anchor without a tab id searches every tab and child tab of the Docs API document, refusing zero or several hits. An item with an `epic` on a tab-less map is refused, and so is an item without one on a map with tabs. The approval line reads `Doc · <place>`. `gdoc-comments.mjs anchor` takes `--tab` as optional too. `comment-channels.md` says so.
3. **doctor checks the PRD export of every `prd.doc`**, reading the whole Doc when the map has no tab.
4. **The PRD header is refused in both directions.** A `PRD EPIC <nn>` header on a map with `prd.doc` or `prd.files` and no `prd.tabs` is refused, and the refusal names the `PRD ·` form. A `prd.files` map that passed such a header by plain text search now refuses it. A run with no map keeps the epic path.
5. **The generality test also reads the files of `plugin/skills` and `plugin/shared` that are not markdown**, which today is `shared/project-map.schema.json`.

Consequences:
- A map with `prd.files` and comments that cite `PRD EPIC <nn>` must change them to `PRD · <id> <locator>:` before the next post.
- The export caveat above stands. When it is checked live, record what a Doc with several tabs returns without `tab`.

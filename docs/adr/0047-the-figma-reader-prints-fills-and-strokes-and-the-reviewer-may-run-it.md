# 0047: The Figma reader prints fills and strokes, and the reviewer may run it

Status: accepted 2026-11-26 (user decision: approved at the prompt as a five-line plan, after the count below). Reviewed 2026-12-24: the reopen rule of the last consequence was met and the maintainer kept the decision (see Review below)

## Context

- The reviewer agent reads Figma through three MCP tools when the session has a server of that name. Without them it falls back on `figma-read.mjs`, whose `text` command prints frames and the copy of every text layer, and nothing about colour.
- Counted in one maintainer's sessions since 2026-10-01: 582 reviewer runs, 161 of them with Figma in the prompt; 27 called a Figma MCP tool and 67 ran `figma-read.mjs`. Seven final reports said a fill, a colour or a stroke could not be verified, two in October and five in November. Six of those seven runs called no Figma MCP tool, and three of the six had run the reader. The count is of calls in the transcripts, not of which tools each run had.
- The Figma REST nodes response already carries what was missing. Read on one mapped node of 1,758 layers: 865 layers with fills, 262 with strokes, a numeric stroke weight on every layer, and three paint types (solid, linear gradient, image).

## Decision

1. **`figma-read.mjs style <node>`.** It prints one line for each layer with a visible fill or stroke, indented by depth: a text layer by its copy, any other layer by type, name and id. A solid paint is a hex colour, followed by its alpha as a percentage when below 100; a gradient is its type and its stops; an image is the word `image`; several paints on one layer are joined with `+`. A stroke line ends with the stroke width in pixels. Paints marked invisible are left out, and a layer with none left prints nothing.
2. **The reviewer may run it.** The reviewer gate's list of read scripts gains `style` beside `text`, `diff` and `versions`, and the reviewer's own instructions and `source-access.md` name it. It reads through the same REST token and writes nothing.
3. **Left out.** Text style, effects, corner radius, spacing, and whether a colour is bound to a variable or a named style. None of them appears in the seven reports except one question about a token, and each can be added when a count shows it missing. (Amended 2026-11-26 by ADR 0048: most of them were added the same day at the maintainer's request, without the count this sentence asks for, and `style` leaves hidden layers out from then on.)

## Consequences

- A reviewer without the MCP tools can state a fill or a stroke as a hex value instead of an unchecked link. It still cannot judge a rendered result such as a shadow or an overlap; `image` stays outside the reviewer's list.
- The output grows with the node. The 1,758-layer node above prints 984 lines, about 65 KB, so the instruction says to pass the smallest node that holds the element.
- A gradient prints its stops without their positions, and a paint's blend mode is not shown.
- Each run is one more nodes request, separate from the one `text` makes, against the same REST rate limit. The vendor's table gives viewer seats 20 such reads a month and editor seats 10 to 20 a minute.
- No eval measures whether reviewers use the command. Review on 2026-12-23: count the reviewer runs that used `style` and the reports that still call a colour unverified although the reader was available; no use at all, or reports unchanged, reopens this decision.

## Review, 2026-12-24

Counted in the reviewer transcripts on the maintainer's machine, each run once, from 2026-11-26 to 2026-12-23: 298 reviewer runs, 77 of them with Figma in the prompt.

- `style` was run by 0 reviewer runs. `text` was run by 14, `props` by 3, and 14 called a Figma MCP tool.
- 7 final reports of those 77 runs still said a colour, a fill or a stroke was not checked, against 1 of 56 in the transcripts kept from before 2026-11-26. Four of the 7 called no Figma tool at all, two used the MCP tools only, and one ran `props` from the plugin folder, where the reader finds no project map and fails.
- 56 of the 77 runs called no Figma tool, and 40 of 56 before. The reviewer mostly does not read Figma, with or without the command.

Both conditions that reopen the decision hold. The maintainer kept it on 2026-12-24: the command refuses nothing and costs nothing when it is not run, and the main session runs it. No behaviour changes with this review.

Limits. The reports were found by a word pattern and each match was read by hand, so missed reports are not counted. "Figma in the prompt" is an upper bound of the runs that had to read Figma, since a caller can paste the values. The count of 7 in 161 in the Context was made another way and is not comparable with these numbers. Runs on other machines and hosts are not counted.

Open, with no plan: why a reviewer told that Figma is never skipped still skips it.

## Prior art

- Figma REST API, node types (official documentation, studied 2026-11-26, via web)
  - https://developers.figma.com/docs/rest-api/file-node-types/ "An array of fill paints applied to the node."
  - https://developers.figma.com/docs/rest-api/file-node-types/ "The weight of strokes on the node."
  - https://developers.figma.com/docs/rest-api/rate-limits/ "Up to 20/month"
  - Lesson: fills, strokes and stroke weight are documented properties of the node the reader already fetches, so no second request or new credential is needed.
  - Taken: decision 1, from the response the `text` command already receives. Not taken: the effects and layout properties documented beside them.
- u/atp_studio_coll on r/mcp (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/mcp/comments/1xdgn3t/i_made_a_free_mcp_server_for_designers_who_use_ai/ "I made a free MCP server for designers who use AI, so the assistant stops guessing at contrast and accessibility"
  - Lesson: a designer found an assistant judging colour without a measured value, and answered by giving it a tool that returns the exact value.
  - Taken: exact values read from the source instead of a judgement from a picture. Not taken: contrast scoring and accessibility audits, which are outside what a spec review compares.

position: review-independence conforms

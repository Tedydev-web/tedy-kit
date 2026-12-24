# 0048: The Figma reader prints type, effects and layout, reads a node at a version, and leaves hidden layers out

Status: accepted 2026-11-26 (user decision: asked for the command and the version flag directly, then approved the scope, the hidden-layer rule and the release at the prompt as a five-line plan)

## Context

- ADR 0047 gave the reader a `style` command for fills and strokes and left out text style, effects, corner radius, spacing and style or variable bindings, to be added "when a count shows it missing". No such count exists: the seven reports behind ADR 0047 name only a colour, a fill or a stroke. The maintainer asked for the wider command on the day `style` shipped. What was measured is how often the design carries each property, not how often a review lacked it.
- Read on seven mapped nodes of one file, 139,226 layers: every one of the 29,854 text layers carries a type style, and 1,160 of them mix more than one style in a layer; effects are drop shadow, inner shadow, layer blur, background blur and glass; the response carries a table of named styles beside the node; a bound variable appears as an id with no name; 18 layers carry a dev status; 192 layers carry a prototype interaction; no layer carries an annotation.
- The same read showed a defect in `style` as shipped: 11,603 layers are hidden, 53,405 layers are hidden or sit under a hidden layer, and at least 20,133 of the 77,584 lines `style` printed belonged to them. A reviewer could cite the colour of a layer nobody sees.
- The nodes and images endpoints take a `version` parameter. One mapped node read at the current version and at one saved a week earlier differed in one printed line; at two older versions the API returned no node under that id. Until now only `snapshot` could read an older version, and it records a hash for each frame, not what is inside it.

## Decision

1. **`figma-read.mjs props <node>`.** One line for each visible layer that has any of these, parts joined with `|`: fill and stroke as `style` prints them, each followed by the name of its named style and by `var` when a variable is bound; for a text layer the font family, weight, size, line height and a non-zero letter spacing, the name of its text style, and `mixed` when the layer holds more than one style; visible effects with colour, offset, blur and spread where the effect has them; one corner radius or the four when they differ; auto-layout direction, gap and padding; opacity below 100; the dev status.
2. **Hidden layers are left out.** `style` and `props` skip a layer marked invisible and everything under it. `text` keeps printing the copy of every layer, hidden or not.
3. **`--version <id>`** on `text`, `style`, `props` and `image` reads the node as it was at that version. The flag without an id is refused before any request, on `snapshot` too. A pinned render is saved under a file name that carries the version, so it does not replace the current one.
4. **The reviewer may run `props`.** The reviewer gate's list of read scripts gains it; the reviewer's instructions and `source-access.md` name it and the version flag. `image` stays outside the reviewer's list.
5. **Left out.** Annotations, because no layer read carries one and their shape is known only from the documentation. Prototype interactions, by the maintainer's choice of scope. The name of a bound variable, which this API returns only as an id. Gradient stop positions, blend modes, italic and decoration, and the separate styles inside a `mixed` layer.

## Consequences

- A reviewer without the MCP tools can state a font, a radius, a gap or a shadow as a value, and can read what one frame held at an earlier saved version by running a command with and without the flag.
- `props` prints more than `style`: the 1,758-layer node of ADR 0047 gives 1,210 lines, about 116 KB. Leaving hidden layers out took `style` on that node from 984 lines to 705, about 45 KB. The instruction still says to pass the smallest node that holds the element.
- A state that the designer keeps hidden, such as an error message, no longer shows its colour through `style` or `props`; `text` still prints its copy. Nothing marks that a hidden layer was skipped.
- History is only as fine as the saved versions: an edit between two versions is not visible, and the listing names the person who saved the version, not who changed a layer. A version at which the API returns no node under the id fails with a message that names the version.
- Each pinned read is one more request against the same rate limit as ADR 0047 names.
- No eval measures whether reviewers use either addition. Reviewed with ADR 0047 on 2026-12-23: count the reviewer runs that used `props` or `--version`; no use at all reopens this decision. Counted on 2026-12-24 over 298 reviewer runs since 2026-11-26: `props` in 3 runs, two of which printed the node and one of which failed without a project map; `--version` in none. The decision is not reopened.

## Prior art

- Figma REST API, node types and file endpoints (official documentation, studied 2026-11-26, via web)
  - https://developers.figma.com/docs/rest-api/file-node-types/ "Style of text including font family and weight"
  - https://developers.figma.com/docs/rest-api/file-node-types/ "An array of effects attached to this node"
  - https://developers.figma.com/docs/rest-api/file-node-types/ "Radius of each corner of the frame if a single radius is set for all corners."
  - https://developers.figma.com/docs/rest-api/file-node-types/ "A mapping of a style_type to style ID"
  - https://developers.figma.com/docs/rest-api/file-endpoints/ "A specific version ID to get. Omitting this will get the current version of the file."
  - Lesson: every property `props` prints is documented on the node the reader already fetches, and the version parameter is documented on the endpoints it already calls.
  - Taken: decisions 1 and 3, with no new endpoint or credential. Not taken: annotations and prototype interactions, documented on the same node.
- u/atp_studio_coll on r/mcp (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/mcp/comments/1xdgn3t/i_made_a_free_mcp_server_for_designers_who_use_ai/ "I made a free MCP server for designers who use AI, so the assistant stops guessing at contrast and accessibility"
  - Lesson: an assistant that judges a design from a picture guesses; a tool that returns the exact value ends the guess.
  - Taken: exact values for type, radius and spacing as well as colour. Not taken: scoring or auditing the design, which a spec review does not do.

position: review-independence conforms

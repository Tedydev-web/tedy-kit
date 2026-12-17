# 0096: Figma element-targeted pinning, wireframe preview, bare-ID lint, and stable node hashing

Status: accepted 2026-12-17 (user decisions: local 0-extra-image-call SVG wireframe preview + Spatial Receipt by default with optional `--screenshot` PNG overlay; hard-block bare Figma node IDs, `SECTION`/hidden containers, and ungrounded screen pins while keeping soft warnings for Figma comment length > 280 chars and multi-item numbered lists; bundle `fontPostScriptName` hash stabilization). Extends [ADR 0005](0005-comments-for-non-developers.md), [ADR 0050](0050-the-roles-ask-whether-a-figma-frame-changed-since-it-was-pinned-before-they-read-it.md), and [ADR 0051](0051-one-rounded-frame-hash-serves-snapshot-diff-and-every-pin.md). Extended by [ADR 0097](0097-wave-a-cross-channel-enforcement-and-git-hygiene.md) (lifts bare Figma node ID refusal to all comment and tracker channels and hardens reply/git gates).

## Context

1. **Blind `0.5w x 0.75h` pinning and unverified placement.** Across real `/tedy:pm` runs on a multi-flow mobile Figma file (2026-12-11 to 2026-12-17), `figma-comments.mjs` pinned a 5-point comment onto a `4991x26833` `SECTION`, kept anchoring reposted comments on an already-fixed frame 6,000 px away from the frames needing fixes, and dropped pins at `75%` height directly onto unrelated bottom rows ("Card opening fee" and "Top-up fee") rather than the target banner or chip row. Because `verify()` checked only `posted.message === body` and the `[AP-<8hex>]` approval gate had no visual preview, the agent repeatedly asserted placement was correct.
2. **Repeated prose-rule bypasses (Two-Strike Escalation).** Although `<profile>/style/doc-figma-comment.md` banned bare Figma node IDs since 2026-10-07 (Figma's Find bar cannot search by node ID), the agent continued posting bare IDs and long multi-item bundles across 6 runs. `pm/SKILL.md` also has only 44 characters of budget headroom, so enforcement must live in deterministic CLI and lint code rather than more skill prose.
3. **Flaky `fontPostScriptName` node hashes.** Figma's `/nodes` endpoint returns `style.fontPostScriptName` as a font name or `null` depending on which sibling nodes share the request, causing valid pins to refuse falsely at publish time.

## Decision

1. **Stable Figma node hashing (`plugin/lib/figma-comments.mjs`, `plugin/lib/figma-read.mjs`, `plugin/lib/figma-changes.mjs`).** Strip volatile `fontPostScriptName` before hashing in `nodeHash` and `subtreeHash` and bump `HASH_SCHEME` from `2` to `3` (ADR 0051) so identical nodes hash identically across single-node and multi-node `/nodes` requests while `diffSnapshots` refuses mixed-scheme comparisons.
2. **Container validation and element-targeted `FrameOffsetRegion` pinning (`plugin/lib/figma-comments.mjs`, `plugin/lib/source-pins.mjs`, `plugin/lib/publish-args.mjs`, `plugin/lib/publish-batch.mjs`).**
   - Refuse `SECTION`, `CANVAS`, `DOCUMENT`, hidden (`visible === false`), and zero-opacity nodes as comment targets in `draft-lint.mjs figma-comment` (including `--pinned-at` runs via lightweight node `meta` stored in `figmaPin` at 0 extra API calls), `figma-comments.mjs preview`, and `figma-comments.mjs post`.
   - Require one of `--target-node <child-id>`, `--target-text "<exact copy>"`, or `--whole-frame` on screen-sized frames (`height >= 300` with `>= 2` boxed descendants), while keeping backward compatibility for minimal leaf stubs.
   - Compute `FrameOffsetRegion` (4 px padded interval-clamped bounding box within frame bounds, `comment_pin_corner: "bottom-right"`, or `--point` `FrameOffset` on the target's right inner edge) directly from the already-fetched `/nodes` JSON at zero extra `/images` calls; `--whole-frame` pins cleanly at the top-right header instead of `0.75 * height`.
   - Upgrade `verify()` to require `posted.client_meta.node_id` and `node_offset` when `client_meta` is returned, verify drift, and print deepest hit-tested layers after posting.
3. **Wireframe preview with safe gate boundaries (`plugin/lib/figma-pin-preview.mjs`, `plugin/lib/kit-governance-checks.mjs`).**
   - Add `figma-comments.mjs preview` rendering a self-contained HTML+SVG wireframe from 1 `/nodes` read (0 `/images` calls by default) with the red target region/crosshair and a `Spatial Receipt`, plus an optional `--screenshot` flag that overlays a `subtreeHash`-cached PNG from `/v1/images` (validating HTTP `2xx` and `image/*` content-type before caching, and sanitizing both `file` and `node` in temp filenames). Because `preview` accepts `--out`, it stays outside `CLI_CAPABILITIES["figma-comments.mjs"].readVerbs` (matching `figma-read.mjs snapshot|image`) so arbitrary `--out` writes never auto-approve past `profile-guard-gate`.
4. **Deterministic bare-ID refusal and soft conciseness warnings (`plugin/lib/draft-prose-lint.mjs`, `plugin/lib/draft-lint.mjs`).**
   - Hard-refuse bare Figma node IDs (`I?\d{3,}:\d{3,}` or `frame|node \d+[:\-]\d+`) outside Figma URLs and double-quoted UI copy — including inside backtick spans — while preserving timestamps such as `13:55`.
   - Emit non-blocking `warning:` lines once (`lintChatCommentWarnings`) when a Figma comment exceeds `MAX_FIGMA_CHAT = 280` characters or contains a multi-item numbered list (`1. ... 2. ...`).
5. **Zero-budget skill documentation (`plugin/skills/pm/references/comment-channels.md`, `plugin/skills/pm/references/anti-rationalization.md`, `docs/specs/roles.md`).** Document the new targeting/preview workflow and anti-rationalization entries in reference files only, adding 0 characters to `plugin/skills/pm/SKILL.md`.

## Prior art

- Figma REST API Comments Property Types (official docs, studied 2026-12-17, via web)
  - https://developers.figma.com/docs/rest-api/comments-property-types/ "Position of a region comment relative to the frame to which it is attached."
  - Lesson: `POST /v1/files/:file_key/comments` supports `FrameOffsetRegion` (`node_id`, `node_offset`, `region_width`, `region_height`, `comment_pin_corner`) alongside `FrameOffset`, with `node_offset` positioned at `comment_pin_corner` (default `bottom-right`).
  - Taken: `FrameOffsetRegion` computed from `/nodes` `absoluteBoundingBox` relative to the screen frame in `plugin/lib/figma-comments.mjs` and `plugin/lib/figma-pin-preview.mjs`. Not taken: unanchored canvas `Region` comments that detach when designers move frames.
- Figma Help Center — Add comments to files (official docs, studied 2026-12-17, via web)
  - https://help.figma.com/hc/en-us/articles/360041068574-Add-comments-to-files "Or, click and drag your cursor to select a region to comment on."
  - Lesson: Designers read region-highlighted comments and clickable URL links natively, whereas Figma's Find bar searches layer/text names rather than raw node IDs.
  - Taken: hard-refuse bare Figma node IDs outside URLs and quotes in `plugin/lib/draft-prose-lint.mjs` while keeping soft length and multi-item warnings. Not taken: automatic URL rewriting inside user-approved comment text.
- Internal audit of existing `figma-comments.mjs` pin drift (internal codebase, studied 2026-12-17, via local)
  - plugin/lib/figma-comments.mjs:18-188 "export const pinOffset = (box) => ({ x: Math.round(box.width * 0.5), y: Math.round(box.height * 0.75) });"
  - Lesson: Hardcoded `pinOffset(0.5w, 0.75h)` plus text-only `verify()` caused repeated blind pins onto bottom rows and `SECTION` containers without detection.
  - Taken: `validatePinContainer`, `resolvePinTarget`, `buildClientMeta`, zero-extra-call SVG wireframe `preview`, and spatial `verify()` in `plugin/lib/figma-comments.mjs` and `plugin/lib/figma-pin-preview.mjs`. Not taken: mandatory `/v1/images` PNG fetch on every preview (kept opt-in via `--screenshot` to protect View/Collab Tier 1 quota).
no social prior art: 2026-12-17 x: "figma rest api comment FrameOffsetRegion node_offset"; reddit: "figma rest api comment FrameOffsetRegion node_offset"
sweep-receipt: sha256:8c763ce99c17427610a144946037777b0bb2c66086f8f73b594a389cca689731 (github, x, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, 39 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- **Positive:** Prevents `SECTION` pins, bare node IDs, wrong-frame anchors, and blind `0.75h` collisions on unrelated UI rows with zero extra Tier 1 API calls by default, zero npm dependencies, and 0 characters added to `pm/SKILL.md`.
- **Negative / Risk:** `FrameOffsetRegion` rendering on root `INSTANCE` nodes (where `node_id` is an instance rather than a plain `FRAME`) has not yet been live-tested in Figma Web UI; `--point` provides an immediate single-flag fallback if an `INSTANCE` frame shifts corner alignment.
- **Kill criterion:** If a live canary test on a root `INSTANCE` frame shows `FrameOffsetRegion` drifting by >4 px in Figma Web UI, automatically default `type === "INSTANCE"` targets to `FrameOffset` point-pin at the element's right edge while keeping `FrameOffsetRegion` for `FRAME` and `COMPONENT` nodes.

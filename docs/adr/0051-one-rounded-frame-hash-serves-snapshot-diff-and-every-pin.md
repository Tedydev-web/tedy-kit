# 0051: One rounded frame hash serves snapshot, diff and every pin

Status: accepted 2026-11-26 (user decision: once the noise in the snapshot hash was measured, asked for a plan to fix it and approved the five-line plan, including the version stamp on snapshot files). Reviewed 2026-12-10 and extended by [ADR 0090](0090-security-p0-closures-dual-host-caching-compaction-and-compat.md) (14-day live verification confirmed `79/80` = `98.75%` exact hash stability and `2/2` calibration pins matching; `HASH_SCHEME=2` retained), and extended by [ADR 0096](0096-figma-element-targeted-pinning-wireframe-preview-and-bare-id-lint.md) (bumped `HASH_SCHEME` to `3` when stripping volatile `fontPostScriptName` from `subtreeHash` so mixed-scheme diffs refuse cleanly).

## Context

- ADR 0048 gave `snapshot` and `diff` a frame hash: the node without its name, with boxes relative to the frame's origin. ADR 0050 found it noisy, gave new draft pins a second, rounded hash and left the first in place.
- Measured on one file, on 76 frames spread over it, each read live and at a version 41 days older: the first hash called 17 changed. In 10 of them only `absoluteBoundingBox` or `absoluteRenderBounds` differed, by about 0.0003 px, with no layer added or removed and no other key changed. 7 were real edits. The rounded hash calls 8 changed: the 7 and one of the 10. More than half of the `changed` lines of a `diff` over that span were noise, so an earlier whole-file diff that reported 23 changed frames is an upper bound.
- ADR 0050 gives 22 and 15 for the same sample. That count compared live frames with hashes stored in a snapshot file, and 5 of the 22 showed no difference at all between the two reads; 17 and 10 are the counts from reading both sides.
- The review calibration reads the same hash for a decision's Figma pin and reopens a settled decision when it differs. The one calibration file on this machine holds 2 Figma decision pins among 22 items. Both still matched the old hash on the day of this decision, so their frames had not changed, and both would read as reopened under a new hash.
- Snapshot files written before this decision carry the old hash and no mark of which hash they hold.

## Decision

1. **One hash.** `subtreeHash` becomes the rounded hash of ADR 0050: no name, boxes relative to the frame's origin and rounded to a hundredth of a pixel, render bounds left out. `snapshot`, `diff`, the kept frame list of `changes`, draft pins and decision pins all use it. The `shapes` field of pins written since v0.31.0 holds the same values and stays valid.
2. **A snapshot says which hash it holds.** A snapshot file gains `hash: 2`. A file without the field is scheme 1.
3. **`diff` refuses mixed schemes.** It stops and prints the command that takes the older snapshot again at the version stored in it. It does not convert files.
4. **Stored decision pins are written again once, by hand.** Right after the release a one-off script replaces a decision pin with the new hash only where the frame still matches the old one at that moment. The user chose this over keeping the old hash in the kit as a second accepted value.
5. **Left out.** No tolerance wider than a hundredth of a pixel. No migration of old snapshot files. The pin hash that lint and post recheck, the sha256 of the whole read, is untouched.

## Consequences

- A `diff` between a snapshot taken before this release and one taken after stops with the refusal until the older one is taken again. Its version id is in the file, and a 41-day-old id still read frames back.
- A change of render bounds alone, such as a shadow growing, no longer changes the hash by itself. It comes with a changed effect or stroke value, which does.
- A layer that moves or resizes by a hundredth of a pixel or more still reads as changed. In the sample 1 of the 10 box-only frames still did; whether its box moved by more than the tolerance or sat on a rounding edge was not checked.
- Over the same 41 days a whole-file `diff` with the rounded hash printed 107 changed, 585 added, 102 removed and 490 renamed frames (1,066 frames then, 1,549 now); two snapshots took 173 seconds.
- Not shown: that a stored hash reproduces weeks later. Every check above compared two reads made on the same day. Under the old hash, a hash stored in a snapshot file differed from a read of that snapshot's own version in 10 of 80 frames (41 days old) and 7 of 80 (13 days old), and the cause is not established. A snapshot taken with the rounded hash on the day of this release is kept to repeat that check at the ADR 0050 review on 2026-12-10.
- A decision pin written on another machine with the old hash reads as reopened once and is settled again by its owner.
- The measurements come from one Figma file.

## Prior art

- Figma REST API, node types (official documentation, studied 2026-11-26, via web)
  - https://developers.figma.com/docs/rest-api/file-node-types/ "The actual bounds of a node accounting for drop shadows, thick strokes, and anything else that may fall outside the node's regular bounding box defined in x, y, width, and height."
  - Lesson: render bounds are derived from effects and strokes, which the node carries as values of their own.
  - Taken: render bounds are left out of the hash. Not taken: the `size` and `relativeTransform` fields, which need `geometry=paths` on every read.
- u/Flashy_Conclusion920 on r/FigmaDesign (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/FigmaDesign/comments/1javpxk/figma_added_002_on_y_position_when_move_elements/ "Figma added 0.02 on Y position when move elements"
  - Lesson: fractional offsets reach stored coordinates without a deliberate edit, and users see them in the editor. Only the title and listing were read; the post body was blocked.
  - Taken: a tolerance on boxes. Not taken: a tolerance wide enough to hide 0.02 px, because that value shows in the editor and is a stored change.

position: none (no position page covers hashing a design node to detect a change)

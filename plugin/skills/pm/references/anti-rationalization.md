# PM Anti-Rationalization Cases

| Thought | What happened |
|---|---|
| Naming the hook and endpoint helps the developer | Developer tasks inform rather than prescribe: no hook, function or endpoint names |
| One task is simpler, one person does both | The `tracker.rules` split holds even when one person does both |
| The backend needs it, so ticket it | Draft backend tasks only when the user asks |
| The scope difference is small; build to the API | A per-user against per-group difference was built silently instead of raised; the user wants such mismatches raised in the same turn |
| The reply sits nearby; answer there | A new PRD question once went under an unrelated thread; new questions go to a file the user posts |
| The preview is shown; wait for an ok | Never ask the user to type ok in chat; confirm once through the `[AP-<8hex>]` `AskUserQuestion` card |
| The sidecar lacks this task's slug; add it so the preview says update | In an acceptance run the shared sidecar was edited before approval and lost its format; the draft takes the work item `id` instead |
| Keep the old frame as the anchor because it gives context after its own issue was fixed | On 2026-12-17 a reposted comment stayed pinned on a clean frame while referencing 5 other frames 6,000 px away; when an anchor frame's own defect is fixed, move the pin onto the frame that still needs work |
| The pin landed on the right frame even though the bubble sits on an unrelated row (API default) | On 2026-12-17 blind `0.5w x 0.75h` pins dropped on "Card opening fee" and "Top-up fee" instead of the banner and chips; a pin is only right when both the frame has an open defect and the pin/region lands on the target element (preview with `figma-comments.mjs preview` first) |

# Device panel sessions

Use this sequence once per iOS simulator or Android emulator. Each driver owns one device. Claims coordinate runs sharing the kit state directory. They do not reserve capacity on a remote worker.

1. From `device_list`, save the assigned virtual device's original `hostId` and `id` (called `catalogDeviceId` below). Stop if the target is missing, physical or already in use. Never take over another session.
2. Run `node <plugin>/scripts/tedy.mjs runtime device claim <hostId> <catalogDeviceId>`. Pass each value as one literal argument. Preserve case, spaces and punctuation, for example `'simlock:android:4" WVGA (Nexus S)'`. Never evaluate inventory text as shell code. The broker handles legacy recipe hashes internally. On refusal stop and report the reason. Keep the JSON ticket private in the claiming thread.
3. Call `device_open` with the original host and catalog ID as `hostId` and `deviceId`. Save the returned `device.hostId` and `device.id` as the pair for `device_screenshot` and `device_close`. Simlock can assign a different ID to each lease. Keep the original pair for broker cleanup.
4. Use the exact returned `agentDevice.command` for UI actions. Run `open <app>` before screenshots, snapshots or input. Inspect panel screenshots and follow the recipe's evidence requirements. On error quote the failure, try the tool's advice once and stop the affected check if it fails again.
5. On every exit restore changed settings and close only your own opened session with `device_close`. If closure fails or ownership is uncertain, keep the claim and report the blocker. Never expire or delete a claim by hand.
6. After confirmed closure, or if no session was created, run `node <plugin>/scripts/tedy.mjs runtime device release <hostId> <catalogDeviceId> <ticket>` with the original pair and ticket in the claiming thread. Report a failed release without exposing the ticket.

## Android Light and Dark evidence

Use this section when the recipe or acceptance criteria call for both appearances. Before cleanup, record the original theme. Check the bound command's settings help, switch themes and verify the actual screen in each mode. Repeat the same flow and inspect a fresh `device_screenshot` at each checkpoint. Avoid sign-in screens and secrets. Restore the original theme and verify it before closing.

For each checkpoint use the same `where` (device, OS, flow and checkpoint) in two items, one with `"android":"light"` and one with `"android":"dark"`. Each observed item needs a readable PNG. Matching pixels across the pair are rejected even after recompression. Different pixels alone do not establish a theme change. If blocked, use `not-run` and the specific reason for each missing observation.

Run `node <plugin>/scripts/evidence.mjs check <manifest.json> --android` and `node <plugin>/scripts/evidence.mjs build <manifest.json> --android` with the role's normal options. For a partial report, use only the assigned platform flags and omit `--repo`. The caller checks and builds the combined manifest once with `--repo` on the final dev or tester build only. When the manifest covers both platforms, use separate items and pass `--ios --android` to check and build.

# Device panel sessions

Use this sequence once per iOS simulator or Android emulator. Each driver owns one device. Claims coordinate runs sharing the kit state directory. They do not reserve capacity on a remote worker.

1. From `device_list`, save the assigned virtual device's original `hostId` and `id` (called `catalogDeviceId` below). Stop if the target is missing, physical or already in use. Never take over another session.
2. Run `node <plugin>/scripts/tedy.mjs runtime device claim <hostId> <catalogDeviceId>`. Pass each value as one literal argument. Preserve case, spaces and punctuation, for example `'simlock:android:4" WVGA (Nexus S)'`. Never evaluate inventory text as shell code. The broker handles legacy recipe hashes internally. On refusal stop and report the reason. Keep the JSON ticket private in the claiming thread.
3. Call `device_open` with the original host and catalog ID as `hostId` and `deviceId`. Save the returned `device.hostId` and `device.id` as the pair for `device_screenshot` and `device_close`. Simlock can assign a different ID to each lease. Keep the original pair for broker cleanup.
4. Use the exact returned `agentDevice.command` for UI actions. Run `open <app>` before screenshots, snapshots or input. Inspect panel screenshots and follow the recipe's evidence requirements. On error quote the failure, try the tool's advice once and stop the affected check if it fails again.
5. On every exit restore changed settings and close only your own opened session with `device_close`. If closure fails or ownership is uncertain, keep the claim and report the blocker. Never expire or delete a claim by hand.
6. After confirmed closure, or if no session was created, run `node <plugin>/scripts/tedy.mjs runtime device release <hostId> <catalogDeviceId> <ticket>` with the original pair and ticket in the claiming thread. Report a failed release without exposing the ticket.

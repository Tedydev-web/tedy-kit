---
name: microsoft/playwright
pinned: https://github.com/microsoft/playwright/tree/e37c0154b5ba3016ff215a628dd05238c6c993e7
license: Apache-2.0
studied: 2026-12-27
channel: github
domains: qa, testing, platform
use-when: you decide at which window size a phone screen is measured, or whether a test may click through a script
---

# microsoft/playwright

Microsoft's library for testing in real browsers, studied for two facts it writes down: how much of a phone's display a page gets, and what a click sent by a script proves. The kit does not use the library.

## Evidence
- https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/docs/src/input.md#L358 "If you are not interested in testing your app under the real conditions and want to simulate the click by any means possible"
- https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/packages/isomorphic/deviceDescriptorsSource.json#L1188 "iPhone 14"
- https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/packages/isomorphic/deviceDescriptorsSource.json#L1192 ""height": 844"
- https://github.com/microsoft/playwright/blob/e37c0154b5ba3016ff215a628dd05238c6c993e7/packages/isomorphic/deviceDescriptorsSource.json#L1196 ""height": 664"

## Lessons
- The list of devices keeps the size of the display and the size a page gets apart. Counted in this file: on the 27 iPhones from 12 to 17 the browser's bars take 180 to 193 px (iPhone 14: 390x844 and 390x664; iPhone 16 Pro and 17: 402x874 and 402x681). Touches `plugin/agents/test-runner.md`, `plugin/shared/ui-craft.md` and `plugin/lib/ui-layout-check.mjs`; gap, closed by ADR 0130.
- A click sent by a script is for someone who does not test under real conditions. Touches `plugin/shared/browser-driver.md`; gap, closed by ADR 0130.
- Not taken: the library, because the tester already drives a browser with `agent-browser`; the numbers for Safari as numbers for Telegram, whose own header takes another part.

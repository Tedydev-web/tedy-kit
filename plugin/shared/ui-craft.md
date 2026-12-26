# UI Craft, Motion Restraint & Deterministic Layout Verification

Load on demand when building, polishing, or reviewing frontend screens, components, or interactive HTML surfaces (`0` idle tokens otherwise).

## 1. Surface Classification (5-Mode UI Classifier), Visual Hierarchy & Anti-Slop Restraint

Classify the screen before choosing typography scale, density, chrome, or motion so dense operational tools are never styled like marketing landing pages:

| Mode | Typical surfaces | Visual density & hierarchy | Motion & chrome rule |
|---|---|---|---|
| **PERSUADE** | Landing pages, onboarding, upgrade prompts | Generous whitespace, single primary CTA, strong display-to-body contrast | Restrained reveal (`<= 240 ms`), zero fake telemetry |
| **OPERATE** | Dashboards, trading/order tables, admin consoles, PR risk maps | High information density, tabular alignment (`tabular-nums`), sticky controls | `0 ms` on high-frequency filter/sort/tab actions |
| **READ** | Docs, PRDs, changelogs, decision canvases, specs | `55ch–75ch` (`~720px`) reading measure, clear H1–H3 outline, low-noise chrome | Zero decorative motion; fast anchor navigation |
| **EXPERIENCE** | Interactive editors, canvas tools, games, TMA mini-apps | Full-viewport (`100dvh`), direct manipulation, clear affordances & undo | Interruptible `transform`/`opacity` transitions (`140–180 ms`) |
| **HYBRID** | Multi-panel workspaces (e.g., doc + interactive annotations, checkout + summary) | Split primary reading/action pane from sticky utility rail; pick one dominant mode per pane | Match each pane to its own frequency budget |

- **Match the host design system first:** Reuse the repository's existing tokens, spacing scale, radius, and component primitives before introducing new utility values. Never add unrequested gradients, glassmorphism cards, decorative badges, or generic hero clichés.
- **Optical typography & tabular numbers:** Use `font-variant-numeric: tabular-nums` on prices, balances, timers, tables, and counters so digits never jitter on update; tighten display tracking slightly (`-0.02em`) above `24px` and keep body copy line-length between `55ch` and `75ch`.
- **6-State UI Matrix (mandatory distinct states):** Every data-backed or gated view explicitly handles all six states — never collapse a failed request, an offline state, or a permission denial into an empty state or generic `404`:

| State | Required UX behavior | Forbidden anti-pattern |
|---|---|---|
| **Default** | Primary data/controls rendered in host tokens with predictable keyboard focus order | Unrequested decorative chrome or layout shift on hydration |
| **Loading** | Geometry-matched skeleton or inline busy indicator preserving container height | Flashing empty-state copy while fetch is pending |
| **Empty** | Plain explanation of why zero items exist plus one concrete next action (create/reset filter) | Showing empty state when the query actually errored or user lacks access |
| **Error** | Actionable failure message naming what failed and a retry/recovery control (preserving user input) | Swallowing error silently or clearing filled form fields |
| **Disabled / Offline** | Explicit reason a control is disabled or network/session is offline, plus reconnection cue | Greyed-out button with zero explanation or silent click drop |
| **Permission** | Clear role/scope-denied notice stating who can grant access or switch workspace — never leak privileged data | Disguising `403` / missing role as an empty list or crashing on null fields |

## 2. Physical, Interruptible Motion & Reduced-Motion Floor

- **Animate only `transform` and `opacity`:** Never animate `width`, `height`, `top`, `left`, or `box-shadow` on main-thread layout paths.
- **Asymmetric, interruptible transitions:** Entrances use crisp ease-out (`cubic-bezier(0.16, 1, 0.3, 1)`), exits are faster, and CSS transitions remain preferred over non-interruptible keyframes on hover/press/sheet interactions so rapid reversal never snaps.
- **Mandatory `@media (prefers-reduced-motion: reduce)`:** Collapse spatial translation/scale motion to instant or `<=120ms` opacity cross-fade whenever motion utilities or custom animations are added.
- **Frequency-based motion budget:** Match animation duration to interaction frequency rather than animating everything equally:

| Interaction frequency | Examples | Motion budget |
|---|---|---|
| `100+/day` (high-frequency workhorse) | Search filter, tab switch, sort, row select, form submit | `0 ms` (instant; zero decorative motion) |
| `10–50/day` (navigation / disclosure) | Drawer, popover, modal, accordion | `140–180 ms` ease-out (`transform`/`opacity` only) |
| `<5/day` (rare milestone) | Onboarding reveal, confirmation feedback | `<= 240 ms` restrained transition; collapse under `prefers-reduced-motion` |

## 3. Real WebKit / iOS Safari, In-App WebView & Prototype Discipline

- **iOS Safari & Telegram Mini App WebView invariants:** Use dynamic viewport units (`100dvh` / `svh`) and `env(safe-area-inset-top|bottom)` instead of raw `100vh` so bottom sheets and sticky bars do not hide behind mobile toolbars or home indicators; keep `<input>`/`<select>`/`<textarea>` `font-size >= 16px` to prevent forced iOS Safari viewport zoom on focus; verify sticky footers with the soft keyboard open; avoid heavy `backdrop-filter` over long scroll containers and control overscroll bounce explicitly (`overscroll-behavior: contain`).
- **Prototype `LOGIC` vs `UI` separation:** When authoring clickable HTML prototypes or static mockups, isolate mock data and stubbed handlers clearly as `LOGIC (mock-only)` separate from final `UI` tokens/layout/states so implementation (`/tedy:dev`) never copies prototype stubs into production code paths.

## 4. Deterministic DOM & WCAG Verification (`ui-layout-check.mjs`)

After rendering a changed screen or standalone HTML deliverable, verify geometry and color contrast mechanically across desktop (`1280x800`) and phone (`390x664`: Safari's bars take the rest of an iPhone's 844 px) viewports. A screen behind a sign-in is read through the `agent-browser` session that has it open, at that window's size (`set viewport`, then `reload`; no `--tma` at a desktop size). What `notRead` names was not measured: open a frame at its own address, look at a web component yourself. An address or an HTML file opens in a Chrome of its own, which also walks the `Tab` order:

```bash
node <plugin>/scripts/ui-layout-check.mjs --session <session> --within '<css of the changed part>' --tma --json
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 1280 --height 800 --json
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 390 --height 664 --tma --json
```

- **Zero horizontal overflow:** the page is no wider than the window (`horizontal-overflow`).
- **Text stays whole and in its box:** cut off by its container (`clipped-text`), sticking out of its button, card or cell (`outside-box`), or shortened with an ellipsis (`shortened-text`, a fault only where the text must be read in full).
- **Tap target floor (WCAG 2.2 SC 2.5.8 & `--tma`):** Interactive controls measure at least `24x24` CSS pixels on desktop, and with `--tma` at least `44x44` CSS pixels with `>= 8px` target spacing (`crowded-tap-target`).
- **Computed sRGB / `oklch` contrast (WCAG 2.1 AA):** `>= 4.5:1` on normal text and `>= 3.0:1` on large text (`>=24px` or `>=18.66px` bold), measured through `1x1` Canvas compositing over real ancestor backgrounds.
- **Structural & keyboard WCAG 2.2 AA:** Checks `missing-html-lang`, `missing-img-alt`, `duplicate-id`, `invalid-aria-ref`, `skipped-heading-level`, `positive-tabindex`, `unlabeled-control`, and real CDP `Tab` `focus-outline-suppressed` (`2.4.7`) / `keyboard-trap` (`2.1.2`), the `Tab` walk only without `--session`.

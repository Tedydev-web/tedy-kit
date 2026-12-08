# UI Craft, Motion Restraint & Deterministic Layout Verification

Load on demand when building, polishing, or reviewing frontend screens, components, or interactive HTML surfaces (`0` idle tokens otherwise).

## 1. Visual Hierarchy, Typography & Anti-Slop Restraint

- **Match the host design system first:** Reuse the repository's existing tokens, spacing scale, radius, and component primitives before introducing new utility values. Never add unrequested gradients, glassmorphism cards, decorative badges, or generic hero clichés.
- **Optical typography & tabular numbers:** Use `font-variant-numeric: tabular-nums` on prices, balances, timers, tables, and counters so digits never jitter on update; tighten display tracking slightly (`-0.02em`) above `24px` and keep body copy line-length between `55ch` and `75ch`.
- **Distinct UI states:** Empty state, loading skeleton, partial data, and error recovery must render visually distinct states with actionable copy — never show an empty state while a request is failing or pending.

## 2. Physical, Interruptible Motion & Reduced-Motion Floor

- **Animate only `transform` and `opacity`:** Never animate `width`, `height`, `top`, `left`, or `box-shadow` on main-thread layout paths.
- **Asymmetric, interruptible transitions:** Entrances use crisp ease-out (`160ms–220ms`, `cubic-bezier(0.16, 1, 0.3, 1)`), exits are faster (`120ms–160ms`), and CSS transitions remain preferred over non-interruptible keyframes on hover/press/sheet interactions so rapid reversal never snaps.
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

After rendering a changed screen or standalone HTML deliverable, verify geometry and color contrast mechanically across desktop (`1280x800`) and mobile (`390x844`) viewports:

```bash
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 1280 --height 800 --json
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 390 --height 844 --tma --json
```

- **Zero horizontal overflow:** `documentElement.scrollWidth <= innerWidth`.
- **Tap target floor (WCAG 2.2 SC 2.5.8 & `--tma`):** Interactive controls measure at least `24x24` CSS pixels on desktop, and with `--tma` at least `44x44` CSS pixels with `>= 8px` target spacing (`crowded-tap-target`).
- **Computed sRGB / `oklch` contrast (WCAG 2.1 AA):** `>= 4.5:1` on normal text and `>= 3.0:1` on large text (`>=24px` or `>=18.66px` bold), measured through `1x1` Canvas compositing over real ancestor backgrounds.
- **Structural & keyboard WCAG 2.2 AA:** Checks `missing-html-lang`, `missing-img-alt`, `duplicate-id`, `invalid-aria-ref`, `skipped-heading-level`, `positive-tabindex`, `unlabeled-control`, and real CDP `Tab` `focus-outline-suppressed` (`2.4.7`) / `keyboard-trap` (`2.1.2`).

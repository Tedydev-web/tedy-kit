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

## 3. Deterministic DOM & WCAG Verification (`ui-layout-check.mjs`)

After rendering a changed screen or standalone HTML deliverable, verify geometry and color contrast mechanically across desktop (`1280x800`) and mobile (`390x844`) viewports:

```bash
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 1280 --height 800
node <plugin>/scripts/ui-layout-check.mjs <http://localhost:PORT/route | file.html> --width 390 --height 844
```

- **Zero horizontal overflow:** `documentElement.scrollWidth <= innerWidth`.
- **Tap target floor (WCAG 2.2 SC 2.5.8):** Interactive controls measure at least `24x24` CSS pixels (`>=36px` preferred on touch).
- **Computed sRGB / `oklch` contrast (WCAG 2.1 AA):** `>= 4.5:1` on normal text and `>= 3.0:1` on large text (`>=24px` or `>=18.66px` bold), measured through `1x1` Canvas compositing over real ancestor backgrounds.

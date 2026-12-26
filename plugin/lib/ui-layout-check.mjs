import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { validatePublicUrl } from "./prior-art-sweep.mjs";
import { readProcessStartTicks, safeStopPid } from "./process-safety.mjs";

const USAGE =
  "usage: ui-layout-check.mjs <url-or-html-file> [--width <px>] [--height <px>] [--within <css>] [--tma] [--chrome <bin>] [--json]\n       ui-layout-check.mjs --session <agent-browser session> [--within <css>] [--tma] [--json] | --help\nexit: 0 nothing to repair, 1 at least one [FAIL], 2 not measured";
const SESSION_NAME = /^[\p{L}\p{N}_-]+$/u;
const MAX_PER_KIND = 8;
const WIDEST_PHONE = 600;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

export const WCAG_CRITERIA_MAP = Object.freeze({
  "missing-html-lang": { criterion: "3.1.1", level: "A", title: "Language of Page" },
  "missing-img-alt": { criterion: "1.1.1", level: "A", title: "Non-text Content" },
  "low-contrast": { criterion: "1.4.3", level: "AA", title: "Contrast (Minimum)" },
  "unlabeled-control": { criterion: "4.1.2", level: "A", title: "Name, Role, Value" },
  "invalid-aria-ref": { criterion: "4.1.2", level: "A", title: "Name, Role, Value" },
  "duplicate-id": { criterion: "1.3.1", level: "A", title: "Info and Relationships" },
  "skipped-heading-level": { criterion: "1.3.1", level: "A", title: "Info and Relationships" },
  "positive-tabindex": { criterion: "2.4.3", level: "A", title: "Focus Order" },
  "focus-outline-suppressed": { criterion: "2.4.7", level: "AA", title: "Focus Visible" },
  "keyboard-trap": { criterion: "2.1.2", level: "A", title: "No Keyboard Trap" },
  "small-tap-target": { criterion: "2.5.8", level: "AA", title: "Target Size (Minimum)" },
  "crowded-tap-target": { criterion: "2.5.8", level: "AA", title: "Target Size (Minimum)" },
  "horizontal-overflow": { criterion: "1.4.10", level: "AA", title: "Reflow" },
  "clipped-text": { criterion: "1.4.4", level: "AA", title: "Resize Text" },
});

export function summarizeWcagAudit(result) {
  const issues = Array.isArray(result?.issues) ? result.issues : [];
  const byCriterion = {};
  for (const iss of issues) {
    const meta = WCAG_CRITERIA_MAP[iss?.kind] ?? { criterion: "other", level: "AA", title: iss?.kind || "unknown" };
    const key = `${meta.criterion} (${meta.level}) ${meta.title}`;
    byCriterion[key] = (byCriterion[key] ?? 0) + 1;
  }
  return {
    ok: Boolean(result?.ok),
    totalIssues: issues.length,
    byCriterion,
  };
}

const CHROME_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export function findChromeBinary() {
  for (const bin of CHROME_CANDIDATES) {
    if (existsSync(bin)) return bin;
  }
  for (const cmd of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const res = spawnSync("which", [cmd], { encoding: "utf8" });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim().split("\n")[0];
  }
  return null;
}

function srgbChannelToLinear(c255) {
  const s = Math.max(0, Math.min(255, Number(c255) || 0)) / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([r, g, b]) {
  return 0.2126 * srgbChannelToLinear(r) + 0.7152 * srgbChannelToLinear(g) + 0.0722 * srgbChannelToLinear(b);
}

export function blendRgba(fg, bg) {
  const fa = Math.max(0, Math.min(1, Number(fg[3] ?? 1)));
  const ba = Math.max(0, Math.min(1, Number(bg[3] ?? 1)));
  const outA = fa + ba * (1 - fa);
  if (outA <= 0) return [255, 255, 255, 1];
  const r = (fg[0] * fa + bg[0] * ba * (1 - fa)) / outA;
  const g = (fg[1] * fa + bg[1] * ba * (1 - fa)) / outA;
  const b = (fg[2] * fa + bg[2] * ba * (1 - fa)) / outA;
  return [r, g, b, outA];
}

export function computeWcagContrast(fgRgba, bgRgba) {
  const effectiveBg = blendRgba(bgRgba, [255, 255, 255, 1]);
  const effectiveFg = blendRgba(fgRgba, effectiveBg);
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(effectiveBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const WHAT_SHOWS = `
  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const boxless = el.shadowRoot && getComputedStyle(el).display === "contents";
    if (!boxless && (el.getClientRects().length === 0 || el.checkVisibility?.() === false)) return false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute("hidden")) return false;
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) <= 0) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  function onlyForReaders(el) {
    for (let cur = el; cur; cur = cur.parentElement) {
      const st = getComputedStyle(cur);
      if (st.clip !== "auto" || /^inset\\(([5-9]\\d|100)%/.test(st.clipPath)) return true;
    }
    return false;
  }
  function speaks(node) {
    return Array.from(node.childNodes).some((child) => child.nodeType === 3 && child.nodeValue.trim());
  }
  function showsInShadow(el) {
    return Boolean(el.shadowRoot) && (speaks(el.shadowRoot) || Array.from(el.shadowRoot.children).some(shows));
  }
  function box(el) {
    if (!speaks(el) || getComputedStyle(el).overflow !== "visible") return el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  }
  const scrolls = (el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth;
  function scrolledPast(el, st) {
    const runs = [st.direction, st.flexDirection, st.writingMode].join(" ");
    return {
      x: el.scrollLeft + (/rtl|row-reverse|-rl$/.test(runs) ? el.scrollWidth - el.clientWidth : 0),
      y: el.scrollTop + (/column-reverse/.test(runs) ? el.scrollHeight - el.clientHeight : 0),
    };
  }
  function withinReach(el, part) {
    const page = document.scrollingElement || document.documentElement;
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.assignedSlot ?? cur.parentElement ?? cur.getRootNode().host) {
      const st = getComputedStyle(cur);
      if (cur !== el && cur !== page && /auto|scroll/.test(st.overflow) && scrolls(cur) && (cur !== document.body || getComputedStyle(document.documentElement).overflow !== "visible")) {
        const frame = cur.getBoundingClientRect();
        const past = scrolledPast(cur, st);
        if (part.right + past.x <= frame.left || part.bottom + past.y <= frame.top) return false;
        part = frame;
      }
      if (st.position === "fixed" && !cur.offsetParent) return part.right > 0 && part.bottom > 0 && part.left < page.clientWidth && part.top < page.clientHeight;
    }
    const past = scrolledPast(page, getComputedStyle(document.body));
    return part.right + past.x > 0 && part.bottom + past.y > 0;
  }
  function shows(root) {
    return [root, ...root.querySelectorAll("*")].some((el) => {
      if (!isVisible(el)) return false;
      if (showsInShadow(el)) return true;
      const r = box(el);
      if (r.width <= 1 || r.height <= 1 || !withinReach(el, r)) return false;
      return el.matches("img, svg, canvas, video, iframe, object, button, input, select, textarea") || (speaks(el) && !onlyForReaders(el));
    });
  }`;

export function buildDomAuditExpression({ minTapTargetPx = 24, tma = false, within = null } = {}) {
  const effectiveMinTap = tma ? Math.max(44, Number(minTapTargetPx) || 44) : Math.max(1, Number(minTapTargetPx) || 24);
  const tapLabel = tma ? `${effectiveMinTap}x${effectiveMinTap}px TMA/mobile minimum` : `${effectiveMinTap}x${effectiveMinTap}px WCAG 2.2 minimum`;
  return `(() => {
    const MIN_TAP_PX = ${effectiveMinTap};
    const TAP_LABEL = ${JSON.stringify(tapLabel)};
    const IS_TMA = ${Boolean(tma)};
    const MAX_PER_KIND = ${MAX_PER_KIND};
    const WITHIN = ${JSON.stringify(within)};
    const matches = WITHIN === null ? [document.body] : Array.from(document.querySelectorAll(WITHIN));
    const roots = matches.filter((el) => !matches.some((other) => other !== el && other.contains(el)));
    const frame = document.scrollingElement || document.documentElement;
    const viewport = { width: frame.clientWidth, height: frame.clientHeight };
    if (!matches.length) return { error: "nothing on this page matches --within " + WITHIN };
    const all = (css) => Array.from(document.querySelectorAll(css)).filter((el) => WITHIN === null || roots.some((root) => root.contains(el)));
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
${WHAT_SHOWS}
    function parseCssColor(css) {
      if (!css || css === "transparent" || css === "rgba(0, 0, 0, 0)") return [0, 0, 0, 0];
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "rgba(0,0,0,0)";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], Number((d[3] / 255).toFixed(4))];
    }
    function blend(fg, bg) {
      const fa = fg[3], ba = bg[3];
      const oa = fa + ba * (1 - fa);
      if (oa <= 0) return [255, 255, 255, 1];
      return [
        (fg[0] * fa + bg[0] * ba * (1 - fa)) / oa,
        (fg[1] * fa + bg[1] * ba * (1 - fa)) / oa,
        (fg[2] * fa + bg[2] * ba * (1 - fa)) / oa,
        oa
      ];
    }
    function lin(c) {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }
    function lum(rgb) {
      return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
    }
    function contrast(fg, bg) {
      const l1 = lum(fg), l2 = lum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }
    function effectiveBgFor(el) {
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseCssColor(getComputedStyle(cur).backgroundColor);
        if (bg[3] > 0) layers.unshift(bg);
        if (bg[3] >= 0.999) break;
        cur = cur.parentElement;
      }
      let acc = [255, 255, 255, 1];
      for (const layer of layers) acc = blend(layer, acc);
      return acc;
    }
    function selectorOf(el) {
      const id = el.id ? "#" + el.id : "";
      const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
      return (el.tagName.toLowerCase() + id + cls).replace(/\\s+/g, " ").slice(0, 80);
    }
    function tooWide(scroller, edge) {
      const found = [];
      const holders = new Set();
      for (const el of all("body *").reverse()) {
        if (holders.has(el) || el === scroller || !scroller.contains(el) || !isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const width = getComputedStyle(el).overflowX === "visible" ? Math.max(r.width, el.scrollWidth) : r.width;
        if (r.width <= 0 || r.left + width <= edge) continue;
        let held = false;
        for (let up = el.parentElement; up && up !== scroller && !held; up = up.parentElement) held = getComputedStyle(up).overflowX !== "visible" && up.getBoundingClientRect().right <= edge;
        if (held) continue;
        found.unshift(el);
        for (let up = el.parentElement; up; up = up.parentElement) holders.add(up);
      }
      return found;
    }
    function hasOwnHeight(el) {
      const bottom = Math.max(...Array.from(el.children, (child) => child.getBoundingClientRect().bottom));
      return el.scrollHeight > el.clientHeight + 1 || bottom + parseFloat(getComputedStyle(el).paddingBottom) < el.getBoundingClientRect().bottom - 20;
    }
    function runsSideways(el) {
      let track = el;
      while (track.children.length === 1) track = track.children[0];
      const [first, ...rest] = Array.from(track.children).filter(isVisible).map((child) => child.getBoundingClientRect());
      const edge = el.getBoundingClientRect().left + el.clientWidth - el.scrollLeft;
      const beside = rest.filter((r) => r.top < first.bottom && r.bottom > first.top);
      return beside.some((r) => r.left >= edge - 1) && (first.right <= edge + 1 || beside.every((r) => Math.abs(r.width - first.width) <= 1));
    }
    function moved(st) {
      return [st.transform, st.translate, st.scale, st.rotate].some((value) => value && value !== "none");
    }
    function pulledBy(st, from, to) {
      const most = (values) => Math.max(0, ...values.map((value) => value || 0));
      const margin = (side) => -parseFloat(st["margin" + side[0].toUpperCase() + side.slice(1)]);
      return most([margin(from), margin(to)]) + (st.position === "relative" ? most([from, to].map((side) => Math.abs(parseFloat(st[side])))) : 0);
    }
    function painted(st) {
      return parseCssColor(st.backgroundColor)[3] > 0 || st.backgroundImage !== "none" || ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(st["border" + side + "Width"]) > 0);
    }
    function movesSideways(el) {
      for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(cur).overflowX)) return cur.scrollWidth > cur.clientWidth + 1 && el.getBoundingClientRect().width > cur.clientWidth * 0.9;
      }
      return false;
    }
    function longestWord(el) {
      if (/nowrap|^pre$/.test(getComputedStyle(el).whiteSpace)) return 0;
      let width = 0;
      for (const child of el.childNodes) {
        if (child.nodeType !== 3) continue;
        for (const word of child.nodeValue.matchAll(/\\S{12,}/g)) {
          const range = document.createRange();
          range.setStart(child, word.index);
          range.setEnd(child, word.index + word[0].length);
          width = Math.max(width, range.getBoundingClientRect().width);
        }
      }
      return width;
    }
    function touches(el, box, rects) {
      const b = box.getBoundingClientRect();
      const past = rects.filter((r) => Math.max(b.left - r.left, r.right - b.right) > 1.5 || Math.max(b.top - r.top, r.bottom - b.bottom) > r.height / 4);
      if (!past.length) return false;
      for (let cur = el, up = 0; cur.parentElement && cur !== document.body && up < 3; cur = cur.parentElement, up += 1) {
        for (const other of cur.parentElement.children) {
          if (other === cur) continue;
          const o = other.getBoundingClientRect();
          if (o.left <= b.left && o.right >= b.right && o.top <= b.top && o.bottom >= b.bottom) continue;
          if (past.some((r) => r.right > o.left + 1 && r.left < o.right - 1 && r.bottom > o.top + 2 && r.top < o.bottom - 2) && isVisible(other)) return true;
        }
      }
      return false;
    }
    function pastScreen(rects, fixed) {
      const by = Math.max(...rects.filter((r) => r.right > 0 && r.left < viewport.width).map((r) => Math.max(-r.left - (fixed ? 0 : window.scrollX), fixed ? r.right - viewport.width : 0)));
      return by > 2 ? { kind: "clipped-text", box: null, by: Math.round(by), way: "across" } : null;
    }
    function misfit(el, rects, isText) {
      const slack = isText ? Math.max(1.5, parseFloat(getComputedStyle(el).fontSize) / 2) : 1.5;
      const pulled = { across: 0, down: 0 };
      const pull = (st) => {
        for (const [way, from, to] of [["across", "left", "right"], ["down", "top", "bottom"]]) pulled[way] = Math.min(24, pulled[way] + pulledBy(st, from, to));
      };
      for (let box = el; box && box !== document.body; box = box.parentElement) {
        const st = getComputedStyle(box);
        const own = box === el;
        if (st.display === "inline" || st.display === "contents") {
          pull(st);
          continue;
        }
        const b = box.getBoundingClientRect();
        if (b.width <= 1 || b.height <= 1 || (st.maskImage && st.maskImage !== "none")) return null;
        const cutsX = /hidden|clip/.test(st.overflowX);
        const cutsY = /hidden|clip/.test(st.overflowY);
        const scrolls = /auto|scroll/.test(st.overflowX + st.overflowY);
        const open = !cutsX && !cutsY && !scrolls;
        const dots = st.textOverflow === "ellipsis" && !open && !/flex|grid/.test(st.display);
        if (isText && ((dots && box.scrollWidth > box.clientWidth + 1) || (st.webkitLineClamp !== "none" && box.scrollHeight > box.clientHeight + 1))) return { kind: "shortened-text", box };
        if ((isText || !own) && (cutsX || cutsY || (open && (painted(st) || (own && touches(el, box, rects)))))) {
          const shown = rects.some((r) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom);
          if (!shown && !open) return null;
          const out = shown && rects.map((r) => ({ across: Math.max(b.left - r.left, r.right - b.right), down: Math.max(b.top - r.top, r.bottom - b.bottom), tall: r.height }))
            .map((o) => ({ across: (open || cutsX) && o.across > (cutsX ? 2 : slack + pulled.across) ? o.across : 0, down: (cutsY || (open && b.height < viewport.height / 2)) && o.down > o.tall / 4 + (cutsY ? 0 : pulled.down) ? o.down : 0 }))
            .find((o) => o.across || o.down);
          if (out && open && movesSideways(box)) return null;
          if (out) return { kind: open ? "outside-box" : "clipped-text", box, by: Math.round(out.across || out.down), way: out.across ? "across" : "down" };
        }
        if (scrolls && !cutsX && isText) {
          const over = longestWord(el) - box.clientWidth;
          return over > slack ? { kind: "outside-box", box, by: Math.round(over), way: "across" } : null;
        }
        if (scrolls) return null;
        if (st.position === "fixed") return moved(st) && box.getAnimations().some((one) => one.playState === "running") ? null : pastScreen(rects, true);
        if (moved(st)) return null;
        if (st.position === "absolute") return fills(rects, box.offsetParent) ? null : cutByHolder(el, box.offsetParent, rects) ?? pastScreen(rects, false);
        pull(st);
      }
      return pastScreen(rects, frame.scrollWidth <= viewport.width + 1);
    }
    function fills(rects, holder) {
      const h = holder?.getBoundingClientRect();
      return Boolean(h) && rects.some((r) => r.left <= h.left && r.right >= h.right && r.top <= h.top && r.bottom >= h.bottom);
    }
    function cutByHolder(el, holder, rects) {
      if (!holder || holder === document.body || !/hidden|clip/.test(getComputedStyle(holder).overflowX) || el.closest("[aria-hidden=true]")) return null;
      const h = holder.getBoundingClientRect();
      const by = Math.max(...rects.filter((r) => r.right > h.left && r.left < h.right && r.bottom > h.top && r.top < h.bottom).map((r) => Math.max(h.left - r.left, r.right - h.right)));
      return by > 2 ? { kind: "clipped-text", box: holder, by: Math.round(by), way: "across" } : null;
    }
    function showsPartsWithoutWords(el, box) {
      const b = box.getBoundingClientRect();
      const inside = (r) => r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let words = 0;
      while (walker.nextNode()) {
        if (!walker.currentNode.nodeValue.trim()) continue;
        words += 1;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        if (Array.from(range.getClientRects()).some(inside)) return false;
      }
      const drawn = ["::before", "::after"].some((side) => !/^(?:none|normal|"")$/.test(getComputedStyle(el, side).content));
      return words > 0 && (drawn || Array.from(el.querySelectorAll("*")).some((part) => {
        const r = part.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && inside(r) && !part.textContent.trim();
      }));
    }
    function reportMisfit(el, rects, text) {
      const found = onlyForReaders(el) || rects.every((r) => r.right <= 0 || r.left >= viewport.width) ? null : misfit(el, rects, text !== null);
      if (!found || (text === null && found.kind === "clipped-text" && found.box && showsPartsWithoutWords(el, found.box))) return;
      const what = text === null ? accessibleName(el) : text;
      const detail = found.kind === "shortened-text" ? "shown cut short with an ellipsis" : "reaches " + found.by + "px " + found.way + (found.kind === "clipped-text" ? ", cut off by " : ", outside ") + (found.box ? selectorOf(found.box) : "the edge of the screen");
      issues.push({ kind: found.kind, selector: selectorOf(el), detail, text: what.replace(/\\s+/g, " ").slice(0, 80) });
    }
    function accessibleName(el) {
      const aria = (el.getAttribute("aria-label") || "").trim();
      if (aria) return aria;
      const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
      if (labelledBy) {
        const joined = labelledBy.split(/\\s+/).map((id) => (document.getElementById(id)?.textContent || "").trim()).filter(Boolean).join(" ");
        if (joined) return joined;
      }
      if (el.labels && el.labels.length) {
        const labelText = Array.from(el.labels).map((l) => (l.innerText || l.textContent || "").trim()).filter(Boolean).join(" ");
        if (labelText) return labelText;
      }
      const tagName = el.tagName.toLowerCase();
      if (tagName === "input") {
        const type = (el.getAttribute("type") || "text").toLowerCase();
        if (type === "submit" || type === "button" || type === "reset") {
          const val = (el.value || "").trim();
          if (val) return val;
        }
        return (el.getAttribute("title") || "").trim();
      }
      if (tagName === "select" || tagName === "textarea") {
        return (el.getAttribute("title") || "").trim();
      }
      const txt = (el.innerText || el.textContent || "").trim();
      if (txt) return txt;
      for (const img of el.querySelectorAll("img[alt]")) {
        const alt = (img.getAttribute("alt") || "").trim();
        if (alt) return alt;
      }
      for (const svg of el.querySelectorAll("svg")) {
        const svgAria = (svg.getAttribute("aria-label") || "").trim();
        if (svgAria) return svgAria;
        const svgTitle = (svg.querySelector("title")?.textContent || "").trim();
        if (svgTitle) return svgTitle;
      }
      return (el.getAttribute("title") || "").trim();
    }
    const issues = [];
    if (!roots.some(shows)) {
      issues.push({ kind: "nothing-rendered", selector: WITHIN ?? "body", detail: "no visible text, picture or control: empty, or still loading" });
    }
    const htmlLang = (document.documentElement.getAttribute("lang") || "").trim();
    if (!htmlLang && WITHIN === null) {
      issues.push({ kind: "missing-html-lang", selector: "html", detail: "document <html> element is missing a non-empty lang attribute (WCAG 3.1.1)" });
    }
    const vw = viewport.width;
    const docScrollW = frame.scrollWidth;
    if (docScrollW > vw + 1) {
      const culprits = tooWide(document.body, vw + 1 - window.scrollX);
      const held = [document.documentElement, document.body].some((el) => /hidden|clip/.test(getComputedStyle(el).overflowX)) ? ", and hiding it on one of html and body does not stop a finger on a phone" : "";
      if (WITHIN === null || culprits.length) issues.push({ kind: "horizontal-overflow", detail: "document scrollWidth " + docScrollW + "px exceeds viewport " + vw + "px" + held, selectors: culprits.slice(0, 5).map(selectorOf) });
    } else {
      for (const el of [document.body, ...document.querySelectorAll("body *")]) {
        if (el.clientWidth < vw * 0.9 || el.clientHeight < viewport.height / 2 || el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX) || !isVisible(el) || !hasOwnHeight(el) || /^(?:x|inline|both)/.test(getComputedStyle(el).scrollSnapType) || runsSideways(el)) continue;
        const culprits = tooWide(el, el.getBoundingClientRect().left + el.clientWidth + 1 - el.scrollLeft);
        if (culprits.every((part) => part.closest("table, pre, code, svg, [role=grid], [role=table], [role=tree]"))) continue;
        issues.push({ kind: "horizontal-overflow", selector: selectorOf(el), detail: "its content is " + el.scrollWidth + "px wide in " + el.clientWidth + "px, so the screen scrolls sideways", selectors: culprits.slice(0, 5).map(selectorOf) });
        break;
      }
    }
    for (const img of all("img")) {
      if (!isVisible(img)) continue;
      if (img.getAttribute("aria-hidden") === "true") continue;
      const role = (img.getAttribute("role") || "").toLowerCase();
      if (role === "presentation" || role === "none") continue;
      if (!img.hasAttribute("alt")) {
        issues.push({ kind: "missing-img-alt", selector: selectorOf(img), detail: "visible <img> is missing an alt attribute (WCAG 1.1.1)" });
      }
    }
    for (const el of all("[tabindex]")) {
      if (!isVisible(el)) continue;
      const ti = parseInt(el.getAttribute("tabindex") || "", 10);
      if (Number.isFinite(ti) && ti > 0) {
        issues.push({ kind: "positive-tabindex", selector: selectorOf(el), detail: "tabindex=" + ti + " disrupts natural keyboard focus order (WCAG 2.4.3)" });
      }
    }
    const idCounts = new Map();
    for (const el of document.querySelectorAll("[id]")) {
      const rawId = (el.getAttribute("id") || "").trim();
      if (!rawId) continue;
      idCounts.set(rawId, (idCounts.get(rawId) || 0) + 1);
    }
    const idsHere = new Set(all("[id]").map((el) => el.getAttribute("id").trim()));
    for (const [idVal, count] of idCounts) {
      if (count > 1 && idsHere.has(idVal)) {
        issues.push({ kind: "duplicate-id", selector: "#" + idVal, detail: "duplicate id='" + idVal + "' appears " + count + " times (WCAG 1.3.1)" });
      }
    }
    for (const el of all("[aria-labelledby], [aria-describedby], [aria-controls], [aria-owns]")) {
      if (!isVisible(el)) continue;
      for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls", "aria-owns"]) {
        const val = (el.getAttribute(attr) || "").trim();
        if (!val) continue;
        const missing = val.split(/\\s+/).filter((refId) => refId && !document.getElementById(refId));
        if (missing.length) {
          issues.push({ kind: "invalid-aria-ref", selector: selectorOf(el), detail: attr + " references missing id(s): " + missing.join(", ") + " (WCAG 4.1.2)" });
        }
      }
    }
    let prevHeadingLevel = 0;
    for (const h of all("h1, h2, h3, h4, h5, h6")) {
      if (!isVisible(h)) continue;
      const lvl = Number(h.tagName.slice(1));
      if (prevHeadingLevel > 0 && lvl > prevHeadingLevel + 1) {
        issues.push({ kind: "skipped-heading-level", selector: selectorOf(h), detail: "heading jumps from h" + prevHeadingLevel + " to h" + lvl + " (WCAG 1.3.1)" });
      }
      prevHeadingLevel = lvl;
    }
    for (const dlg of all('dialog[open], [role="dialog"], [aria-modal="true"]')) {
      if (!isVisible(dlg)) continue;
      const focusables = Array.from(dlg.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, summary, [contenteditable]:not([contenteditable="false"]), [tabindex]')).filter((el) => {
        if (!isVisible(el)) return false;
        if (el.matches(":disabled")) return false;
        const ti = el.hasAttribute("tabindex") ? parseInt(el.getAttribute("tabindex") || "", 10) : 0;
        return !Number.isFinite(ti) || ti >= 0;
      });
      if (focusables.length === 0) {
        issues.push({ kind: "keyboard-trap", selector: selectorOf(dlg), detail: "visible modal/dialog has zero focusable escape or dismiss controls (WCAG 2.1.2)" });
      }
    }
    const interactiveRects = [];
    for (const el of all('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [tabindex="0"]')) {
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) {
        interactiveRects.push({ el, r });
        if (getComputedStyle(el).display !== "inline") reportMisfit(el, [r], null);
        if (r.width < MIN_TAP_PX || r.height < MIN_TAP_PX) {
          issues.push({ kind: "small-tap-target", selector: selectorOf(el), detail: Math.round(r.width) + "x" + Math.round(r.height) + "px (< " + TAP_LABEL + ")" });
        }
      }
      const tag = el.tagName.toLowerCase();
      if ((tag === "button" || tag === "a" || tag === "input" || tag === "select" || tag === "textarea" || el.getAttribute("role") === "button") && !accessibleName(el)) {
        issues.push({ kind: "unlabeled-control", selector: selectorOf(el), detail: "interactive control has no accessible name (WCAG 4.1.2)" });
      }
    }
    if (IS_TMA) {
      for (let i = 0; i < interactiveRects.length; i += 1) {
        for (let j = i + 1; j < interactiveRects.length; j += 1) {
          const a = interactiveRects[i].r;
          const b = interactiveRects[j].r;
          const dx = Math.max(0, Math.max(b.left - a.right, a.left - b.right));
          const dy = Math.max(0, Math.max(b.top - a.bottom, a.top - b.bottom));
          const gap = Math.hypot(dx, dy);
          if (gap < 8) {
            issues.push({ kind: "crowded-tap-target", selector: selectorOf(interactiveRects[i].el), detail: "adjacent tap targets separated by " + Math.round(gap) + "px (< 8px TMA spacing)" });
            break;
          }
        }
      }
    }
    const withText = roots.flatMap((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found = [];
      while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) found.push(walker.currentNode);
      return found;
    });
    const checkedEls = new Set();
    for (const node of withText) {
      const el = node.parentElement;
      if (!el || checkedEls.has(el)) continue;
      checkedEls.add(el);
      if (!isVisible(el)) continue;
      const st = getComputedStyle(el);
      const bg = effectiveBgFor(el);
      const fgRaw = parseCssColor(st.color);
      const fg = blend(fgRaw, bg);
      const ratio = contrast(fg, bg);
      const px = parseFloat(st.fontSize) || 16;
      const bold = (parseInt(st.fontWeight, 10) || 400) >= 700;
      const minRatio = px >= 24 || (px >= 18.66 && bold) ? 3.0 : 4.5;
      if (ratio < minRatio) {
        issues.push({ kind: "low-contrast", selector: selectorOf(el), ratio: Math.floor(ratio * 100) / 100, required: minRatio, text: node.nodeValue.trim().slice(0, 50) });
      }
      if (el.closest("svg")) continue;
      const own = Array.from(el.childNodes).filter((child) => child.nodeType === 3 && child.nodeValue.trim());
      const lines = own.flatMap((child) => {
        const range = document.createRange();
        range.selectNodeContents(child);
        return Array.from(range.getClientRects());
      });
      reportMisfit(el, lines, own.map((child) => child.nodeValue.trim()).join(" "));
    }
    const counts = {};
    const kept = issues.filter((issue) => (counts[issue.kind] = (counts[issue.kind] || 0) + 1) <= MAX_PER_KIND);
    const frames = all("iframe").filter((el) => isVisible(el) && el.clientWidth > 40 && el.clientHeight > 40).length;
    const widgets = all("*").filter((el) => el.shadowRoot && isVisible(el) && showsInShadow(el)).length;
    const notRead = [frames && frames + " iframe(s)", widgets && widgets + " web component(s)"].filter(Boolean).join(", ");
    const text = withText.filter((node) => isVisible(node.parentElement)).slice(0, 12).map((node) => node.nodeValue.trim()).join(" ").replace(/\\s+/g, " ").slice(0, 80);
    return { viewport, starts: text, ...(WITHIN === null ? {} : { matched: matches.length }), ...(notRead ? { notRead } : {}), issues: kept, counts };
  })()`;
}

const SETTLE_EXPRESSION = `(async () => {${WHAT_SHOWS}
  const showsYet = () => Boolean(document.body && shows(document.body));
  const size = () => {
    const page = document.documentElement;
    const places = page.scrollWidth > page.clientWidth + 1 ? Array.from(document.querySelectorAll("body *"), (el) => el.getBoundingClientRect().left) : [];
    return [document.getElementsByTagName("*").length, page.scrollWidth, page.scrollHeight, ...places].join(" ");
  };
  const start = performance.now();
  let last = size();
  let since = start;
  while (performance.now() - start < (showsYet() ? 2000 : 3000) && (performance.now() - since < 300 || !showsYet())) {
    await new Promise((done) => setTimeout(done, 50));
    const now = size();
    if (now !== last) [last, since] = [now, performance.now()];
  }
  await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 1000))]);
  return true;
})()`;

const PHONE_WIDTH_EXPRESSION = `(() => {
  const last = (name) => Array.from(document.querySelectorAll('meta[name="' + name + '" i][content]')).at(-1)?.content;
  const tag = last("viewport") ?? (last("HandheldFriendly") ? "width=device-width" : "");
  const width = parseFloat(/width\\s*=\\s*([\\d.]+)/i.exec(tag)?.[1]);
  return width || (/width|initial-scale/i.test(tag) ? document.documentElement.clientWidth : 980);
})()`;

const laidOutWide = (width, screen) => new Error(`the page is laid out ${Math.round(width)}px wide in a window of ${screen}px: its viewport meta tag is missing or asks for that width, so a phone shows it small`);

function plainAddress(href) {
  const at = URL.canParse(href) ? new URL(href) : null;
  return at && /^(?:https?|file):$/.test(at.protocol) ? `${at.protocol}//${at.host}${at.pathname}` : (at?.protocol ?? "");
}

const withoutFault = (issues) => issues.every((issue) => issue.kind === "shortened-text");

function readAudit(found, where, error) {
  if (Array.isArray(found?.issues)) return found;
  throw new Error(found?.error ?? `the page check did not run ${where}: ${String(error ?? "no result").split("\n")[0].slice(0, 200)}`);
}

export function auditSession(session, { tma = false, minTapTargetPx = 24, within = null } = {}) {
  if (!SESSION_NAME.test(session)) throw new Error("--session takes the name of an agent-browser session: letters, digits, - and _");
  const ask = (args, input) => {
    const res = spawnSync("agent-browser", ["--json", ...args], { input, encoding: "utf8", timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
    if (res.error) throw new Error(res.error.code === "ENOENT" ? "--session needs agent-browser on PATH" : `agent-browser: ${res.error.message}`);
    try {
      return JSON.parse(res.stdout);
    } catch {
      throw new Error(`agent-browser gave no JSON answer (exit ${res.status})`);
    }
  };
  if (!ask(["session", "list"]).data?.sessions?.includes(session)) throw new Error(`no agent-browser session named ${session} is open; open the screen in it first`);
  const reply = ask(["--session", session, "eval", "--stdin"], `(async () => { await ${SETTLE_EXPRESSION}; return { ...${buildDomAuditExpression({ minTapTargetPx, tma, within })}, phoneWidth: ${PHONE_WIDTH_EXPRESSION} }; })()`);
  if (/^(?:about|chrome-error):/.test(reply.data?.origin ?? "")) throw new Error(`session ${session} shows an empty page or one that did not load; open the screen in it again`);
  const { phoneWidth, ...found } = readAudit(reply.data?.result, `in session ${session}`, reply.error);
  if (tma && found.viewport.width > WIDEST_PHONE) throw new Error(`the window of session ${session} is ${found.viewport.width}px wide, and --tma measures a phone screen; run \`agent-browser --session ${session} set viewport 390 844\` first`);
  if (tma && phoneWidth > WIDEST_PHONE) throw laidOutWide(phoneWidth, found.viewport.width);
  return { ok: withoutFault(found.issues), targetUrl: plainAddress(reply.data.origin), tma, keyboard: "not checked in a session", ...found };
}

function sendCdp(ws, id, method, params = {}, timeoutMs = 10000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      ws.removeEventListener("close", onClose);
      ws.removeEventListener("error", onErr);
    };
    const timer = setTimeout(() => {
      cleanup();
      rejectPromise(new Error(`CDP timeout waiting for ${method}`));
    }, timeoutMs);
    const onClose = () => {
      cleanup();
      rejectPromise(new Error(`CDP WebSocket closed during ${method}`));
    };
    const onErr = () => {
      cleanup();
      rejectPromise(new Error(`CDP WebSocket error during ${method}`));
    };
    const onMsg = (ev) => {
      let data;
      try {
        data = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (data.id !== id) return;
      cleanup();
      if (data.error) rejectPromise(new Error(data.error.message || JSON.stringify(data.error)));
      else resolvePromise(data.result);
    };
    ws.addEventListener("message", onMsg);
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onErr);
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (err) {
      cleanup();
      rejectPromise(err);
    }
  });
}

export async function resolveTargetSpec(targetArg, cwd = process.cwd()) {
  const raw = String(targetArg ?? "").trim();
  if (/^file:\/\//i.test(raw)) {
    return { url: raw, mode: "file", hostRules: null };
  }
  if (/^https?:\/\//i.test(raw)) {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") {
      return { url: parsed.toString(), mode: "loopback", hostRules: null };
    }
    if (parsed.protocol !== "https:") throw new Error("remote UI audit URLs must use https:// (or localhost/127.0.0.1/[::1])");
    const { address } = await validatePublicUrl(parsed.toString());
    return { url: parsed.toString(), mode: "remote", hostRules: `MAP ${parsed.hostname} ${address},EXCLUDE localhost` };
  }
  const abs = resolve(cwd, raw);
  if (!existsSync(abs) || !statSync(abs).isFile() || !/\.(?:html?|xhtml)$/i.test(abs)) {
    throw new Error(`local UI target must be an existing .html file: ${abs}`);
  }
  return { url: pathToFileURL(abs).href, mode: "file", hostRules: null };
}

export async function auditUrlWithCdp(targetInput, { chromeBin = findChromeBinary(), viewportWidth = 1280, viewportHeight = 800, timeoutMs = 15000, tma = false, minTapTargetPx = 24, within = null } = {}) {
  if (!chromeBin || !existsSync(chromeBin)) throw new Error("no Chrome/Chromium binary found for headless UI audit");
  const targetSpec = typeof targetInput === "string" ? await resolveTargetSpec(targetInput) : targetInput;
  const targetUrl = targetSpec.url;
  let profileScratch = null;
  let child = null;
  let chromeStartTicks = null;
  const killChrome = () => {
    try {
      if (child?.pid && chromeStartTicks) safeStopPid(child.pid, chromeStartTicks, { signal: "SIGKILL" });
      else child?.kill("SIGKILL");
    } catch {}
  };
  const stopHalfway = async (signal) => {
    killChrome();
    await Promise.race([exited, new Promise((done) => setTimeout(done, 3000))]);
    if (profileScratch) rmSync(profileScratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    process.kill(process.pid, signal);
  };
  for (const signal of STOP_SIGNALS) process.once(signal, stopHalfway);
  profileScratch = mkdtempSync(join(tmpdir(), "tedy-cdp-"));
  const socketFits = join(profileScratch, "org.chromium.Chromium.XXXXXX", "SingletonSocket").length < 108;
  child = spawn(
    chromeBin,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileScratch}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-extensions",
      ...(targetSpec.hostRules ? [`--host-resolver-rules=${targetSpec.hostRules}`] : []),
      `--window-size=${viewportWidth},${viewportHeight}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...(socketFits && { TMPDIR: profileScratch }) } },
  );
  chromeStartTicks = child.pid ? readProcessStartTicks(child.pid) : null;
  const exited = new Promise((r) => child.once("close", (code, sig) => r({ code, sig })));

  let ws = null;
  try {
    const port = await new Promise((resolvePort, rejectPort) => {
      let stderr = "";
      const timer = setTimeout(() => rejectPort(new Error("timed out waiting for Chrome DevTools port")), timeoutMs);
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
        const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
        if (m) {
          clearTimeout(timer);
          resolvePort(Number(m[1]));
        }
      });
      child.once("error", (err) => {
        clearTimeout(timer);
        rejectPort(err);
      });
      exited.then(({ code, sig }) => {
        clearTimeout(timer);
        rejectPort(new Error(`Chrome exited early (${code ?? sig ?? "unknown"})${stderr.trim() ? `: ${stderr.trim().slice(0, 160)}` : ""}`));
      });
    });

    let wsUrl = null;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !wsUrl) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
        const list = await res.json();
        const page = Array.isArray(list) ? list.find((item) => item.type === "page" && item.webSocketDebuggerUrl) : null;
        if (page) wsUrl = page.webSocketDebuggerUrl;
      } catch {}
      if (!wsUrl) await new Promise((r) => setTimeout(r, 60));
    }
    if (!wsUrl) throw new Error("could not attach to Chrome page target");

    ws = new WebSocket(wsUrl);
    await new Promise((resOpen, rejOpen) => {
      ws.addEventListener("open", resOpen, { once: true });
      ws.addEventListener("error", rejOpen, { once: true });
    });

    let seq = 1;
    if (targetSpec.mode === "file" || targetSpec.mode === "remote") {
      ws.addEventListener("message", async (ev) => {
        let msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.method !== "Fetch.requestPaused") return;
        const requestId = msg.params?.requestId;
        const reqUrl = String(msg.params?.request?.url ?? "");
        if (!requestId) return;
        let allow = false;
        if (targetSpec.mode === "file") {
          allow = /^(?:file|data|blob|about):/i.test(reqUrl);
        } else if (/^(?:data|blob|about):/i.test(reqUrl)) {
          allow = true;
        } else if (/^https:\/\//i.test(reqUrl)) {
          try {
            await validatePublicUrl(reqUrl);
            allow = true;
          } catch {
            allow = false;
          }
        }
        try {
          if (allow) ws.send(JSON.stringify({ id: seq++, method: "Fetch.continueRequest", params: { requestId } }));
          else ws.send(JSON.stringify({ id: seq++, method: "Fetch.failRequest", params: { requestId, errorReason: "BlockedByClient" } }));
        } catch {}
      });
      await sendCdp(ws, seq++, "Fetch.enable", { patterns: [{ urlPattern: "*" }] }, timeoutMs);
    }

    await sendCdp(ws, seq++, "Page.enable", {}, timeoutMs);
    await sendCdp(ws, seq++, "Emulation.setDeviceMetricsOverride", {
      width: viewportWidth,
      height: viewportHeight,
      deviceScaleFactor: 1,
      mobile: viewportWidth <= 480,
    }, timeoutMs);
    const navRes = await sendCdp(ws, seq++, "Page.navigate", { url: targetUrl }, timeoutMs);
    if (navRes?.errorText) throw new Error(`${targetUrl} did not load: ${navRes.errorText}`);

    const settle = async () => {
      const readyDeadline = Date.now() + timeoutMs;
      while (Date.now() < readyDeadline) {
        const st = await sendCdp(ws, seq++, "Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, timeoutMs);
        if (st?.result?.value === "complete") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return sendCdp(ws, seq++, "Runtime.evaluate", { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true }, timeoutMs).then(
        () => true,
        (err) => {
          if (/target navigated/.test(err.message)) return false;
          throw err;
        },
      );
    };
    if (!(await settle()) && !(await settle())) throw new Error("the page moved on to another address twice while it was measured; open the last one, or measure it in a session");

    const landRes = await sendCdp(ws, seq++, "Runtime.evaluate", { expression: '[location.href, performance.getEntriesByType("navigation")[0]?.responseStatus ?? 0]', returnByValue: true }, timeoutMs);
    const [landedHref, status] = landRes?.result?.value ?? ["", 0];
    if (landedHref.startsWith("chrome-error://")) throw new Error(`${targetUrl} led to an address that did not load`);
    if (status >= 400) throw new Error(`${targetUrl} answered with status ${status}, so this may not be the screen; to measure it all the same, open it in a session`);
    const landedOn = plainAddress(landedHref);

    const evalRes = await sendCdp(ws, seq++, "Runtime.evaluate", {
      expression: buildDomAuditExpression({ minTapTargetPx, tma, within }),
      returnByValue: true,
    }, timeoutMs);
    const val = readAudit(evalRes?.result?.value, `on ${targetUrl}`, evalRes?.exceptionDetails?.exception?.description);
    if (viewportWidth <= 480 && val.viewport.width > WIDEST_PHONE) throw laidOutWide(val.viewport.width, viewportWidth);
    const prepFocusRes = await sendCdp(ws, seq++, "Runtime.evaluate", {
      expression: `(() => {
        if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === "function") document.activeElement.blur();
        function visibleNode(el) {
          if (!el || el.nodeType !== 1 || el.getClientRects().length === 0) return false;
          let cur = el;
          while (cur && cur.nodeType === 1) {
            if (cur.hasAttribute("hidden")) return false;
            const st = getComputedStyle(cur);
            if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) <= 0) return false;
            cur = cur.parentElement;
          }
          return true;
        }
        const nodes = Array.from(document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, summary, [contenteditable]:not([contenteditable="false"]), [tabindex]')).filter((el) => {
          if (!visibleNode(el) || el.matches(":disabled")) return false;
          const ti = el.hasAttribute("tabindex") ? parseInt(el.getAttribute("tabindex") || "", 10) : 0;
          return !Number.isFinite(ti) || ti >= 0;
        });
        const wm = new WeakMap();
        for (const el of nodes) {
          const st = getComputedStyle(el);
          wm.set(el, { boxShadow: st.boxShadow, borderColor: st.borderColor, backgroundColor: st.backgroundColor });
        }
        window.__tedyUnfocused = wm;
        return nodes.length;
      })()`,
      returnByValue: true,
    }, timeoutMs);
    const focusableCount = Number(prepFocusRes?.result?.value ?? 0);
    const keyboardIssues = [];
    if (focusableCount >= 1) {
      const seenActive = [];
      const reportedFocus = new Set();
      const maxTabs = Math.min(Math.max(focusableCount + 3, 4), 14);
      for (let step = 0; step < maxTabs; step += 1) {
        await sendCdp(ws, seq++, "Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }, timeoutMs);
        await sendCdp(ws, seq++, "Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }, timeoutMs);
        const probeRes = await sendCdp(ws, seq++, "Runtime.evaluate", {
          expression: `(() => {
            const el = document.activeElement;
            if (!el || el === document.body || el === document.documentElement) return { key: "", selector: "", suppressed: false };
            const id = el.id ? "#" + el.id : "";
            const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
            const selector = el.tagName.toLowerCase() + id + cls;
            const key = selector + "::" + Array.from(document.querySelectorAll("*")).indexOf(el);
            const after = getComputedStyle(el);
            const before = window.__tedyUnfocused ? window.__tedyUnfocused.get(el) : null;
            const transparentOutline = after.outlineColor === "transparent" || /^rgba\\([^)]+,\\s*0(?:\\.0+)?\\)$/.test(after.outlineColor || "");
            const noOutline = after.outlineStyle === "none" || parseFloat(after.outlineWidth || "0") === 0 || transparentOutline;
            const sameVisual = before && after.boxShadow === before.boxShadow && after.borderColor === before.borderColor && after.backgroundColor === before.backgroundColor;
            return { key, selector, suppressed: Boolean(noOutline && sameVisual) };
          })()`,
          returnByValue: true,
        }, timeoutMs);
        const info = probeRes?.result?.value ?? { key: "", selector: "", suppressed: false };
        seenActive.push(info.key);
        if (info.suppressed && info.key && !reportedFocus.has(info.key)) {
          reportedFocus.add(info.key);
          keyboardIssues.push({
            kind: "focus-outline-suppressed",
            selector: info.selector,
            detail: "keyboard-focused control shows no visible outline or focus style change (WCAG 2.4.7)",
          });
        }
      }
      if (focusableCount >= 2 && seenActive.length >= 3) {
        for (let i = 0; i <= seenActive.length - 3; i += 1) {
          if (seenActive[i] && seenActive[i] === seenActive[i + 1] && seenActive[i + 1] === seenActive[i + 2]) {
            keyboardIssues.push({
              kind: "keyboard-trap",
              selector: seenActive[i].split("::")[0],
              detail: "Tab navigation stayed stuck on the same element across 3 consecutive presses despite multiple focusable controls (WCAG 2.1.2)",
            });
            break;
          }
        }
      }
      await sendCdp(ws, seq++, "Runtime.evaluate", { expression: "delete window.__tedyUnfocused; true", returnByValue: true }, timeoutMs);
    }
    const allIssues = [...val.issues, ...keyboardIssues];
    const counts = { ...val.counts };
    for (const { kind } of keyboardIssues) counts[kind] = (counts[kind] ?? 0) + 1;
    return { ok: withoutFault(allIssues), targetUrl, ...(landedOn !== plainAddress(targetUrl) && { landedOn }), tma, ...val, counts, issues: allIssues };
  } finally {
    try {
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    } catch {}
    killChrome();
    await exited;
    rmSync(profileScratch, { recursive: true, force: true });
    for (const signal of STOP_SIGNALS) process.off(signal, stopHalfway);
  }
}

export async function auditHtmlFile(filePath, opts = {}) {
  const spec = await resolveTargetSpec(filePath, opts.cwd);
  return auditUrlWithCdp(spec, opts);
}

export async function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  let target = "";
  let viewportWidth = null;
  let viewportHeight = null;
  let chromeBin;
  let json = false;
  let tma = false;
  let session;
  let within = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--width" && argv[i + 1]) viewportWidth = Number(argv[++i]);
    else if (a.startsWith("--width=")) viewportWidth = Number(a.slice(8));
    else if (a === "--height" && argv[i + 1]) viewportHeight = Number(argv[++i]);
    else if (a.startsWith("--height=")) viewportHeight = Number(a.slice(9));
    else if (a === "--chrome" && argv[i + 1]) chromeBin = argv[++i];
    else if (a.startsWith("--chrome=")) chromeBin = a.slice(9);
    else if (a === "--session" && argv[i + 1]) session = argv[++i];
    else if (a.startsWith("--session=")) session = a.slice(10);
    else if (a === "--within" && argv[i + 1]) within = argv[++i];
    else if (a.startsWith("--within=")) within = a.slice(9);
    else if (a === "--tma") tma = true;
    else if (a === "--json") json = true;
    else if (!a.startsWith("-") && !target) target = a;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  const finalWidth = viewportWidth ?? (tma ? 390 : 1280);
  const finalHeight = viewportHeight ?? (tma ? 844 : 800);
  const ownWindow = target || viewportWidth !== null || viewportHeight !== null || chromeBin !== undefined;
  if (session === undefined ? !target : ownWindow) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (!Number.isFinite(finalWidth) || finalWidth < 200 || !Number.isFinite(finalHeight) || finalHeight < 200) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const res = session === undefined
    ? await auditUrlWithCdp(await resolveTargetSpec(target, cwd), { chromeBin, viewportWidth: finalWidth, viewportHeight: finalHeight, tma, within })
    : auditSession(session, { tma, within });
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } else {
    for (const iss of res.issues) {
      process.stdout.write(`[${withoutFault([iss]) ? "NOTICED" : "FAIL"}] ${iss.kind}${iss.selector ? ` (${iss.selector})` : ""}: ${iss.detail ? `${iss.detail}${iss.text ? ` · "${iss.text}"` : ""}` : `contrast ${iss.ratio}:1 < ${iss.required}:1 on "${iss.text}"`}\n`);
    }
    if (res.ok) process.stdout.write(`ui-layout-check (${res.viewport.width}x${res.viewport.height}): clean on ${res.landedOn ? `${res.landedOn}, where ${res.targetUrl} led` : res.targetUrl}${res.notRead ? `; not read: ${res.notRead}` : ""}\n`);
  }
  return res.ok ? 0 : 1;
}

export function run(argv = process.argv.slice(2)) {
  main(argv).then(
    (code) => exitAfterOutput(code),
    (err) => {
      process.stderr.write(`ui-layout-check: ${err.message}\n`);
      exitAfterOutput(2);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

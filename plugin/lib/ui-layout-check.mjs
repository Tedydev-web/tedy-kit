import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { validatePublicUrl } from "./prior-art-sweep.mjs";
import { readProcessStartTicks, safeStopPid } from "./process-safety.mjs";

const USAGE =
  "usage: ui-layout-check.mjs <url-or-html-file> [--width <px>] [--height <px>] [--tma] [--chrome <bin>] [--json] | --help";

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

export function buildDomAuditExpression({ minTapTargetPx = 24, tma = false } = {}) {
  const effectiveMinTap = tma ? Math.max(44, Number(minTapTargetPx) || 44) : Math.max(1, Number(minTapTargetPx) || 24);
  const tapLabel = tma ? `${effectiveMinTap}x${effectiveMinTap}px TMA/mobile minimum` : `${effectiveMinTap}x${effectiveMinTap}px WCAG 2.2 minimum`;
  return `(() => {
    const MIN_TAP_PX = ${effectiveMinTap};
    const TAP_LABEL = ${JSON.stringify(tapLabel)};
    const IS_TMA = ${Boolean(tma)};
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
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
      return el.tagName.toLowerCase() + id + cls;
    }
    function isVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.getClientRects().length === 0) return false;
      let cur = el;
      while (cur && cur.nodeType === 1) {
        if (cur.hasAttribute("hidden")) return false;
        const st = getComputedStyle(cur);
        if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse" || Number(st.opacity) <= 0) return false;
        cur = cur.parentElement;
      }
      return true;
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
    const htmlLang = (document.documentElement.getAttribute("lang") || "").trim();
    if (!htmlLang) {
      issues.push({ kind: "missing-html-lang", selector: "html", detail: "document <html> element is missing a non-empty lang attribute (WCAG 3.1.1)" });
    }
    const vw = window.innerWidth;
    const docScrollW = document.documentElement.scrollWidth;
    if (docScrollW > vw + 1) {
      const culprits = [];
      for (const el of document.querySelectorAll("body *")) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1) culprits.push(selectorOf(el));
        if (culprits.length >= 5) break;
      }
      issues.push({ kind: "horizontal-overflow", detail: "document scrollWidth " + docScrollW + "px exceeds viewport " + vw + "px", selectors: culprits });
    }
    for (const img of document.querySelectorAll("img")) {
      if (!isVisible(img)) continue;
      if (img.getAttribute("aria-hidden") === "true") continue;
      const role = (img.getAttribute("role") || "").toLowerCase();
      if (role === "presentation" || role === "none") continue;
      if (!img.hasAttribute("alt")) {
        issues.push({ kind: "missing-img-alt", selector: selectorOf(img), detail: "visible <img> is missing an alt attribute (WCAG 1.1.1)" });
      }
    }
    for (const el of document.querySelectorAll("[tabindex]")) {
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
    for (const [idVal, count] of idCounts) {
      if (count > 1) {
        issues.push({ kind: "duplicate-id", selector: "#" + idVal, detail: "duplicate id='" + idVal + "' appears " + count + " times (WCAG 1.3.1)" });
      }
    }
    for (const el of document.querySelectorAll("[aria-labelledby], [aria-describedby], [aria-controls], [aria-owns]")) {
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
    for (const h of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      if (!isVisible(h)) continue;
      const lvl = Number(h.tagName.slice(1));
      if (prevHeadingLevel > 0 && lvl > prevHeadingLevel + 1) {
        issues.push({ kind: "skipped-heading-level", selector: selectorOf(h), detail: "heading jumps from h" + prevHeadingLevel + " to h" + lvl + " (WCAG 1.3.1)" });
      }
      prevHeadingLevel = lvl;
    }
    for (const dlg of document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]')) {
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
    for (const el of document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [tabindex="0"]')) {
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        interactiveRects.push({ el, r });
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
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const checkedEls = new Set();
    let node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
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
      if ((st.overflowX === "hidden" || st.overflowX === "clip") && st.textOverflow !== "ellipsis" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
        issues.push({ kind: "clipped-text", selector: selectorOf(el), detail: "scrollWidth " + el.scrollWidth + "px clipped inside " + el.clientWidth + "px" });
      }
    }
    return { viewport: { width: vw, height: window.innerHeight }, issues: issues.slice(0, 40) };
  })()`;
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

export async function auditUrlWithCdp(targetInput, { chromeBin = findChromeBinary(), viewportWidth = 1280, viewportHeight = 800, timeoutMs = 15000, tma = false, minTapTargetPx = 24 } = {}) {
  if (!chromeBin || !existsSync(chromeBin)) throw new Error("no Chrome/Chromium binary found for headless UI audit");
  const targetSpec = typeof targetInput === "string" ? await resolveTargetSpec(targetInput) : targetInput;
  const targetUrl = targetSpec.url;
  const profileScratch = mkdtempSync(join(tmpdir(), "tedy-cdp-"));
  const child = spawn(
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
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const chromeStartTicks = child.pid ? readProcessStartTicks(child.pid) : null;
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

    const readyDeadline = Date.now() + timeoutMs;
    while (Date.now() < readyDeadline) {
      const st = await sendCdp(ws, seq++, "Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, timeoutMs);
      if (st?.result?.value === "complete") break;
      await new Promise((r) => setTimeout(r, 50));
    }

    const locRes = await sendCdp(ws, seq++, "Runtime.evaluate", { expression: "String(location.href)", returnByValue: true }, timeoutMs);
    const locHref = String(locRes?.result?.value ?? "");
    const navIssues = [];
    if (navRes?.errorText || locHref.startsWith("chrome-error://")) {
      navIssues.push({ kind: "navigation-error", detail: navRes?.errorText || locHref });
    }

    const evalRes = await sendCdp(ws, seq++, "Runtime.evaluate", {
      expression: buildDomAuditExpression({ minTapTargetPx, tma }),
      returnByValue: true,
    }, timeoutMs);
    const val = evalRes?.result?.value ?? { viewport: { width: viewportWidth, height: viewportHeight }, issues: [] };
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
    const allIssues = [...navIssues, ...(val.issues ?? []), ...keyboardIssues];
    return { ok: allIssues.length === 0, targetUrl, viewport: val.viewport, tma, issues: allIssues };
  } finally {
    try {
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    } catch {}
    try {
      if (child.pid && chromeStartTicks) safeStopPid(child.pid, chromeStartTicks, { signal: "SIGKILL" });
      else child.kill("SIGKILL");
    } catch {}
    await exited;
    rmSync(profileScratch, { recursive: true, force: true });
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
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--width" && argv[i + 1]) viewportWidth = Number(argv[++i]);
    else if (a.startsWith("--width=")) viewportWidth = Number(a.slice(8));
    else if (a === "--height" && argv[i + 1]) viewportHeight = Number(argv[++i]);
    else if (a.startsWith("--height=")) viewportHeight = Number(a.slice(9));
    else if (a === "--chrome" && argv[i + 1]) chromeBin = argv[++i];
    else if (a.startsWith("--chrome=")) chromeBin = a.slice(9);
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
  if (!target || !Number.isFinite(finalWidth) || finalWidth < 200 || !Number.isFinite(finalHeight) || finalHeight < 200) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const spec = await resolveTargetSpec(target, cwd);
  const res = await auditUrlWithCdp(spec, { chromeBin, viewportWidth: finalWidth, viewportHeight: finalHeight, tma });
  if (json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } else if (res.ok) {
    process.stdout.write(`ui-layout-check (${res.viewport.width}x${res.viewport.height}): clean on ${res.targetUrl}\n`);
  } else {
    for (const iss of res.issues) {
      process.stdout.write(`[FAIL] ${iss.kind}${iss.selector ? ` (${iss.selector})` : ""}: ${iss.detail || `contrast ${iss.ratio}:1 < ${iss.required}:1 on "${iss.text}"`}\n`);
    }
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

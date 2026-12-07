import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { validatePublicUrl } from "./prior-art-sweep.mjs";

const USAGE =
  "usage: ui-layout-check.mjs <url-or-html-file> [--width <px>] [--height <px>] [--chrome <bin>] [--json] | --help";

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

export function buildDomAuditExpression() {
  return `(() => {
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
    for (const el of document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"]')) {
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24)) {
        issues.push({ kind: "small-tap-target", selector: selectorOf(el), detail: Math.round(r.width) + "x" + Math.round(r.height) + "px (< 24x24px WCAG 2.2 minimum)" });
      }
      const tag = el.tagName.toLowerCase();
      if ((tag === "button" || tag === "a" || tag === "input" || tag === "select" || tag === "textarea" || el.getAttribute("role") === "button") && !accessibleName(el)) {
        issues.push({ kind: "unlabeled-control", selector: selectorOf(el), detail: "interactive control has no accessible name (WCAG 4.1.2)" });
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

export async function auditUrlWithCdp(targetInput, { chromeBin = findChromeBinary(), viewportWidth = 1280, viewportHeight = 800, timeoutMs = 15000 } = {}) {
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
      expression: buildDomAuditExpression(),
      returnByValue: true,
    }, timeoutMs);
    const val = evalRes?.result?.value ?? { viewport: { width: viewportWidth, height: viewportHeight }, issues: [] };
    const allIssues = [...navIssues, ...(val.issues ?? [])];
    return { ok: allIssues.length === 0, targetUrl, viewport: val.viewport, issues: allIssues };
  } finally {
    try {
      if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    } catch {}
    try {
      child.kill("SIGKILL");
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
  let viewportWidth = 1280;
  let viewportHeight = 800;
  let chromeBin;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--width" && argv[i + 1]) viewportWidth = Number(argv[++i]);
    else if (a.startsWith("--width=")) viewportWidth = Number(a.slice(8));
    else if (a === "--height" && argv[i + 1]) viewportHeight = Number(argv[++i]);
    else if (a.startsWith("--height=")) viewportHeight = Number(a.slice(9));
    else if (a === "--chrome" && argv[i + 1]) chromeBin = argv[++i];
    else if (a.startsWith("--chrome=")) chromeBin = a.slice(9);
    else if (a === "--json") json = true;
    else if (!a.startsWith("-") && !target) target = a;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  if (!target || !Number.isFinite(viewportWidth) || viewportWidth < 200 || !Number.isFinite(viewportHeight) || viewportHeight < 200) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const spec = await resolveTargetSpec(target, cwd);
  const res = await auditUrlWithCdp(spec, { chromeBin, viewportWidth, viewportHeight });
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

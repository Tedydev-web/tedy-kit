import { createHash } from "node:crypto";
import { secretShaped } from "./public-scan.mjs";

function safeJsonPayload(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function assertNoSecretsInCanvas(text, label) {
  const lines = String(text ?? "").split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    if (secretShaped(lines[idx])) {
      throw new Error(`studio canvas refused: ${label} line ${idx + 1} contains credential or secret-shaped text`);
    }
  }
}

export function parseMarkdownBlocks(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  if (lines[0]?.trim() === "---") {
    let closeIdx = -1;
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx !== -1) i = closeIdx + 1;
  }
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const startLine = i + 1;
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(line.trim());
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceCh = fence[0];
      const lang = fenceMatch[2].trim();
      const buf = [line];
      i += 1;
      const closeRe = new RegExp(`^${fenceCh}{${fence.length},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i].trim())) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ id: `B${blocks.length + 1}`, kind: "code", lang, startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      const level = line.match(/^#+/)[0].length;
      blocks.push({ id: `B${blocks.length + 1}`, kind: "heading", level, startLine, endLine: startLine, lineLabel: `L${startLine}`, text: line.replace(/^#{1,6}\s+/, "").trim() });
      i += 1;
      continue;
    }
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && (lines[i].trim() !== "" && (/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i])))) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ id: `B${blocks.length + 1}`, kind: "list", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
      continue;
    }
    if (line.trim().startsWith("|")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ id: `B${blocks.length + 1}`, kind: "table", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
      continue;
    }
    const buf = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^(`{3,}|~{3,})/.test(lines[i].trim()) &&
      !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith("|")
    ) {
      buf.push(lines[i]);
      i += 1;
    }
    blocks.push({ id: `B${blocks.length + 1}`, kind: "paragraph", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
  }
  return blocks;
}

function tokenizeAtomicSpans(text) {
  const atoms = [];
  const masked = String(text ?? "").replace(/`+[^`]+`+|\[[^\]]+\]\([^)\s]+\)/g, (m) => {
    const idx = atoms.length;
    atoms.push(m);
    return `\uE000${idx}\uE001`;
  });
  return masked
    .split(/(\s+)/)
    .filter(Boolean)
    .map((tok) => tok.replace(/\uE000(\d+)\uE001/g, (_, idx) => atoms[Number(idx)] ?? ""));
}

function blockSimilarity(a, b) {
  if (a.kind !== b.kind) return 0;
  if (a.text === b.text) return 1;
  const setA = new Set(tokenizeAtomicSpans(a.text).filter((t) => t.trim()));
  const setB = new Set(tokenizeAtomicSpans(b.text).filter((t) => t.trim()));
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  return inter / (setA.size + setB.size - inter);
}

export function computePlanDiffBlocks(prevMarkdown, nextMarkdown) {
  const prev = parseMarkdownBlocks(prevMarkdown);
  const next = parseMarkdownBlocks(nextMarkdown);
  const usedPrev = new Set();
  const matchedNext = next.map((blk) => {
    const exactIdx = prev.findIndex((p, idx) => !usedPrev.has(idx) && p.kind === blk.kind && p.text === blk.text);
    if (exactIdx !== -1) {
      usedPrev.add(exactIdx);
      return { ...blk, diffStatus: "unchanged", _prevIdx: exactIdx };
    }
    let bestIdx = -1;
    let bestSim = 0;
    for (let idx = 0; idx < prev.length; idx += 1) {
      if (usedPrev.has(idx)) continue;
      const sim = blockSimilarity(prev[idx], blk);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = idx;
      }
    }
    if (bestIdx !== -1 && bestSim >= 0.3) {
      usedPrev.add(bestIdx);
      return { ...blk, diffStatus: "modified", prevText: prev[bestIdx].text, _prevIdx: bestIdx };
    }
    return { ...blk, diffStatus: "added", _prevIdx: -1 };
  });

  const merged = [];
  let emittedPrevCursor = 0;
  const flushRemovedBefore = (limitIdx) => {
    while (emittedPrevCursor < limitIdx) {
      if (!usedPrev.has(emittedPrevCursor)) {
        const rem = prev[emittedPrevCursor];
        merged.push({
          ...rem,
          id: `DEL-${emittedPrevCursor + 1}`,
          lineLabel: `prev:${rem.lineLabel}`,
          diffStatus: "removed",
        });
      }
      emittedPrevCursor += 1;
    }
  };

  for (const item of matchedNext) {
    if (item._prevIdx >= 0) {
      flushRemovedBefore(item._prevIdx);
      emittedPrevCursor = Math.max(emittedPrevCursor, item._prevIdx + 1);
    }
    const { _prevIdx, ...clean } = item;
    merged.push(clean);
  }
  flushRemovedBefore(prev.length);
  return merged;
}

export function renderDecisionCanvasHtml({ title = "Decision Canvas", sourcePath = "plan.md", markdown = "", prevMarkdown = "" } = {}) {
  assertNoSecretsInCanvas(markdown, sourcePath);
  if (prevMarkdown) assertNoSecretsInCanvas(prevMarkdown, `${sourcePath} (prev)`);
  const blocks = prevMarkdown ? computePlanDiffBlocks(prevMarkdown, markdown) : parseMarkdownBlocks(markdown);
  const docHash = createHash("sha256").update(`${sourcePath}\n${markdown}`).digest("hex").slice(0, 12);
  const payload = safeJsonPayload({ title, sourcePath, docHash, hasDiff: Boolean(prevMarkdown), blocks });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${String(title).replace(/[<>]/g, "")} — tedy studio canvas</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --border:#334155; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --ok:#10b981; --chg:#f59e0b; --cut:#ef4444; --ask:#a78bfa; }
  * { box-sizing:border-box; }
  body { margin:0; padding-bottom:5rem; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.55; }
  header { padding:1.1rem 1.75rem; background:#0b1120; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.1rem; }
  .sub { font-size:0.82rem; color:var(--muted); font-family:ui-monospace,monospace; }
  main { max-width:1040px; margin:1.25rem auto; padding:0 1.25rem; }
  .blk { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.9rem 1.1rem; margin-bottom:0.75rem; transition:border-color 0.15s; cursor:pointer; }
  .blk:hover { border-color:var(--accent); }
  .blk.has-note { border-left:4px solid var(--accent); }
  .blk.removed { border-color:var(--cut); opacity:0.8; }
  .blk-head { display:flex; justify-content:space-between; align-items:center; font-size:0.75rem; color:var(--muted); margin-bottom:0.35rem; font-family:ui-monospace,monospace; }
  pre { margin:0; overflow-x:auto; background:#0b1120; padding:0.75rem; border-radius:6px; font-size:0.82rem; color:#e2e8f0; }
  .editor { margin-top:0.75rem; padding-top:0.75rem; border-top:1px dashed var(--border); display:none; }
  .blk.open .editor { display:block; }
  .tags { display:flex; gap:0.4rem; margin-bottom:0.5rem; flex-wrap:wrap; }
  .tag-btn { background:#0b1120; color:var(--muted); border:1px solid var(--border); border-radius:5px; padding:0.25rem 0.6rem; font-size:0.76rem; cursor:pointer; }
  .tag-btn.active[data-tag="APPROVE"] { border-color:var(--ok); color:var(--ok); }
  .tag-btn.active[data-tag="CHANGE"] { border-color:var(--chg); color:var(--chg); }
  .tag-btn.active[data-tag="QUESTION"] { border-color:var(--ask); color:var(--ask); }
  .tag-btn.active[data-tag="CUT"] { border-color:var(--cut); color:var(--cut); }
  textarea { width:100%; min-height:64px; background:#0b1120; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.5rem; font-family:inherit; font-size:0.85rem; }
  footer { position:fixed; bottom:0; left:0; right:0; background:#0b1120; border-top:1px solid var(--border); padding:0.75rem 1.75rem; display:flex; justify-content:space-between; align-items:center; gap:1rem; }
  .act-btn { background:var(--accent); color:#0f172a; font-weight:600; border:none; border-radius:6px; padding:0.45rem 0.95rem; cursor:pointer; font-size:0.85rem; }
  .sec-btn { background:var(--panel); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.45rem 0.85rem; cursor:pointer; font-size:0.85rem; }
</style>
</head>
<body>
<header>
  <div>
    <h1 id="doc-title"></h1>
    <div class="sub" id="doc-sub"></div>
  </div>
  <div class="sub">Click any block to annotate · Zero-daemon static HTML</div>
</header>
<main id="blocks"></main>
<footer>
  <div class="sub" id="summary">0 annotations</div>
  <div style="display:flex;gap:0.5rem;">
    <button class="sec-btn" id="clear-btn" type="button">Reset Notes</button>
    <button class="sec-btn" id="dl-btn" type="button">Download .md</button>
    <button class="act-btn" id="copy-btn" type="button">Copy Markdown Feedback</button>
  </div>
</footer>
<script id="canvas-data" type="application/json">${payload}</script>
<script>
  const data = JSON.parse(document.getElementById("canvas-data").textContent);
  const storeKey = "tedy_canvas_" + data.docHash;
  let notes = {};
  try { notes = JSON.parse(localStorage.getItem(storeKey) || "{}"); } catch {}
  document.getElementById("doc-title").textContent = data.title;
  document.getElementById("doc-sub").textContent = data.sourcePath + " (" + data.blocks.length + " blocks)";
  function esc(s) { return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
  function save() { try { localStorage.setItem(storeKey, JSON.stringify(notes)); } catch {} updateFooter(); }
  function updateFooter() {
    const active = Object.values(notes).filter(n => n && (n.tag || (n.comment && n.comment.trim())));
    document.getElementById("summary").textContent = active.length + " block(s) annotated";
  }
  function inlineCode(s) {
    const str = String(s ?? "");
    const runs = str.match(/\`+/g) || [];
    let maxRun = 0;
    for (const r of runs) if (r.length > maxRun) maxRun = r.length;
    const fence = "\`".repeat(maxRun + 1);
    const pad = str.startsWith("\`") || str.endsWith("\`") ? " " : "";
    return fence + pad + str + pad + fence;
  }
  function buildMarkdown() {
    const lines = ["## Decision Canvas Feedback: " + inlineCode(data.sourcePath), ""];
    for (const b of data.blocks) {
      const n = notes[b.id];
      if (!n || (!n.tag && !(n.comment || "").trim())) continue;
      const preview = b.text.split("\\n")[0].slice(0, 90);
      const loc = b.lineLabel || b.id;
      lines.push("- **[" + (n.tag || "NOTE") + "] " + loc + "** (" + inlineCode(preview) + "): " + (n.comment || "").trim());
    }
    if (lines.length === 2) lines.push("- Approved as written (no block changes requested).");
    return lines.join("\\n") + "\\n";
  }
  function render() {
    const root = document.getElementById("blocks");
    root.innerHTML = data.blocks.map(b => {
      const n = notes[b.id] || { tag: "", comment: "" };
      const has = Boolean(n.tag || (n.comment && n.comment.trim()));
      const loc = b.lineLabel || "";
      const diffBadge = b.diffStatus && b.diffStatus !== "unchanged" ? " · [" + b.diffStatus.toUpperCase() + "]" : "";
      const prevBox = b.prevText ? '<pre style="opacity:0.75;margin-bottom:0.5rem;border-left:3px solid var(--chg);">Previous:\\n' + esc(b.prevText) + '</pre>' : "";
      const body = b.kind === "code" || b.kind === "table" ? "<pre>" + esc(b.text) + "</pre>" : "<div>" + esc(b.text).replace(/\\n/g, "<br>") + "</div>";
      return '<div class="blk' + (has ? " has-note" : "") + (b.diffStatus === "removed" ? " removed" : "") + '" data-id="' + b.id + '">' +
        '<div class="blk-head"><span>' + b.id + (loc ? " (" + loc + ")" : "") + " · " + b.kind + diffBadge + '</span><span>' + esc(n.tag || "click to annotate") + '</span></div>' +
        prevBox +
        body +
        '<div class="editor" onclick="event.stopPropagation()">' +
          '<div class="tags">' +
            ["APPROVE","CHANGE","QUESTION","CUT"].map(t => '<button type="button" class="tag-btn' + (n.tag === t ? " active" : "") + '" data-id="' + b.id + '" data-tag="' + t + '">' + t + '</button>').join("") +
          '</div>' +
          '<textarea data-id="' + b.id + '" placeholder="State decision, constraint, or requested change...">' + esc(n.comment || "") + '</textarea>' +
        '</div></div>';
    }).join("");
    root.querySelectorAll(".blk").forEach(el => {
      el.addEventListener("click", () => el.classList.toggle("open"));
    });
    root.querySelectorAll(".tag-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id; const tag = btn.dataset.tag;
        notes[id] = notes[id] || { tag: "", comment: "" };
        notes[id].tag = notes[id].tag === tag ? "" : tag;
        save(); render();
        document.querySelector('.blk[data-id="' + id + '"]')?.classList.add("open");
      });
    });
    root.querySelectorAll("textarea").forEach(ta => {
      ta.addEventListener("input", () => {
        const id = ta.dataset.id;
        notes[id] = notes[id] || { tag: "", comment: "" };
        notes[id].comment = ta.value;
        save();
      });
    });
    updateFooter();
  }
  document.getElementById("copy-btn").addEventListener("click", async () => {
    const md = buildMarkdown();
    if (navigator.clipboard) await navigator.clipboard.writeText(md);
    document.getElementById("copy-btn").textContent = "Copied!";
    setTimeout(() => { document.getElementById("copy-btn").textContent = "Copy Markdown Feedback"; }, 1600);
  });
  document.getElementById("dl-btn").addEventListener("click", () => {
    const blob = new Blob([buildMarkdown()], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "canvas-feedback-" + data.docHash + ".md";
    a.click();
  });
  document.getElementById("clear-btn").addEventListener("click", () => { notes = {}; save(); render(); });
  render();
</script>
</body>
</html>\n`;
}

export function renderCockpitHtml({ inspect, graph, sync, models = {}, pendingText = "" } = {}) {
  const payload = safeJsonPayload({ inspect, graph, sync, models, pendingText });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tedy studio cockpit — v${String(inspect?.version ?? "").replace(/[<>]/g, "")}</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --border:#334155; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --ok:#10b981; --warn:#f59e0b; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
  header { padding:1.15rem 1.75rem; background:#0b1120; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.15rem; }
  .pills { display:flex; gap:0.5rem; flex-wrap:wrap; font-size:0.8rem; color:var(--muted); }
  .pill { background:var(--panel); border:1px solid var(--border); padding:0.2rem 0.65rem; border-radius:999px; }
  nav { display:flex; gap:0.5rem; padding:0.75rem 1.75rem; background:#111827; border-bottom:1px solid var(--border); flex-wrap:wrap; }
  button.tab { background:var(--panel); color:var(--text); border:1px solid var(--border); padding:0.38rem 0.85rem; border-radius:6px; cursor:pointer; font-size:0.84rem; }
  button.tab.active { border-color:var(--accent); color:var(--accent); font-weight:600; }
  main { max-width:1360px; margin:1.25rem auto; padding:0 1.5rem; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:1rem; margin-bottom:1rem; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:1rem; margin-bottom:0.85rem; }
  h2 { margin:0 0 0.65rem; font-size:0.95rem; color:var(--accent); }
  table { width:100%; border-collapse:collapse; font-size:0.83rem; }
  th, td { text-align:left; padding:0.45rem 0.55rem; border-bottom:1px solid var(--border); }
  th { color:var(--muted); }
  .bar-wrap { background:#0b1120; border-radius:4px; height:8px; width:100%; overflow:hidden; margin-top:4px; }
  .bar { height:100%; background:var(--ok); }
  .bar.tight { background:var(--warn); }
  pre { margin:0; white-space:pre-wrap; font-size:0.82rem; color:#cbd5e1; background:#0b1120; padding:0.75rem; border-radius:6px; }
</style>
</head>
<body>
<header>
  <h1>tedy studio cockpit</h1>
  <div class="pills" id="pills"></div>
</header>
<nav>
  <button class="tab active" data-tab="overview">Health & Telemetry</button>
  <button class="tab" data-tab="models">Model Evolution & Cache</button>
  <button class="tab" data-tab="adrs">ADR Lineage (${Array.isArray(graph?.adrs) ? graph.adrs.length : 0})</button>
</nav>
<main id="view"></main>
<script id="cockpit-data" type="application/json">${payload}</script>
<script>
  const d = JSON.parse(document.getElementById("cockpit-data").textContent);
  let tab = "overview";
  function esc(s) { return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
  function num(v) { return Number(v) || 0; }
  document.getElementById("pills").innerHTML = [
    '<span class="pill">v' + esc(d.inspect?.version || "n/a") + '</span>',
    '<span class="pill">Sync: ' + (d.sync?.ok ? "OK" : "DRIFT") + '</span>',
    '<span class="pill">Cards: ' + num(d.inspect?.counts?.publicCards) + ' · Stale: ' + num(d.inspect?.staleKnowledgeCount) + '</span>',
    '<span class="pill">ADRs: ' + (Array.isArray(d.graph?.adrs) ? d.graph.adrs.length : 0) + '</span>'
  ].join("");
  function render() {
    const el = document.getElementById("view");
    if (tab === "overview") {
      const budgets = (d.inspect?.skillBudgets || []).map(s => {
        const chars = num(s.chars); const cap = Math.max(1, num(s.capChars)); const left = num(s.headroom);
        const pct = Math.min(100, Math.round((100 * chars) / cap));
        return '<div style="margin-bottom:0.55rem;"><div style="display:flex;justify-content:space-between;font-size:0.8rem;"><span>' + esc(s.id) + '</span><span>' + chars + '/' + cap + ' (' + left + ' left)</span></div><div class="bar-wrap"><div class="bar' + (left < 800 ? " tight" : "") + '" style="width:' + pct + '%"></div></div></div>';
      }).join("");
      const friction = Object.entries(d.inspect?.recentGateFriction || {}).map(([k,v]) => "<tr><td>" + esc(k) + "</td><td>" + num(v) + "</td></tr>").join("") || "<tr><td colspan='2'>No gate friction in window</td></tr>";
      el.innerHTML = '<div class="grid"><div class="card"><h2>Skill Budgets (9,000 char ceiling)</h2>' + budgets + '</div><div class="card"><h2>7-Day Gate Friction</h2><table><thead><tr><th>Gate:Decision</th><th>Count</th></tr></thead><tbody>' + friction + '</tbody></table><h2 style="margin-top:1rem;">Actionable Pending & Worktrees</h2><pre>' + esc(d.pendingText || "None") + '</pre></div></div>';
      return;
    }
    if (tab === "models") {
      const rows = Object.entries(d.models || {}).sort((a,b) => num(b[1]?.output) - num(a[1]?.output)).map(([m, r]) =>
        "<tr><td><code>" + esc(m) + "</code></td><td>" + num(r?.calls) + "</td><td>" + num(r?.unpricedCalls) + "</td><td>" + num(r?.input) + "</td><td>" + num(r?.cacheRead) + "</td><td>" + num(r?.cacheHitPct) + "%</td><td>" + num(r?.output) + "</td><td>" + num(r?.errors) + "</td></tr>"
      ).join("") || "<tr><td colspan='8'>No transcript model entries in window</td></tr>";
      el.innerHTML = '<div class="card"><h2>7-Day Per-Model Token, Cache-Hit & Error Telemetry</h2><table><thead><tr><th>Model</th><th>Calls</th><th>Unpriced</th><th>Input+Write</th><th>Cache Read</th><th>Cache Hit %</th><th>Output</th><th>Errors</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
      return;
    }
    const adrs = [...(d.graph?.adrs || [])].reverse().map(a =>
      "<tr><td><code>ADR " + esc(a.id) + "</code></td><td>" + esc(a.authority) + "</td><td>" + esc(a.title) + "</td><td>" + esc((a.governingHeads || []).join(", ")) + "</td></tr>"
    ).join("");
    el.innerHTML = '<div class="card"><h2>ADR Lineage & Governing Heads</h2><table><thead><tr><th>ADR</th><th>Authority</th><th>Title</th><th>Head(s)</th></tr></thead><tbody>' + adrs + '</tbody></table></div>';
  }
  document.querySelectorAll("button.tab").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("button.tab").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); tab = b.dataset.tab; render();
  }));
  render();
</script>
</body>
</html>\n`;
}

function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function normalizeHealth(graph) {
  const raw = graph?.health;
  if (raw && typeof raw === "object") {
    const conc = raw.concentration ?? {};
    return {
      cycles: Array.isArray(raw.cycles) ? raw.cycles : [],
      cycleWitnesses: Array.isArray(raw.cycleWitnesses) ? raw.cycleWitnesses : [],
      boundaries: Array.isArray(raw.boundaries) ? raw.boundaries : [],
      concentration: {
        totalModules: Number(conc.totalModules) || 0,
        sharedKernelExemptCount: Number(conc.sharedKernelExemptCount) || 0,
        hotspots: Array.isArray(conc.hotspots) ? conc.hotspots : [],
      },
    };
  }
  return {
    cycles: [],
    cycleWitnesses: [],
    boundaries: [],
    concentration: { totalModules: 0, sharedKernelExemptCount: 0, hotspots: [] },
  };
}

function normalizeFreshness(freshness) {
  if (!freshness || typeof freshness !== "object") {
    return {
      status: "unknown",
      reason: "freshness-not-supplied",
      headSha: "",
      headShort: "",
      expectedHead: "",
      expectedSha: "",
      relation: "unknown",
      behindCount: 0,
      aheadCount: 0,
      dirtyCount: 0,
      dirtyFiles: [],
    };
  }
  const status = ["fresh", "dirty", "stale", "unknown"].includes(freshness.status) ? freshness.status : "unknown";
  return {
    status,
    reason: String(freshness.reason ?? status),
    headSha: String(freshness.headSha ?? ""),
    headShort: String(freshness.headShort ?? ""),
    expectedHead: String(freshness.expectedHead ?? ""),
    expectedSha: String(freshness.expectedSha ?? ""),
    relation: String(freshness.relation ?? status),
    behindCount: Number(freshness.behindCount) || 0,
    aheadCount: Number(freshness.aheadCount) || 0,
    dirtyCount: Number(freshness.dirtyCount) || 0,
    dirtyFiles: Array.isArray(freshness.dirtyFiles) ? freshness.dirtyFiles.map(String) : [],
  };
}

export function renderKitMapHtml(graph, manifest, { freshness = null, t3Inline = false } = {}) {
  const normalizedGraph = {
    adrs: Array.isArray(graph?.adrs) ? graph.adrs : [],
    adrEdges: Array.isArray(graph?.adrEdges) ? graph.adrEdges : [],
    surfaceOverlaps: graph?.surfaceOverlaps && typeof graph.surfaceOverlaps === "object" ? graph.surfaceOverlaps : {},
    moduleEdges: Array.isArray(graph?.moduleEdges) ? graph.moduleEdges : [],
    health: normalizeHealth(graph),
  };
  const normalizedManifest = {
    skills: Array.isArray(manifest?.skills) ? manifest.skills : [],
    gates: Array.isArray(manifest?.gates) ? manifest.gates : [],
    clis: Array.isArray(manifest?.clis) ? manifest.clis : [],
    specs: Array.isArray(manifest?.specs) ? manifest.specs : [],
    hosts: manifest?.hosts && typeof manifest.hosts === "object" ? manifest.hosts : {},
  };
  const payload = safeJson({
    graph: normalizedGraph,
    manifest: normalizedManifest,
    freshness: normalizeFreshness(freshness),
  });

  return `<!DOCTYPE html>
<html lang="en"${t3Inline ? ' data-t3-inline="1"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tedy-kit Architecture &amp; ADR Lineage Explorer</title>
<style>
  :root {
    --bg: #0f172a;
    --surface: #0b1120;
    --panel: #1e293b;
    --border: #334155;
    --text: #f1f5f9;
    --muted: #cbd5e1;
    --accent: #7dd3fc;
    --code-bg: #0b1120;
    --ok-fg: #6ee7b7;
    --ok-bg: #064e3b;
    --warn-fg: #fde68a;
    --warn-bg: #78350f;
    --crit-fg: #fecaca;
    --crit-bg: #7f1d1d;
    --info-fg: #e0e7ff;
    --info-bg: #312e81;
  }
  [data-theme="light"] {
    --bg: #f8fafc;
    --surface: #ffffff;
    --panel: #ffffff;
    --border: #cbd5e1;
    --text: #0f172a;
    --muted: #334155;
    --accent: #0369a1;
    --code-bg: #f1f5f9;
    --ok-fg: #065f46;
    --ok-bg: #d1fae5;
    --warn-fg: #78350f;
    --warn-bg: #fef3c7;
    --crit-fg: #991b1b;
    --crit-bg: #fee2e2;
    --info-fg: #3730a3;
    --info-bg: #e0e7ff;
  }${
    t3Inline
      ? `
  [data-t3-inline="1"] {
    --bg: var(--t3-bg, #0f172a);
    --surface: var(--t3-surface, #0b1120);
    --panel: var(--t3-surface, #1e293b);
    --border: var(--t3-border, #334155);
    --text: var(--t3-fg, #f1f5f9);
    --muted: var(--t3-muted, #cbd5e1);
    --accent: var(--t3-accent, #7dd3fc);
  }
  [data-t3-inline="1"][data-theme="light"] {
    --bg: var(--t3-bg, #f8fafc);
    --surface: var(--t3-surface, #ffffff);
    --panel: var(--t3-surface, #ffffff);
    --border: var(--t3-border, #cbd5e1);
    --text: var(--t3-fg, #0f172a);
    --muted: var(--t3-muted, #334155);
    --accent: var(--t3-accent, #0369a1);
  }
  [data-t3-inline="1"] header { padding: 0.75rem 1rem; }
  [data-t3-inline="1"] main { padding: 0.85rem 1rem; }`
      : ""
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; font-variant-numeric: tabular-nums; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  header { padding: 1.15rem 1.5rem; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between; background: var(--surface); }
  h1 { margin: 0; font-size: 1.15rem; font-weight: 700; }
  h2 { margin: 0 0 0.65rem; font-size: 0.96rem; color: var(--accent); }
  .header-right { display: flex; gap: 0.6rem; flex-wrap: wrap; align-items: center; }
  .stats { display: flex; gap: 0.5rem; flex-wrap: wrap; font-size: 0.82rem; color: var(--muted); }
  .stat-pill { padding: 0.2rem 0.6rem; border-radius: 999px; background: var(--panel); border: 1px solid var(--border); }
  .fresh-banner { padding: 0.7rem 1.5rem; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center; justify-content: space-between; font-size: 0.84rem; }
  .fresh-fresh { background: var(--ok-bg); color: var(--ok-fg); }
  .fresh-dirty { background: var(--warn-bg); color: var(--warn-fg); }
  .fresh-stale { background: var(--crit-bg); color: var(--crit-fg); }
  .fresh-unknown { background: var(--info-bg); color: var(--info-fg); }
  .fresh-banner code { background: rgba(15, 23, 42, 0.25); color: inherit; }
  [data-theme="light"] .fresh-banner code { background: rgba(15, 23, 42, 0.08); }
  .scorecard { max-width: 1440px; margin: 1rem auto 0; padding: 0 1.5rem; display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0.75rem; }
  .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 0.85rem 1rem; }
  .kpi-num { font-size: 1.35rem; font-weight: 700; color: var(--accent); }
  .kpi-num.ok { color: var(--ok-fg); }
  .kpi-num.warn { color: var(--warn-fg); }
  .kpi-num.crit { color: var(--crit-fg); }
  .kpi-lbl { font-size: 0.8rem; color: var(--muted); }
  nav { display: flex; gap: 0.5rem; padding: 0.75rem 1.5rem; border-bottom: 1px solid var(--border); background: var(--surface); flex-wrap: wrap; align-items: center; margin-top: 1rem; }
  button.tab, button.theme-btn { background: var(--panel); color: var(--text); border: 1px solid var(--border); padding: 0.4rem 0.85rem; min-height: 32px; min-width: 32px; border-radius: 6px; cursor: pointer; font-size: 0.85rem; }
  button.tab.active { border-color: var(--accent); color: var(--accent); font-weight: 700; }
  input#search { margin-left: auto; min-width: 220px; max-width: 100%; flex: 1 1 220px; min-height: 34px; padding: 0.42rem 0.75rem; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 1rem; }
  main { padding: 1.15rem 1.5rem; max-width: 1440px; margin: 0 auto; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 1rem; margin-bottom: 0.8rem; }
  .row-head { display: flex; gap: 0.55rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.35rem; }
  .badge { font-size: 0.74rem; padding: 0.14rem 0.52rem; border-radius: 4px; font-weight: 700; text-transform: uppercase; }
  .badge.governing, .badge.ok { background: var(--ok-bg); color: var(--ok-fg); }
  .badge.partially-amended, .badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
  .badge.crit { background: var(--crit-bg); color: var(--crit-fg); }
  .badge.superseded, .badge.archived { background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8rem; background: var(--code-bg); padding: 0.1rem 0.35rem; border-radius: 4px; color: var(--text); overflow-wrap: anywhere; }
  .meta { font-size: 0.84rem; color: var(--muted); margin-top: 0.35rem; overflow-wrap: anywhere; }
  ul.bullets { margin: 0.45rem 0 0 1.15rem; padding: 0; font-size: 0.86rem; color: var(--text); }
  .table-wrap { width: 100%; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
  th, td { text-align: left; padding: 0.55rem 0.65rem; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 700; }
  details.dirty-list summary { cursor: pointer; font-weight: 600; min-height: 24px; }
</style>
</head>
<body>
<header>
  <h1>tedy-kit Deep Architecture &amp; ADR Lineage Map</h1>
  <div class="header-right">
    <div class="stats" id="stats"></div>
    <button type="button" class="theme-btn" id="theme-btn" aria-label="Toggle light or dark theme">Light Mode</button>
  </div>
</header>
<section id="freshness-banner" class="fresh-banner fresh-unknown" aria-label="Git freshness status"></section>
<section class="scorecard" id="health-scorecard" aria-label="Architecture health scorecard"></section>
<nav aria-label="Explorer views">
  <button type="button" class="tab active" data-tab="adrs">ADR Lineage &amp; Authority</button>
  <button type="button" class="tab" data-tab="health">Health &amp; Hotspots</button>
  <button type="button" class="tab" data-tab="overlaps">Surface Overlap Matrix</button>
  <button type="button" class="tab" data-tab="impact">Cross-Layer Blast Radius</button>
  <button type="button" class="tab" data-tab="hosts">Dual-Host Parity</button>
  <input id="search" type="search" aria-label="Filter ADRs, surfaces, modules, or gates" placeholder="Filter by ADR #, file path, skill, gate, or keyword...">
</nav>
<main id="view"></main>
<script id="payload" type="application/json">${payload}</script>
<script>
  const data = JSON.parse(document.getElementById("payload").textContent);
  const { graph, manifest, freshness } = data;
  const health = graph.health || { cycles: [], boundaries: [], concentration: { totalModules: 0, sharedKernelExemptCount: 0, hotspots: [] } };
  const conc = health.concentration || { totalModules: 0, sharedKernelExemptCount: 0, hotspots: [] };
  let activeTab = "adrs";
  let query = "";

  function esc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  const themeBtn = document.getElementById("theme-btn");
  function applyTheme(next) {
    if (next === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      themeBtn.textContent = "Dark Mode";
    } else {
      document.documentElement.removeAttribute("data-theme");
      themeBtn.textContent = "Light Mode";
    }
    try { localStorage.setItem("tedy_kit_map_theme", next); } catch {}
  }
  try {
    if (localStorage.getItem("tedy_kit_map_theme") === "light") applyTheme("light");
  } catch {}
  themeBtn.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    applyTheme(isLight ? "dark" : "light");
  });

  const counts = { gov: 0, amend: 0, hist: 0 };
  for (const a of graph.adrs || []) {
    if (a.authority === "governing") counts.gov++;
    else if (a.authority === "partially-amended") counts.amend++;
    else counts.hist++;
  }
  document.getElementById("stats").innerHTML = [
    \`<span class="stat-pill">\${(graph.adrs || []).length} ADRs (\${counts.gov} governing, \${counts.amend} amended, \${counts.hist} historical)</span>\`,
    \`<span class="stat-pill">\${(manifest.skills || []).length} skills · \${(manifest.gates || []).length} gates · \${(manifest.clis || []).length} CLIs</span>\`,
    \`<span class="stat-pill">\${(graph.moduleEdges || []).length} cross-layer edges</span>\`
  ].join("");

  const bannerEl = document.getElementById("freshness-banner");
  bannerEl.className = "fresh-banner fresh-" + esc(freshness.status || "unknown");
  const freshMsg = freshness.status === "fresh"
    ? \`FRESH · HEAD \${esc(freshness.headShort || "n/a")} · clean working tree\`
    : freshness.status === "dirty"
      ? \`DIRTY · HEAD \${esc(freshness.headShort || "n/a")} · \${freshness.dirtyCount} uncommitted file(s)\`
      : freshness.status === "stale"
        ? \`STALE (\${esc(freshness.relation)}) · HEAD \${esc(freshness.headShort || "n/a")} · behind \${freshness.behindCount}, ahead \${freshness.aheadCount}\`
        : \`UNKNOWN · \${esc(freshness.reason || "freshness unavailable")}\`;
  const dirtyDetails = (freshness.dirtyFiles || []).length
    ? \`<details class="dirty-list"><summary>Changed files (\${freshness.dirtyFiles.length})</summary><div>\${freshness.dirtyFiles.map(f => \`<code>\${esc(f)}</code>\`).join(" ")}</div></details>\`
    : "";
  bannerEl.innerHTML = \`<div><strong>Git Freshness:</strong> \${freshMsg}</div><div>Refresh: <code>node scripts/kit-ctl.mjs map-html plans/reports/kit-map.html</code>\${dirtyDetails}</div>\`;

  const cycleCount = (health.cycles || []).length;
  const boundaryCount = (health.boundaries || []).length;
  const hotspotCount = (conc.hotspots || []).length;
  document.getElementById("health-scorecard").innerHTML = [
    [cycleCount, "SCC Import Cycles", cycleCount === 0 ? "ok" : "crit"],
    [boundaryCount, "Module Boundary Errors", boundaryCount === 0 ? "ok" : "crit"],
    [conc.totalModules || 0, \`Tracked Modules (\${conc.sharedKernelExemptCount || 0} kernel exempt)\`, ""],
    [hotspotCount, "Concentration Hotspots", hotspotCount === 0 ? "ok" : "warn"],
  ].map(([num, lbl, cls]) => \`<div class="kpi"><div class="kpi-num \${cls}">\${esc(num)}</div><div class="kpi-lbl">\${esc(lbl)}</div></div>\`).join("");

  function render() {
    const q = query.toLowerCase().trim();
    const el = document.getElementById("view");
    if (activeTab === "health") {
      const rawCycles = Array.isArray(health.cycleWitnesses) && health.cycleWitnesses.length ? health.cycleWitnesses : (health.cycles || []);
      const cycles = rawCycles.filter(c => !q || JSON.stringify(c).toLowerCase().includes(q));
      const boundaries = (health.boundaries || []).filter(b => !q || String(b).toLowerCase().includes(q));
      const hotspots = (conc.hotspots || []).filter(h => !q || String(h.file).toLowerCase().includes(q));
      el.innerHTML = \`
        <div class="card">
          <h2>SCC Import Cycles (\${cycles.length})</h2>
          \${cycles.length
            ? \`<ul class="bullets">\${cycles.map(c => \`<li><code>\${esc(c.join(" -> "))}</code></li>\`).join("")}</ul>\`
            : \`<p class="meta">Clean — 0 strongly connected import cycles.</p>\`}
        </div>
        <div class="card">
          <h2>Module Boundary Violations (\${boundaries.length})</h2>
          \${boundaries.length
            ? \`<ul class="bullets">\${boundaries.map(b => \`<li>\${esc(b)}</li>\`).join("")}</ul>\`
            : \`<p class="meta">Clean — 0 pack, leaf, or runtime-to-test boundary violations.</p>\`}
        </div>
        <div class="card">
          <h2>Module Concentration Hotspots (\${hotspots.length} of \${conc.totalModules || 0} modules)</h2>
          <div class="table-wrap"><table><thead><tr><th>Module</th><th>Fan-In</th><th>Fan-Out</th><th>Total Degree</th><th>Shared Kernel Exempt</th></tr></thead><tbody>\${
            hotspots.map(h => \`<tr>
              <td><code>\${esc(h.file)}</code></td>
              <td>\${Number(h.fanIn) || 0}</td>
              <td>\${Number(h.fanOut) || 0}</td>
              <td>\${(Number(h.fanIn) || 0) + (Number(h.fanOut) || 0)}</td>
              <td>\${h.sharedKernelExempt ? "yes" : "no"}</td>
            </tr>\`).join("") || '<tr><td colspan="5">No concentration hotspots above threshold (fanIn &gt;= 12 or fanOut &gt;= 14).</td></tr>'
          }</tbody></table></div>
        </div>\`;
      return;
    }
    if (activeTab === "adrs") {
      const rows = [...(graph.adrs || [])].reverse().filter(a => !q || JSON.stringify(a).toLowerCase().includes(q));
      el.innerHTML = \`<h2 style="margin-bottom:0.75rem;">ADR Lineage &amp; Authority (\${rows.length})</h2>\` + rows.map(a => \`
        <div class="card">
          <div class="row-head">
            <code>ADR \${esc(a.id)}</code>
            <span class="badge \${esc(a.authority)}">\${esc(a.authority)}</span>
            <strong>\${esc(a.title)}</strong>
            <span class="meta">(\${esc(a.date || "n/a")})</span>
          </div>
          <div class="meta">\${esc(a.statusLine)}</div>
          \${(a.decisionBullets || []).length ? \`<ul class="bullets">\${a.decisionBullets.map(b => \`<li>\${esc(b)}</li>\`).join("")}</ul>\` : ""}
          <div class="meta">
            Heads: \${(a.governingHeads || []).map(h => \`<code>\${esc(h)}</code>\`).join(" ") || "none"}
            \${(a.predecessors || []).length ? " | Modifies: " + a.predecessors.map(p => \`<code>\${esc(p.id)} (\${esc(p.kind)})</code>\`).join(" ") : ""}
            \${(a.successors || []).length ? " | Successors: " + a.successors.map(s => \`<code>\${esc(s.id)} (\${esc(s.kind)})</code>\`).join(" ") : ""}
          </div>
          \${(a.livePaths || []).length ? \`<div class="meta">Live surfaces: \${a.livePaths.map(p => \`<code>\${esc(p)}</code>\`).join(" ")}</div>\` : ""}
          \${(a.historicalPaths || []).length ? \`<div class="meta">Moved/archived paths: \${a.historicalPaths.map(p => \`<code>\${esc(p.from)} -&gt; \${esc(p.to || p.tag || p.status)}</code>\`).join(" ")}</div>\` : ""}
        </div>\`).join("");
      return;
    }
    if (activeTab === "overlaps") {
      const entries = Object.entries(graph.surfaceOverlaps || {})
        .sort((a, b) => b[1].totalAdrs - a[1].totalAdrs)
        .filter(([k, v]) => !q || k.toLowerCase().includes(q) || JSON.stringify(v).toLowerCase().includes(q));
      el.innerHTML = \`<div class="card"><h2>Surface Overlap Matrix (\${entries.length})</h2><div class="table-wrap"><table><thead><tr><th>Surface</th><th>Total</th><th>Head</th><th>Governing ADRs</th><th>Partially-Amended (with Successors)</th><th>Superseded/Archived</th></tr></thead><tbody>\${
        entries.map(([surf, ov]) => \`<tr>
          <td><code>\${esc(surf)}</code></td>
          <td>\${Number(ov.totalAdrs) || 0}</td>
          <td><code>\${esc(ov.headAdr || "-")}</code></td>
          <td>\${(ov.governingAdrs || []).map(x => \`<code>\${esc(x)}</code>\`).join(" ")}</td>
          <td>\${(ov.partiallyAmendedAdrs || []).map(x => \`<code>\${esc(x.id)}-&gt;[\${esc((x.overriddenOrAmendedBy || []).join(","))}]</code>\`).join(" ")}</td>
          <td>\${(ov.historicalAdrs || []).map(x => \`<code>\${esc(x)}</code>\`).join(" ")}</td>
        </tr>\`).join("")
      }</tbody></table></div></div>\`;
      return;
    }
    if (activeTab === "impact") {
      const byTarget = new Map();
      for (const e of graph.moduleEdges || []) {
        if (!byTarget.has(e.to)) byTarget.set(e.to, { callers: [], tests: [], specs: [] });
        if (e.kind === "tests") byTarget.get(e.to).tests.push(e.from);
        else if (e.kind === "specifies") byTarget.get(e.to).specs.push(e.from);
        else byTarget.get(e.to).callers.push(\`\${e.from} (\${e.kind})\`);
      }
      const items = [...byTarget.entries()].sort((a, b) => (b[1].callers.length + b[1].tests.length) - (a[1].callers.length + a[1].tests.length))
        .filter(([k, v]) => !q || k.toLowerCase().includes(q) || JSON.stringify(v).toLowerCase().includes(q));
      el.innerHTML = \`<h2 style="margin-bottom:0.75rem;">Cross-Layer Blast Radius (\${items.length})</h2>\` + items.map(([target, info]) => \`
        <div class="card">
          <div class="row-head"><code>\${esc(target)}</code> <span class="meta">\${info.callers.length} callers · \${info.tests.length} tests · specs: \${esc(info.specs.join(", ") || "n/a")}</span></div>
          \${info.callers.length ? \`<div class="meta">Callers: \${info.callers.slice(0, 18).map(c => \`<code>\${esc(c)}</code>\`).join(" ")}</div>\` : ""}
          \${info.tests.length ? \`<div class="meta">Tests: \${info.tests.map(t => \`<code>\${esc(t)}</code>\`).join(" ")}</div>\` : ""}
        </div>\`).join("");
      return;
    }
    const hosts = manifest.hosts || {};
    const claude = hosts.claude || {};
    const agy = hosts.antigravity || {};
    el.innerHTML = \`<div class="card"><h2>Dual-Host Parity</h2><div class="table-wrap"><table><thead><tr><th>Dimension</th><th>Claude Code</th><th>Google Antigravity</th></tr></thead><tbody>
      <tr><td>Min Version</td><td><code>\${esc(claude.minVersion || "n/a")}</code></td><td><code>\${esc(agy.minVersion || "n/a")}</code></td></tr>
      <tr><td>Skill Prefix</td><td><code>/tedy:&lt;id&gt;</code> (<code>plugin/skills/&lt;id&gt;/SKILL.md</code>)</td><td><code>/tedy-&lt;id&gt;</code> (compiled by <code>\${esc(agy.builder || "n/a")}</code>)</td></tr>
      <tr><td>Hook Entrypoint</td><td><code>\${esc(claude.hooks || "n/a")}</code></td><td><code>\${esc(agy.dispatcher || "n/a")}</code></td></tr>
      <tr><td>Question Tool</td><td><code>\${esc(claude.questionTool || "n/a")}</code></td><td><code>\${esc(agy.questionTool || "n/a")}</code></td></tr>
      <tr><td>Living Specs</td><td colspan="2">\${(manifest.specs || []).map(s => \`<code>\${esc(s)}</code>\`).join(" ")}</td></tr>
    </tbody></table></div></div>\`;
  }

  document.querySelectorAll("button.tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("button.tab").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      render();
    });
  });
  document.getElementById("search").addEventListener("input", e => { query = e.target.value; render(); });
  render();
</script>
</body>
</html>
`;
}

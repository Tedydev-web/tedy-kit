export function renderKitMapHtml(graph, manifest) {
  const safeJson = JSON.stringify({ graph, manifest })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tedy-kit Architecture & ADR Lineage Explorer</title>
<style>
  :root {
    --bg: #0f172a;
    --panel: #1e293b;
    --border: #334155;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --gov: #10b981;
    --amend: #f59e0b;
    --hist: #64748b;
    --accent: #38bdf8;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
  header { padding: 1.25rem 1.75rem; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; background: #0b1120; }
  h1 { margin: 0; font-size: 1.15rem; font-weight: 600; }
  .stats { display: flex; gap: 0.75rem; flex-wrap: wrap; font-size: 0.82rem; color: var(--muted); }
  .stat-pill { padding: 0.2rem 0.6rem; border-radius: 999px; background: var(--panel); border: 1px solid var(--border); }
  nav { display: flex; gap: 0.5rem; padding: 0.75rem 1.75rem; border-bottom: 1px solid var(--border); background: #111827; flex-wrap: wrap; align-items: center; }
  button.tab { background: var(--panel); color: var(--text); border: 1px solid var(--border); padding: 0.4rem 0.85rem; border-radius: 6px; cursor: pointer; font-size: 0.85rem; }
  button.tab.active { border-color: var(--accent); color: var(--accent); font-weight: 600; }
  input#search { margin-left: auto; min-width: 260px; padding: 0.42rem 0.75rem; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 0.85rem; }
  main { padding: 1.25rem 1.75rem; max-width: 1440px; margin: 0 auto; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 1rem; margin-bottom: 0.75rem; }
  .row-head { display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.35rem; }
  .badge { font-size: 0.72rem; padding: 0.12rem 0.5rem; border-radius: 4px; font-weight: 600; text-transform: uppercase; }
  .badge.governing { background: rgba(16,185,129,0.16); color: var(--gov); border: 1px solid rgba(16,185,129,0.4); }
  .badge.partially-amended { background: rgba(245,158,11,0.16); color: var(--amend); border: 1px solid rgba(245,158,11,0.4); }
  .badge.superseded, .badge.archived { background: rgba(100,116,139,0.2); color: var(--muted); border: 1px solid var(--border); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8rem; background: rgba(15,23,42,0.7); padding: 0.1rem 0.35rem; border-radius: 4px; color: #e2e8f0; }
  .meta { font-size: 0.82rem; color: var(--muted); margin-top: 0.35rem; }
  ul.bullets { margin: 0.45rem 0 0 1.1rem; padding: 0; font-size: 0.85rem; color: #cbd5e1; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { text-align: left; padding: 0.55rem 0.65rem; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; }
</style>
</head>
<body>
<header>
  <h1>tedy-kit Deep Architecture & ADR Lineage Map</h1>
  <div class="stats" id="stats"></div>
</header>
<nav>
  <button class="tab active" data-tab="adrs">ADR Lineage & Authority</button>
  <button class="tab" data-tab="overlaps">Surface Overlap Matrix</button>
  <button class="tab" data-tab="impact">Cross-Layer Blast Radius</button>
  <button class="tab" data-tab="hosts">Dual-Host Parity</button>
  <input id="search" type="search" placeholder="Filter by ADR #, file path, skill, gate, or keyword...">
</nav>
<main id="view"></main>
<script id="payload" type="application/json">${safeJson}</script>
<script>
  const data = JSON.parse(document.getElementById("payload").textContent);
  const { graph, manifest } = data;
  let activeTab = "adrs";
  let query = "";

  const counts = { gov: 0, amend: 0, hist: 0 };
  for (const a of graph.adrs) {
    if (a.authority === "governing") counts.gov++;
    else if (a.authority === "partially-amended") counts.amend++;
    else counts.hist++;
  }
  document.getElementById("stats").innerHTML = [
    \`<span class="stat-pill">\${graph.adrs.length} ADRs (\${counts.gov} governing, \${counts.amend} amended, \${counts.hist} historical)</span>\`,
    \`<span class="stat-pill">\${manifest.skills.length} skills · \${manifest.gates.length} gates · \${manifest.clis.length} CLIs</span>\`,
    \`<span class="stat-pill">\${graph.moduleEdges.length} cross-layer edges</span>\`
  ].join("");

  function esc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function render() {
    const q = query.toLowerCase().trim();
    const el = document.getElementById("view");
    if (activeTab === "adrs") {
      const rows = [...graph.adrs].reverse().filter(a => !q || JSON.stringify(a).toLowerCase().includes(q));
      el.innerHTML = rows.map(a => \`
        <div class="card">
          <div class="row-head">
            <code>ADR \${esc(a.id)}</code>
            <span class="badge \${esc(a.authority)}">\${esc(a.authority)}</span>
            <strong>\${esc(a.title)}</strong>
            <span class="meta">(\${esc(a.date || "n/a")})</span>
          </div>
          <div class="meta">\${esc(a.statusLine)}</div>
          \${a.decisionBullets.length ? \`<ul class="bullets">\${a.decisionBullets.map(b => \`<li>\${esc(b)}</li>\`).join("")}</ul>\` : ""}
          <div class="meta">
            Heads: \${a.governingHeads.map(h => \`<code>\${esc(h)}</code>\`).join(" ") || "none"}
            \${a.predecessors.length ? " | Modifies: " + a.predecessors.map(p => \`<code>\${esc(p.id)} (\${esc(p.kind)})</code>\`).join(" ") : ""}
            \${a.successors.length ? " | Successors: " + a.successors.map(s => \`<code>\${esc(s.id)} (\${esc(s.kind)})</code>\`).join(" ") : ""}
          </div>
          \${a.livePaths.length ? \`<div class="meta">Live surfaces: \${a.livePaths.map(p => \`<code>\${esc(p)}</code>\`).join(" ")}</div>\` : ""}
          \${a.historicalPaths.length ? \`<div class="meta">Moved/archived paths: \${a.historicalPaths.map(p => \`<code>\${esc(p.from)} -> \${esc(p.to || p.tag || p.status)}</code>\`).join(" ")}</div>\` : ""}
        </div>\`).join("");
      return;
    }
    if (activeTab === "overlaps") {
      const entries = Object.entries(graph.surfaceOverlaps)
        .sort((a, b) => b[1].totalAdrs - a[1].totalAdrs)
        .filter(([k, v]) => !q || k.toLowerCase().includes(q) || JSON.stringify(v).toLowerCase().includes(q));
      el.innerHTML = \`<div class="card"><table><thead><tr><th>Surface</th><th>Total</th><th>Head</th><th>Governing ADRs</th><th>Partially-Amended (with Successors)</th><th>Superseded/Archived</th></tr></thead><tbody>\${
        entries.map(([surf, ov]) => \`<tr>
          <td><code>\${esc(surf)}</code></td>
          <td>\${ov.totalAdrs}</td>
          <td><code>\${esc(ov.headAdr || "-")}</code></td>
          <td>\${ov.governingAdrs.map(x => \`<code>\${esc(x)}</code>\`).join(" ")}</td>
          <td>\${ov.partiallyAmendedAdrs.map(x => \`<code>\${esc(x.id)}->[\${esc(x.overriddenOrAmendedBy.join(","))}]</code>\`).join(" ")}</td>
          <td>\${ov.historicalAdrs.map(x => \`<code>\${esc(x)}</code>\`).join(" ")}</td>
        </tr>\`).join("")
      }</tbody></table></div>\`;
      return;
    }
    if (activeTab === "impact") {
      const byTarget = new Map();
      for (const e of graph.moduleEdges) {
        if (!byTarget.has(e.to)) byTarget.set(e.to, { callers: [], tests: [], specs: [] });
        if (e.kind === "tests") byTarget.get(e.to).tests.push(e.from);
        else if (e.kind === "specifies") byTarget.get(e.to).specs.push(e.from);
        else byTarget.get(e.to).callers.push(\`\${e.from} (\${e.kind})\`);
      }
      const items = [...byTarget.entries()].sort((a, b) => (b[1].callers.length + b[1].tests.length) - (a[1].callers.length + a[1].tests.length))
        .filter(([k, v]) => !q || k.toLowerCase().includes(q) || JSON.stringify(v).toLowerCase().includes(q));
      el.innerHTML = items.map(([target, info]) => \`
        <div class="card">
          <div class="row-head"><code>\${esc(target)}</code> <span class="meta">\${info.callers.length} callers · \${info.tests.length} tests · specs: \${esc(info.specs.join(", ") || "n/a")}</span></div>
          \${info.callers.length ? \`<div class="meta">Callers: \${info.callers.slice(0, 18).map(c => \`<code>\${esc(c)}</code>\`).join(" ")}</div>\` : ""}
          \${info.tests.length ? \`<div class="meta">Tests: \${info.tests.map(t => \`<code>\${esc(t)}</code>\`).join(" ")}</div>\` : ""}
        </div>\`).join("");
      return;
    }
    el.innerHTML = \`<div class="card"><table><thead><tr><th>Dimension</th><th>Claude Code</th><th>Google Antigravity</th></tr></thead><tbody>
      <tr><td>Min Version</td><td><code>\${esc(manifest.hosts.claude.minVersion)}</code></td><td><code>\${esc(manifest.hosts.antigravity.minVersion)}</code></td></tr>
      <tr><td>Skill Prefix</td><td><code>/tedy:&lt;id&gt;</code> (<code>plugin/skills/&lt;id&gt;/SKILL.md</code>)</td><td><code>/tedy-&lt;id&gt;</code> (compiled by <code>\${esc(manifest.hosts.antigravity.builder)}</code>)</td></tr>
      <tr><td>Hook Entrypoint</td><td><code>\${esc(manifest.hosts.claude.hooks)}</code></td><td><code>\${esc(manifest.hosts.antigravity.dispatcher)}</code></td></tr>
      <tr><td>Question Tool</td><td><code>\${esc(manifest.hosts.claude.questionTool)}</code></td><td><code>\${esc(manifest.hosts.antigravity.questionTool)}</code></td></tr>
      <tr><td>Living Specs</td><td colspan="2">\${manifest.specs.map(s => \`<code>\${esc(s)}</code>\`).join(" ")}</td></tr>
    </tbody></table></div>\`;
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

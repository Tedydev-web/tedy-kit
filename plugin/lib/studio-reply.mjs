import { reportTheme } from "./report-theme.mjs";
import { escapeHtml as esc, assertNoSecretsInStudio } from "./studio-render.mjs";

const shapes = {
  bullet: ["source", "unit", "max", "baseline", "direction"],
  metrics: ["source"], score: ["source", "max"], compare: ["source", "unit", "series"],
  trend: ["source", "unit"], list: [], cards: [], status: [], flow: [], checklist: [], details: [],
};

function requireValue(condition, field) {
  if (!condition) throw new Error("Invalid reply " + field);
}

function fields(value, allowed) {
  requireValue(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)), "fields");
}

function label(value) {
  requireValue(typeof value === "string" && value.trim() && value.length <= 4000 &&
    !/[\0-\x08\x0b-\x1f\x7f]/.test(value), "text");
  assertNoSecretsInStudio(value, "text", "reply");
  return value;
}

function magnitude(value) {
  requireValue(Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER, "magnitude");
  return value;
}

function validateBlock(block) {
  const type = block?.type;
  requireValue(typeof type === "string" && Object.hasOwn(shapes, type), "block type");
  fields(block, ["type", "title", "rows", ...shapes[type]]);
  label(block.title);
  if (shapes[type].includes("source")) label(block.source);
  if (shapes[type].includes("unit")) label(block.unit);
  if (type === "score") requireValue(magnitude(block.max) > 0, "scale");
  if (type === "bullet") {
    requireValue(magnitude(block.max) > 0, "scale");
    requireValue(["lower", "higher"].includes(block.direction), "direction");
    label(block.baseline);
  }
  if (type === "compare") {
    const names = block.series;
    requireValue(Array.isArray(names) && [1, 2].includes(names.length) &&
      new Set(names.map(name => label(name).trim())).size === names.length, "series");
  }
  const { rows } = block;
  requireValue(Array.isArray(rows) && rows.length >= (["flow","trend"].includes(type) ? 2 : 1) && rows.length <= (type === "trend" ? 6 : 32), "row count");
  const seen = new Set();
  for (const row of rows) {
    requireValue(Array.isArray(row) && row.length === (type === "bullet" ? 4 : type === "status" ? 3 : 1 + (block.series?.length ?? 1)), "row width");
    const key = label(row[0]).trim();
    requireValue(!seen.has(key), "duplicate row label");
    seen.add(key);
    if (type === "checklist") requireValue(typeof row[1] === "boolean", "checked state");
    else if (type === "bullet") row.slice(1).forEach(v => requireValue(magnitude(v) <= block.max, "scale"));
    else if (type === "score") requireValue(magnitude(row[1]) <= block.max, "score");
    else if (type === "compare" || type === "trend") row.slice(1).forEach(magnitude);
    else row.slice(1).forEach(label);
  }
}

const words = {
  vi: { copy: "Sao chép", ok: "Đã sao chép", manual: "Hãy chọn và sao chép thủ công.", local: "Chỉ đánh dấu trên trang này. Tải lại sẽ đặt lại.", source: "Nguồn", progress: "Đã chọn" },
  en: { copy: "Copy", ok: "Copied", manual: "Select and copy the text manually.", local: "Local checklist. Reload to reset.", source: "Source", progress: "Selected" }
};

function display(block, row, i) {
  if (block.type === "checklist") return row[1] ? "[x]" : "[ ]";
  if (block.type === "score") return `${row[1]} / ${block.max}`;
  if (block.unit) return `${row[i]} ${block.unit}`;
  return row[i];
}

function bullet(block, row, w) {
  const [, value, target, previous] = row;
  const lower = block.direction === "lower";
  const missed = lower ? value > target : value < target;
  const vi = w === words.vi;
  const status = vi ? (missed ? "chưa đạt" : "đạt") : (missed ? "outside target" : "on target");
  const goal = [vi ? "mục tiêu" : "target", lower ? "≤" : "≥", target, block.unit].join(" ");
  const before = (vi ? "trước đó " : "was ") + previous + " · " + block.baseline;
  return { missed, status, goal, before };
}

function textBlock(block, w) {
  const rows = block.rows.map(row => {
    if (block.type === "bullet") {
      const { status, goal, before } = bullet(block, row, w);
      return [row[0], display(block, row, 1), goal, status, before].join(" · ");
    }
    if (block.type === "checklist") return display(block,row,1) + " " + row[0];
    return [row[0], ...row.slice(1).map((v, i) =>
      (block.series ? block.series[i] + " " : "") + display(block, row, i + 1))].join(" · ");
  });
  return [block.title, ...rows, block.source && w.source + " · " + block.source].filter(Boolean).join("\n");
}

function chart(block) {
  const { type, rows, series } = block;
  const max = block.max ?? (Math.max(...rows.flatMap(r => r.slice(1))) || 1);
  if (type === "trend") {
    const points = rows.map(([, v], i) => [(i + 0.5) * 400 / rows.length, 84 - 80 * (v / max)]);
    return `<svg class="trend" aria-hidden="true" viewBox="0 0 400 88" preserveAspectRatio="none">
      <polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${points.join(" ")}"/>
      ${points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="currentColor"/>`).join("")}</svg>
      <ol class="values" style="grid-template-columns:repeat(${rows.length},minmax(0,1fr))">${rows.map(r => `<li>${esc(r[0])} <b>${esc(display(block,r,1))}</b></li>`).join("")}</ol>`;
  }
  return rows.map(row => `<div class="group"><b>${esc(row[0])}</b>${row.slice(1).map((v,i) =>
    `<div class="bar"><span>${esc(series?.[i] ?? "")}</span><strong>${esc(display(block,row,i+1))}</strong>
    <div aria-hidden="true" class="track"><i style="width:${100*(v/max)}%"></i></div></div>`).join("")}</div>`).join("");
}

function htmlRows(block, w, index) {
  const { type, rows } = block;
  if (type === "bullet") return rows.map(row => {
    const { missed, status, goal, before } = bullet(block, row, w);
    const position = v => 100 * (v / block.max);
    return `<div class="group"><div class="row"><b>${esc(row[0])}</b><strong>${esc(display(block,row,1))}</strong></div>
      <div class="meter" aria-hidden="true"><i style="width:${position(row[1])}%"></i><span style="left:${position(row[2])}%"></span></div>
      <div class="row"><span>${esc(goal)} · <b class="${missed ? "miss" : "met"}">${status}</b></span><small>${esc(before)}</small></div></div>`;
  }).join("");
  if (["score","compare","trend"].includes(type)) return chart(block);
  if (type === "checklist") {
    const n = rows.filter(row => row[1]).length;
    return `<div class="row local"><small>${w.local}</small>
      <div class="fraction"><output aria-label="${w.progress}">${n} / ${rows.length}</output>
      <svg width="38" height="38" aria-hidden="true" viewBox="0 0 40 40" fill="none" stroke-width="4">
      <circle stroke="var(--faint)" cx="20" cy="20" r="17"/>
      <circle stroke="var(--ink)" cx="20" cy="20" r="17" transform="rotate(-90 20 20)" pathLength="${rows.length}" stroke-dasharray="${n} ${rows.length}"/>
      </svg></div></div>
      ${rows.map(([name, checked]) => `<label><input disabled type="checkbox" autocomplete="off" ${checked ? "checked" : ""}><span>${esc(name)}</span></label>`).join("")}`;
  }
  if (type === "details") return rows.map(([name, body]) =>
    `<details name="group-${index}"><summary>${esc(name)}</summary><p>${esc(body)}</p><button type="button" hidden>${w.copy}</button> <small role="status"></small></details>`).join("");
  const tag = ["list","flow"].includes(type) ? "ol" : "ul";
  return `<${tag} class="${type}">${rows.map(([name,value,body]) => {
    if (type === "status") return `<li class="row"><div><b>${esc(name)}</b><p>${esc(body)}</p></div><strong>${esc(value)}</strong></li>`;
    if (type === "metrics") return `<li><small>${esc(name)}</small><b>${esc(value)}</b></li>`;
    return `<li><b>${esc(name)}</b><p>${esc(value)}</p></li>`;
  }).join("")}</${tag}>`;
}

function controls(w) {
  for (const progress of document.querySelectorAll(".fraction circle:last-child")) {
    const group = progress.closest("section");
    const inputs = [...group.querySelectorAll("input")];
    const update = () => {
      const n = inputs.filter(input => input.checked).length;
      progress.setAttribute("stroke-dasharray", n + " " + inputs.length);
      group.querySelector("output").textContent = n + " / " + inputs.length;
    };
    group.addEventListener("change", update);
    update();
    for (const input of inputs) input.disabled = false;
  }
  for (const button of document.querySelectorAll("details button")) {
    button.hidden = false;
    button.addEventListener("click", async () => {
      const result = button.nextElementSibling;
      result.textContent = "";
      try {
        await navigator.clipboard.writeText(button.previousElementSibling.textContent);
        result.textContent = w.ok;
      } catch {
        result.textContent = w.manual;
      }
    });
  }
}

const styles = `
*{box-sizing:border-box}
body{margin:0;color:var(--text);font:15px/1.5 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
article{max-width:46rem;margin:auto;--ink:color-mix(in srgb,var(--chart-2,#169579) 72%,var(--text));--faint:color-mix(in srgb,var(--text) 10%,transparent)}
h1,h2,ol,ul,p{margin:0;padding:0}
h1{line-height:1.35;font-size:19px;letter-spacing:-.02em}
h2{margin-bottom:10px;font-size:16px}
p,summary{white-space:pre-wrap}
p,small,footer{color:var(--muted)}
small,footer{font-size:13px}
section{margin-top:18px}
section+section{border-top:1px solid var(--border);padding-top:16px}
article>p{margin-top:5px}
h1,h2{font-weight:650}
footer{margin-top:8px}
ul{list-style:none}
.metrics,.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,174px),1fr));gap:8px}
.metrics li,.cards li{border:1px solid var(--border);border-radius:var(--radius,12px);padding:16px}
.metrics b{display:block;font-size:22px;letter-spacing:-.02em}
.row,.bar{display:flex;gap:4px 12px;align-items:baseline;flex-wrap:wrap;justify-content:space-between}
.status .row>div{flex:1 1 190px}
.status strong{border-radius:40px;background:var(--info-bg);padding:3px 10px;font-size:13px}
.status li,.list li,details{padding:9px 0}
.status li+li,.list li+li,details+details{border-top:1px solid var(--border)}
.list,.flow{padding-inline-start:1.6rem}
li::marker{color:var(--ink);font-weight:600}
.flow li{padding:4px 0 4px 10px;border-inline-start:2px solid var(--faint)}
.flow li:last-child{border-color:var(--ink)}
.group+.group{margin-top:12px}
.meter{position:relative;background:var(--faint);margin:9px 2px;height:16px;display:flex;align-items:center}
.meter i{height:7px;background:var(--muted)}
.meter span{position:absolute;top:-2px;bottom:-2px;width:3px;transform:translateX(-50%);background:var(--text);outline:1px solid var(--bg)}
.miss{background:var(--warn-bg);color:var(--warn-fg);padding:2px 5px;border-radius:4px}
.met{font-weight:400}
.bar{font-size:14px;margin-top:4px}
.track{height:8px;flex-basis:100%;border-radius:12px;background:var(--faint)}
.track i{display:block;height:100%;border-radius:inherit;background:var(--ink)}
.bar:not(:last-child) i{background:var(--muted)}
.trend{display:block;width:100%;height:96px;color:var(--ink);border-bottom:1px solid var(--border)}
.values{display:grid;text-align:center;list-style:none;font-size:13px;padding-top:6px}
.values b{display:block}
.values li{padding:0 2px}
label{display:flex;align-items:flex-start;gap:10px;padding:10px 0;cursor:pointer}
input{accent-color:var(--ink);width:24px;height:24px;flex:none;margin:0}
input:checked+span{color:var(--muted);text-decoration:line-through}
output{font-weight:600}
.local{align-items:center}
.fraction{display:flex;align-items:center;gap:12px}
.local small{flex:1 1 140px}
summary{min-height:38px}
summary,button{cursor:pointer;font-weight:600;padding:5px 0}
button{background:var(--faint);border:0;border-radius:8px;padding:8px 12px;color:inherit;font:inherit;min-height:44px;margin-top:10px}
details p{margin-top:6px;color:inherit}
:focus-visible{outline:2px solid var(--text);outline-offset:3px}
`;

export function replyContent(doc) {
  fields(doc, ["lead","note","lang","blocks"]);
  const { lead, note, lang = "vi", blocks } = doc;
  label(lead);
  if (note !== undefined) label(note);
  requireValue(lang === "vi" || lang === "en", "language");
  requireValue(Array.isArray(blocks) && blocks.length >= 1 && blocks.length <= 8, "block count");
  blocks.forEach(validateBlock);
  const w = words[lang];
  const plain = [lead, note, ...blocks.map(b => textBlock(b,w))].filter(Boolean).join("\n\n");
  const html = `<article><h1>${esc(lead)}</h1>${note ? `<p>${esc(note)}</p>` : ""}
${blocks.map((b,i) => `<section><h2>${esc(b.title)}</h2>${htmlRows(b,w,i)}${b.source ? `<footer>${w.source} · ${esc(b.source)}</footer>` : ""}</section>`).join("\n")}
</article>`;
  return { plain, html };
}

export function replyStyles(t3Inline = false) {
  const theme = reportTheme(t3Inline, { followSystem: true }) + (t3Inline ? "" : "body{background:var(--bg);padding:20px}");
  return theme + styles;
}

export function renderReply(doc, { t3Inline = false, text = false } = {}) {
  const { plain, html } = replyContent(doc);
  if (text) return plain;
  const { lang = "vi", lead, blocks } = doc;
  const w = words[lang];
  const interactive = blocks.some(b => ["checklist", "details"].includes(b.type));
  return `<!doctype html><html lang="${lang}"${t3Inline ? ' data-t3-inline="1"' : ""}><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(lead)}</title><style>${replyStyles(t3Inline)}</style></head>
<body>${html}${interactive ? `<script>(${controls})(${JSON.stringify(w)})</script>` : ""}</body></html>`;
}

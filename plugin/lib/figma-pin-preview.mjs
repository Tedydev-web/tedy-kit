import { tmpdir } from "node:os";
import { join } from "node:path";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);

export function previewPath(file, node) {
  const safeFile = String(file ?? "figma").replace(/[^\w-]/g, "-");
  const safeNode = String(node ?? "node").replace(/[^\w-]/g, "-");
  return join(tmpdir(), `figma-pin-preview-${safeFile}-${safeNode}.html`);
}

export function regionBoundsFromMeta(clientMeta) {
  const offset = clientMeta?.node_offset ?? { x: 0, y: 0 };
  const pinX = Number(offset.x ?? 0);
  const pinY = Number(offset.y ?? 0);
  const hasRegion = Number.isFinite(clientMeta?.region_width) && Number.isFinite(clientMeta?.region_height) && clientMeta.region_width > 0 && clientMeta.region_height > 0;
  if (!hasRegion) return { x: pinX, y: pinY, width: 0, height: 0, pinX, pinY, isRegion: false };
  const width = Number(clientMeta.region_width);
  const height = Number(clientMeta.region_height);
  const corner = clientMeta.comment_pin_corner ?? "bottom-right";
  const x = corner.endsWith("right") ? pinX - width : pinX;
  const y = corner.startsWith("bottom") ? pinY - height : pinY;
  return { x, y, width, height, pinX, pinY, isRegion: true, corner };
}

function overlaps(a, b) {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

export function hitTestPin(frameDoc, clientMeta) {
  const rootBox = frameDoc?.absoluteBoundingBox;
  if (!rootBox || !clientMeta) return [];
  const bounds = regionBoundsFromMeta(clientMeta);
  const probe = {
    x: rootBox.x + bounds.x,
    y: rootBox.y + bounds.y,
    width: bounds.isRegion ? bounds.width : 1,
    height: bounds.isRegion ? bounds.height : 1,
  };
  const hits = [];
  const walk = (node) => {
    if (!node || node.visible === false || (typeof node.opacity === "number" && node.opacity <= 0)) return;
    const box = node.absoluteBoundingBox;
    if (box && overlaps(box, probe)) {
      hits.push({
        id: node.id,
        type: node.type ?? "NODE",
        name: node.name ?? "",
        text: node.type === "TEXT" ? String(node.characters ?? "").replace(/\s+/g, " ").trim().slice(0, 80) : undefined,
        area: Math.max(0, box.width) * Math.max(0, box.height),
      });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(frameDoc);
  return hits.sort((a, b) => b.area - a.area);
}

export function describeHit(hit) {
  const label = hit.text ? `"${hit.text}"` : `"${hit.name}"`;
  return `${hit.type} ${label} (${hit.id})`;
}

export function formatSpatialReceipt(frameDoc, clientMeta, resolved, hits) {
  const box = frameDoc.absoluteBoundingBox;
  const bounds = regionBoundsFromMeta(clientMeta);
  const deepest = hits.filter((hit) => hit.id !== frameDoc.id).slice(-3).reverse();
  const hitSummary = deepest.length ? deepest.map(describeHit).join(" | ") : `${frameDoc.type} "${frameDoc.name}" (canvas background)`;
  const pinLine = bounds.isRegion
    ? `FrameOffsetRegion @ (${Math.round(bounds.x)}, ${Math.round(bounds.y)}) ${Math.round(bounds.width)}x${Math.round(bounds.height)} corner=${bounds.corner} pin=(${Math.round(bounds.pinX)}, ${Math.round(bounds.pinY)})`
    : `FrameOffset @ (${Math.round(bounds.pinX)}, ${Math.round(bounds.pinY)})`;
  return [
    `Spatial Receipt:`,
    `  Frame : ${frameDoc.id} (${frameDoc.type ?? "NODE"} "${frameDoc.name ?? ""}", ${Math.round(box.width)}x${Math.round(box.height)})`,
    `  Target: ${resolved?.reason ?? "default"}${resolved?.target && resolved.target.id !== frameDoc.id ? ` -> ${describeHit({ id: resolved.target.id, type: resolved.target.type ?? "NODE", name: resolved.target.name ?? "", text: resolved.target.type === "TEXT" ? String(resolved.target.characters ?? "").replace(/\s+/g, " ").trim().slice(0, 80) : undefined })}` : ""}`,
    `  Pin   : ${pinLine}`,
    `  Hits  : ${hitSummary}`,
  ].join("\n");
}

function collectShapes(frameDoc) {
  const rootBox = frameDoc.absoluteBoundingBox;
  const boxes = [];
  const labels = [];
  const walk = (node, depth) => {
    if (!node || node.visible === false || (typeof node.opacity === "number" && node.opacity <= 0)) return;
    const b = node.absoluteBoundingBox;
    if (b && depth > 0) {
      const rx = b.x - rootBox.x;
      const ry = b.y - rootBox.y;
      if (node.type === "TEXT" && typeof node.characters === "string" && node.characters.trim()) {
        labels.push({ x: rx, y: ry, w: b.width, h: b.height, text: node.characters.replace(/\s+/g, " ").trim().slice(0, 48) });
      } else if (["FRAME", "INSTANCE", "COMPONENT", "RECTANGLE", "GROUP"].includes(node.type) && boxes.length < 300) {
        boxes.push({ x: rx, y: ry, w: b.width, h: b.height, name: node.name ?? "" });
      }
    }
    for (const child of node.children ?? []) walk(child, depth + 1);
  };
  walk(frameDoc, 0);
  return { boxes, labels };
}

export function renderPinPreviewHtml(frameDoc, clientMeta, options = {}) {
  const box = frameDoc.absoluteBoundingBox;
  const width = Math.max(1, Math.round(box.width));
  const height = Math.max(1, Math.round(box.height));
  const bounds = regionBoundsFromMeta(clientMeta);
  const hits = options.hits ?? hitTestPin(frameDoc, clientMeta);
  const receiptText = formatSpatialReceipt(frameDoc, clientMeta, options.resolved, hits);
  const { boxes, labels } = collectShapes(frameDoc);
  const maxViewHeight = 760;
  const scale = Math.min(1, maxViewHeight / height, 420 / width);
  const svgW = Math.max(160, Math.round(width * scale));
  const svgH = Math.max(120, Math.round(height * scale));
  const backdrop = options.screenshotBuffer
    ? `<image href="data:image/png;base64,${options.screenshotBuffer.toString("base64")}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" />`
    : [
        `<rect x="0" y="0" width="${width}" height="${height}" fill="#121518" stroke="#39414a" stroke-width="2" />`,
        ...boxes.map((item) => `<rect x="${item.x.toFixed(1)}" y="${item.y.toFixed(1)}" width="${Math.max(1, item.w).toFixed(1)}" height="${Math.max(1, item.h).toFixed(1)}" fill="rgba(148,163,184,0.06)" stroke="rgba(148,163,184,0.28)" stroke-width="1"><title>${esc(item.name)}</title></rect>`),
        ...labels.map((item) => {
          const fontSize = Math.max(9, Math.min(16, Math.round(item.h * 0.72) || 12));
          return `<text x="${item.x.toFixed(1)}" y="${(item.y + fontSize).toFixed(1)}" fill="#cbd5e1" font-size="${fontSize}" font-family="system-ui, sans-serif">${esc(item.text)}</text>`;
        }),
      ].join("\n      ");

  const regionSvg = bounds.isRegion
    ? `<rect class="pin-region" x="${bounds.x.toFixed(1)}" y="${bounds.y.toFixed(1)}" width="${bounds.width.toFixed(1)}" height="${bounds.height.toFixed(1)}" fill="rgba(239,68,68,0.18)" stroke="#ef4444" stroke-width="2.5" stroke-dasharray="6 4" rx="4" />`
    : "";
  const dotSvg = [
    `<line x1="${(bounds.pinX - 14).toFixed(1)}" y1="${bounds.pinY.toFixed(1)}" x2="${(bounds.pinX + 14).toFixed(1)}" y2="${bounds.pinY.toFixed(1)}" stroke="#ef4444" stroke-width="2" />`,
    `<line x1="${bounds.pinX.toFixed(1)}" y1="${(bounds.pinY - 14).toFixed(1)}" x2="${bounds.pinX.toFixed(1)}" y2="${(bounds.pinY + 14).toFixed(1)}" stroke="#ef4444" stroke-width="2" />`,
    `<circle class="pin-dot" cx="${bounds.pinX.toFixed(1)}" cy="${bounds.pinY.toFixed(1)}" r="8" fill="#ef4444" stroke="#ffffff" stroke-width="2.5" />`,
  ].join("\n      ");

  const bodyBlock = options.body ? `<div class="card"><h2>Comment Body</h2><pre>${esc(options.body)}</pre></div>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Figma Pin Preview · ${esc(frameDoc.id)}</title>
<style>
  body { margin: 0; padding: 20px; background: #0b0e11; color: #e2e8f0; font-family: ui-sans-serif, system-ui, sans-serif; }
  .wrap { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; max-width: 1120px; margin: 0 auto; }
  .canvas { background: #161b22; padding: 14px; border-radius: 10px; border: 1px solid #30363d; }
  .panel { flex: 1; min-width: 320px; display: flex; flex-direction: column; gap: 14px; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 14px 16px; }
  h1 { margin: 0 0 8px; font-size: 16px; }
  h2 { margin: 0 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: #94a3b8; }
  pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12.5px; line-height: 1.5; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #7f1d1d; color: #fecaca; font-size: 12px; font-weight: 600; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="canvas">
      <svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${width} ${height}">
      ${backdrop}
      ${regionSvg}
      ${dotSvg}
      </svg>
    </div>
    <div class="panel">
      <div class="card">
        <h1>${esc(frameDoc.name ?? frameDoc.id)} <span class="badge">${options.screenshotBuffer ? "PNG + Pin Overlay" : "Wireframe · 0 extra API calls"}</span></h1>
        <pre>${esc(receiptText)}</pre>
      </div>
      ${bodyBlock}
    </div>
  </div>
</body>
</html>
`;
}

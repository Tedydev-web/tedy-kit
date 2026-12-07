import { createHash } from "node:crypto";
import { secretShaped } from "./public-scan.mjs";

function safeJsonPayload(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function assertNoSecretsInCanvas(text, label) {
  const lines = String(text ?? "").split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    if (secretShaped(lines[idx])) {
      throw new Error(`studio canvas refused: ${label} line ${idx + 1} contains credential or secret-shaped text`);
    }
  }
}

function normalizeAnchorText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function computeBlockAnchorHash(kind, text) {
  return createHash("sha256").update(`${kind}:${normalizeAnchorText(text)}`).digest("hex").slice(0, 12);
}

export function parseMarkdownBlocks(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  const headingStack = [];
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
  const pushBlock = (raw) => {
    const parentHeading = headingStack.map((h) => h.text).join(" > ");
    blocks.push({
      ...raw,
      parentHeading,
      normText: normalizeAnchorText(raw.text),
      anchorHash: computeBlockAnchorHash(raw.kind, raw.text),
    });
  };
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
      pushBlock({ id: `B${blocks.length + 1}`, kind: "code", lang, startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      const level = line.match(/^#+/)[0].length;
      const text = line.replace(/^#{1,6}\s+/, "").trim();
      while (headingStack.length && headingStack.at(-1).level >= level) headingStack.pop();
      pushBlock({ id: `B${blocks.length + 1}`, kind: "heading", level, startLine, endLine: startLine, lineLabel: `L${startLine}`, text });
      headingStack.push({ level, text });
      i += 1;
      continue;
    }
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim() !== "" && (/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        buf.push(lines[i]);
        i += 1;
      }
      pushBlock({ id: `B${blocks.length + 1}`, kind: "list", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
      continue;
    }
    if (line.trim().startsWith("|")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        buf.push(lines[i]);
        i += 1;
      }
      pushBlock({ id: `B${blocks.length + 1}`, kind: "table", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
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
    pushBlock({ id: `B${blocks.length + 1}`, kind: "paragraph", startLine, endLine: i, lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`, text: buf.join("\n") });
  }
  return blocks;
}

const CLIENT_ESC_JS = 'function esc(s) { return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }';

function escapeRegexLiteral(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findExactClosingTicks(src, from, ticks) {
  let pos = from;
  while (pos < src.length) {
    if (src[pos] === "`") {
      let run = 1;
      while (src[pos + run] === "`") run += 1;
      if (run === ticks) return pos;
      pos += run;
      continue;
    }
    pos += 1;
  }
  return -1;
}

function tokenizeAtomicSpans(text) {
  const src = String(text ?? "").normalize("NFC");
  let openMark = "\uE000";
  let closeMark = "\uE001";
  let salt = 0;
  while (src.includes(openMark) || src.includes(closeMark)) {
    salt += 1;
    openMark = `\uE000${salt}\uE002`;
    closeMark = `\uE003${salt}\uE001`;
  }
  const atoms = [];
  let masked = "";
  let i = 0;
  while (i < src.length) {
    if (src[i] === "`") {
      let ticks = 1;
      while (src[i + ticks] === "`") ticks += 1;
      const close = findExactClosingTicks(src, i + ticks, ticks);
      if (close !== -1) {
        const idx = atoms.length;
        atoms.push(src.slice(i, close + ticks));
        masked += `${openMark}${idx}${closeMark}`;
        i = close + ticks;
        continue;
      }
      masked += src.slice(i, i + ticks);
      i += ticks;
      continue;
    }
    if ((src[i] === "!" && src[i + 1] === "[") || src[i] === "[") {
      const start = i;
      let cursor = src[i] === "!" ? i + 2 : i + 1;
      let bracketDepth = 1;
      while (cursor < src.length && bracketDepth > 0 && src[cursor] !== "\n") {
        if (src[cursor] === "\\") {
          cursor += 2;
          continue;
        }
        if (src[cursor] === "[") bracketDepth += 1;
        else if (src[cursor] === "]") bracketDepth -= 1;
        if (bracketDepth > 0) cursor += 1;
      }
      if (bracketDepth === 0 && src[cursor] === "]" && src[cursor + 1] === "(") {
        let p = cursor + 2;
        let depth = 1;
        while (p < src.length && depth > 0 && !/\s/.test(src[p])) {
          if (src[p] === "(") depth += 1;
          else if (src[p] === ")") depth -= 1;
          p += 1;
        }
        if (depth === 0) {
          const idx = atoms.length;
          atoms.push(src.slice(start, p));
          masked += `${openMark}${idx}${closeMark}`;
          i = p;
          continue;
        }
      }
    }
    masked += src[i];
    i += 1;
  }
  const escOpen = escapeRegexLiteral(openMark);
  const escClose = escapeRegexLiteral(closeMark);
  const tokRe = new RegExp(`${escOpen}\\d+${escClose}|\\*\\*|__|~~|[\\p{L}\\p{M}\\p{N}_-]+|\\s+|[^\\s]`, "gu");
  const restoreRe = new RegExp(`${escOpen}(\\d+)${escClose}`, "g");
  return (masked.match(tokRe) ?? []).map((tok) => tok.replace(restoreRe, (_, idx) => atoms[Number(idx)] ?? ""));
}

export function computeTableRowDiffHtml(prevTable, nextTable) {
  const prevRows = String(prevTable ?? "").normalize("NFC").split("\n");
  const nextRows = String(nextTable ?? "").normalize("NFC").split("\n");
  if (prevRows.length > 200 || nextRows.length > 200) return "";
  const m = prevRows.length;
  const n = nextRows.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = prevRows[i] === nextRows[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (prevRows[i] === nextRows[j]) {
      ops.push({ type: "eq", text: prevRows[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", text: prevRows[i] });
      i += 1;
    } else {
      ops.push({ type: "ins", text: nextRows[j] });
      j += 1;
    }
  }
  while (i < m) ops.push({ type: "del", text: prevRows[i++] });
  while (j < n) ops.push({ type: "ins", text: nextRows[j++] });

  const lines = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].type === "eq") {
      lines.push(escapeHtml(ops[k].text));
      k += 1;
      continue;
    }
    const dels = [];
    const ins = [];
    while (k < ops.length && ops[k].type !== "eq") {
      if (ops[k].type === "del") dels.push(ops[k].text);
      else ins.push(ops[k].text);
      k += 1;
    }
    const paired = Math.min(dels.length, ins.length);
    for (let p = 0; p < paired; p += 1) {
      lines.push(computeInlineWordDiffHtml(dels[p], ins[p]) || `<del class="diff-del">${escapeHtml(dels[p])}</del><br><ins class="diff-ins">${escapeHtml(ins[p])}</ins>`);
    }
    for (let p = paired; p < dels.length; p += 1) lines.push(`<del class="diff-del">${escapeHtml(dels[p])}</del>`);
    for (let p = paired; p < ins.length; p += 1) lines.push(`<ins class="diff-ins">${escapeHtml(ins[p])}</ins>`);
  }
  return `<pre class="table-diff">${lines.join("\n")}</pre>`;
}

function blockSimilarity(a, b) {
  if (a.kind !== b.kind) return 0;
  if (a.kind === "heading" && a.level !== b.level) return 0;
  if (a.text === b.text) return 1;
  const setA = new Set(tokenizeAtomicSpans(a.text).filter((t) => t.trim()));
  const setB = new Set(tokenizeAtomicSpans(b.text).filter((t) => t.trim()));
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  return inter / (setA.size + setB.size - inter);
}

export function computeInlineWordDiffHtml(prevText, nextText) {
  const tokA = tokenizeAtomicSpans(prevText);
  const tokB = tokenizeAtomicSpans(nextText);
  if (tokA.length > 800 || tokB.length > 800) return "";
  const m = tokA.length;
  const n = tokB.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = tokA[i] === tokB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (tokA[i] === tokB[j]) {
      ops.push({ type: "eq", val: tokA[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", val: tokA[i] });
      i += 1;
    } else {
      ops.push({ type: "ins", val: tokB[j] });
      j += 1;
    }
  }
  while (i < m) ops.push({ type: "del", val: tokA[i++] });
  while (j < n) ops.push({ type: "ins", val: tokB[j++] });

  const merged = [];
  for (let k = 0; k < ops.length; k += 1) {
    const op = ops[k];
    const prev = merged.at(-1);
    if (prev && prev.type === op.type) prev.val += op.val;
    else if (prev && prev.type !== "eq" && op.type === "eq" && /^\s+$/.test(op.val) && ops[k + 1]?.type === prev.type) {
      prev.val += op.val;
    } else {
      merged.push({ ...op });
    }
  }
  return merged
    .map((seg) => {
      const safe = escapeHtml(seg.val).replace(/\n/g, "<br>");
      if (seg.type === "del") return `<del class="diff-del">${safe}</del>`;
      if (seg.type === "ins") return `<ins class="diff-ins">${safe}</ins>`;
      return safe;
    })
    .join("");
}

function computeExactLcsAnchors(prev, next) {
  const m = prev.length;
  const n = next.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] =
        prev[i].kind === next[j].kind && prev[i].text === next[j].text
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const anchors = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (prev[i].kind === next[j].kind && prev[i].text === next[j].text) {
      anchors.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return anchors;
}

export function computePlanDiffBlocks(prevMarkdown, nextMarkdown) {
  const prev = parseMarkdownBlocks(prevMarkdown);
  const next = parseMarkdownBlocks(nextMarkdown);
  const anchors = [...computeExactLcsAnchors(prev, next), [prev.length, next.length]];
  const merged = [];
  let pStart = 0;
  let nStart = 0;

  for (const [pEnd, nEnd] of anchors) {
    const pSlice = prev.slice(pStart, pEnd);
    const nSlice = next.slice(nStart, nEnd);
    const usedLocalPrev = new Set();
    const gapNext = nSlice.map((blk) => {
      let bestLocal = -1;
      let bestSim = 0;
      for (let idx = 0; idx < pSlice.length; idx += 1) {
        if (usedLocalPrev.has(idx)) continue;
        const sim = blockSimilarity(pSlice[idx], blk);
        if (sim > bestSim) {
          bestSim = sim;
          bestLocal = idx;
        }
      }
      if (bestLocal !== -1 && bestSim >= 0.3) {
        usedLocalPrev.add(bestLocal);
        const inlineDiffHtml =
          blk.kind === "code"
            ? ""
            : blk.kind === "table"
              ? computeTableRowDiffHtml(pSlice[bestLocal].text, blk.text)
              : computeInlineWordDiffHtml(pSlice[bestLocal].text, blk.text);
        return {
          ...blk,
          diffStatus: "modified",
          prevText: pSlice[bestLocal].text,
          ...(inlineDiffHtml ? { inlineDiffHtml } : {}),
          _localPrev: bestLocal,
        };
      }
      return { ...blk, diffStatus: "added", _localPrev: -1 };
    });

    let pCursor = 0;
    const flushLocalRemoved = (limit) => {
      while (pCursor < limit) {
        if (!usedLocalPrev.has(pCursor)) {
          const rem = pSlice[pCursor];
          merged.push({
            ...rem,
            id: `DEL-${pStart + pCursor + 1}`,
            lineLabel: `prev:${rem.lineLabel}`,
            diffStatus: "removed",
          });
        }
        pCursor += 1;
      }
    };

    for (const item of gapNext) {
      if (item._localPrev >= 0) {
        flushLocalRemoved(item._localPrev);
        pCursor = Math.max(pCursor, item._localPrev + 1);
      }
      const { _localPrev, ...clean } = item;
      merged.push(clean);
    }
    flushLocalRemoved(pSlice.length);

    if (pEnd < prev.length && nEnd < next.length) {
      merged.push({ ...next[nEnd], diffStatus: "unchanged" });
    }
    pStart = pEnd + 1;
    nStart = nEnd + 1;
  }
  return merged;
}

export function renderDecisionCanvasHtml({ title = "Decision Canvas", sourcePath = "plan.md", markdown = "", prevMarkdown = "" } = {}) {
  assertNoSecretsInCanvas(markdown, sourcePath);
  if (prevMarkdown) assertNoSecretsInCanvas(prevMarkdown, `${sourcePath} (prev)`);
  const blocks = prevMarkdown ? computePlanDiffBlocks(prevMarkdown, markdown) : parseMarkdownBlocks(markdown);
  const pathHash = createHash("sha256").update(String(sourcePath)).digest("hex").slice(0, 12);
  const docHash = createHash("sha256").update(`${sourcePath}\n${markdown}`).digest("hex").slice(0, 12);
  const payload = safeJsonPayload({ title, sourcePath, pathHash, docHash, hasDiff: Boolean(prevMarkdown), blocks });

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
  .outdated-tray { background:#1c1917; border:1px solid var(--chg); border-radius:8px; padding:0.8rem 1rem; margin-bottom:1rem; font-size:0.83rem; }
  .blk { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.9rem 1.1rem; margin-bottom:0.75rem; transition:border-color 0.15s; cursor:pointer; }
  .blk:hover { border-color:var(--accent); }
  .blk.has-note { border-left:4px solid var(--accent); }
  .blk.removed { border-color:var(--cut); opacity:0.82; }
  .blk.folded { display:none; }
  .blk-head { display:flex; justify-content:space-between; align-items:center; font-size:0.75rem; color:var(--muted); margin-bottom:0.35rem; font-family:ui-monospace,monospace; gap:0.5rem; flex-wrap:wrap; }
  pre { margin:0; overflow-x:auto; background:#0b1120; padding:0.75rem; border-radius:6px; font-size:0.82rem; color:#e2e8f0; }
  del.diff-del { background:rgba(239,68,68,0.22); color:#fca5a5; text-decoration:line-through; padding:0 2px; border-radius:3px; }
  ins.diff-ins { background:rgba(16,185,129,0.22); color:#6ee7b7; text-decoration:none; padding:0 2px; border-radius:3px; }
  .editor { margin-top:0.75rem; padding-top:0.75rem; border-top:1px dashed var(--border); display:none; }
  .blk.open .editor { display:block; }
  .tags { display:flex; gap:0.4rem; margin-bottom:0.5rem; flex-wrap:wrap; }
  .tag-btn { background:#0b1120; color:var(--muted); border:1px solid var(--border); border-radius:5px; padding:0.28rem 0.65rem; min-height:28px; font-size:0.76rem; cursor:pointer; }
  .tag-btn.active[data-tag="APPROVE"] { border-color:var(--ok); color:var(--ok); }
  .tag-btn.active[data-tag="CHANGE"] { border-color:var(--chg); color:var(--chg); }
  .tag-btn.active[data-tag="QUESTION"] { border-color:var(--ask); color:var(--ask); }
  .tag-btn.active[data-tag="CUT"] { border-color:var(--cut); color:var(--cut); }
  textarea { width:100%; min-height:64px; background:#0b1120; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.5rem; font-family:inherit; font-size:0.85rem; }
  footer { position:fixed; bottom:0; left:0; right:0; background:#0b1120; border-top:1px solid var(--border); padding:0.75rem 1.75rem; display:flex; justify-content:space-between; align-items:center; gap:1rem; flex-wrap:wrap; }
  .act-btn { background:var(--accent); color:#0f172a; font-weight:600; border:none; border-radius:6px; padding:0.45rem 0.95rem; min-height:32px; cursor:pointer; font-size:0.85rem; }
  .sec-btn { background:var(--panel); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.45rem 0.85rem; min-height:32px; cursor:pointer; font-size:0.85rem; }
</style>
</head>
<body>
<header>
  <div>
    <h1 id="doc-title"></h1>
    <div class="sub" id="doc-sub"></div>
  </div>
  <div style="display:flex;gap:0.6rem;align-items:center;">
    <button class="sec-btn" id="fold-btn" type="button" style="display:none;">Fold Unchanged</button>
    <div class="sub">Click any block to annotate · Zero-daemon static HTML</div>
  </div>
</header>
<main>
  <div id="outdated-box"></div>
  <div id="blocks"></div>
</main>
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
  const storeKey = "tedy_canvas_path_" + data.pathHash;
  let foldUnchanged = false;
  let storedRecords = [];
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey) || "[]");
    storedRecords = Array.isArray(raw) ? raw : [];
  } catch {}

  function jaccardNorm(a, b) {
    const sa = new Set(String(a || "").split(/\\s+/).filter(Boolean));
    const sb = new Set(String(b || "").split(/\\s+/).filter(Boolean));
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    for (const w of sa) if (sb.has(w)) inter++;
    return inter / (sa.size + sb.size - inter);
  }

  let notes = {};
  let outdatedNotes = [];
  function reanchorStoredNotes() {
    notes = {};
    outdatedNotes = [];
    const claimed = new Set();
    for (const rec of storedRecords) {
      if (!rec || (!rec.tag && !(rec.comment || "").trim())) continue;
      let targetIdx = -1;
      let bestDist = Infinity;
      data.blocks.forEach((b, idx) => {
        if (claimed.has(b.id) || b.diffStatus === "removed") return;
        if (rec.anchorHash && b.anchorHash === rec.anchorHash) {
          const dist = Math.abs(idx - (rec.orderIdx ?? idx));
          if (dist < bestDist) { bestDist = dist; targetIdx = idx; }
        }
      });
      if (targetIdx === -1 && rec.normText) {
        let bestSim = 0;
        data.blocks.forEach((b, idx) => {
          if (claimed.has(b.id) || b.diffStatus === "removed" || (rec.kind && b.kind !== rec.kind)) return;
          const sim = jaccardNorm(rec.normText, b.normText);
          if (sim >= 0.45 && sim > bestSim) { bestSim = sim; targetIdx = idx; }
        });
      }
      if (targetIdx !== -1) {
        const blk = data.blocks[targetIdx];
        claimed.add(blk.id);
        notes[blk.id] = { tag: rec.tag || "", comment: rec.comment || "" };
      } else {
        outdatedNotes.push(rec);
      }
    }
  }
  reanchorStoredNotes();

  document.getElementById("doc-title").textContent = data.title;
  document.getElementById("doc-sub").textContent = data.sourcePath + " (" + data.blocks.length + " blocks)";
  if (data.hasDiff) {
    const foldBtn = document.getElementById("fold-btn");
    foldBtn.style.display = "inline-flex";
    foldBtn.addEventListener("click", () => {
      foldUnchanged = !foldUnchanged;
      foldBtn.textContent = foldUnchanged ? "Show All Blocks" : "Fold Unchanged";
      render();
    });
  }

  ${CLIENT_ESC_JS}
  function persistCurrentNotes() {
    const nextRecords = [];
    data.blocks.forEach((b, idx) => {
      const n = notes[b.id];
      if (!n || (!n.tag && !(n.comment || "").trim())) return;
      nextRecords.push({
        anchorHash: b.anchorHash,
        normText: b.normText,
        kind: b.kind,
        preview: b.text.split("\\n")[0].slice(0, 90),
        orderIdx: idx,
        tag: n.tag || "",
        comment: n.comment || "",
      });
    });
    for (const old of outdatedNotes) nextRecords.push(old);
    storedRecords = nextRecords;
    try { localStorage.setItem(storeKey, JSON.stringify(storedRecords)); } catch {}
    updateFooter();
  }
  function updateFooter() {
    const active = Object.values(notes).filter(n => n && (n.tag || (n.comment && n.comment.trim())));
    document.getElementById("summary").textContent = active.length + " block(s) annotated" + (outdatedNotes.length ? " · " + outdatedNotes.length + " outdated" : "");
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
      const loc = (b.lineLabel || b.id) + (b.parentHeading ? " [" + b.parentHeading + "]" : "");
      lines.push("- **[" + (n.tag || "NOTE") + "] " + loc + "** (" + inlineCode(preview) + "): " + (n.comment || "").trim());
    }
    for (const old of outdatedNotes) {
      lines.push("- **[OUTDATED:" + (old.tag || "NOTE") + "]** (" + inlineCode(old.preview || "") + "): " + (old.comment || "").trim());
    }
    if (lines.length === 2) lines.push("- Approved as written (no block changes requested).");
    return lines.join("\\n") + "\\n";
  }
  function render() {
    const outBox = document.getElementById("outdated-box");
    outBox.innerHTML = outdatedNotes.length
      ? '<div class="outdated-tray"><strong>Notes from previous revision ([OUTDATED] — block was removed or rewritten):</strong><ul>' +
        outdatedNotes.map((o, idx) => '<li><code>[' + esc(o.tag || "NOTE") + ']</code> ' + esc(o.preview || "") + " — " + esc(o.comment || "") + ' <button type="button" class="tag-btn" data-dismiss="' + idx + '">Dismiss</button></li>').join("") +
        "</ul></div>"
      : "";
    outBox.querySelectorAll("[data-dismiss]").forEach(btn => {
      btn.addEventListener("click", () => {
        outdatedNotes.splice(Number(btn.dataset.dismiss), 1);
        persistCurrentNotes();
        render();
      });
    });

    const visibleHeadings = new Set();
    if (foldUnchanged) {
      data.blocks.forEach((b) => {
        const hasNote = Boolean(notes[b.id]?.tag || (notes[b.id]?.comment || "").trim());
        if ((b.diffStatus && b.diffStatus !== "unchanged") || hasNote) {
          if (b.parentHeading) {
            const parts = b.parentHeading.split(" > ");
            for (let k = 1; k <= parts.length; k += 1) visibleHeadings.add(parts.slice(0, k).join(" > "));
          }
        }
      });
    }

    const root = document.getElementById("blocks");
    root.innerHTML = data.blocks.map(b => {
      const n = notes[b.id] || { tag: "", comment: "" };
      const has = Boolean(n.tag || (n.comment && n.comment.trim()));
      const shouldFold = foldUnchanged && b.diffStatus === "unchanged" && !has && !(b.kind === "heading" && visibleHeadings.has(b.parentHeading ? b.parentHeading + " > " + b.text : b.text));
      const loc = b.lineLabel || "";
      const crumb = b.parentHeading ? " · " + esc(b.parentHeading) : "";
      const diffBadge = b.diffStatus && b.diffStatus !== "unchanged" ? " · [" + b.diffStatus.toUpperCase() + "]" : "";
      const prevBox = b.prevText && !b.inlineDiffHtml ? '<pre style="opacity:0.75;margin-bottom:0.5rem;border-left:3px solid var(--chg);">Previous:\\n' + esc(b.prevText) + '</pre>' : "";
      const body = b.inlineDiffHtml
        ? "<div>" + b.inlineDiffHtml + "</div>"
        : b.kind === "code" || b.kind === "table"
          ? "<pre>" + esc(b.text) + "</pre>"
          : "<div>" + esc(b.text).replace(/\\n/g, "<br>") + "</div>";
      return '<div class="blk' + (has ? " has-note" : "") + (b.diffStatus === "removed" ? " removed" : "") + (shouldFold ? " folded" : "") + '" data-id="' + b.id + '">' +
        '<div class="blk-head"><span>' + b.id + (loc ? " (" + loc + ")" : "") + " · " + b.kind + crumb + diffBadge + '</span><span>' + esc(n.tag || "click to annotate") + '</span></div>' +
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
      if (!btn.dataset.id) return;
      btn.addEventListener("click", () => {
        const id = btn.dataset.id; const tag = btn.dataset.tag;
        notes[id] = notes[id] || { tag: "", comment: "" };
        notes[id].tag = notes[id].tag === tag ? "" : tag;
        persistCurrentNotes(); render();
        document.querySelector('.blk[data-id="' + id + '"]')?.classList.add("open");
      });
    });
    root.querySelectorAll("textarea").forEach(ta => {
      ta.addEventListener("input", () => {
        const id = ta.dataset.id;
        notes[id] = notes[id] || { tag: "", comment: "" };
        notes[id].comment = ta.value;
        persistCurrentNotes();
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
  document.getElementById("clear-btn").addEventListener("click", () => { notes = {}; outdatedNotes = []; storedRecords = []; try { localStorage.removeItem(storeKey); } catch {} render(); });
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
  button.tab { background:var(--panel); color:var(--text); border:1px solid var(--border); padding:0.38rem 0.85rem; min-height:30px; border-radius:6px; cursor:pointer; font-size:0.84rem; }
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
  ${CLIENT_ESC_JS}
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
        "<tr><td><code>" + esc(m) + "</code></td><td>" + num(r?.calls) + " (" + num(r?.subagentCalls) + " sub)</td><td>" + num(r?.unpricedCalls) + "</td><td>" + num(r?.cacheWrite) + " (" + num(r?.sawtoothCalls) + " >200K)</td><td>" + num(r?.cacheRead) + "</td><td>" + num(r?.cacheHitPct) + "%</td><td>" + num(r?.output) + "</td><td>" + num(r?.errors) + "</td></tr>"
      ).join("") || "<tr><td colspan='8'>No transcript model entries in window</td></tr>";
      el.innerHTML = '<div class="card"><h2>7-Day Per-Model Token, Cache-Write Sawtooth & Error Telemetry</h2><table><thead><tr><th>Model</th><th>Calls (Sub)</th><th>Unpriced</th><th>Cache Write (>200K)</th><th>Cache Read</th><th>Cache Hit %</th><th>Output</th><th>Errors</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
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

export function renderPrRiskMapHtml({ title = "PR Risk Map", base = "main", head = "HEAD", scanResult = { findings: [] }, contextPack = null } = {}) {
  const findings = Array.isArray(scanResult?.findings) ? scanResult.findings : [];
  const byFile = new Map();
  for (const f of findings) {
    const key = String(f.path || "(unknown)");
    let row = byFile.get(key);
    if (!row) {
      row = { path: key, confirmed: 0, lead: 0, rules: [] };
      byFile.set(key, row);
    }
    if (f.severity === "CONFIRMED") row.confirmed += 1;
    else row.lead += 1;
    if (!row.rules.includes(f.rule)) row.rules.push(f.rule);
  }
  const rawCallers = Array.isArray(contextPack?.callers)
    ? contextPack.callers
    : Array.isArray(contextPack?.neighbors)
      ? contextPack.neighbors.filter((n) => n?.relation === "caller")
      : [];
  const callers = rawCallers.map((c) => ({
    path: String(c?.path ?? c?.file ?? "(unknown)"),
    symbols: Array.isArray(c?.symbols) ? c.symbols.map(String) : [],
  }));
  const uncertainties = Array.isArray(contextPack?.uncertainties) ? contextPack.uncertainties.map(String) : [];
  const payloadObj = {
    title,
    base,
    head,
    domainProfile: scanResult?.domainProfile ?? "web2",
    topology: scanResult?.topology ?? "feature-owner",
    changedFiles: Number(scanResult?.changedFiles) || 0,
    findings,
    heatmap: [...byFile.values()].sort((a, b) => b.confirmed - a.confirmed || b.lead - a.lead || a.path.localeCompare(b.path)),
    callers,
    uncertainties,
  };
  assertNoSecretsInCanvas(JSON.stringify(payloadObj), "pr-risk-map");
  const payload = safeJsonPayload(payloadObj);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — tedy studio risk-map</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --border:#334155; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --ok:#10b981; --warn:#f59e0b; --crit:#ef4444; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
  header { padding:1.15rem 1.75rem; background:#0b1120; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.15rem; }
  .sub { font-size:0.82rem; color:var(--muted); font-family:ui-monospace,monospace; }
  main { max-width:1280px; margin:1.25rem auto; padding:0 1.5rem; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:0.85rem; margin-bottom:1rem; }
  .kpi { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.85rem 1rem; }
  .kpi .num { font-size:1.4rem; font-weight:700; color:var(--accent); }
  .kpi .lbl { font-size:0.78rem; color:var(--muted); }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:1rem; margin-bottom:1rem; }
  h2 { margin:0 0 0.65rem; font-size:0.95rem; color:var(--accent); }
  table { width:100%; border-collapse:collapse; font-size:0.83rem; }
  th, td { text-align:left; padding:0.45rem 0.55rem; border-bottom:1px solid var(--border); }
  th { color:var(--muted); }
  .sev-CONFIRMED { color:#fca5a5; font-weight:700; }
  .sev-LEAD { color:#fcd34d; font-weight:600; }
  .filter { display:flex; gap:0.5rem; margin-bottom:0.75rem; flex-wrap:wrap; }
  .f-btn { background:#0b1120; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.35rem 0.8rem; min-height:28px; cursor:pointer; font-size:0.8rem; }
  .f-btn.active { border-color:var(--accent); color:var(--accent); }
  ul.unc-list { margin:0; padding-left:1.2rem; font-size:0.83rem; color:var(--muted); }
  ul.unc-list li { margin-bottom:0.3rem; }
</style>
</head>
<body>
<header>
  <div><h1 id="rm-title"></h1><div class="sub" id="rm-sub"></div></div>
  <div class="sub">Static 0-CDN PR Risk Map</div>
</header>
<main>
  <div class="kpis" id="kpis"></div>
  <div class="card">
    <h2>Findings by Risk Tier</h2>
    <div class="filter">
      <button type="button" class="f-btn active" data-sev="ALL">All</button>
      <button type="button" class="f-btn" data-sev="CONFIRMED">CONFIRMED</button>
      <button type="button" class="f-btn" data-sev="LEAD">LEAD</button>
    </div>
    <table><thead><tr><th>Severity</th><th>Rule</th><th>Location</th><th>Detail</th></tr></thead><tbody id="findings-body"></tbody></table>
  </div>
  <div class="card"><h2>File Risk Heatmap</h2><table><thead><tr><th>File</th><th>CONFIRMED</th><th>LEAD</th><th>Rules</th></tr></thead><tbody id="heatmap-body"></tbody></table></div>
  <div class="card"><h2>Blast-Radius Callers</h2><table><thead><tr><th>Caller File</th><th>Referenced Symbols</th></tr></thead><tbody id="callers-body"></tbody></table></div>
  <div class="card"><h2>Context Pack Uncertainties</h2><ul class="unc-list" id="uncertainties-body"></ul></div>
</main>
<script id="risk-map-data" type="application/json">${payload}</script>
<script>
  const d = JSON.parse(document.getElementById("risk-map-data").textContent);
  let sev = "ALL";
  ${CLIENT_ESC_JS}
  const confirmed = d.findings.filter(f => f.severity === "CONFIRMED").length;
  const leads = d.findings.filter(f => f.severity !== "CONFIRMED").length;
  document.getElementById("rm-title").textContent = d.title;
  document.getElementById("rm-sub").textContent = d.base + "..." + d.head + " · domain=" + d.domainProfile + " · topology=" + d.topology;
  document.getElementById("kpis").innerHTML = [
    [d.changedFiles, "Changed Files"],
    [confirmed, "CONFIRMED Hazards"],
    [leads, "LEAD Checks"],
    [d.heatmap.length, "Flagged Files"],
    [d.callers.length, "Blast-Radius Callers"],
  ].map(([n, l]) => '<div class="kpi"><div class="num">' + esc(n) + '</div><div class="lbl">' + esc(l) + '</div></div>').join("");
  document.getElementById("heatmap-body").innerHTML = d.heatmap.map(r =>
    '<tr><td><code>' + esc(r.path) + '</code></td><td>' + r.confirmed + '</td><td>' + r.lead + '</td><td>' + esc(r.rules.join(", ")) + '</td></tr>'
  ).join("") || '<tr><td colspan="4">Clean diff — no risk hotspots.</td></tr>';
  document.getElementById("callers-body").innerHTML = d.callers.map(c =>
    '<tr><td><code>' + esc(c.path) + '</code></td><td><code>' + esc(c.symbols.join(", ") || "—") + '</code></td></tr>'
  ).join("") || '<tr><td colspan="2">No downstream callers detected in diff context pack.</td></tr>';
  document.getElementById("uncertainties-body").innerHTML = d.uncertainties.map(u =>
    '<li>' + esc(u) + '</li>'
  ).join("") || '<li>No context-pack uncertainties reported.</li>';
  function renderFindings() {
    const rows = d.findings.filter(f => sev === "ALL" || f.severity === sev);
    document.getElementById("findings-body").innerHTML = rows.map(f =>
      '<tr><td class="sev-' + esc(f.severity) + '">' + esc(f.severity) + '</td><td><code>' + esc(f.rule) + '</code></td><td><code>' + esc(f.path) + ':' + (Number(f.line) || 1) + '</code></td><td>' + esc(f.detail) + '</td></tr>'
    ).join("") || '<tr><td colspan="4">No findings match this filter.</td></tr>';
  }
  document.querySelectorAll(".f-btn").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".f-btn").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); sev = b.dataset.sev; renderFindings();
  }));
  renderFindings();
</script>
</body>
</html>\n`;
}

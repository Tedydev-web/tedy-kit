import { reportTheme } from "./report-theme.mjs";
import { createHash } from "node:crypto";
import { classifyCostMetrics, formatCompactDuration } from "./kit-digest.mjs";
import { secretShaped } from "./secret-redact.mjs";
import { SETTLED_TRUST_STATES } from "./trust-state.mjs";

const SETTLED_TRUST_SET = new Set(SETTLED_TRUST_STATES);

export function formatHonestMetric(value, { unit = "", format = null, missingLabel = "not recorded" } = {}) {
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "object") return missingLabel;
  if (typeof value === "string" && value.trim() === "") return missingLabel;
  if (typeof value === "number" && !Number.isFinite(value)) return missingLabel;
  const rendered = typeof format === "function" ? format(value) : String(value);
  if (rendered === null || rendered === undefined) return missingLabel;
  const text = String(rendered).trim();
  if (!text || text === "NaN" || text === "Infinity" || text === "-Infinity") return missingLabel;
  return unit ? `${text}${unit}` : text;
}

export function partitionProgressSegments(parts, total) {
  const list = Array.isArray(parts) ? parts : [];
  const validTotal = Number.isInteger(total) && total >= 0;
  let sum = 0;
  let invalidCount = false;
  const normalized = list.map((part, index) => {
    const rawCount = part?.count;
    const okCount = Number.isInteger(rawCount) && rawCount >= 0;
    if (!okCount) invalidCount = true;
    const count = okCount ? rawCount : 0;
    sum += count;
    return {
      id: String(part?.id ?? `part-${index + 1}`),
      label: String(part?.label ?? part?.id ?? `Part ${index + 1}`),
      count,
      tone: String(part?.tone ?? "info"),
    };
  });
  const consistent = validTotal && !invalidCount && sum === total;
  const denom = validTotal && total > 0 ? total : 0;
  const segments = normalized.map((seg) => ({
    ...seg,
    pct: denom > 0 ? Number(((100 * seg.count) / denom).toFixed(2)) : 0,
  }));
  const delta = validTotal ? sum - total : null;
  const error = consistent
    ? null
    : !validTotal
      ? `partition total is invalid (${String(total)})`
      : invalidCount
        ? "partition contains negative or non-integer bucket count"
        : `partition mismatch: sum(parts)=${sum} !== total=${total}`;
  return { ok: consistent, consistent, sum, total: validTotal ? total : null, delta, segments, error };
}

function defaultIsCleanNode(node) {
  if (!node || typeof node !== "object") return false;
  const confirmed = Number(node.confirmed ?? 0);
  const lead = Number(node.lead ?? 0);
  if (!Number.isFinite(confirmed) || !Number.isFinite(lead) || confirmed > 0 || lead > 0) return false;
  if (node.unsettled === true || node.hasUnsettledChild === true) return false;
  if (node.effectiveSettled === false || node.settled === false) return false;
  const status = String(node.status ?? "").trim().toLowerCase();
  if (status === "fail" || status === "error" || status === "not-run" || status === "not_run" || status === "unsettled" || status === "dirty" || status === "stale") {
    return false;
  }
  const trustRaw = node.trustState ?? node.trust_state ?? node.effectiveState;
  if (trustRaw !== undefined && trustRaw !== null && String(trustRaw).trim() !== "") {
    if (!SETTLED_TRUST_SET.has(String(trustRaw).trim().toLowerCase())) return false;
  }
  return true;
}

export function compactCleanLeafNodes(nodes, { minGroupSize = 5, isClean = null } = {}) {
  const list = Array.isArray(nodes) ? nodes : [];
  const threshold = Number.isInteger(minGroupSize) && minGroupSize >= 2 ? minGroupSize : 5;
  const predicate = typeof isClean === "function" ? isClean : defaultIsCleanNode;
  const entries = [];
  let cleanRun = [];
  let compactedCount = 0;
  let compactedGroups = 0;

  const flushRun = () => {
    if (!cleanRun.length) return;
    if (cleanRun.length >= threshold) {
      compactedGroups += 1;
      compactedCount += cleanRun.length;
      entries.push({
        kind: "compacted-clean-group",
        count: cleanRun.length,
        label: `${cleanRun.length} clean items compacted`,
        items: cleanRun,
      });
    } else {
      for (const item of cleanRun) entries.push({ kind: "node", node: item });
    }
    cleanRun = [];
  };

  for (const node of list) {
    if (predicate(node)) {
      cleanRun.push(node);
    } else {
      flushRun();
      entries.push({ kind: "node", node });
    }
  }
  flushRun();

  return {
    entries,
    totalNodes: list.length,
    compactedCount,
    compactedGroups,
    expandedCount: list.length - compactedCount,
  };
}

export function compactCleanTree(root, { minGroupSize = 5, isClean = null } = {}) {
  const predicate = typeof isClean === "function" ? isClean : defaultIsCleanNode;
  const visit = (node) => {
    if (!node || typeof node !== "object") {
      return { allClean: false, node: { allClean: false, compactedChildren: [], compactedCount: 0, compactedGroups: 0 } };
    }
    const rawChildren = Array.isArray(node.children) ? node.children : [];
    const visitedChildren = rawChildren.map(visit);
    const selfClean = predicate(node);
    const childrenClean = visitedChildren.every((entry) => entry.allClean);
    const allClean = selfClean && childrenClean;
    const compacted = compactCleanLeafNodes(
      visitedChildren.map((entry) => ({ ...entry.node, __allCleanSubtree: entry.allClean })),
      { minGroupSize, isClean: (child) => child.__allCleanSubtree === true },
    );
    const cleanedEntries = compacted.entries.map((entry) => {
      if (entry.kind === "compacted-clean-group") {
        return {
          ...entry,
          items: entry.items.map(({ __allCleanSubtree: _flag, ...rest }) => rest),
        };
      }
      const { __allCleanSubtree: _flag, ...rest } = entry.node;
      return { kind: "node", node: rest };
    });
    return {
      allClean,
      node: {
        ...node,
        allClean,
        compactedChildren: cleanedEntries,
        compactedCount: compacted.compactedCount,
        compactedGroups: compacted.compactedGroups,
      },
    };
  };
  return visit(root).node;
}

function safeJsonPayload(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function assertNoSecretsInStudio(text, label, view = "canvas") {
  const lines = String(text ?? "").split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    if (secretShaped(lines[idx])) {
      throw new Error(`studio ${view} refused: ${label} line ${idx + 1} contains credential or secret-shaped text`);
    }
  }
}

function normalizeAnchorText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function computeBlockAnchorHash(kind, text) {
  return createHash("sha256").update(`${kind}:${normalizeAnchorText(text)}`).digest("hex").slice(0, 12);
}

const QUESTION_OPEN_RE = /^:{3,}question(?:[ \t]+(.*))?$/i;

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
    const questionMatch = QUESTION_OPEN_RE.exec(line.trim());
    if (questionMatch) {
      const inlineTitle = (questionMatch[1] ?? "").trim();
      const rawBuf = [line];
      const inner = [];
      i += 1;
      while (i < lines.length && !/^:{3,}\s*$/.test(lines[i].trim())) {
        rawBuf.push(lines[i]);
        inner.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        rawBuf.push(lines[i]);
        i += 1;
      }
      const options = [];
      const promptLines = [];
      for (const innerLine of inner) {
        const opt = /^\s*(?:[-*+]|\d+\.)\s+(.+)$/.exec(innerLine);
        if (opt) {
          options.push({ id: `O${options.length + 1}`, label: opt[1].trim() });
        } else if (innerLine.trim()) {
          promptLines.push(innerLine.trim());
        }
      }
      const title = inlineTitle || promptLines.shift() || "Decision Question";
      const body = promptLines.join("\n");
      pushBlock({
        id: `B${blocks.length + 1}`,
        kind: "question",
        title,
        options,
        body,
        startLine,
        endLine: i,
        lineLabel: startLine === i ? `L${startLine}` : `L${startLine}-L${i}`,
        text: rawBuf.join("\n"),
      });
      continue;
    }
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
      !QUESTION_OPEN_RE.test(lines[i].trim()) &&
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

export function renderDecisionCanvasHtml({ title = "Decision Canvas", sourcePath = "plan.md", markdown = "", prevMarkdown = "", t3Inline = false } = {}) {
  assertNoSecretsInStudio(markdown, sourcePath);
  if (prevMarkdown) assertNoSecretsInStudio(prevMarkdown, `${sourcePath} (prev)`);
  const blocks = prevMarkdown ? computePlanDiffBlocks(prevMarkdown, markdown) : parseMarkdownBlocks(markdown);
  const pathHash = createHash("sha256").update(String(sourcePath)).digest("hex").slice(0, 12);
  const docHash = createHash("sha256").update(`${sourcePath}\n${markdown}`).digest("hex").slice(0, 12);
  const diffStats = {
    added: blocks.filter((b) => b.diffStatus === "added").length,
    modified: blocks.filter((b) => b.diffStatus === "modified").length,
    removed: blocks.filter((b) => b.diffStatus === "removed").length,
  };
  const toc = blocks
    .filter((b) => b.kind === "heading" && Number(b.level) <= 3 && b.diffStatus !== "removed")
    .map((b, idx) => ({
      blockId: b.id,
      level: Number(b.level) || 1,
      text: b.text,
      fullHeading: b.parentHeading ? `${b.parentHeading} > ${b.text}` : b.text,
      shortcut: idx < 9 ? `Alt+${idx + 1}` : "",
    }));
  const payload = safeJsonPayload({ title, sourcePath, pathHash, docHash, hasDiff: Boolean(prevMarkdown), diffStats, toc, blocks });

  return `<!DOCTYPE html>
<html lang="en"${t3Inline ? ' data-t3-inline="1"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${String(title).replace(/[<>]/g, "")} — tedy studio canvas</title>
<style>
  ${reportTheme(t3Inline)}
  * { box-sizing:border-box; }
  body { margin:0; padding-bottom:5.5rem; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.6; font-variant-numeric:tabular-nums; }
  :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  header { padding:1rem 1.5rem; background:var(--surface); border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.12rem; }
  h2 { margin:0 0 0.6rem; font-size:0.9rem; color:var(--accent); }
  .sub { font-size:0.82rem; color:var(--muted); font-family:ui-monospace,monospace; overflow-wrap:anywhere; }
  .toolbar { display:flex; gap:0.45rem; align-items:center; flex-wrap:wrap; }
  .diff-pill { font-family:ui-monospace,monospace; font-size:0.78rem; padding:0.2rem 0.55rem; border-radius:999px; background:var(--panel); border:1px solid var(--border); color:var(--text); }
  .mode-group { display:inline-flex; gap:0.25rem; }
  .canvas-shell { max-width:1040px; margin:1.2rem auto; padding:0 1.15rem; display:grid; grid-template-columns:240px minmax(0, 720px); gap:1.25rem; align-items:start; }
  @media (max-width: 960px) { .canvas-shell { grid-template-columns:minmax(0, 1fr); } .toc-rail { position:static; max-height:none; } }
  .toc-rail { position:sticky; top:1rem; ${t3Inline ? "" : "max-height:calc(100vh - 7rem);"} overflow-y:auto; background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.85rem; }
  .toc-list { display:flex; flex-direction:column; gap:0.3rem; }
  .toc-item { display:flex; justify-content:space-between; align-items:center; gap:0.4rem; width:100%; text-align:left; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.38rem 0.55rem; min-height:30px; cursor:pointer; font-size:0.8rem; }
  .toc-item.lvl-2 { padding-left:0.95rem; }
  .toc-item.lvl-3 { padding-left:1.35rem; }
  .toc-meta { display:inline-flex; align-items:center; gap:0.25rem; flex-shrink:0; }
  .kbd-chip { font-family:ui-monospace,monospace; font-size:0.72rem; padding:0.08rem 0.35rem; border-radius:4px; background:var(--panel); border:1px solid var(--border); color:var(--muted); }
  .note-cnt { font-family:ui-monospace,monospace; font-size:0.72rem; padding:0.08rem 0.38rem; border-radius:999px; background:var(--ask-bg); color:var(--ask-fg); font-weight:700; }
  .doc-col { min-width:0; max-width:720px; width:100%; }
  .outdated-tray { background:var(--chg-bg); color:var(--chg-fg); border:1px solid var(--border); border-radius:8px; padding:0.8rem 1rem; margin-bottom:1rem; font-size:0.84rem; }
  .blk { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.95rem 1.1rem; margin-bottom:0.75rem; cursor:pointer; }
  .blk:hover, .blk.kbd-active { border-color:var(--accent); }
  .blk.has-note { border-left:4px solid var(--accent); }
  .blk.question-card { border-left:4px solid var(--ask-fg); }
  .blk.removed { border-color:var(--cut-fg); }
  .blk.folded { display:none; }
  .blk-head { display:flex; justify-content:space-between; align-items:center; font-size:0.76rem; color:var(--muted); margin-bottom:0.4rem; font-family:ui-monospace,monospace; gap:0.5rem; flex-wrap:wrap; }
  .blk-body { overflow-wrap:anywhere; }
  .q-title { font-weight:700; font-size:0.95rem; margin-bottom:0.35rem; }
  .q-body { font-size:0.86rem; color:var(--muted); margin-bottom:0.55rem; }
  .q-diff { margin:0.45rem 0 0.55rem; padding:0.5rem 0.65rem; border-radius:6px; background:var(--surface); border:1px solid var(--border); font-size:0.82rem; }
  .q-opts { display:flex; flex-wrap:wrap; gap:0.45rem; margin-top:0.35rem; }
  .q-opt-btn { background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.36rem 0.72rem; min-height:30px; cursor:pointer; font-size:0.82rem; }
  .q-opt-btn.selected { background:var(--ok-bg); color:var(--ok-fg); border-color:var(--ok-fg); font-weight:700; }
  pre { margin:0; overflow-x:auto; max-width:100%; background:var(--surface); padding:0.75rem; border-radius:6px; font-size:0.82rem; color:var(--text); border:1px solid var(--border); }
  del.diff-del { background:var(--cut-bg); color:var(--cut-fg); text-decoration:line-through; padding:0 2px; border-radius:3px; }
  ins.diff-ins { background:var(--ok-bg); color:var(--ok-fg); text-decoration:none; padding:0 2px; border-radius:3px; }
  .stacked-prev { margin-bottom:0.5rem; border-left:3px solid var(--chg-fg); }
  .editor { margin-top:0.75rem; padding-top:0.75rem; border-top:1px dashed var(--border); display:none; }
  .blk.open .editor { display:block; }
  .tags { display:flex; gap:0.4rem; margin-bottom:0.5rem; flex-wrap:wrap; }
  .tag-btn { background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:5px; padding:0.3rem 0.65rem; min-height:28px; min-width:28px; font-size:0.78rem; cursor:pointer; }
  .tag-btn.active[data-tag="APPROVE"], .tag-btn.active[data-tag="ANSWER"] { background:var(--ok-bg); color:var(--ok-fg); border-color:var(--ok-fg); font-weight:700; }
  .tag-btn.active[data-tag="CHANGE"] { background:var(--chg-bg); color:var(--chg-fg); border-color:var(--chg-fg); font-weight:700; }
  .tag-btn.active[data-tag="QUESTION"] { background:var(--ask-bg); color:var(--ask-fg); border-color:var(--ask-fg); font-weight:700; }
  .tag-btn.active[data-tag="CUT"] { background:var(--cut-bg); color:var(--cut-fg); border-color:var(--cut-fg); font-weight:700; }
  textarea { width:100%; min-height:68px; background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.55rem; font-family:inherit; font-size:1rem; }
  footer { position:fixed; bottom:0; left:0; right:0; background:var(--surface); border-top:1px solid var(--border); padding:0.7rem 1.5rem; display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; }
  .act-btn { background:var(--btn-bg); color:var(--btn-fg); font-weight:700; border:none; border-radius:6px; padding:0.45rem 0.95rem; min-height:32px; cursor:pointer; font-size:0.85rem; }
  .sec-btn { background:var(--panel); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.4rem 0.8rem; min-height:32px; cursor:pointer; font-size:0.82rem; }
  .sec-btn.active { border-color:var(--accent); color:var(--accent); font-weight:700; }
</style>
</head>
<body>
<header>
  <div>
    <h1 id="doc-title"></h1>
    <div class="sub" id="doc-sub"></div>
  </div>
  <div class="toolbar">
    <span class="diff-pill" id="diff-pill" style="display:none;"></span>
    <div class="mode-group" role="group" aria-label="View mode">
      <button class="sec-btn active" type="button" data-mode="rendered">Rendered</button>
      <button class="sec-btn" type="button" data-mode="stacked">Stacked</button>
      <button class="sec-btn" type="button" data-mode="clean">Clean</button>
    </div>
    <button class="sec-btn" id="fold-btn" type="button" style="display:none;">Fold Unchanged</button>
    <button class="sec-btn" id="theme-btn" type="button" aria-label="Toggle light or dark theme">Light Mode</button>
  </div>
</header>
<div class="canvas-shell"${t3Inline ? ' role="region" tabindex="0" aria-label="Review document"' : ""}>
  <aside class="toc-rail" aria-label="Document outline">
    <h2>Sections (Alt+1..9)</h2>
    <div class="toc-list" id="toc-list"></div>
    <div class="sub" style="margin-top:0.75rem;">Keys: J/K block · Enter edit · Esc close</div>
  </aside>
  <main class="doc-col">
    <h2>Review Blocks</h2>
    <div id="outdated-box"></div>
    <div id="blocks"></div>
  </main>
</div>
<footer>
  <div class="sub" id="summary">0 annotations</div>
  <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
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
  let viewMode = "rendered";
  let activeCursor = -1;
  let storedRecords = [];
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey) || "[]");
    storedRecords = Array.isArray(raw) ? raw : [];
  } catch {}

  const themeBtn = document.getElementById("theme-btn");
  function applyTheme(next) {
    if (next === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      themeBtn.textContent = "Dark Mode";
    } else {
      document.documentElement.removeAttribute("data-theme");
      themeBtn.textContent = "Light Mode";
    }
    try { localStorage.setItem("tedy_canvas_theme", next); } catch {}
  }
  try {
    if (localStorage.getItem("tedy_canvas_theme") === "light") applyTheme("light");
  } catch {}
  themeBtn.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    applyTheme(isLight ? "dark" : "light");
  });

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
      if (!rec || (!rec.tag && !(rec.comment || "").trim() && !(rec.choice || "").trim())) continue;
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
        notes[blk.id] = { tag: rec.tag || "", comment: rec.comment || "", choice: rec.choice || "" };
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
    const diffPill = document.getElementById("diff-pill");
    diffPill.style.display = "inline-flex";
    diffPill.textContent = "+" + (data.diffStats?.added || 0) + " / ~" + (data.diffStats?.modified || 0) + " / -" + (data.diffStats?.removed || 0);
  }
  document.querySelectorAll("[data-mode]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-mode]").forEach(x => x.classList.remove("active"));
      btn.classList.add("active");
      viewMode = btn.dataset.mode;
      render();
    });
  });

  ${CLIENT_ESC_JS}
  function hasNoteData(n) {
    return Boolean(n && (n.tag || (n.comment && n.comment.trim()) || (n.choice && n.choice.trim())));
  }
  function persistCurrentNotes() {
    const nextRecords = [];
    data.blocks.forEach((b, idx) => {
      const n = notes[b.id];
      if (!hasNoteData(n)) return;
      nextRecords.push({
        anchorHash: b.anchorHash,
        normText: b.normText,
        kind: b.kind,
        preview: (b.title || b.text.split("\\n")[0]).slice(0, 90),
        orderIdx: idx,
        tag: n.tag || "",
        comment: n.comment || "",
        choice: n.choice || "",
      });
    });
    for (const old of outdatedNotes) nextRecords.push(old);
    storedRecords = nextRecords;
    try { localStorage.setItem(storeKey, JSON.stringify(storedRecords)); } catch {}
    updateFooter();
    renderToc();
  }
  function updateFooter() {
    const active = Object.values(notes).filter(hasNoteData);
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
      if (!hasNoteData(n)) continue;
      const preview = (b.kind === "question" ? b.title : b.text.split("\\n")[0]).slice(0, 90);
      const loc = (b.lineLabel || b.id) + (b.parentHeading ? " [" + b.parentHeading + "]" : "");
      const tag = n.tag || (n.choice ? "ANSWER" : "NOTE");
      const bodyParts = [];
      if (n.choice) bodyParts.push("Choice: " + n.choice);
      if ((n.comment || "").trim()) bodyParts.push((n.comment || "").trim());
      lines.push("- **[" + tag + "] " + loc + "** (" + inlineCode(preview) + "): " + bodyParts.join(" — "));
    }
    for (const old of outdatedNotes) {
      lines.push("- **[OUTDATED:" + (old.tag || "NOTE") + "]** (" + inlineCode(old.preview || "") + "): " + (old.comment || old.choice || "").trim());
    }
    if (lines.length === 2) lines.push("- Approved as written (no block changes requested).");
    return lines.join("\\n") + "\\n";
  }

  function countNotesForSection(fullHeading) {
    let total = 0;
    for (const b of data.blocks) {
      if (!hasNoteData(notes[b.id])) continue;
      const bHead = b.kind === "heading" ? (b.parentHeading ? b.parentHeading + " > " + b.text : b.text) : (b.parentHeading || "");
      if (bHead === fullHeading || bHead.startsWith(fullHeading + " > ")) total += 1;
    }
    return total;
  }

  function renderToc() {
    const tocEl = document.getElementById("toc-list");
    const items = Array.isArray(data.toc) ? data.toc : [];
    if (!items.length) {
      tocEl.innerHTML = '<div class="sub">No H1-H3 headings in document.</div>';
      return;
    }
    tocEl.innerHTML = items.map((t) => {
      const cnt = countNotesForSection(t.fullHeading);
      return '<button type="button" class="toc-item lvl-' + t.level + '" data-jump="' + esc(t.blockId) + '">' +
        '<span>' + esc(t.text) + '</span>' +
        '<span class="toc-meta">' +
          (cnt ? '<span class="note-cnt">' + cnt + '</span>' : '') +
          (t.shortcut ? '<span class="kbd-chip">' + esc(t.shortcut) + '</span>' : '') +
        '</span></button>';
    }).join("");
    tocEl.querySelectorAll("[data-jump]").forEach(btn => {
      btn.addEventListener("click", () => jumpToBlock(btn.dataset.jump));
    });
  }

  function jumpToBlock(blockId) {
    const target = document.querySelector('.blk[data-id="' + blockId + '"]');
    if (!target) return;
    target.classList.remove("folded");
    target.scrollIntoView({ behavior: "auto", block: "center" });
    const visible = Array.from(document.querySelectorAll(".blk:not(.folded)"));
    activeCursor = visible.indexOf(target);
    document.querySelectorAll(".blk.kbd-active").forEach(el => el.classList.remove("kbd-active"));
    target.classList.add("kbd-active");
  }

  function render() {
    const outBox = document.getElementById("outdated-box");
    outBox.innerHTML = outdatedNotes.length
      ? '<div class="outdated-tray"><strong>Notes from previous revision ([OUTDATED] — block was removed or rewritten):</strong><ul>' +
        outdatedNotes.map((o, idx) => '<li><code>[' + esc(o.tag || "NOTE") + ']</code> ' + esc(o.preview || "") + " — " + esc(o.comment || o.choice || "") + ' <button type="button" class="tag-btn" data-dismiss="' + idx + '">Dismiss</button></li>').join("") +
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
        const hasNote = hasNoteData(notes[b.id]);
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
      const n = notes[b.id] || { tag: "", comment: "", choice: "" };
      const has = hasNoteData(n);
      const hiddenByClean = viewMode === "clean" && b.diffStatus === "removed";
      const shouldFold = hiddenByClean || (foldUnchanged && b.diffStatus === "unchanged" && !has && !(b.kind === "heading" && visibleHeadings.has(b.parentHeading ? b.parentHeading + " > " + b.text : b.text)));
      const loc = b.lineLabel || "";
      const crumb = b.parentHeading ? " · " + esc(b.parentHeading) : "";
      const diffBadge = viewMode !== "clean" && b.diffStatus && b.diffStatus !== "unchanged" ? " · [" + b.diffStatus.toUpperCase() + "]" : "";
      const showPrevBox = viewMode !== "clean" && b.prevText && (viewMode === "stacked" || !b.inlineDiffHtml);
      const prevBox = showPrevBox ? '<pre class="stacked-prev">Previous:\\n' + esc(b.prevText) + '</pre>' : "";
      let body = "";
      if (b.kind === "question") {
        const optsHtml = (b.options || []).map(o =>
          '<button type="button" class="q-opt-btn' + (n.choice === o.label ? " selected" : "") + '" data-qid="' + esc(b.id) + '" data-opt="' + esc(o.label) + '">' + esc(o.label) + '</button>'
        ).join("");
        const qDiffHtml = viewMode === "rendered" && b.inlineDiffHtml ? '<div class="q-diff">' + b.inlineDiffHtml + '</div>' : "";
        body = '<div class="blk-body"><div class="q-title">' + esc(b.title || "Decision Question") + '</div>' +
          (b.body ? '<div class="q-body">' + esc(b.body).replace(/\\n/g, "<br>") + '</div>' : '') +
          qDiffHtml +
          (optsHtml ? '<div class="q-opts" onclick="event.stopPropagation()">' + optsHtml + '</div>' : '') +
          '</div>';
      } else if (viewMode === "rendered" && b.inlineDiffHtml) {
        body = '<div class="blk-body">' + b.inlineDiffHtml + '</div>';
      } else if (b.kind === "code" || b.kind === "table") {
        body = '<pre>' + esc(b.text) + '</pre>';
      } else {
        body = '<div class="blk-body">' + esc(b.text).replace(/\\n/g, "<br>") + '</div>';
      }
      const tagList = b.kind === "question" ? ["ANSWER", "APPROVE", "CHANGE", "QUESTION", "CUT"] : ["APPROVE", "CHANGE", "QUESTION", "CUT"];
      const statusLbl = n.tag || (n.choice ? "ANSWERED" : "click to annotate");
      return '<div class="blk' + (b.kind === "question" ? " question-card" : "") + (has ? " has-note" : "") + (b.diffStatus === "removed" ? " removed" : "") + (shouldFold ? " folded" : "") + '" data-id="' + esc(b.id) + '">' +
        '<div class="blk-head"><span>' + esc(b.id) + (loc ? " (" + esc(loc) + ")" : "") + " · " + esc(b.kind) + crumb + diffBadge + '</span><span>' + esc(statusLbl) + '</span></div>' +
        prevBox +
        body +
        '<div class="editor" onclick="event.stopPropagation()">' +
          '<div class="tags">' +
            tagList.map(t => '<button type="button" class="tag-btn' + (n.tag === t ? " active" : "") + '" data-id="' + esc(b.id) + '" data-tag="' + t + '">' + t + '</button>').join("") +
          '</div>' +
          '<textarea aria-label="Decision or note for ' + esc(b.id) + '" data-id="' + esc(b.id) + '" placeholder="State decision, constraint, or requested change...">' + esc(n.comment || "") + '</textarea>' +
        '</div></div>';
    }).join("");
    root.querySelectorAll(".blk").forEach(el => {
      el.addEventListener("click", () => el.classList.toggle("open"));
    });
    root.querySelectorAll(".q-opt-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.qid;
        const opt = btn.dataset.opt;
        notes[id] = notes[id] || { tag: "", comment: "", choice: "" };
        notes[id].choice = notes[id].choice === opt ? "" : opt;
        if (notes[id].choice && !notes[id].tag) notes[id].tag = "ANSWER";
        else if (!notes[id].choice && notes[id].tag === "ANSWER" && !(notes[id].comment || "").trim()) notes[id].tag = "";
        persistCurrentNotes();
        render();
        const restored = Array.from(document.querySelectorAll(".q-opt-btn")).find(x => x.dataset.qid === id && x.dataset.opt === opt);
        restored?.focus();
      });
    });
    root.querySelectorAll(".tag-btn").forEach(btn => {
      if (!btn.dataset.id) return;
      btn.addEventListener("click", () => {
        const id = btn.dataset.id; const tag = btn.dataset.tag;
        notes[id] = notes[id] || { tag: "", comment: "", choice: "" };
        notes[id].tag = notes[id].tag === tag ? "" : tag;
        persistCurrentNotes(); render();
        const blkEl = document.querySelector('.blk[data-id="' + id + '"]');
        blkEl?.classList.add("open");
        blkEl?.querySelector('.tag-btn[data-tag="' + tag + '"]')?.focus();
      });
    });
    root.querySelectorAll("textarea").forEach(ta => {
      ta.addEventListener("input", () => {
        const id = ta.dataset.id;
        notes[id] = notes[id] || { tag: "", comment: "", choice: "" };
        notes[id].comment = ta.value;
        persistCurrentNotes();
      });
    });
    updateFooter();
    renderToc();
  }

  document.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= "1" && e.key <= "9") {
      const idx = Number(e.key) - 1;
      const item = (data.toc || [])[idx];
      if (item) {
        e.preventDefault();
        jumpToBlock(item.blockId);
      }
      return;
    }
    if (e.key === "Escape") {
      document.querySelectorAll(".blk.open").forEach(el => el.classList.remove("open"));
      document.querySelectorAll(".blk.kbd-active").forEach(el => el.classList.remove("kbd-active"));
      activeCursor = -1;
      if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
      return;
    }
    const tag = (document.activeElement?.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
    if (e.key === "j" || e.key === "J" || e.key === "k" || e.key === "K") {
      const visible = Array.from(document.querySelectorAll(".blk:not(.folded)"));
      if (!visible.length) return;
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
      activeCursor = Math.min(activeCursor, visible.length - 1);
      if (e.key === "j" || e.key === "J") activeCursor = Math.min(visible.length - 1, activeCursor + 1);
      else activeCursor = Math.max(0, activeCursor <= 0 ? 0 : activeCursor - 1);
      visible.forEach(el => el.classList.remove("kbd-active"));
      const cur = visible[activeCursor];
      if (cur) {
        cur.classList.add("kbd-active");
        cur.scrollIntoView({ behavior: "auto", block: "center" });
      }
    } else if (e.key === "Enter" && activeCursor >= 0) {
      const visible = Array.from(document.querySelectorAll(".blk:not(.folded)"));
      const cur = visible[Math.min(activeCursor, visible.length - 1)];
      if (cur && document.activeElement === document.body) {
        e.preventDefault();
        cur.classList.toggle("open");
      }
    }
  });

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

function normalizeCockpitPending(pendingSummary) {
  if (!pendingSummary || typeof pendingSummary !== "object") {
    return {
      supplied: false,
      drafts: [],
      agingDrafts: [],
      scheduled: [],
      hiddenScheduledCount: 0,
      unpushed: [],
      hazardousWorktrees: [],
      safeToPruneWorktrees: [],
      draftPrs: [],
      unchecked: [],
      footer: "",
    };
  }
  return {
    supplied: true,
    drafts: Array.isArray(pendingSummary.drafts) ? pendingSummary.drafts : [],
    agingDrafts: Array.isArray(pendingSummary.agingDrafts) ? pendingSummary.agingDrafts : [],
    scheduled: Array.isArray(pendingSummary.scheduled) ? pendingSummary.scheduled : [],
    hiddenScheduledCount: Number(pendingSummary.hiddenScheduledCount) || 0,
    unpushed: Array.isArray(pendingSummary.unpushed) ? pendingSummary.unpushed : [],
    hazardousWorktrees: Array.isArray(pendingSummary.hazardousWorktrees) ? pendingSummary.hazardousWorktrees : [],
    safeToPruneWorktrees: Array.isArray(pendingSummary.safeToPruneWorktrees) ? pendingSummary.safeToPruneWorktrees : [],
    draftPrs: Array.isArray(pendingSummary.draftPrs) ? pendingSummary.draftPrs : [],
    unchecked: Array.isArray(pendingSummary.unchecked) ? pendingSummary.unchecked : [],
    footer: String(pendingSummary.footer ?? ""),
  };
}

export function renderCockpitHtml({ inspect, graph, sync, models = {}, pendingText = "", pendingSummary = null, costQuality = null, activeMs = 0, t3Inline = false } = {}) {
  const hasModels = Boolean(models && typeof models === "object" && Object.keys(models).length > 0);
  const hasExplicitCost = Boolean(costQuality && typeof costQuality === "object");
  const telemetryRecorded = hasExplicitCost ? costQuality.telemetryRecorded !== false : hasModels;
  const baseCost = hasExplicitCost ? costQuality : classifyCostMetrics(models);
  const effectiveCost = telemetryRecorded
    ? { ...baseCost, telemetryRecorded: true }
    : {
        ...baseCost,
        telemetryRecorded: false,
        totalOutput: null,
        cacheHitPct: null,
        totalCalls: null,
        totalErrors: null,
      };
  const normalizedPending = normalizeCockpitPending(pendingSummary);
  const activeLabel = Number(activeMs) > 0 ? formatCompactDuration(activeMs) : "";
  const payload = safeJsonPayload({
    inspect,
    graph: t3Inline ? {
      adrs: Array.isArray(graph?.adrs) ? graph.adrs.map(({ id, authority, title, governingHeads }) => ({ id, authority, title, governingHeads })) : null,
    } : graph,
    sync,
    models,
    pendingText,
    pendingSummary: normalizedPending,
    costQuality: effectiveCost,
    activeLabel,
  });
  return `<!DOCTYPE html>
<html lang="en"${t3Inline ? ' data-t3-inline="1"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tedy studio cockpit — v${String(inspect?.version ?? "").replace(/[<>]/g, "")}</title>
<style>
  ${reportTheme(t3Inline)}
  * { box-sizing:border-box; }
  body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; font-variant-numeric:tabular-nums; }
  :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  header { padding:1rem 1.5rem; background:var(--surface); border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.15rem; }
  h2 { margin:0 0 0.65rem; font-size:0.95rem; color:var(--accent); }
  h3 { margin:0 0 0.45rem; font-size:0.86rem; color:var(--text); }
  .head-right { display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap; }
  .pills { display:flex; gap:0.45rem; flex-wrap:wrap; font-size:0.78rem; color:var(--muted); }
  .pill { background:var(--panel); border:1px solid var(--border); color:var(--text); padding:0.2rem 0.6rem; border-radius:999px; font-family:ui-monospace,monospace; }
  .pill-ok { background:var(--ok-bg); color:var(--ok-fg); border-color:var(--ok-fg); font-weight:700; }
  .pill-warn { background:var(--warn-bg); color:var(--warn-fg); border-color:var(--warn-fg); font-weight:700; }
  .pill-crit { background:var(--crit-bg); color:var(--crit-fg); border-color:var(--crit-fg); font-weight:700; }
  .pill-info { background:var(--info-bg); color:var(--info-fg); border-color:var(--info-fg); font-weight:700; }
  .incident-banner { padding:0.7rem 1.5rem; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; font-size:0.84rem; }
  .inc-ok { background:var(--ok-bg); color:var(--ok-fg); }
  .inc-warn { background:var(--warn-bg); color:var(--warn-fg); }
  .inc-crit { background:var(--crit-bg); color:var(--crit-fg); }
  nav { display:flex; gap:0.5rem; padding:0.7rem 1.5rem; background:var(--surface); border-bottom:1px solid var(--border); flex-wrap:wrap; }
  button.tab, button.sec-btn { background:var(--panel); color:var(--text); border:1px solid var(--border); padding:0.38rem 0.85rem; min-height:30px; min-width:30px; border-radius:6px; cursor:pointer; font-size:0.82rem; }
  button.tab.active { border-color:var(--accent); color:var(--accent); font-weight:700; }
  main { max-width:1360px; margin:1.15rem auto; padding:0 1.25rem 2rem; }
  .kpi-strip { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:0.75rem; margin-bottom:1rem; }
  .kpi { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.85rem 1rem; }
  .kpi-val { font-size:1.35rem; font-weight:700; line-height:1.25; }
  .kpi-lbl { font-size:0.78rem; color:var(--muted); margin-top:0.15rem; }
  .kpi-sub { font-size:0.76rem; color:var(--muted); margin-top:0.25rem; font-family:ui-monospace,monospace; overflow-wrap:anywhere; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:1rem; margin-bottom:1rem; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:1rem; margin-bottom:0.85rem; min-width:0; }
  .table-wrap { width:100%; overflow-x:auto; max-width:100%; }
  table { width:100%; border-collapse:collapse; font-size:0.82rem; }
  th, td { text-align:left; padding:0.45rem 0.55rem; border-bottom:1px solid var(--border); vertical-align:top; overflow-wrap:anywhere; }
  th { color:var(--muted); }
  .bar-wrap { background:var(--surface); border:1px solid var(--border); border-radius:4px; height:8px; width:100%; overflow:hidden; margin-top:4px; }
  .bar { height:100%; background:var(--ok-fg); }
  .bar.tight { background:var(--warn-fg); }
  .attn-list { margin:0; padding-left:1.2rem; font-size:0.85rem; }
  .attn-list li { margin-bottom:0.35rem; overflow-wrap:anywhere; }
  details.curtain { background:var(--surface); border:1px solid var(--border); border-radius:7px; margin-bottom:0.65rem; }
  details.curtain summary { list-style:none; cursor:pointer; padding:0.55rem 0.75rem; min-height:32px; display:flex; justify-content:space-between; align-items:center; gap:0.5rem; font-weight:600; font-size:0.84rem; }
  details.curtain summary::-webkit-details-marker { display:none; }
  .curtain-body { padding:0 0.75rem 0.7rem; border-top:1px solid var(--border); }
  .curtain-list { list-style:none; margin:0.55rem 0 0; padding:0; display:flex; flex-direction:column; gap:0.4rem; }
  .curtain-item { font-size:0.8rem; display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem; flex-wrap:wrap; padding:0.35rem 0.5rem; border-radius:5px; background:var(--panel); border:1px solid var(--border); overflow-wrap:anywhere; }
  .curtain-note { font-size:0.78rem; color:var(--muted); margin-top:0.5rem; overflow-wrap:anywhere; }
  .cost-box { border-radius:7px; padding:0.75rem 0.9rem; margin-bottom:0.85rem; border:1px solid var(--border); font-size:0.84rem; overflow-wrap:anywhere; }
  .cost-MEASURED { background:var(--ok-bg); color:var(--ok-fg); }
  .cost-ESTIMATED { background:var(--warn-bg); color:var(--warn-fg); }
  .cost-UNAVAILABLE { background:var(--info-bg); color:var(--info-fg); }
  pre { margin:0.5rem 0 0; white-space:pre-wrap; overflow-wrap:anywhere; font-size:0.8rem; color:var(--text); background:var(--surface); border:1px solid var(--border); padding:0.65rem; border-radius:6px; max-width:100%; overflow-x:auto; }
  code { font-family:ui-monospace,monospace; font-size:0.82em; overflow-wrap:anywhere; }
  .sub { font-size:0.78rem; color:var(--muted); overflow-wrap:anywhere; }
</style>
</head>
<body>
<header>
  <h1>tedy studio cockpit</h1>
  <div class="head-right">
    <div class="pills" id="pills"></div>
    <button class="sec-btn" id="theme-btn" type="button" aria-label="Toggle light or dark theme">Light Mode</button>
  </div>
</header>
<section id="incident-banner" class="incident-banner inc-ok" aria-label="Incident and drift status"></section>
<nav aria-label="Cockpit views">
  <button class="tab active" type="button" data-tab="overview">Health &amp; Telemetry</button>
  <button class="tab" type="button" data-tab="models">Model Evolution &amp; Cache</button>
  <button class="tab" type="button" data-tab="adrs">ADR Lineage (${Array.isArray(graph?.adrs) ? graph.adrs.length : "not recorded"})</button>
</nav>
<main${t3Inline ? ' tabindex="0" aria-label="Cockpit results"' : ""}>
  <section class="kpi-strip" id="kpi-strip" aria-label="Executive metrics"></section>
  <div id="view"></div>
</main>
<script id="cockpit-data" type="application/json">${payload}</script>
<script>
  const d = JSON.parse(document.getElementById("cockpit-data").textContent);
  let tab = "overview";
  ${CLIENT_ESC_JS}
  function num(v) { return Number(v) || 0; }
  function fmtCompact(n) {
    const v = num(n);
    const abs = Math.abs(v);
    if (Math.round(abs) === 0) return "0";
    const sign = v < 0 ? "-" : "";
    if (abs >= 999950000) return sign + (abs / 1000000000).toFixed(1).replace(/\\.0$/, "") + "B";
    if (abs >= 999950) return sign + (abs / 1000000).toFixed(1).replace(/\\.0$/, "") + "M";
    if (Math.round(abs) >= 1000) return sign + (abs / 1000).toFixed(1).replace(/\\.0$/, "") + "K";
    return sign + Math.round(abs);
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
    try { localStorage.setItem("tedy_cockpit_theme", next); } catch {}
  }
  try {
    if (localStorage.getItem("tedy_cockpit_theme") === "light") applyTheme("light");
  } catch {}
  themeBtn.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    applyTheme(isLight ? "dark" : "light");
  });

  const ps = d.pendingSummary || {};
  const hasMetric = (v) => v !== null && v !== undefined && typeof v !== "boolean" && typeof v !== "object" && String(v).trim() !== "" && Number.isFinite(Number(v));
  const fmtOrMissing = (v, fn) => (hasMetric(v) ? (fn ? fn(Number(v)) : String(Number(v))) : "not recorded");
  const cq = d.costQuality || { costStatus: "UNAVAILABLE", label: "UNAVAILABLE", qualityNote: "", telemetryRecorded: false, totalOutput: null, cacheHitPct: null, totalCalls: null, totalErrors: null };
  const adrCount = Array.isArray(d.graph?.adrs) ? d.graph.adrs.length : null;
  const staleCards = hasMetric(d.inspect?.staleKnowledgeCount) ? Number(d.inspect.staleKnowledgeCount) : null;
  const publicCards = hasMetric(d.inspect?.counts?.publicCards) ? Number(d.inspect.counts.publicCards) : null;
  const tightSkills = (d.inspect?.skillBudgets || []).filter(s => hasMetric(s.headroom) && Number(s.headroom) < 500);
  const needsNowCount =
    (ps.drafts || []).length +
    (ps.unpushed || []).length +
    (ps.hazardousWorktrees || []).length +
    (ps.draftPrs || []).length +
    (ps.unchecked || []).length;

  const syncPillClass = !d.sync ? "pill-warn" : d.sync.ok ? "pill-ok" : "pill-crit";
  document.getElementById("pills").innerHTML = [
    '<span class="pill">v' + esc(d.inspect?.version || "not recorded") + '</span>',
    '<span class="pill ' + syncPillClass + '">Sync: ' + (d.sync ? (d.sync.ok ? "OK" : "DRIFT") : "not recorded") + '</span>',
    '<span class="pill">Cards: ' + esc(fmtOrMissing(publicCards)) + ' · Stale: ' + esc(fmtOrMissing(staleCards)) + '</span>',
    '<span class="pill">ADRs: ' + esc(fmtOrMissing(adrCount)) + '</span>'
  ].join("");

  const incidents = [];
  if (!d.sync) incidents.push({ sev: "warn", text: "Host sync status not recorded" });
  else if (d.sync.ok === false) incidents.push({ sev: "crit", text: "Host sync drift detected — run tedy sync --check" });
  if (!ps.supplied) incidents.push({ sev: "warn", text: "No structured pending summary supplied (unmapped cwd or raw text-only snapshot)" });
  if ((ps.hazardousWorktrees || []).length > 0) incidents.push({ sev: "warn", text: ps.hazardousWorktrees.length + " dirty/detached/reflog-only worktree(s) need attention" });
  if ((ps.agingDrafts || []).length > 0) incidents.push({ sev: "warn", text: ps.agingDrafts.length + " draft(s) aging >3d in plans/drafts/" });
  if (staleCards !== null && staleCards > 0) incidents.push({ sev: "warn", text: staleCards + " stale prior-art card(s) past domain TTL" });
  if (hasMetric(cq.totalErrors) && Number(cq.totalErrors) > 0) incidents.push({ sev: "warn", text: Number(cq.totalErrors) + " model/tool error(s) recorded in 7d window" });
  if (tightSkills.length > 0) incidents.push({ sev: "warn", text: tightSkills.length + " skill(s) under 500 chars headroom (" + tightSkills.map(s => s.id).join(", ") + ")" });

  const banner = document.getElementById("incident-banner");
  const hasCrit = incidents.some(x => x.sev === "crit");
  if (hasCrit) {
    banner.className = "incident-banner inc-crit";
    banner.innerHTML = '<div><strong>INCIDENT:</strong> ' + esc(incidents.map(x => x.text).join(" · ")) + '</div><div><strong>Action:</strong> resolve host drift before shipping</div>';
  } else if (incidents.length > 0) {
    banner.className = "incident-banner inc-warn";
    banner.innerHTML = '<div><strong>ATTENTION (' + incidents.length + '):</strong> ' + esc(incidents.slice(0, 3).map(x => x.text).join(" · ")) + '</div><div><strong>Sync:</strong> ' + (d.sync ? "OK" : "not recorded") + '</div>';
  } else {
    banner.className = "incident-banner inc-ok";
    const errPart = hasMetric(cq.totalErrors) ? "0 model errors" : "model telemetry not recorded";
    banner.innerHTML = '<div><strong>NOMINAL:</strong> Host sync OK · 0 hazardous worktrees · 0 aging drafts · ' + esc(staleCards === null ? "stale cards not recorded" : "0 stale cards") + ' · ' + esc(errPart) + '</div><div><strong>Read-only snapshot</strong></div>';
  }

  const fmtUsd = (u) => u < 0.0001 ? "<$0.0001" : u < 0.01 ? "$" + u.toFixed(4) : "$" + u.toFixed(2);
  const costHeadline =
    cq.costStatus === "MEASURED"
      ? "MEASURED (" + fmtUsd(num(cq.measuredUsd)) + ")"
      : cq.costStatus === "ESTIMATED"
        ? "ESTIMATED (~" + fmtUsd(num(cq.measuredUsd)) + ")"
        : "UNAVAILABLE";

  const activePart = d.activeLabel ? " · active " + d.activeLabel : "";
  const outVal = hasMetric(cq.totalOutput) ? fmtCompact(cq.totalOutput) : "not recorded";
  const outSub = (hasMetric(cq.cacheHitPct) ? Number(cq.cacheHitPct) + "% cache hit" : "cache hit not recorded") + " · " + (hasMetric(cq.totalCalls) ? Number(cq.totalCalls) + " call(s)" : "calls not recorded") + activePart;
  const kitHealthHead = (d.sync ? (d.sync.ok ? "OK" : "DRIFT") : "not recorded") + " · " + (adrCount === null ? "ADRs not recorded" : adrCount + " ADRs");
  const kitHealthSub = (publicCards === null ? "cards not recorded" : publicCards + " cards") + " · " + (staleCards === null ? "stale not recorded" : staleCards + " stale") + " · " + (ps.supplied ? (ps.safeToPruneWorktrees || []).length + " pruneable wt" : "worktrees not recorded");
  document.getElementById("kpi-strip").innerHTML = [
    [ps.supplied ? String(needsNowCount) : "not recorded", "Needs You Now", ps.supplied ? ((ps.agingDrafts || []).length + " aging >3d · " + (hasMetric(ps.hiddenScheduledCount) ? Number(ps.hiddenScheduledCount) + " hidden scheduled" : "scheduled not recorded")) : "No project map resolved"],
    [outVal, "7d Output Tokens", outSub],
    [costHeadline, "Cost Data Status", cq.costStatus === "UNAVAILABLE" ? "Unpriced logs — never $0" : fmtOrMissing(cq.pricedCalls) + "/" + fmtOrMissing(cq.mainCalls) + " main calls priced"],
    [kitHealthHead, "Kit Health", kitHealthSub],
  ].map(([val, lbl, sub]) =>
    '<div class="kpi"><div class="kpi-val">' + esc(val) + '</div><div class="kpi-lbl">' + esc(lbl) + '</div><div class="kpi-sub">' + esc(sub) + '</div></div>'
  ).join("");

  function renderCurtainList(items, emptyText) {
    if (!items.length) return '<div class="curtain-note">' + esc(emptyText) + '</div>';
    return '<ul class="curtain-list">' + items.join("") + '</ul>';
  }

  function render() {
    const el = document.getElementById("view");
    if (tab === "overview") {
      const attentionList = incidents.slice(0, 3).map(x => '<li><strong>[' + (x.sev === "crit" ? "INCIDENT" : "CHECK") + ']</strong> ' + esc(x.text) + '</li>').join("")
        || '<li>Clean state: no urgent drifts, hazards, or aging drafts detected.</li>';

      const nowItems = [
        ...(ps.drafts || []).map(dr => {
          const badges = [];
          if (dr.blockedBy) badges.push('<span class="pill pill-crit">blocked by: ' + esc(dr.blockedBy) + '</span>');
          if (dr.gatedBy) badges.push('<span class="pill pill-warn">gated by: ' + esc(dr.gatedBy) + '</span>');
          if (!badges.length) badges.push('<span class="pill pill-info">draft</span>');
          return '<li class="curtain-item"><code>' + esc(dr.displayPath || dr.path) + '</code><span>' + badges.join(" ") + '</span></li>';
        }),
        ...(ps.unpushed || []).map(u => '<li class="curtain-item"><code>' + esc(u) + '</code><span class="pill pill-warn">unpushed</span></li>'),
        ...(ps.hazardousWorktrees || []).map(w => '<li class="curtain-item"><code>' + esc(w.displayPath || w.path) + '</code><span class="pill pill-crit">' + esc((w.tags || []).join(", ") || "hazard") + '</span></li>'),
        ...(ps.draftPrs || []).map(p => '<li class="curtain-item"><code>' + esc(p) + '</code><span class="pill pill-info">draft PR</span></li>'),
        ...(ps.unchecked || []).map(u => '<li class="curtain-item"><code>' + esc(u) + '</code><span class="pill pill-warn">unchecked</span></li>'),
      ];

      const agingItems = (ps.agingDrafts || []).map(dr =>
        '<li class="curtain-item"><code>' + esc(dr.displayPath || dr.path) + '</code><span class="pill pill-warn">' + (hasMetric(dr.ageDays) ? Number(dr.ageDays) + 'd old' : 'age not recorded') + '</span></li>'
      );

      const scheduledItems = (ps.scheduled || []).map(s =>
        '<li class="curtain-item"><code>' + esc(s.displayPath || s.path) + '</code><span class="pill">due ' + esc(s.due) + '</span></li>'
      );

      const pruneItems = (ps.safeToPruneWorktrees || []).map(w =>
        '<li class="curtain-item"><code>' + esc(w.displayPath || w.path) + '</code><span class="pill pill-ok">' + esc(w.branch || "merged") + ' · safe-to-prune</span></li>'
      );

      const triageCurtains = ps.supplied
        ? '<details class="curtain" open><summary><span>Needs You Now</span><span class="pill ' + (nowItems.length ? "pill-warn" : "pill-ok") + '">' + nowItems.length + '</span></summary><div class="curtain-body">' +
            renderCurtainList(nowItems, "Nothing immediately waiting on the user.") +
          '</div></details>' +
          '<details class="curtain" open><summary><span>Aging &gt;3d</span><span class="pill ' + (agingItems.length ? "pill-warn" : "pill-ok") + '">' + agingItems.length + '</span></summary><div class="curtain-body">' +
            renderCurtainList(agingItems, "No drafts older than 3 days.") +
          '</div></details>' +
          '<details class="curtain"><summary><span>Scheduled (Not Yet Due)</span><span class="pill">' + scheduledItems.length + '</span></summary><div class="curtain-body">' +
            renderCurtainList(scheduledItems, "No future-dated follow-ups scheduled.") +
            (ps.footer ? '<div class="curtain-note"><code>' + esc(ps.footer) + '</code></div>' : '') +
          '</div></details>' +
          '<details class="curtain"><summary><span>Safe-to-Prune Worktrees</span><span class="pill pill-ok">' + pruneItems.length + '</span></summary><div class="curtain-body">' +
            renderCurtainList(pruneItems, "No merged clean worktrees waiting for pruning.") +
            '<div class="curtain-note">Read-only audit only; remove manually after confirming no open tabs use them.</div>' +
          '</div></details>' +
          (d.pendingText ? '<details class="curtain"><summary><span>Raw pending.mjs output</span><span class="pill">text</span></summary><div class="curtain-body"><pre>' + esc(d.pendingText) + '</pre></div></details>' : '')
        : '<details class="curtain" open><summary><span>Pending Status (Unstructured / Unmapped)</span><span class="pill pill-warn">text</span></summary><div class="curtain-body"><pre>' + esc(d.pendingText || "No structured pending summary supplied.") + '</pre><div class="curtain-note">Run from a mapped project directory to populate structured Needs You Now / Aging / Scheduled / Safe-to-Prune curtains.</div></div></details>';

      const budgets = (d.inspect?.skillBudgets || []).map(s => {
        const hasBudget = hasMetric(s.chars) && hasMetric(s.capChars) && Number(s.capChars) > 0;
        const chars = hasBudget ? Number(s.chars) : null;
        const cap = hasBudget ? Number(s.capChars) : null;
        const left = hasMetric(s.headroom) ? Number(s.headroom) : (hasBudget ? cap - chars : null);
        const pct = hasBudget ? Math.min(100, Math.round((100 * chars) / cap)) : 0;
        const label = hasBudget ? (chars + '/' + cap + ' (' + (left === null ? 'not recorded' : left + ' left') + ')') : 'not recorded';
        return '<div style="margin-bottom:0.55rem;"><div style="display:flex;justify-content:space-between;gap:0.5rem;font-size:0.8rem;"><span><code>' + esc(s.id) + '</code></span><span>' + esc(label) + '</span></div><div class="bar-wrap"><div class="bar' + (left !== null && left < 500 ? " tight" : "") + '" style="width:' + pct + '%"></div></div></div>';
      }).join("") || '<div class="sub">No skill budget data supplied.</div>';

      const friction = Object.entries(d.inspect?.recentGateFriction || {}).map(([k,v]) => "<tr><td><code>" + esc(k) + "</code></td><td>" + esc(fmtOrMissing(v)) + "</td></tr>").join("") || "<tr><td colspan='2'>No gate friction in window</td></tr>";

      el.innerHTML =
        '<div class="card"><h2>Worth Your Attention (Top 3)</h2><ul class="attn-list">' + attentionList + '</ul></div>' +
        '<div class="grid">' +
          '<div class="card"><h2>Actionable Triage &amp; Worktrees</h2>' + triageCurtains + '</div>' +
          '<div class="card"><h2>Skill Budgets &amp; 7-Day Gate Friction</h2>' + budgets + '<h3 style="margin-top:1rem;">7-Day Gate Friction</h3><div class="table-wrap"><table><thead><tr><th>Gate:Decision</th><th>Count</th></tr></thead><tbody>' + friction + '</tbody></table></div></div>' +
        '</div>';
      return;
    }
    if (tab === "models") {
      const rows = Object.entries(d.models || {}).sort((a,b) => num(b[1]?.output) - num(a[1]?.output)).map(([m, r]) =>
        "<tr><td><code>" + esc(m) + "</code></td><td>" + esc(fmtOrMissing(r?.calls)) + " (" + esc(fmtOrMissing(r?.subagentCalls)) + " sub)</td><td>" + esc(fmtOrMissing(r?.unpricedCalls)) + "</td><td title='" + esc(fmtOrMissing(r?.cacheWrite)) + "'>" + esc(hasMetric(r?.cacheWrite) ? fmtCompact(r.cacheWrite) : "not recorded") + " (" + esc(fmtOrMissing(r?.sawtoothCalls)) + " &gt;200K)</td><td title='" + esc(fmtOrMissing(r?.cacheRead)) + "'>" + esc(hasMetric(r?.cacheRead) ? fmtCompact(r.cacheRead) : "not recorded") + "</td><td>" + esc(hasMetric(r?.cacheHitPct) ? Number(r.cacheHitPct) + "%" : "not recorded") + "</td><td title='" + esc(fmtOrMissing(r?.output)) + "'>" + esc(hasMetric(r?.output) ? fmtCompact(r.output) : "not recorded") + "</td><td>" + esc(fmtOrMissing(r?.errors)) + "</td></tr>"
      ).join("") || "<tr><td colspan='8'>No transcript model entries in window</td></tr>";
      el.innerHTML =
        '<div class="card"><h2>Cost Data Quality</h2><div id="cost-quality-box" class="cost-box cost-' + esc(cq.costStatus || "UNAVAILABLE") + '"><strong>' + esc(cq.costStatus || "UNAVAILABLE") + ':</strong> ' + esc(cq.label || "") + '<div style="margin-top:0.35rem;">' + esc(cq.qualityNote || "") + '</div></div>' +
        '<h3>7-Day Per-Model Token, Cache-Write Sawtooth &amp; Error Telemetry</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Calls (Sub)</th><th>Unpriced</th><th>Cache Write (&gt;200K)</th><th>Cache Read</th><th>Cache Hit %</th><th>Output</th><th>Errors</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
      return;
    }
    const adrs = [...(d.graph?.adrs || [])].reverse().map(a =>
      "<tr><td><code>ADR " + esc(a.id) + "</code></td><td>" + esc(a.authority) + "</td><td>" + esc(a.title) + "</td><td>" + esc((a.governingHeads || []).join(", ")) + "</td></tr>"
    ).join("") || "<tr><td colspan='4'>No ADRs loaded</td></tr>";
    el.innerHTML = '<div class="card"><h2>ADR Lineage &amp; Governing Heads</h2><div class="table-wrap"><table><thead><tr><th>ADR</th><th>Authority</th><th>Title</th><th>Head(s)</th></tr></thead><tbody>' + adrs + '</tbody></table></div></div>';
  }
  document.querySelectorAll("button.tab").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("button.tab").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); tab = b.dataset.tab; render();
    document.getElementById("view").parentElement.scrollTop = 0;
  }));
  render();
</script>
</body>
</html>\n`;
}

function normalizeGithubDiffBase(rawUrl, base, head) {
  const input = String(rawUrl ?? "").trim();
  if (!input) return "";
  try {
    const parsed = new URL(input);
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") return "";
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs.length < 2) return "";
    const owner = segs[0];
    const repo = segs[1].replace(/\.git$/i, "");
    if (!owner || !repo) return "";
    if (segs[2] === "pull" && /^\d+$/.test(segs[3] ?? "")) {
      return `https://github.com/${owner}/${repo}/pull/${segs[3]}/files`;
    }
    const cleanBase = String(base ?? "").trim();
    const cleanHead = String(head ?? "").trim();
    if (cleanBase && cleanHead && !/[\s?#]/.test(cleanBase) && !/[\s?#]/.test(cleanHead)) {
      return `https://github.com/${owner}/${repo}/compare/${encodeURIComponent(cleanBase)}...${encodeURIComponent(cleanHead)}`;
    }
    return `https://github.com/${owner}/${repo}`;
  } catch {
    return "";
  }
}

const RISK_CHAPTER_RANK = {
  "Core Logic & Security / Domain": 0,
  "Consequences & Integration": 1,
  "Tests & Verification": 2,
  "Config, Docs & Wiring (Everything Else)": 3,
};

function diffAnchorId(relPath) {
  return `diff-${createHash("sha256").update(String(relPath ?? "")).digest("hex")}`;
}

function normalizeRiskFreshness(freshness) {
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

export function renderPrRiskMapHtml({ title = "PR Risk Map", base = "main", head = "HEAD", repoUrl = "", scanResult = { findings: [] }, contextPack = null, freshness = null, t3Inline = false } = {}) {
  const findings = (Array.isArray(scanResult?.findings) ? scanResult.findings : []).map((f) => ({
    ...f,
    diffAnchor: diffAnchorId(f?.path ?? ""),
  }));
  const byFile = new Map();
  for (const f of findings) {
    const key = String(f.path || "(unknown)");
    let row = byFile.get(key);
    if (!row) {
      row = { path: key, diffAnchor: diffAnchorId(key), confirmed: 0, lead: 0, rules: [] };
      byFile.set(key, row);
    }
    if (f.severity === "CONFIRMED") row.confirmed += 1;
    else row.lead += 1;
    if (!row.rules.includes(f.rule)) row.rules.push(f.rule);
  }

  const neighborDedup = new Map();
  const pushNeighbor = (n, fallbackRelation = "caller") => {
    const path = String(n?.path ?? n?.file ?? "(unknown)");
    const relation = n?.relation === "feeder" ? "feeder" : fallbackRelation;
    const key = `${relation}:${path}`;
    const existing = neighborDedup.get(key);
    const symbols = Array.isArray(n?.symbols) ? n.symbols.map(String) : [];
    const preview = String(n?.preview ?? "");
    if (!existing) {
      neighborDedup.set(key, { path, relation, symbols: [...new Set(symbols)], preview });
    } else {
      for (const s of symbols) if (s && !existing.symbols.includes(s)) existing.symbols.push(s);
      if (!existing.preview && preview) existing.preview = preview;
    }
  };
  if (Array.isArray(contextPack?.neighbors)) {
    for (const n of contextPack.neighbors) pushNeighbor(n, n?.relation === "feeder" ? "feeder" : "caller");
  }
  if (Array.isArray(contextPack?.callers)) {
    for (const c of contextPack.callers) pushNeighbor(c, "caller");
  }
  const neighbors = [...neighborDedup.values()];
  const callers = neighbors.filter((n) => n.relation === "caller");
  const feeders = neighbors.filter((n) => n.relation === "feeder");

  const removedStillReferenced = Array.isArray(contextPack?.removedStillReferenced)
    ? contextPack.removedStillReferenced.map((r) => ({
        symbol: String(r?.symbol ?? ""),
        fromPath: String(r?.fromPath ?? ""),
        callers: Array.isArray(r?.callers) ? r.callers.map(String) : [],
      }))
    : [];
  const killList = Array.isArray(contextPack?.killList)
    ? contextPack.killList.map((k) => ({
        kind: String(k?.kind ?? "non-logic-skipped"),
        path: String(k?.path ?? ""),
        symbol: String(k?.symbol ?? ""),
        detail: String(k?.detail ?? ""),
      }))
    : [];
  const rawUncertainties = Array.isArray(contextPack?.uncertainties) ? contextPack.uncertainties : [];
  const uncertainties = rawUncertainties.map((u) => String(u ?? "").slice(0, 140));

  const rawReadingOrder = Array.isArray(contextPack?.readingOrder) ? contextPack.readingOrder : [];
  const coveredPaths = new Set();
  const readingOrder = rawReadingOrder.map((r) => {
    const p = String(r?.path ?? "");
    coveredPaths.add(p);
    const fileStats = byFile.get(p);
    const normalizedTrustState = typeof r?.trustState === "string" && r.trustState.trim()
      ? r.trustState.trim()
      : typeof r?.trust_state === "string" && r.trust_state.trim()
        ? r.trust_state.trim()
        : typeof r?.effectiveState === "string" && r.effectiveState.trim()
          ? r.effectiveState.trim()
          : undefined;
    const normalizedStatus = typeof r?.status === "string" && r.status.trim() ? r.status.trim() : undefined;
    return {
      path: p,
      diffAnchor: diffAnchorId(p),
      loc: Number(r?.loc) || 1,
      fanIn: Number(r?.fanIn) || 0,
      chapter: String(r?.chapter || "Config, Docs & Wiring (Everything Else)"),
      score: Number(r?.score) || 1,
      reasons: Array.isArray(r?.reasons) ? r.reasons.map(String) : [],
      confirmed: fileStats?.confirmed ?? 0,
      lead: fileStats?.lead ?? 0,
      ...(normalizedTrustState !== undefined ? { trustState: normalizedTrustState } : {}),
      ...(r?.unsettled !== undefined ? { unsettled: Boolean(r.unsettled) } : {}),
      ...(r?.hasUnsettledChild ? { hasUnsettledChild: true } : {}),
      ...(r?.effectiveSettled === false ? { effectiveSettled: false } : {}),
      ...(r?.settled === false ? { settled: false } : {}),
      ...(normalizedStatus !== undefined ? { status: normalizedStatus } : {}),
    };
  });
  const fallbackPaths = new Set([
    ...(Array.isArray(contextPack?.allChangedFiles) ? contextPack.allChangedFiles.map(String) : []),
    ...(Array.isArray(contextPack?.changedFiles) ? contextPack.changedFiles.map(String) : []),
    ...byFile.keys(),
  ]);
  for (const p of fallbackPaths) {
    if (!p || coveredPaths.has(p)) continue;
    coveredPaths.add(p);
    const fileStats = byFile.get(p);
    readingOrder.push({
      path: p,
      diffAnchor: diffAnchorId(p),
      loc: 1,
      fanIn: 0,
      chapter: fileStats ? "Core Logic & Security / Domain" : "Config, Docs & Wiring (Everything Else)",
      score: fileStats ? 10 + fileStats.confirmed * 10 + fileStats.lead * 3 : 1,
      reasons: fileStats ? ["flagged by static scan"] : ["everything else"],
      confirmed: fileStats?.confirmed ?? 0,
      lead: fileStats?.lead ?? 0,
    });
  }
  readingOrder.sort(
    (a, b) =>
      (RISK_CHAPTER_RANK[a.chapter] ?? 9) - (RISK_CHAPTER_RANK[b.chapter] ?? 9) ||
      b.score - a.score ||
      a.path.localeCompare(b.path),
  );

  const rawTrunc = contextPack?.truncation ?? {};
  const truncation = {
    totalChangedFiles: Number(rawTrunc.totalChangedFiles) || Math.max(Number(scanResult?.changedFiles) || 0, readingOrder.length),
    totalCodeFiles: Number(rawTrunc.totalCodeFiles) || (Array.isArray(contextPack?.changedFiles) ? contextPack.changedFiles.length : readingOrder.length),
    totalSymbols: Number(rawTrunc.totalSymbols) || 0,
    scannedSymbols: Number(rawTrunc.scannedSymbols) || 0,
    cappedSymbols: Number(rawTrunc.cappedSymbols) || 0,
    totalNeighborsFound: Number(rawTrunc.totalNeighborsFound) || neighbors.length,
    includedNeighbors: Number(rawTrunc.includedNeighbors) || neighbors.length,
    cappedNeighbors: Number(rawTrunc.cappedNeighbors) || 0,
    cappedUncertainties: Number(rawTrunc.cappedUncertainties) || 0,
    truncated: Boolean(rawTrunc.truncated),
  };

  const normalizedFreshness = normalizeRiskFreshness(freshness);
  const diffBaseUrl = normalizeGithubDiffBase(repoUrl, base, head);
  const confirmedFilesCount = readingOrder.filter((r) => r.confirmed > 0).length;
  const leadOrUnsettledFilesCount = readingOrder.filter((r) => r.confirmed === 0 && !defaultIsCleanNode(r)).length;
  const cleanFilesCount = readingOrder.filter((r) => r.confirmed === 0 && defaultIsCleanNode(r)).length;
  const progressPartition = partitionProgressSegments(
    [
      { id: "confirmed", label: "CONFIRMED", count: confirmedFilesCount, tone: "crit" },
      { id: "lead-unsettled", label: "LEAD / Unsettled", count: leadOrUnsettledFilesCount, tone: "warn" },
      { id: "clean", label: "Clean", count: cleanFilesCount, tone: "ok" },
    ],
    readingOrder.length,
  );
  const chapterGroups = new Map();
  for (const r of readingOrder) {
    if (!chapterGroups.has(r.chapter)) chapterGroups.set(r.chapter, []);
    chapterGroups.get(r.chapter).push(r);
  }
  const chapterCompaction = Object.fromEntries(
    [...chapterGroups.entries()].map(([chap, rows]) => {
      const compacted = compactCleanLeafNodes(rows, { minGroupSize: 5 });
      return [chap, { total: compacted.totalNodes, compactedCount: compacted.compactedCount, compactedGroups: compacted.compactedGroups, expandedCount: compacted.expandedCount }];
    }),
  );
  const diffKey = createHash("sha256")
    .update(
      JSON.stringify({
        diffBaseUrl,
        base: String(base ?? ""),
        head: String(head ?? ""),
        headSha: normalizedFreshness.headSha,
        paths: readingOrder.map((r) => r.path),
      }),
    )
    .digest("hex")
    .slice(0, 12);
  const payloadObj = {
    title,
    base,
    head,
    repoUrl: diffBaseUrl,
    diffKey,
    reviewStatus: "Human Review Required",
    domainProfile: scanResult?.domainProfile ?? "web2",
    topology: scanResult?.topology ?? "feature-owner",
    changedFiles: Math.max(Number(scanResult?.changedFiles) || 0, readingOrder.length),
    findings,
    heatmap: [...byFile.values()].sort((a, b) => b.confirmed - a.confirmed || b.lead - a.lead || a.path.localeCompare(b.path)),
    readingOrder,
    progressPartition,
    chapterCompaction,
    neighbors,
    callers,
    feeders,
    removedStillReferenced,
    killList,
    contextPackSupplied: Boolean(contextPack && typeof contextPack === "object"),
    truncation,
    uncertainties,
    freshness: normalizedFreshness,
  };
  assertNoSecretsInStudio(JSON.stringify(payloadObj), "pr-risk-map");
  const payload = safeJsonPayload(payloadObj);
  return `<!DOCTYPE html>
<html lang="en"${t3Inline ? ' data-t3-inline="1"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — tedy studio risk-map</title>
<style>
  ${reportTheme(t3Inline)}
  * { box-sizing:border-box; }
  body { margin:0; font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; font-variant-numeric:tabular-nums; }
  :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  header { padding:1.1rem 1.5rem; background:var(--surface); border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem; }
  h1 { margin:0; font-size:1.14rem; }
  h2 { margin:0 0 0.65rem; font-size:0.96rem; color:var(--accent); }
  h3 { margin:0 0 0.45rem; font-size:0.88rem; color:var(--text); }
  .header-right { display:flex; gap:0.6rem; align-items:center; flex-wrap:wrap; }
  .sub { font-size:0.82rem; color:var(--muted); font-family:ui-monospace,monospace; overflow-wrap:anywhere; }
  .status-pill { font-size:0.78rem; font-weight:700; padding:0.22rem 0.65rem; border-radius:999px; background:var(--info-bg); color:var(--info-fg); }
  .fresh-banner { padding:0.7rem 1.5rem; border-bottom:1px solid var(--border); display:flex; flex-wrap:wrap; gap:0.65rem; align-items:center; justify-content:space-between; font-size:0.84rem; }
  .fresh-fresh { background:var(--ok-bg); color:var(--ok-fg); }
  .fresh-dirty { background:var(--warn-bg); color:var(--warn-fg); }
  .fresh-stale { background:var(--crit-bg); color:var(--crit-fg); }
  .fresh-unknown { background:var(--info-bg); color:var(--info-fg); }
  .fresh-banner code { background:rgba(15,23,42,0.25); color:inherit; }
  [data-theme="light"] .fresh-banner code { background:rgba(15,23,42,0.08); }
  main { max-width:1280px; margin:1.15rem auto; padding:0 1.25rem; }
  .three-q { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:0.85rem; margin-bottom:1rem; }
  .q-card { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.9rem 1rem; }
  .q-card p { margin:0.25rem 0 0; font-size:0.86rem; color:var(--text); overflow-wrap:anywhere; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:0.75rem; margin-bottom:1rem; }
  .kpi { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:0.8rem 0.95rem; }
  .kpi .num { font-size:1.35rem; font-weight:700; color:var(--accent); }
  .kpi .lbl { font-size:0.79rem; color:var(--muted); }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:8px; padding:1rem; margin-bottom:1rem; }
  .chapter-block { border:1px solid var(--border); border-radius:7px; padding:0.8rem; margin-bottom:0.75rem; background:var(--surface); }
  .chapter-row { display:flex; align-items:flex-start; justify-content:space-between; gap:0.65rem; padding:0.45rem 0; border-top:1px solid var(--border); flex-wrap:wrap; }
  .chapter-row.reviewed { opacity:0.65; }
  .chk-wrap { display:flex; align-items:center; gap:0.55rem; min-width:0; flex:1 1 240px; }
  input.rev-chk { width:24px; height:24px; min-width:24px; min-height:24px; margin:0; cursor:pointer; accent-color:var(--accent); flex-shrink:0; }
  .row-meta { display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap; font-size:0.78rem; color:var(--muted); }
  .pill { font-size:0.74rem; padding:0.12rem 0.48rem; border-radius:4px; font-weight:700; }
  .pill-caller { background:var(--info-bg); color:var(--info-fg); }
  .pill-feeder { background:var(--ok-bg); color:var(--ok-fg); }
  .pill-crit { background:var(--crit-bg); color:var(--crit-fg); }
  .pill-warn { background:var(--warn-bg); color:var(--warn-fg); }
  .diff-link { display:inline-flex; align-items:center; min-height:26px; min-width:26px; padding:0.12rem 0.45rem; border-radius:4px; color:var(--accent); text-decoration:underline; font-family:ui-monospace,monospace; font-size:0.8rem; overflow-wrap:anywhere; }
  .table-wrap { width:100%; overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-size:0.83rem; }
  th, td { text-align:left; padding:0.5rem 0.55rem; border-bottom:1px solid var(--border); vertical-align:top; }
  th { color:var(--muted); font-weight:700; }
  code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:0.8rem; background:var(--surface); padding:0.1rem 0.32rem; border-radius:4px; color:var(--text); overflow-wrap:anywhere; }
  pre.sig-preview { margin:0; max-width:100%; overflow-x:auto; white-space:pre-wrap; overflow-wrap:anywhere; background:var(--surface); border:1px solid var(--border); border-radius:6px; padding:0.45rem 0.6rem; font-size:0.78rem; color:var(--text); }
  .sev-CONFIRMED { color:var(--crit-fg); background:var(--crit-bg); padding:0.12rem 0.45rem; border-radius:4px; font-weight:700; display:inline-block; }
  .sev-LEAD { color:var(--warn-fg); background:var(--warn-bg); padding:0.12rem 0.45rem; border-radius:4px; font-weight:700; display:inline-block; }
  .filter { display:flex; gap:0.5rem; margin-bottom:0.75rem; flex-wrap:wrap; }
  .f-btn, .theme-btn { background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.36rem 0.8rem; min-height:30px; min-width:30px; cursor:pointer; font-size:0.8rem; }
  .f-btn.active { border-color:var(--accent); color:var(--accent); font-weight:700; }
  .trunc-box { background:var(--warn-bg); color:var(--warn-fg); padding:0.6rem 0.85rem; border-radius:6px; margin-bottom:0.75rem; font-size:0.83rem; font-weight:600; }
  details.dirty-list summary { cursor:pointer; font-weight:600; min-height:24px; }
  details.clean-compact-group { margin:0.45rem 0; border:1px dashed var(--border); border-radius:6px; padding:0.4rem 0.65rem; background:var(--panel); }
  details.clean-compact-group summary { cursor:pointer; font-size:0.82rem; font-weight:600; color:var(--muted); min-height:24px; }
  .part-bar { display:flex; height:10px; border-radius:999px; overflow:hidden; background:var(--surface); border:1px solid var(--border); margin:0.35rem 0 0.55rem; }
  .part-seg-crit { background:var(--crit-fg); }
  .part-seg-warn { background:var(--warn-fg); }
  .part-seg-ok { background:var(--ok-fg); }
  .part-seg-info { background:var(--accent); }
  .part-legend { display:flex; flex-wrap:wrap; gap:0.6rem; font-size:0.78rem; color:var(--muted); margin-bottom:0.65rem; }
  ul.unc-list { margin:0; padding-left:1.2rem; font-size:0.84rem; color:var(--text); }
  ul.unc-list li { margin-bottom:0.3rem; overflow-wrap:anywhere; }
</style>
</head>
<body>
<header>
  <div><h1 id="rm-title"></h1><div class="sub" id="rm-sub"></div></div>
  <div class="header-right">
    <span class="status-pill" id="review-status">Human Review Required</span>
    <button type="button" class="theme-btn" id="theme-btn" aria-label="Toggle light or dark theme">Light Mode</button>
  </div>
</header>
<section id="freshness-banner" class="fresh-banner fresh-unknown" aria-label="Git freshness status"></section>
<main${t3Inline ? ' tabindex="0" aria-label="Review results"' : ""}>
  <section class="three-q" id="three-questions" aria-label="15-second review overview"></section>
  <div class="kpis" id="kpis"></div>
  <section class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.5rem;">
      <h2>Guided PR Review Chapters (100% File Coverage)</h2>
      <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
        <div class="sub" id="review-progress">0 / 0 reviewed</div>
        <button type="button" class="f-btn" id="reset-reviewed-btn">Reset Reviewed</button>
      </div>
    </div>
    <div id="risk-progress-bar"></div>
    <div id="chapters"></div>
  </section>
  <section class="card">
    <h2>Findings by Risk Tier</h2>
    <div class="filter">
      <button type="button" class="f-btn active" data-sev="ALL">All</button>
      <button type="button" class="f-btn" data-sev="CONFIRMED">CONFIRMED</button>
      <button type="button" class="f-btn" data-sev="LEAD">LEAD</button>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Severity</th><th>Rule</th><th>Location</th><th>Detail</th></tr></thead><tbody id="findings-body"></tbody></table></div>
  </section>
  <section class="card">
    <h2>Removed Symbols Still Referenced &amp; Kill List (Skipped Non-Logic)</h2>
    <h3>Removed Exports Still Referenced</h3>
    <div class="table-wrap" style="margin-bottom:0.9rem;"><table><thead><tr><th>Symbol</th><th>Removed From</th><th>Live Callers in Head</th></tr></thead><tbody id="removed-body"></tbody></table></div>
    <h3>Kill List (Skipped Non-Logic &amp; Dead-Boundary Warnings)</h3>
    <div class="table-wrap"><table><thead><tr><th>Kind</th><th>Path</th><th>Symbol</th><th>Detail</th></tr></thead><tbody id="kill-list-body"></tbody></table></div>
  </section>
  <section class="card">
    <h2>Blast-Radius Neighbors (Callers, Feeders &amp; Signature Previews)</h2>
    <div class="filter">
      <button type="button" class="f-btn active" data-rel="ALL">All Neighbors</button>
      <button type="button" class="f-btn" data-rel="caller">Callers</button>
      <button type="button" class="f-btn" data-rel="feeder">Feeders</button>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Relation</th><th>File</th><th>Symbols</th><th>Signature Preview</th></tr></thead><tbody id="neighbors-body"></tbody></table></div>
  </section>
  <section class="card">
    <h2>Context Pack Uncertainties &amp; Truncation</h2>
    <div id="truncation-box"></div>
    <ul class="unc-list" id="uncertainties-body"></ul>
  </section>
</main>
<script id="risk-map-data" type="application/json">${payload}</script>
<script>
  const d = JSON.parse(document.getElementById("risk-map-data").textContent);
  let sev = "ALL";
  let relFilter = "ALL";
  const revStoreKey = "tedy_pr_chapters_" + (d.diffKey || "default");
  let reviewedMap = Object.create(null);
  try {
    const parsed = JSON.parse(localStorage.getItem(revStoreKey) || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "boolean") reviewedMap[k] = v;
      }
    }
  } catch {}
  ${CLIENT_ESC_JS}

  const themeBtn = document.getElementById("theme-btn");
  function applyTheme(next) {
    if (next === "light") {
      document.documentElement.setAttribute("data-theme", "light");
      themeBtn.textContent = "Dark Mode";
    } else {
      document.documentElement.removeAttribute("data-theme");
      themeBtn.textContent = "Light Mode";
    }
    try { localStorage.setItem("tedy_risk_map_theme", next); } catch {}
  }
  try {
    if (localStorage.getItem("tedy_risk_map_theme") === "light") applyTheme("light");
  } catch {}
  themeBtn.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    applyTheme(isLight ? "dark" : "light");
  });

  function diffHref(anchor, line) {
    const hash = "#" + anchor + "R" + (Number(line) || 1);
    return d.repoUrl ? d.repoUrl + hash : "#" + anchor;
  }

  const confirmed = d.findings.filter(f => f.severity === "CONFIRMED").length;
  const leads = d.findings.filter(f => f.severity !== "CONFIRMED").length;
  document.getElementById("rm-title").textContent = d.title;
  document.getElementById("rm-sub").textContent = d.base + "..." + d.head + " · domain=" + d.domainProfile + " · topology=" + d.topology;
  document.getElementById("review-status").textContent = d.reviewStatus || "Human Review Required";

  const fr = d.freshness || { status: "unknown", reason: "freshness-not-supplied", dirtyFiles: [] };
  const banner = document.getElementById("freshness-banner");
  banner.className = "fresh-banner fresh-" + esc(fr.status || "unknown");
  const freshText = fr.status === "fresh"
    ? "FRESH · HEAD " + esc(fr.headShort || "n/a") + " · clean working tree"
    : fr.status === "dirty"
      ? "DIRTY · HEAD " + esc(fr.headShort || "n/a") + " · " + fr.dirtyCount + " uncommitted file(s)"
      : fr.status === "stale"
        ? "STALE (" + esc(fr.relation) + ") · HEAD " + esc(fr.headShort || "n/a") + " · behind " + fr.behindCount + ", ahead " + fr.aheadCount
        : "UNKNOWN · " + esc(fr.reason || "freshness unavailable");
  const dirtyChips = (fr.dirtyFiles || []).length
    ? '<details class="dirty-list"><summary>Changed files (' + fr.dirtyFiles.length + ')</summary><div>' + fr.dirtyFiles.map(f => '<code>' + esc(f) + '</code>').join(" ") + '</div></details>'
    : "";
  banner.innerHTML = '<div><strong>Git Freshness:</strong> ' + freshText + '</div><div>Refresh: <code>tedy studio risk-map --base ' + esc(d.base) + ' --head ' + esc(d.head) + '</code>' + dirtyChips + '</div>';

  const top3 = (d.readingOrder || []).slice(0, 3).map(r => '<code>' + esc(r.path) + '</code>').join(", ") || "No changed files in diff range.";
  const chapNames = [...new Set((d.readingOrder || []).map(r => r.chapter))];
  document.getElementById("three-questions").innerHTML = [
    ["1. What changed?", d.changedFiles + " changed file(s) grouped into " + chapNames.length + " review chapter(s)." + (d.truncation?.truncated ? " Context pack hit budget caps (see Truncation below)." : "")],
    ["2. Where is the blast radius?", (d.callers || []).length + " caller(s), " + (d.feeders || []).length + " feeder(s), " + (d.removedStillReferenced || []).length + " removed export(s) still referenced, " + (d.uncertainties || []).length + " static uncertainty note(s)."],
    ["3. What needs human eyes first?", top3 + " — Static pre-pass only; final verdict belongs to the reviewer."],
  ].map(([q, ans]) => '<div class="q-card"><h2>' + esc(q) + '</h2><p>' + ans + '</p></div>').join("");

  document.getElementById("kpis").innerHTML = [
    [d.changedFiles, "Changed Files"],
    [confirmed, "CONFIRMED Hazards"],
    [leads, "LEAD Checks"],
    [(d.callers || []).length, "Callers"],
    [(d.feeders || []).length, "Feeders"],
    [(d.removedStillReferenced || []).length, "Removed Exports Referenced"],
  ].map(([n, l]) => '<div class="kpi"><div class="num">' + esc(n) + '</div><div class="lbl">' + esc(l) + '</div></div>').join("");

  function saveReviewedMap() {
    try { localStorage.setItem(revStoreKey, JSON.stringify(Object.fromEntries(Object.entries(reviewedMap)))); } catch {}
  }

  const openCompactGroups = new Set();

  function isCleanChapterRow(r) {
    const confirmed = Number(r.confirmed ?? 0);
    const lead = Number(r.lead ?? 0);
    if (!Number.isFinite(confirmed) || !Number.isFinite(lead) || confirmed > 0 || lead > 0) return false;
    if (r.unsettled === true || r.hasUnsettledChild === true) return false;
    if (r.effectiveSettled === false || r.settled === false) return false;
    const st = String(r.status ?? "").trim().toLowerCase();
    if (st === "fail" || st === "error" || st === "not-run" || st === "not_run" || st === "unsettled" || st === "dirty" || st === "stale") return false;
    const ts = String(r.trustState ?? r.trust_state ?? r.effectiveState ?? "").trim().toLowerCase();
    if (ts && ts !== "reviewed" && ts !== "enforced" && ts !== "proved") return false;
    return true;
  }

  function renderProgressPartitionBar(items) {
    const total = items.length;
    const barEl = document.getElementById("risk-progress-bar");
    if (!barEl) return;
    if (d.progressPartition && d.progressPartition.ok === false) {
      barEl.innerHTML = '<div class="trunc-box">PARTITION MISMATCH: ' + esc(d.progressPartition.error || "server partition inconsistent") + '</div>';
      return;
    }
    let cCrit = 0; let cWarn = 0; let cCleanDone = 0; let cCleanTodo = 0;
    for (const r of items) {
      if (Number(r.confirmed || 0) > 0) cCrit += 1;
      else if (!isCleanChapterRow(r)) cWarn += 1;
      else if (reviewedMap[r.path] === true) cCleanDone += 1;
      else cCleanTodo += 1;
    }
    const parts = [
      { id: "confirmed", label: "CONFIRMED", count: cCrit, tone: "crit" },
      { id: "lead-unsettled", label: "LEAD/Unsettled", count: cWarn, tone: "warn" },
      { id: "clean-reviewed", label: "Clean Reviewed", count: cCleanDone, tone: "ok" },
      { id: "clean-pending", label: "Clean Pending", count: cCleanTodo, tone: "info" },
    ];
    const sum = parts.reduce((acc, p) => acc + p.count, 0);
    const expectedTotal = Number.isInteger(d.changedFiles) && d.changedFiles > total ? d.changedFiles : total;
    if (sum !== expectedTotal) {
      barEl.innerHTML = '<div class="trunc-box">PARTITION MISMATCH: sum(parts)=' + sum + ' !== total=' + expectedTotal + ' (' + (expectedTotal - sum) + ' unmapped changed file(s))</div>';
      return;
    }
    const segs = expectedTotal > 0
      ? parts.filter(p => p.count > 0).map(p => '<div class="part-seg-' + esc(p.tone) + '" style="width:' + ((100 * p.count) / expectedTotal).toFixed(2) + '%" title="' + esc(p.label + ': ' + p.count) + '"></div>').join("")
      : "";
    const legend = parts.map(p => '<span>' + esc(p.label) + ': <strong>' + p.count + '</strong></span>').join("") + '<span>Total: <strong>' + expectedTotal + '</strong> (sum verified)</span>';
    barEl.innerHTML = '<div class="part-bar">' + segs + '</div><div class="part-legend">' + legend + '</div>';
  }

  function renderChapters(focusPath = "") {
    const groups = new Map();
    for (const item of d.readingOrder || []) {
      if (!groups.has(item.chapter)) groups.set(item.chapter, []);
      groups.get(item.chapter).push(item);
    }
    const items = d.readingOrder || [];
    const total = items.length;
    const done = items.filter(r => reviewedMap[r.path] === true).length;
    document.getElementById("review-progress").textContent = done + " / " + total + " reviewed";
    renderProgressPartitionBar(items);
    const el = document.getElementById("chapters");
    if (!groups.size) {
      el.innerHTML = '<div class="sub">No changed files reported for this range.</div>';
      return;
    }
    const renderOneRow = (r) => {
      const checked = reviewedMap[r.path] === true;
      return '<div class="chapter-row' + (checked ? " reviewed" : "") + '" id="' + esc(r.diffAnchor) + '">' +
        '<div class="chk-wrap">' +
          '<input type="checkbox" class="rev-chk" data-path="' + esc(r.path) + '" aria-label="Mark ' + esc(r.path) + ' as reviewed"' + (checked ? " checked" : "") + '>' +
          '<div><a class="diff-link" href="' + esc(diffHref(r.diffAnchor, 1)) + '">' + esc(r.path) + '</a>' +
          '<div class="sub">score ' + esc(r.score) + ' · ' + esc((r.reasons || []).join(", ")) + '</div></div>' +
        '</div>' +
        '<div class="row-meta">' +
          (r.confirmed ? '<span class="pill pill-crit">' + r.confirmed + ' CONFIRMED</span>' : '') +
          (r.lead ? '<span class="pill pill-warn">' + r.lead + ' LEAD</span>' : '') +
          (r.trustState && !isCleanChapterRow(r) ? '<span class="pill pill-warn">' + esc(r.trustState) + '</span>' : '') +
          (r.status && !isCleanChapterRow(r) ? '<span class="pill pill-warn">' + esc(r.status) + '</span>' : '') +
        '</div></div>';
    };
    el.innerHTML = [...groups.entries()].map(([chap, rows]) => {
      const chunks = [];
      let cleanRun = [];
      let groupIdx = 0;
      const flushClean = () => {
        if (!cleanRun.length) return;
        if (cleanRun.length >= 5) {
          const gKey = chap + "::" + groupIdx;
          groupIdx += 1;
          const isOpen = openCompactGroups.has(gKey) ? " open" : "";
          chunks.push('<details class="clean-compact-group" data-group-key="' + esc(gKey) + '"' + isOpen + '><summary>' + cleanRun.length + ' clean files compacted (expand to inspect)</summary>' + cleanRun.map(renderOneRow).join("") + '</details>');
        } else {
          for (const item of cleanRun) chunks.push(renderOneRow(item));
        }
        cleanRun = [];
      };
      for (const r of rows) {
        if (isCleanChapterRow(r)) cleanRun.push(r);
        else { flushClean(); chunks.push(renderOneRow(r)); }
      }
      flushClean();
      return '<div class="chapter-block"><h3>' + esc(chap) + ' (' + rows.length + ')</h3>' + chunks.join("") + '</div>';
    }).join("");
    el.querySelectorAll("details.clean-compact-group").forEach(det => {
      det.addEventListener("toggle", () => {
        const key = det.dataset.groupKey;
        if (!key) return;
        if (det.open) openCompactGroups.add(key);
        else openCompactGroups.delete(key);
      });
    });
    el.querySelectorAll(".rev-chk").forEach(chk => {
      chk.addEventListener("change", () => {
        const p = chk.dataset.path;
        reviewedMap[p] = chk.checked;
        saveReviewedMap();
        renderChapters(p);
      });
    });
    if (focusPath) {
      const target = Array.from(el.querySelectorAll(".rev-chk")).find(x => x.dataset.path === focusPath);
      target?.focus();
    }
  }
  document.getElementById("reset-reviewed-btn").addEventListener("click", () => {
    reviewedMap = Object.create(null);
    try { localStorage.removeItem(revStoreKey); } catch {}
    renderChapters();
  });

  document.getElementById("removed-body").innerHTML = (d.removedStillReferenced || []).map(r =>
    '<tr><td><code>' + esc(r.symbol) + '</code></td><td><code>' + esc(r.fromPath) + '</code></td><td>' + (r.callers || []).map(c => '<code>' + esc(c) + '</code>').join(" ") + '</td></tr>'
  ).join("") || '<tr><td colspan="3">No removed exports with remaining callers detected.</td></tr>';

  document.getElementById("kill-list-body").innerHTML = (d.killList || []).map(k =>
    '<tr><td><code>' + esc(k.kind) + '</code></td><td><code>' + esc(k.path) + '</code></td><td><code>' + esc(k.symbol || "—") + '</code></td><td>' + esc(k.detail) + '</td></tr>'
  ).join("") || '<tr><td colspan="4">No skipped non-logic files or dead-boundary items.</td></tr>';

  function renderNeighbors() {
    const rows = (d.neighbors || []).filter(n => relFilter === "ALL" || n.relation === relFilter);
    document.getElementById("neighbors-body").innerHTML = rows.map(n =>
      '<tr><td><span class="pill pill-' + esc(n.relation) + '">' + esc(n.relation) + '</span></td>' +
      '<td><code>' + esc(n.path) + '</code></td>' +
      '<td><code>' + esc((n.symbols || []).join(", ") || "—") + '</code></td>' +
      '<td>' + (n.preview ? '<pre class="sig-preview">' + esc(n.preview) + '</pre>' : '<span class="sub">—</span>') + '</td></tr>'
    ).join("") || '<tr><td colspan="4">No matching neighbors in diff context pack.</td></tr>';
  }

  const trunc = d.truncation || {};
  document.getElementById("truncation-box").innerHTML = !d.contextPackSupplied
    ? '<div class="sub" style="margin-bottom:0.5rem;">Context pack not recorded (static diff findings only).</div>'
    : trunc.truncated
      ? '<div class="trunc-box">Context pack truncated: cappedSymbols=' + esc(trunc.cappedSymbols) + ', cappedNeighbors=' + esc(trunc.cappedNeighbors) + ', cappedUncertainties=' + esc(trunc.cappedUncertainties) + ' (scanned ' + esc(trunc.scannedSymbols) + '/' + esc(trunc.totalSymbols) + ' symbols; included ' + esc(trunc.includedNeighbors) + '/' + esc(trunc.totalNeighborsFound) + ' neighbors).</div>'
      : '<div class="sub" style="margin-bottom:0.5rem;">Context pack complete: 0 truncated symbols, neighbors, or uncertainties.</div>';

  document.getElementById("uncertainties-body").innerHTML = (d.uncertainties || []).map(u =>
    '<li>' + esc(u) + '</li>'
  ).join("") || '<li>No context-pack uncertainties reported.</li>';

  function renderFindings() {
    const rows = d.findings.filter(f => sev === "ALL" || f.severity === sev);
    document.getElementById("findings-body").innerHTML = rows.map(f =>
      '<tr><td><span class="sev-' + esc(f.severity) + '">' + esc(f.severity) + '</span></td>' +
      '<td><code>' + esc(f.rule) + '</code></td>' +
      '<td><a class="diff-link" href="' + esc(diffHref(f.diffAnchor, f.line)) + '">' + esc(f.path) + ':' + (Number(f.line) || 1) + '</a></td>' +
      '<td>' + esc(f.detail) + '</td></tr>'
    ).join("") || '<tr><td colspan="4">No findings match this filter.</td></tr>';
  }

  document.querySelectorAll("[data-sev]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-sev]").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); sev = b.dataset.sev; renderFindings();
  }));
  document.querySelectorAll("[data-rel]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-rel]").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); relFilter = b.dataset.rel; renderNeighbors();
  }));
  renderChapters();
  renderFindings();
  renderNeighbors();
</script>
</body>
</html>\n`;
}

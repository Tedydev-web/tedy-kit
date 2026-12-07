import { createHash } from "node:crypto";

export function splitLines(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  if (!normalized) return [];
  const raw = normalized.split("\n");
  if (raw.length > 1 && raw[raw.length - 1] === "") raw.pop();
  return raw;
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function pinSnippetLines(pin) {
  if (!pin || typeof pin.snippet !== "string") return null;
  const normalized = pin.snippet.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (Number.isInteger(pin.lineCount) && lines.length !== pin.lineCount) return null;
  if (pin.lineCount !== undefined && !Number.isInteger(pin.lineCount)) return null;
  if (!lines.length || (lines.length === 1 && lines[0] === "" && pin.lineCount !== 1)) return null;
  return lines;
}

export function rangeDigest(lines, startLine, endLine) {
  const list = Array.isArray(lines) ? lines : splitLines(lines);
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine || endLine > list.length) {
    throw new RangeError(`invalid 1-based line range ${startLine}..${endLine} for ${list.length} lines`);
  }
  return sha256(list.slice(startLine - 1, endLine).join("\n"));
}

export function findLineRanges(text, snippet) {
  const lines = Array.isArray(text) ? text : splitLines(text);
  const needle = Array.isArray(snippet) ? snippet : splitLines(snippet);
  if (!needle.length || needle.length > lines.length) return [];
  const matches = [];
  const limit = lines.length - needle.length;
  for (let start = 0; start <= limit; start += 1) {
    let ok = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (lines[start + offset] !== needle[offset]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push({ startLine: start + 1, endLine: start + needle.length });
    }
  }
  return matches;
}

export function createLineRangePin(text, startLine, endLine) {
  const lines = splitLines(text);
  const digest = rangeDigest(lines, startLine, endLine);
  const snippetLines = lines.slice(startLine - 1, endLine);
  const matches = findLineRanges(lines, snippetLines);
  const occurrence = matches.findIndex((m) => m.startLine === startLine && m.endLine === endLine);
  return {
    startLine,
    endLine,
    lineCount: snippetLines.length,
    digest,
    occurrence: occurrence >= 0 ? occurrence : 0,
    totalOccurrences: matches.length,
    snippet: snippetLines.join("\n"),
  };
}

export function verifyLineRangePin(text, pin) {
  const lines = splitLines(text);
  const snippetLines = pinSnippetLines(pin);
  if (!pin || !snippetLines || typeof pin.digest !== "string") {
    return { status: "invalid-pin", startLine: null, endLine: null, deltaLines: null, matches: [] };
  }
  if (sha256(snippetLines.join("\n")) !== pin.digest) {
    return { status: "invalid-pin", startLine: null, endLine: null, deltaLines: null, matches: [] };
  }
  const delta = (startLine) => (Number.isInteger(pin.startLine) ? startLine - pin.startLine : null);
  const atOriginal =
    Number.isInteger(pin.startLine) &&
    Number.isInteger(pin.endLine) &&
    pin.startLine >= 1 &&
    pin.endLine <= lines.length &&
    pin.endLine - pin.startLine + 1 === snippetLines.length &&
    rangeDigest(lines, pin.startLine, pin.endLine) === pin.digest;
  const matches = findLineRanges(lines, snippetLines);
  if (atOriginal) {
    return { status: "exact", startLine: pin.startLine, endLine: pin.endLine, deltaLines: 0, matches };
  }
  if (!matches.length) {
    return { status: "missing", startLine: null, endLine: null, deltaLines: null, matches: [] };
  }
  if (matches.length === 1 && (!Number.isInteger(pin.totalOccurrences) || pin.totalOccurrences === 1)) {
    const only = matches[0];
    return {
      status: "shifted",
      startLine: only.startLine,
      endLine: only.endLine,
      deltaLines: delta(only.startLine),
      matches,
    };
  }
  if (Number.isInteger(pin.totalOccurrences) && matches.length === pin.totalOccurrences && Number.isInteger(pin.occurrence) && matches[pin.occurrence]) {
    const matched = matches[pin.occurrence];
    return {
      status: "shifted",
      startLine: matched.startLine,
      endLine: matched.endLine,
      deltaLines: delta(matched.startLine),
      matches,
    };
  }
  return { status: "ambiguous-twin", startLine: null, endLine: null, deltaLines: null, matches };
}

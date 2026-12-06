export function classifyUnsafeCodePoint(cp, index = 0) {
  if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0x061c || cp === 0x200e || cp === 0x200f) {
    return "bidi-control";
  }
  if (cp >= 0xe0000 && cp <= 0xe007f) return "unicode-tag";
  if (cp >= 0xe0100 && cp <= 0xe01ef) return "variation-selector-supplement";
  if (cp === 0x200b || cp === 0x2060 || cp === 0x2061 || cp === 0x2062 || cp === 0x2063 || cp === 0x2064 || (cp === 0xfeff && index > 0)) {
    return "invisible-format";
  }
  return null;
}

export function findUnsafeUnicode(text) {
  const str = String(text ?? "");
  const hits = [];
  let charIndex = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    const kind = classifyUnsafeCodePoint(cp, charIndex);
    if (kind) hits.push({ index: charIndex, codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, kind });
    charIndex += ch.length;
  }
  return hits;
}

const ANSI_AND_CTRL_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\)|[@-Z\\-_])|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

export function stripTerminalControls(text) {
  return String(text ?? "").replace(ANSI_AND_CTRL_RE, "");
}

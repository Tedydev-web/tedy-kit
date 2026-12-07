const RGI_SUBDIVISION_FLAG_RE = /\u{1F3F4}[\u{E0061}-\u{E007A}]{2,6}\u{E007F}/gu;

export function classifyUnsafeCodePoint(cp, index = 0) {
  if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0x061c || cp === 0x200e || cp === 0x200f) {
    return "bidi-control";
  }
  if (cp >= 0xe0000 && cp <= 0xe007f) return "unicode-tag";
  if (cp >= 0xe0100 && cp <= 0xe01ef) return "variation-selector-supplement";
  if (
    cp === 0x200b ||
    cp === 0x2060 ||
    cp === 0x2061 ||
    cp === 0x2062 ||
    cp === 0x2063 ||
    cp === 0x2064 ||
    cp === 0x180e ||
    cp === 0x115f ||
    cp === 0x1160 ||
    cp === 0x3164 ||
    (cp === 0xfeff && index > 0)
  ) {
    return "invisible-format";
  }
  return null;
}

export function findUnsafeUnicode(text) {
  const masked = String(text ?? "").replace(RGI_SUBDIVISION_FLAG_RE, (m) => "F".repeat(m.length));
  const hits = [];
  let charIndex = 0;
  let line = 1;
  for (const ch of masked) {
    const cp = ch.codePointAt(0);
    const kind = classifyUnsafeCodePoint(cp, charIndex);
    if (kind) hits.push({ index: charIndex, line, codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, kind });
    if (cp === 0x0a) line += 1;
    charIndex += ch.length;
  }
  return hits;
}

const ANSI_AND_CTRL_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\]8;[^\x07\x1B\r\n\s;]*;[^\x07\x1B\r\n\s]*(?:\x07|\x1B\\)|[@-Z\\-_])|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;
const INVISIBLE_FORMAT_RE = /[\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\u3164\uFEFF\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

export function stripTerminalControls(text) {
  return String(text ?? "").replace(ANSI_AND_CTRL_RE, "");
}

export function stripInvisibleAndControls(text) {
  return stripTerminalControls(text).replace(INVISIBLE_FORMAT_RE, "");
}

export function collapseDisplayPadding(text) {
  return stripInvisibleAndControls(text)
    .replace(/[ \t]{21,}/g, " [collapsed padding] ")
    .replace(/(?:\r?\n[ \t]*){4,}/g, "\n\n[collapsed blank lines]\n\n");
}

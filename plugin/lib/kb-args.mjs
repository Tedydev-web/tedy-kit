export const VALID_KB_KINDS = Object.freeze(["card", "note", "adr", "spec", "agenda"]);
const VALID_KB_KIND_SET = new Set(VALID_KB_KINDS);

function nextFlagArg(arr, idx) {
  const val = arr[idx + 1];
  if (val === undefined || !val.trim() || val.startsWith("-")) return null;
  return val;
}

export function parseKbArgs(argv) {
  const [sub, ...rest] = argv;
  let domain = "";
  let kind = sub === "agenda" ? "agenda" : "";
  let freshOnly = false;
  let limit = 8;
  let json = false;
  const words = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === "--domain") {
      const val = nextFlagArg(rest, i);
      if (val === null) return null;
      i += 1;
      domain = val;
    } else if (a === "--kind") {
      const val = nextFlagArg(rest, i);
      if (val === null || !VALID_KB_KIND_SET.has(val.trim().toLowerCase())) return null;
      i += 1;
      kind = val.trim().toLowerCase();
    } else if (a === "--fresh-only") freshOnly = true;
    else if (a === "--limit") {
      const val = nextFlagArg(rest, i);
      const parsedLimit = val === null ? NaN : Number(val);
      if (!Number.isFinite(parsedLimit) || parsedLimit < 1) return null;
      i += 1;
      limit = Math.max(1, Math.min(50, Math.floor(parsedLimit)));
    } else if (a === "--json") json = true;
    else if (a.startsWith("-")) return null;
    else words.push(a);
  }
  return { sub, domain, kind, freshOnly, limit, json, words };
}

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
    if (a === "--domain" && rest[i + 1]) domain = rest[++i];
    else if (a === "--kind" && rest[i + 1]) kind = rest[++i];
    else if (a === "--fresh-only") freshOnly = true;
    else if (a === "--limit" && rest[i + 1]) limit = Math.max(1, Math.min(50, Number(rest[++i]) || 8));
    else if (a === "--json") json = true;
    else if (a.startsWith("-")) return null;
    else words.push(a);
  }
  return { sub, domain, kind, freshOnly, limit, json, words };
}

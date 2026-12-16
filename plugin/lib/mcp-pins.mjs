import { createHash } from "node:crypto";
import { closeSync, mkdirSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openRegularFileReadOnly } from "./hook-io.mjs";

function readJson(path) {
  const { fd, stat } = openRegularFileReadOnly(path);
  try {
    if (stat.size < 2 || stat.size > 4_194_304) throw new Error("invalid snapshot size");
    const data = Buffer.alloc(stat.size);
    if (readSync(fd, data, 0, data.length, 0) !== data.length) throw new Error("short read");
    const json = new TextDecoder("utf-8", { fatal: true }).decode(data);
    let members = 0;
    const parsed = JSON.parse(json, (key, value, context) => {
      if (typeof value === "number") return JSON.rawJSON(context.source);
      if (value && typeof value === "object" && !Array.isArray(value)) members += Object.keys(value).length;
      return value;
    });
    const fields = json.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/:/g);
    if ((fields?.length ?? 0) !== members) throw new Error("ambiguous object keys");
    return parsed;
  } finally {
    closeSync(fd);
  }
}

function canonical(value, depth = 0) {
  if (depth > 64) throw new Error("definition too deep");
  if (Array.isArray(value)) return value.map(v => canonical(v, depth + 1));
  if (JSON.isRawJSON(value)) return value;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k], depth + 1)]));
}

const namePattern = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

export function inspectMcpPins(state, verb, server, file) {
  if (!["record", "check"].includes(verb) || typeof server !== "string" || !namePattern.test(server)) throw new Error("invalid pin operation or server");
  const data = readJson(file);
  if (!Array.isArray(data?.tools) || (verb === "record" && !data.tools.length) || data.tools.length > 4096 || data.nextCursor != null) throw new Error("expected complete tools/list snapshot");
  const hashes = Object.create(null);
  for (const tool of data.tools) {
    if (typeof tool?.name !== "string" || !namePattern.test(tool.name) || Object.hasOwn(hashes, tool.name) || tool.inputSchema?.type !== "object") throw new Error("invalid or duplicate tool");
    hashes[tool.name] = createHash("sha256").update(JSON.stringify(canonical(tool))).digest("hex");
  }
  const folder = join(state, "mcp-pins");
  const path = join(folder, server + ".json");
  if (verb === "record") {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ server, hashes }) + "\n", { flag: "wx", mode: 0o600 });
    return { ok: true, recorded: data.tools.length };
  }
  const pin = readJson(path);
  if (pin?.server !== server || !pin.hashes || typeof pin.hashes !== "object" || Array.isArray(pin.hashes) || !Object.keys(pin.hashes).length ||
    Object.entries(pin.hashes).some(([name, hash]) => !namePattern.test(name) || typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))) throw new Error("invalid pin");
  const added = Object.keys(hashes).filter(k => !Object.hasOwn(pin.hashes, k));
  const removed = Object.keys(pin.hashes).filter(k => !Object.hasOwn(hashes, k));
  const changed = Object.keys(hashes).filter(k => Object.hasOwn(pin.hashes, k) && pin.hashes[k] !== hashes[k]);
  return { ok: !added.length && !removed.length && !changed.length, added, removed, changed };
}

export function runMcpPin(state, args) {
  if (args.length !== 3) return 2;
  try {
    const result = inspectMcpPins(state, ...args);
    console.log(JSON.stringify(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error("mcp-pin: " + (error instanceof SyntaxError ? "invalid JSON" : error.message));
    return 2;
  }
}

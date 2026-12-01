import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";

export const PROJECTS_DIR = join(profileDir(), "projects");
export const SCHEMA_FILE = "project-map.schema.json";
export const SCHEMA_REF = `./${SCHEMA_FILE}`;
const SHIPPED_SCHEMA = fileURLToPath(new URL(`../shared/${SCHEMA_FILE}`, import.meta.url));
const JSON_BLOCK = /```json\n([\s\S]*?)\n```/;

export function parseMap(text) {
  const block = text.match(JSON_BLOCK);
  if (!block) throw new Error("no ```json block in the map file");
  try {
    return JSON.parse(block[1]);
  } catch (error) {
    throw new Error(`map JSON does not parse: ${error.message}`);
  }
}

function readMap(file, format) {
  const text = readFileSync(file, "utf8");
  try {
    return format === "md" ? parseMap(text) : JSON.parse(text);
  } catch (error) {
    throw new Error(`${file}: ${format === "md" ? error.message : `not valid JSON (${error.message})`}`);
  }
}

const expandPaths = (map) =>
  map && typeof map === "object" && Array.isArray(map.paths) ? { ...map, paths: map.paths.map((path) => (typeof path === "string" ? expandHome(path) : path)) } : map;

export function loadMaps(dir = PROJECTS_DIR) {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter((name) => !name.startsWith("_") && name !== SCHEMA_FILE);
  return names.flatMap((name) => {
    const file = join(dir, name);
    if (name.endsWith(".json")) {
      const legacy = `${name.slice(0, -5)}.md`;
      return [{ file, map: expandPaths(readMap(file, "json")), format: "json", ...(names.includes(legacy) && { shadows: join(dir, legacy) }) }];
    }
    if (name.endsWith(".md") && !names.includes(`${name.slice(0, -3)}.json`)) return [{ file, map: expandPaths(readMap(file, "md")), format: "md" }];
    return [];
  });
}

export function sharedNames(entries) {
  const files = new Map();
  for (const entry of entries) {
    const name = entry.map?.name;
    if (typeof name === "string") files.set(name, [...(files.get(name) ?? []), basename(entry.file)]);
  }
  return [...files].filter(([, named]) => named.length > 1).map(([name, named]) => `${named.length} project maps are named ${name} (${named.sort().join(", ")})`);
}

export function migrateMap(name, dir = PROJECTS_DIR) {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) throw new Error(`"${name}" is not a valid map name`);
  const source = join(dir, `${name}.md`);
  const target = join(dir, `${name}.json`);
  if (!existsSync(source)) throw new Error(`${source} does not exist`);
  if (existsSync(target)) throw new Error(`${target} already exists; migrate never overwrites it`);
  const text = readFileSync(source, "utf8");
  const { $schema, version, name: own, description, ...rest } = readMap(source, "md");
  const prose = text
    .replace(JSON_BLOCK, "")
    .split("\n")
    .map((line) => line.trim().replace(/^#+\s+/, ""))
    .filter(Boolean)
    .join("\n");
  const note = description ?? prose;
  const map = { $schema: SCHEMA_REF, version: version ?? 1, ...(own !== undefined && { name: own }), ...(note && { description: note }), ...rest };
  writeFileSync(target, `${JSON.stringify(map, null, 2)}\n`);
  return { source, target };
}

export function initSchema(dir = PROJECTS_DIR, name = SCHEMA_FILE) {
  const file = join(dir, name);
  const shipped = fileURLToPath(new URL(`../shared/${name}`, import.meta.url));
  if (existsSync(file) && readFileSync(file, "utf8") === readFileSync(shipped, "utf8")) return { file, written: false };
  mkdirSync(dir, { recursive: true });
  copyFileSync(shipped, file);
  return { file, written: true };
}

export function formatChecks({ file, map, format, shadows }) {
  const dir = dirname(file);
  const own = basename(file);
  if (format === "md") return [{ check: "map format", status: "warn", detail: `legacy format; run \`project-map.mjs migrate ${own.slice(0, -3)}\`` }];
  const results = [];
  if (shadows) results.push({ check: "map format", status: "warn", detail: `${own.slice(0, -5)}.md is ignored because ${own} exists; delete ${own.slice(0, -5)}.md once the JSON is right` });
  if (map?.$schema !== SCHEMA_REF) results.push({ check: "map format", status: "warn", detail: `no "$schema": "${SCHEMA_REF}", so editors do not check this map` });
  const copy = join(dir, SCHEMA_FILE);
  if (!existsSync(copy)) results.push({ check: "schema copy", status: "warn", detail: `${copy} is missing; run \`project-map.mjs init-schema\` so editors check the map` });
  else if (readFileSync(copy, "utf8") !== readFileSync(SHIPPED_SCHEMA, "utf8")) results.push({ check: "schema copy", status: "warn", detail: `${copy} differs from the kit's; run \`project-map.mjs init-schema\`` });
  else results.push({ check: "schema copy", status: "ok", detail: `${copy} matches the kit's` });
  return results;
}

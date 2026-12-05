import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { INFRA_FILE } from "./deploy-inventory.mjs";
import { isObject, resolvedTiers, tierDowngrades } from "./deploy-tiers.mjs";
import { SCHEMA_FILE } from "./project-map-files.mjs";

const isMapName = (name) => name.endsWith(".json") && !name.startsWith("_") && name !== SCHEMA_FILE;

export const isTierFile = (profile, path) => path === join(profile, INFRA_FILE) || (dirname(path) === join(profile, "projects") && isMapName(basename(path)));

const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null);

function parsed(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function editedText(input, current) {
  const toolInput = input.tool_input ?? {};
  if (input.tool_name === "Write") return typeof toolInput.content === "string" ? toolInput.content : null;
  const edits = input.tool_name === "Edit" ? [toolInput] : input.tool_name === "MultiEdit" && Array.isArray(toolInput.edits) ? toolInput.edits : null;
  if (!edits || current === null) return null;
  let text = current;
  for (const edit of edits) {
    const { old_string: from, new_string: to } = edit ?? {};
    if (typeof from !== "string" || typeof to !== "string" || !from || !text.includes(from)) return null;
    text = edit.replace_all ? text.split(from).join(to) : text.replace(from, () => to);
  }
  return text;
}

function record(pairs, infra, file) {
  const map = pairs.find(([path]) => path === file)?.[1];
  if (!isObject(map) || typeof map.name !== "string") return {};
  return resolvedTiers({ maps: pairs.map(([, value]) => value).filter(isObject), infra }, map.name);
}

export const inProjects = (profile, path) => path === join(profile, "projects") || path.startsWith(`${join(profile, "projects")}/`);

const readonlyRepos = (map) => (isObject(map) && Array.isArray(map.repos) ? map.repos : []).filter((repo) => repo?.readonly === true).map((repo) => repo.path);

function leaves(value, path, out = new Map()) {
  if (isObject(value)) for (const [key, inner] of Object.entries(value)) leaves(inner, `${path}.${key}`, out);
  else out.set(path, value);
  return out;
}

export const valueAt = (map, path) => path.split(".").reduce((value, key) => (isObject(value) || Array.isArray(value) ? value[key] : undefined), map);

const shown = (value) => (value === undefined ? "removed" : JSON.stringify(value));

export function changedTracker(before, after) {
  if (!isObject(before) || !isObject(after)) return [];
  const now = leaves(after, "tracker");
  const changed = [...leaves(before, "tracker")].filter(([path, value]) => JSON.stringify(now.get(path)) !== JSON.stringify(value));
  const named = changed.slice(0, 3).map(([path, value]) => `${path} was ${shown(value)}, now ${shown(now.get(path))}`);
  return changed.length > 3 ? [...named, `${changed.length - 3} more tracker values`] : named;
}

const TOPOLOGY_RANK = { solo: 0, "feature-owner": 1, "multi-team": 2 };
const topoRank = (v) => (v === undefined || v === null ? 1 : typeof v === "string" ? (TOPOLOGY_RANK[v] ?? -1) : -1);

export function weakenings(before, after) {
  if (!isObject(before)) return [];
  const still = new Set(readonlyRepos(after));
  const found = readonlyRepos(before).filter((path) => !still.has(path)).map((path) => `repo ${path} is no longer readonly`);
  if (before.tracker && !(isObject(after) && after.tracker)) found.push("the tracker is removed");
  else found.push(...changedTracker(before.tracker, isObject(after) ? after.tracker : undefined));
  if (isObject(before.deploy) && !(isObject(after) && isObject(after.deploy))) found.push("the deploy block is removed");
  if (typeof before.domain_profile === "string" && before.domain_profile !== "web2") {
    const nextDomain = isObject(after) ? after.domain_profile : undefined;
    if (nextDomain !== before.domain_profile) {
      found.push(`domain_profile was ${shown(before.domain_profile)}, now ${shown(nextDomain)}`);
    }
  }
  const beforeRank = topoRank(before.topology);
  const nextTopo = isObject(after) ? after.topology : undefined;
  const afterRank = topoRank(nextTopo);
  if (beforeRank > 0 && afterRank < beforeRank) {
    found.push(`topology was ${shown(before.topology ?? "feature-owner")}, now ${shown(nextTopo)}`);
  }
  return found;
}

export function tierEditCheck(input, target, profile) {
  const projects = join(profile, "projects");
  const infraFile = join(profile, INFRA_FILE);
  const current = read(target);
  const next = editedText(input, current);
  const after = next === null ? null : parsed(next);
  if (after === null) return { undiffable: true };
  const names = existsSync(projects) ? readdirSync(projects).filter(isMapName).map((name) => join(projects, name)) : [];
  const files = [...new Set([...names, ...(target === infraFile ? [] : [target])])];
  const beforeInfra = parsed(read(infraFile));
  const afterInfra = target === infraFile ? after : beforeInfra;
  const before = files.map((file) => [file, file === target ? parsed(current) : parsed(read(file))]);
  const afterMaps = before.map(([file, map]) => [file, file === target ? after : map]);
  const seen = new Map();
  for (const file of files) {
    for (const change of tierDowngrades(record(before, beforeInfra, file), record(afterMaps, afterInfra, file))) seen.set(`${change.key} ${change.from} ${change.to}`, change);
  }
  return { lowered: [...seen.values()], weakened: target === infraFile ? [] : weakenings(parsed(current), after) };
}

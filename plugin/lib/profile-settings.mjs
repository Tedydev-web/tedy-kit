import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, loadConfig, PERSONAL_GATES } from "./profile-config.mjs";
import { validateMap } from "./project-map-schema.mjs";
import { ALL_GATES_ON, atomicWriteSync } from "./hook-io.mjs";

const SETTINGS = Object.freeze({
  ...Object.fromEntries([...PERSONAL_GATES, "pushExempt", "approvals", "reviewRuns"].map((key) => [key, ["gates", key]])),
  chat: ["language", "chat"],
  userAddress: ["voice", "userAddress"],
  agentSelf: ["voice", "agentSelf"],
});

function settingPath(key) {
  const short = key.replace(/^(gates|language|voice)\./, "");
  const path = SETTINGS[short];
  if (!path || (key.includes(".") && key !== path.join("."))) throw new Error(`unknown setting "${key}"; settings are ${Object.keys(SETTINGS).join(", ")}`);
  return path;
}

const parseValue = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

function writeJson(file, data) {
  atomicWriteSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o644 });
}

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});

function fallbackReason(dir) {
  if (!existsSync(join(dir, "config.json"))) return existsSync(join(dir, "rules.md")) ? "config.json is missing while rules.md exists, so every gate is on and the mode is strict; run profile.mjs init to create it" : null;
  try {
    loadConfig(dir);
    return null;
  } catch (error) {
    return `${error.message}, so every gate is on and the mode is strict until it is fixed`;
  }
}

const row = (name, value, source) => `${name.padEnd(13)} ${JSON.stringify(value).replace(/^"|"$/g, "").padEnd(10)} ${source}`;

export function showConfig(dir) {
  const fallback = fallbackReason(dir);
  const head = `profile: ${dir} (config.json${existsSync(join(dir, "config.json")) ? "" : ", not created yet"})`;
  if (fallback) return [head, `warning: ${fallback}`, ...Object.entries(SETTINGS).map(([name, [group, key]]) => row(name, group === "gates" ? ALL_GATES_ON[key] : DEFAULT_CONFIG[group][key], "fallback"))].join("\n");
  const raw = readJson(join(dir, "config.json"));
  const effective = loadConfig(dir);
  const rows = Object.entries(SETTINGS).map(([name, [group, key]]) => row(name, effective[group][key], Object.hasOwn(raw[group] ?? {}, key) ? "set in config.json" : "default"));
  return [head, ...rows, "change one with: profile.mjs set <setting> <value>"].join("\n");
}

export function setConfig(dir, key, text) {
  const [group, name] = settingPath(key);
  const fallback = fallbackReason(dir);
  if (fallback) throw new Error(`${fallback}; nothing was written`);
  const file = join(dir, "config.json");
  const raw = readJson(file);
  const value = parseValue(text);
  const before = loadConfig(dir)[group][name] ?? DEFAULT_CONFIG[group][name];
  const next = { ...raw, [group]: { ...(raw[group] ?? {}), [name]: value } };
  const scratch = mkdtempSync(join(tmpdir(), "tedy-config-check-"));
  try {
    writeFileSync(join(scratch, "config.json"), JSON.stringify(next));
    loadConfig(scratch);
  } catch (error) {
    throw new Error(`${error.message.replace(/^.*config\.json: /, "")}; nothing was written`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  writeJson(file, next);
  return { key: `${group}.${name}`, before, after: value };
}

function walk(data, segments) {
  let node = data;
  for (const [index, segment] of segments.slice(0, -1).entries()) {
    node[segment] ??= /^\d+$/.test(segments[index + 1]) ? [] : {};
    node = node[segment];
  }
  return node;
}

export function effectiveChatLanguage(dir) {
  try {
    const value = loadConfig(dir).language.chat;
    return value === "vi" || value === "en" ? value : "en";
  } catch {
    return "en";
  }
}

export function setMapValue(file, key, text) {
  const map = JSON.parse(readFileSync(file, "utf8"));
  const segments = key.split(".");
  const value = parseValue(text);
  const parent = walk(map, segments);
  const last = segments.at(-1);
  const before = parent[last];
  if (value === null) delete parent[last];
  else parent[last] = value;
  const failures = validateMap(map).filter((finding) => finding.status === "fail");
  if (failures.length) throw new Error(`${failures.map((finding) => `${finding.path} ${finding.detail}`).join("; ")}; nothing was written`);
  writeJson(file, map);
  return { key, before, after: value === null ? undefined : value };
}

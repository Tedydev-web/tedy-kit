import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CTX_TOOL } from "./shell-unreadable.mjs";

const KIT_HOOKS = fileURLToPath(new URL("../hooks/hooks.json", import.meta.url));
const AGY_HOOKS = fileURLToPath(new URL("../hooks.json", import.meta.url));
const KNOWN_SHELL_TOOLS = ["ctx_execute", "ctx_execute_file", "ctx_batch", "ctx_batch_execute"];
const TOOL_PREFIX = "mcp__plugin_context-mode_context-mode__";
const TOOL_ORDER = /\bTOOL_ORDER = Object\.freeze\(\[([^\]]*)\]\)/;
const SHELL_FIELD = /^\s*(?:code|commands)\s*:/m;

const result = (ok, detail, warning) => (warning ? [ok, detail, warning] : [ok, detail]);
const camelCase = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

function installedContextMode(env) {
  const file = env.TEDY_INSTALLED_PLUGINS || join(homedir(), ".claude", "plugins", "installed_plugins.json");
  let plugins;
  try {
    plugins = JSON.parse(readFileSync(file, "utf8")).plugins;
  } catch (error) {
    return error.code === "ENOENT" ? {} : { warning: `warn host-tools: ${file} could not be read (${error.message})` };
  }
  const entries = Object.entries(plugins ?? {}).find(([key]) => key.startsWith("context-mode@"))?.[1];
  return { install: Array.isArray(entries) ? entries.find((entry) => typeof entry?.installPath === "string") : undefined };
}

function toolList(installPath) {
  try {
    const manifest = JSON.parse(readFileSync(join(installPath, ".claude-plugin", "plugin.json"), "utf8"));
    const entry = Object.values(manifest.mcpServers ?? {}).flatMap((server) => server.args ?? []).find((arg) => /\.m?js$/.test(arg));
    if (!entry) return { error: `no server script in ${installPath}/.claude-plugin/plugin.json` };
    const file = entry.replace("${CLAUDE_PLUGIN_ROOT}", installPath);
    const source = readFileSync(file, "utf8");
    const names = source.match(TOOL_ORDER)?.[1].match(/ctx_[a-z_]+/g);
    if (!names?.length) return { error: `no TOOL_ORDER list in ${file}` };
    const schema = (name) => source.match(new RegExp(`\\bvar ${camelCase(name)}Schema = [\\w$.]+\\.object\\(\\{([\\s\\S]*?)\\}[,)]`))?.[1] ?? null;
    return { names, schema };
  } catch (error) {
    return { error: error.message };
  }
}

export function hostTools(env = process.env, hooksFile = KIT_HOOKS) {
  const { install, warning } = installedContextMode(env);
  if (!install) return result(true, "context-mode not found", warning);
  let matcher;
  if (hooksFile === KIT_HOOKS && !existsSync(KIT_HOOKS) && existsSync(AGY_HOOKS)) {
    try {
      const pre = JSON.parse(readFileSync(AGY_HOOKS, "utf8"))?.["tedy-gates"]?.PreToolUse ?? [];
      const ok = pre.some((group) => group.matcher === "" && group.hooks?.some((hook) => hook.command?.includes("antigravity-hook.mjs")));
      if (!ok) return [false, `antigravity-hook.mjs is not registered on PreToolUse in ${AGY_HOOKS}`];
      matcher = /.*/;
    } catch (error) {
      return [false, `${AGY_HOOKS}: ${error.message}`];
    }
  } else {
    try {
      const entry = JSON.parse(readFileSync(hooksFile, "utf8")).hooks.PreToolUse.find((group) => group.hooks.some((hook) => hook.command.includes("/gate-dispatch.mjs") || hook.command.includes("/git-gate.mjs")));
      if (!entry) return [false, `gate-dispatch is not registered in ${hooksFile}`];
      matcher = new RegExp(entry.matcher);
    } catch (error) {
      return [false, `${hooksFile}: ${error.message}`];
    }
  }
  const list = toolList(install.installPath);
  const version = `context-mode ${install.version ?? "of unknown version"}`;
  const notes = [];
  let shell = KNOWN_SHELL_TOOLS;
  if (list.error) notes.push(`could not read the context-mode tool list (${list.error}), so only the known shell tool names were checked`);
  else {
    shell = list.names.filter((name) => KNOWN_SHELL_TOOLS.includes(name) || SHELL_FIELD.test(list.schema(name) ?? ""));
    const unread = list.names.filter((name) => !KNOWN_SHELL_TOOLS.includes(name) && list.schema(name) === null);
    if (unread.length) notes.push(`no input schema read for ${unread.join(", ")} in ${version}, so ${unread.length === 1 ? "it was" : "they were"} not checked`);
  }
  const note = notes.length ? `warn host-tools: ${notes.join("; ")}` : undefined;
  const ungated = shell.filter((name) => !matcher.test(TOOL_PREFIX + name) || !CTX_TOOL.test(TOOL_PREFIX + name));
  if (ungated.length) return result(false, `${ungated.join(", ")} matches no shell gate`, note);
  return result(true, `${shell.length} ${list.error ? "known " : ""}shell tools gated (${shell.join(", ")}) in ${version}`, note);
}

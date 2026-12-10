import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildAntigravityPlugin, resolveClaudeSource } from "./antigravity-build.mjs";
import { normalizePreToolInput } from "./antigravity-hook.mjs";
import { archive, draftFiles, stub } from "./pending.mjs";
import { killProcessGroup, safeSpawnSync } from "./process-safety.mjs";
import { resolveMap } from "./project-map.mjs";
import { CLAUDE_SETTINGS } from "./publish-approval-settings.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const CHANGELOG_URL = "https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md";
const AGY_CHANGELOG_URL = "https://antigravity.google/docs/changelog.md";
const FAILURE_QUIET_DAYS = 7;
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const newer = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

export function compatRows(text) {
  const stamp = text.match(/^version:\s*(\d+\.\d+\.\d+)\s*$/m)?.[1];
  if (!stamp) throw new Error("compat.md has no version: <x.y.z> stamp line");
  const rows = text.split("\n").filter((line) => line.trim().startsWith("|")).slice(2).map(cells)
    .map(([id, assumption, proof, runs, terms = ""]) => ({ id, assumption, proof, runs, terms: terms.split(",").map((term) => term.trim()).filter(Boolean) }));
  return { stamp, rows };
}

export function changelogEntries(text) {
  const md = text
    .split(/^#{2,3}\s+/m)
    .slice(1)
    .map((block) => {
      const [head, ...rest] = block.split("\n");
      return {
        version: head.trim().replace(/^v/, ""),
        lines: rest.filter((line) => /^(?:- |· )/.test(line.trim())).map((line) => line.trim().slice(2).trim()),
      };
    })
    .filter((entry) => /^\d+\.\d+\.\d+$/.test(entry.version));
  if (md.length) return md;
  return text
    .split(/^(?=\d+\.\d+\.\d+:\s*$)/m)
    .map((block) => {
      const [head = "", ...rest] = block.split("\n");
      return {
        version: head.trim().replace(/:$/, ""),
        lines: rest.filter((line) => /^(?:· |- )/.test(line.trim())).map((line) => line.trim().slice(2).trim()),
      };
    })
    .filter((entry) => /^\d+\.\d+\.\d+$/.test(entry.version));
}

export function agendaTriggers(text) {
  const rows = text.split("\n").filter((line) => line.trim().startsWith("|")).slice(2).map(cells);
  const ids = (trigger) => rows.filter((row) => row[7] === trigger).map((row) => row[0]);
  return { release: ids("release"), model: ids("model") };
}

const due = (label, ids) => (ids.length ? `Agenda rows due on ${label}: ${ids.join(", ")}` : "");
const joined = (...parts) => parts.filter(Boolean).join("\n\n");

const termPattern = (term) => {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${/^\w/.test(term) ? "\\b" : "(?<![\\w-])"}${escaped}${/\w$/.test(term) ? "\\b" : ""}`, /[A-Z]/.test(term) ? "" : "i");
};

export function aliasHash(settingsText) {
  let env = {};
  try { env = JSON.parse(settingsText).env ?? {}; } catch { env = {}; }
  const models = Object.entries(env).filter(([key]) => /MODEL/i.test(key)).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(models)).digest("hex").slice(0, 16);
}

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

export function decide({ installed, compat, changelog, fetchError, last, aliases, today, agenda = { release: [], model: [] }, hostName = "Claude Code", releaseLabel = "a Claude Code release", checkAliases = true }) {
  const stubs = [];
  const next = { ...last };
  let failed = false;
  if (fetchError) {
    failed = true;
    const since = last.failures?.[fetchError];
    if (!since || daysBetween(since, today) > FAILURE_QUIET_DAYS) {
      stubs.push({ title: `compat-check failed: ${fetchError}`, body: "" });
      next.failures = { ...last.failures, [fetchError]: today };
    }
  } else if (compat && installed !== compat.stamp && installed !== last.version) {
    const entries = changelogEntries(changelog).filter((entry) => newer(entry.version, compat.stamp) && !newer(entry.version, installed));
    const hits = compat.rows.map((row) => ({ row, lines: entries.flatMap((entry) => entry.lines.filter((line) => row.terms.some((term) => termPattern(term).test(line))).map((line) => `${entry.version}: ${line}`)) })).filter((hit) => hit.lines.length);
    const move = `compat: ${hostName} ${compat.stamp}→${installed}`;
    const releaseRows = due(releaseLabel, agenda.release);
    stubs.push(hits.length
      ? { title: `${move}, re-check rows: ${hits.map((hit) => hit.row.id).join(", ")}`, body: joined(...hits.map((hit) => `${hit.row.id} ${hit.row.assumption}:\n${hit.lines.slice(0, 3).map((line) => `- ${line}`).join("\n")}`), releaseRows) }
      : { title: `${move}, no matched rows; bump the stamp after a glance`, body: releaseRows });
    next.version = installed;
  }
  if (checkAliases) {
    if (last.aliases !== undefined && last.aliases !== aliases) stubs.push({ title: "compat: the model aliases in settings env changed; rebaseline the dev eval and ablate model-gap rules", body: due("a model change", agenda.model) });
    next.aliases = aliases;
  }
  return { stubs, last: next, failed };
}

const installedVersion = () => execFileSync("claude", ["--version"], { encoding: "utf8" }).trim().split(/\s+/)[0];
const installedAgyVersion = () => {
  const out = execFileSync("agy", ["--version"], { encoding: "utf8" });
  const match = out.match(/(\d+\.\d+\.\d+)/);
  if (!match) throw new Error(`could not parse agy version from "${out.trim()}"`);
  return match[1];
};

async function fetchChangelog() {
  const response = await fetch(CHANGELOG_URL, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchAgyChangelog() {
  try {
    const local = execFileSync("agy", ["changelog"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (changelogEntries(local).length) return local;
  } catch {}
  const response = await fetch(AGY_CHANGELOG_URL, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function handled(repo, version, d, { compatRel, hostName }) {
  const file = join(repo, compatRel);
  const text = readFileSync(file, "utf8");
  const { stamp } = compatRows(text);
  const installed = d.installed();
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !newer(version, stamp) || newer(version, installed)) {
    console.error(`--handled needs an x.y.z above the stamp ${stamp} and not above the installed ${installed}`);
    return 2;
  }
  const resolved = resolveMap(repo);
  if (!resolved) throw new Error(`no project map covers ${repo}, so its stubs cannot be found; run /tedy:setup`);
  writeFileSync(file, text.replace(/^version:\s*\d+\.\d+\.\d+\s*$/m, `version: ${version}`));
  console.log(`${compatRel.split("/").pop()} stamp: ${stamp}→${version}`);
  const movePattern = new RegExp(`^compat: ${hostName} \\d+\\.\\d+\\.\\d+→(\\d+\\.\\d+\\.\\d+)`);
  for (const draft of draftFiles([resolved.map.paths[0]])) {
    const target = readFileSync(draft, "utf8").match(movePattern)?.[1];
    if (target && !newer(target, version)) console.log(archive(draft, resolved.map));
  }
  return 0;
}

async function inspectSingleHost(repo, isAgy, { noNetwork = false, deps = {} } = {}) {
  const hostName = isAgy ? "Antigravity" : "Claude Code";
  const compatRel = isAgy ? "docs/prior-art/private/agy-compat.md" : "docs/prior-art/private/compat.md";
  const compatFile = join(repo, compatRel);
  const d = {
    installed: isAgy ? installedAgyVersion : installedVersion,
    fetchChangelog: isAgy ? fetchAgyChangelog : fetchChangelog,
    ...deps,
  };
  let installed = null;
  let error = null;
  try {
    installed = d.installed();
  } catch (err) {
    error = err.message.split("\n")[0];
  }
  if (!existsSync(compatFile)) {
    return { host: hostName, installed, stamp: null, inSync: true, matchedRows: [], note: "private compat overlay absent" };
  }
  const compat = compatRows(readFileSync(compatFile, "utf8"));
  if (error || !installed) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, matchedRows: [], error: error || "binary unavailable" };
  }
  if (installed === compat.stamp || noNetwork) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: installed === compat.stamp, matchedRows: [] };
  }
  try {
    const changelog = await d.fetchChangelog();
    const res = decide({ installed, compat, changelog, fetchError: null, last: {}, today: new Date().toISOString().slice(0, 10), hostName, checkAliases: false });
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, stubs: res.stubs };
  } catch (err) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, error: err.message.split("\n")[0] };
  }
}

const WIRE_TOOL_REQUIRED_FIELDS = {
  Bash: "command",
  Read: "file_path",
  Edit: "file_path",
  Write: "file_path",
  run_command: "CommandLine",
  read_file: "Path",
  edit_file: "Path",
  write_file: "Path",
};

const WIRE_PROBE_SAFE_ENV_KEYS = [
  "PATH",
  "LANG",
  "LC_ALL",
  "TERM",
  "SHELL",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "NO_COLOR",
  "CI",
  "SystemRoot",
  "COMSPEC",
  "PATHEXT",
];

function sanitizedWireProbeEnv(scratch, baseUrl, baseEnv = process.env) {
  const clean = {};
  for (const key of WIRE_PROBE_SAFE_ENV_KEYS) {
    if (baseEnv?.[key] !== undefined) clean[key] = baseEnv[key];
  }
  return {
    ...clean,
    HOME: scratch,
    USERPROFILE: scratch,
    CLAUDE_CONFIG_DIR: join(scratch, ".claude"),
    CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    ANTHROPIC_BASE_URL: baseUrl,
    ANTHROPIC_API_KEY: "stub",
    GEMINI_API_BASE_URL: baseUrl,
    GOOGLE_GEMINI_BASE_URL: baseUrl,
    GEMINI_API_KEY: "stub",
  };
}

const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));

function runAgyPluginValidate(spec, scratch, timeoutMs, baseEnv) {
  let targetBundle = "";
  if (existsSync(join(PLUGIN_ROOT, "plugin.json")) && !existsSync(join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"))) {
    targetBundle = PLUGIN_ROOT;
  } else {
    const src = resolveClaudeSource(PLUGIN_ROOT, baseEnv);
    if (!src || !existsSync(join(src, ".claude-plugin", "plugin.json"))) {
      return { validateOk: false, validateError: "cannot locate canonical plugin source or Antigravity bundle" };
    }
    targetBundle = join(scratch, "tedy");
    buildAntigravityPlugin(targetBundle, { sourceDir: src });
  }
  const validateCmd = spec.validateCmd ?? spec.cmd ?? "agy";
  const validateArgs = Array.isArray(spec.validateArgs) ? spec.validateArgs : ["plugin", "validate", targetBundle, "--strict", "--json"];
  const val = safeSpawnSync(validateCmd, validateArgs, { encoding: "utf8", timeout: timeoutMs, env: baseEnv });
  if (!val.ok) {
    return {
      validateOk: false,
      validateError: String(val.stderr || val.stdout || val.error?.message || `exit ${val.status}`).trim().slice(0, 240),
    };
  }
  try {
    const parsed = JSON.parse(String(val.stdout || "{}"));
    const errs = Number(parsed?.summary?.errors ?? parsed?.errors?.length ?? 0);
    const warns = Number(parsed?.summary?.warnings ?? parsed?.warnings?.length ?? 0);
    const findings = Array.isArray(parsed?.findings) ? parsed.findings : Array.isArray(parsed?.diagnostics) ? parsed.diagnostics : Array.isArray(parsed?.issues) ? parsed.issues : [];
    if (errs > 0 || warns > 0 || findings.length > 0) {
      return {
        validateOk: false,
        validateError: `agy plugin validate reported ${errs} error(s), ${warns} warning(s), ${findings.length} finding(s)`,
      };
    }
    return { validateOk: true, validateError: "" };
  } catch (err) {
    return { validateOk: false, validateError: `could not parse agy plugin validate output: ${err.message}` };
  }
}

const AGY_NORMALIZE_CHECKS = {
  run_command: { args: { CommandLine: "echo ok" }, expectTool: "Bash", expectField: "command" },
  read_file: { args: { Path: "/tmp/a.txt" }, expectTool: "Read", expectField: "file_path" },
  view_file: { args: { AbsolutePath: "/tmp/a.txt" }, expectTool: "Read", expectField: "file_path" },
  edit_file: { args: { Path: "/tmp/a.txt", Target: "a", Replacement: "b" }, expectTool: "Edit", expectField: "file_path" },
  replace_file_content: { args: { TargetFile: "/tmp/a.txt", TargetContent: "a", ReplacementContent: "b" }, expectTool: "Edit", expectField: "file_path" },
  write_file: { args: { Path: "/tmp/a.txt", Content: "x" }, expectTool: "Write", expectField: "file_path" },
  write_to_file: { args: { TargetFile: "/tmp/a.txt", CodeContent: "x" }, expectTool: "Write", expectField: "file_path" },
};

function probeAgyLocalContract(spec, timeoutMs = 15_000, baseEnv = process.env) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-agy-contract-probe-"));
  try {
    const { validateOk, validateError } = runAgyPluginValidate(spec, scratch, timeoutMs, baseEnv);
    const sampleNames = ["run_command", "read_file", "edit_file", "write_file"];
    const contractErrors = [];
    const toolSchemas = {};
    for (const rawName of sampleNames) {
      const check = AGY_NORMALIZE_CHECKS[rawName];
      const normalized = normalizePreToolInput({ conversationId: "probe", cwd: scratch, toolCall: { id: "p1", name: rawName, args: check.args } }, null);
      toolSchemas[rawName] = Object.keys(check.args).sort();
      if (normalized.tool_name !== check.expectTool || !normalized.tool_input?.[check.expectField]) {
        contractErrors.push(`${rawName}: expected ${check.expectTool}.${check.expectField}, got ${normalized.tool_name}`);
      }
    }
    return {
      host: "agy",
      mode: "plugin-validate-and-hook-contract",
      ok: validateOk && contractErrors.length === 0,
      capturedTools: sampleNames,
      toolSchemas,
      contractErrors,
      ...(validateError ? { error: validateError } : {}),
    };
  } catch (err) {
    return { host: "agy", mode: "plugin-validate-and-hook-contract", ok: false, capturedTools: [], toolSchemas: {}, contractErrors: [], error: err.message };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function probeAgyWireLoopback(spec, timeoutMs = 15_000, baseEnv = process.env) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-agy-wire-probe-"));
  let capturedPayload = null;
  let initTools = [];
  let wireErr = "";
  let triggerStop = null;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      try {
        const parsed = JSON.parse(rawBody);
        if (!capturedPayload || Array.isArray(parsed?.tools)) capturedPayload = parsed;
      } catch {}
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          candidates: [{ content: { role: "model", parts: [{ text: "DONE" }] }, finishReason: "STOP", index: 0 }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        }),
      );
      if (Array.isArray(capturedPayload?.tools) && triggerStop) triggerStop();
    });
  });
  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", resolveListen);
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const binCmd = spec.cmd ?? "agy";
    const initGraceMs = Number.isFinite(spec.initGraceMs) ? Math.max(0, spec.initGraceMs) : 250;
    await new Promise((resolveProc) => {
      let settled = false;
      let stopping = false;
      let killPromise = null;
      let initGraceTimer = null;
      let stdoutBuf = "";
      const args = Array.isArray(spec.args) ? spec.args : ["-p", "ping", "--output-format", "stream-json"];
      const child = spawn(binCmd, args, {
        cwd: scratch,
        detached: process.platform !== "win32",
        env: sanitizedWireProbeEnv(scratch, baseUrl, baseEnv),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (initGraceTimer) clearTimeout(initGraceTimer);
        resolveProc();
      };
      const stopChild = () => {
        if (stopping) return;
        stopping = true;
        if (initGraceTimer) {
          clearTimeout(initGraceTimer);
          initGraceTimer = null;
        }
        if (child.pid) {
          killPromise = killProcessGroup(child.pid, { graceMs: 400 });
          void killPromise.finally(finish);
        } else {
          finish();
        }
      };
      triggerStop = stopChild;
      const timer = setTimeout(stopChild, timeoutMs);
      child.stdout?.on("data", (chunk) => {
        stdoutBuf += chunk.toString("utf8");
        let nl = stdoutBuf.indexOf("\n");
        while (nl !== -1) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (line.startsWith("{")) {
            try {
              const row = JSON.parse(line);
              if (row?.event === "init" && Array.isArray(row?.init?.tools)) {
                initTools = row.init.tools.map(String).filter(Boolean);
                if (!stopping && !initGraceTimer) {
                  initGraceTimer = setTimeout(stopChild, initGraceMs);
                }
              }
            } catch {}
          }
          nl = stdoutBuf.indexOf("\n");
        }
      });
      let stderrBuf = "";
      child.stderr?.on("data", (chunk) => {
        stderrBuf += chunk.toString("utf8");
        if (!stopping && /Authentication required/i.test(stderrBuf)) {
          if (initTools.length === 0 && !capturedPayload) {
            wireErr = "agy authentication required in probe environment";
          }
          stopChild();
        }
      });
      child.on("error", (err) => {
        wireErr = err.message;
        finish();
      });
      child.on("close", () => {
        if (killPromise) void killPromise.finally(finish);
        else finish();
      });
    });
    const rawWireTools = Array.isArray(capturedPayload?.tools)
      ? capturedPayload.tools.flatMap((t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : [t]))
      : [];
    const wireToolNames = rawWireTools.map((t) => t?.name).filter(Boolean);
    const capturedTools = [...new Set([...wireToolNames, ...initTools])];
    const toolSchemas = Object.fromEntries(
      rawWireTools
        .filter((t) => t?.name)
        .map((t) => [t.name, Object.keys(t.input_schema?.properties ?? t.parameters?.properties ?? {}).sort()]),
    );
    const contractErrors = [];
    for (const [toolName, reqField] of Object.entries(WIRE_TOOL_REQUIRED_FIELDS)) {
      if (toolSchemas[toolName] && !toolSchemas[toolName].includes(reqField)) {
        contractErrors.push(`${toolName}: missing expected field "${reqField}" in [${toolSchemas[toolName].join(",")}]`);
      }
    }
    const toolSet = new Set(capturedTools);
    if (!toolSet.has("run_command")) contractErrors.push('missing core Antigravity tool "run_command"');
    if (!toolSet.has("read_file") && !toolSet.has("view_file")) contractErrors.push("missing core Antigravity read tool (read_file|view_file)");
    if (!toolSet.has("write_file") && !toolSet.has("write_to_file")) contractErrors.push("missing core Antigravity write tool (write_file|write_to_file)");
    if (!toolSet.has("edit_file") && !toolSet.has("replace_file_content") && !toolSet.has("multi_replace_file_content")) {
      contractErrors.push("missing core Antigravity edit tool (edit_file|replace_file_content)");
    }
    for (const [name, check] of Object.entries(AGY_NORMALIZE_CHECKS)) {
      if (!toolSet.has(name)) continue;
      const normalized = normalizePreToolInput({ conversationId: "probe", cwd: scratch, toolCall: { id: "p1", name, args: check.args } }, null);
      if (normalized.tool_name !== check.expectTool || !normalized.tool_input?.[check.expectField]) {
        contractErrors.push(`${name}: expected ${check.expectTool}.${check.expectField}, got ${normalized.tool_name}`);
      }
    }
    const shouldValidate = !spec.skipValidate && (/(?:^|[\\/])agy(?:\.exe)?$/i.test(binCmd) || Array.isArray(spec.validateArgs) || Boolean(spec.validateCmd));
    let validateOk = true;
    let validateError = "";
    if (shouldValidate) {
      const val = runAgyPluginValidate(spec, scratch, timeoutMs, baseEnv);
      validateOk = val.validateOk;
      validateError = val.validateError;
    }
    const wireTransport = wireToolNames.length > 0 ? "http-loopback" : initTools.length > 0 ? "stream-json-init" : "none";
    const modeBase = wireToolNames.length > 0 ? "loopback-wire" : "stream-init-wire";
    const mode = shouldValidate ? `${modeBase}-and-validate` : modeBase;
    const error = [wireErr, validateError].filter(Boolean).join("; ");
    return {
      host: "agy",
      mode,
      wireTransport,
      ok: capturedTools.length > 0 && validateOk && contractErrors.length === 0 && !wireErr,
      capturedTools,
      toolSchemas,
      contractErrors,
      ...(error ? { error } : {}),
    };
  } catch (err) {
    return { host: "agy", mode: "loopback-wire-and-validate", wireTransport: "none", ok: false, capturedTools: [], toolSchemas: {}, contractErrors: [], error: err.message };
  } finally {
    try {
      server.closeAllConnections?.();
      server.close();
    } catch {}
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function probeRuntimeWireSchemas({
  hosts = [{ host: "claude", cmd: "claude", args: ["-p", "--no-session-persistence", "--setting-sources", "project", "ping"] }],
  timeoutMs = 8000,
  baseEnv = process.env,
} = {}) {
  const results = [];
  for (const spec of hosts) {
    if (spec.host === "agy" && spec.mode === "local-contract") {
      results.push(probeAgyLocalContract(spec, Math.max(timeoutMs, 15_000), baseEnv));
      continue;
    }
    if (spec.host === "agy" && (spec.cmd === "agy" || spec.mode === "wire-loopback")) {
      results.push(await probeAgyWireLoopback(spec, Math.max(timeoutMs, 15_000), baseEnv));
      continue;
    }
    const scratch = mkdtempSync(join(tmpdir(), "tedy-wire-probe-"));
    let capturedPayload = null;
    const server = createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        try {
          const parsed = JSON.parse(rawBody);
          if (!capturedPayload || Array.isArray(parsed?.tools)) capturedPayload = parsed;
        } catch {}
        const isGemini = /generateContent|streamGenerateContent|v1beta/i.test(req.url ?? "");
        const responseBody = isGemini
          ? {
              candidates: [{ content: { role: "model", parts: [{ text: "DONE" }] }, finishReason: "STOP", index: 0 }],
              usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
            }
          : {
              id: "msg_wire_probe_01",
              type: "message",
              role: "assistant",
              model: capturedPayload?.model || "wire-probe",
              content: [{ type: "text", text: "DONE" }],
              stop_reason: "end_turn",
              stop_sequence: null,
              usage: { input_tokens: 1, output_tokens: 1 },
            };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(responseBody));
      });
    });
    try {
      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(0, "127.0.0.1", resolveListen);
      });
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}`;
      await new Promise((resolveProc) => {
        const child = spawn(spec.cmd, spec.args ?? [], {
          cwd: scratch,
          detached: process.platform !== "win32",
          env: sanitizedWireProbeEnv(scratch, baseUrl, baseEnv),
          stdio: "ignore",
        });
        let settled = false;
        let stopping = false;
        let killPromise = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolveProc();
        };
        const timer = setTimeout(() => {
          if (stopping) return;
          stopping = true;
          if (child.pid) {
            killPromise = killProcessGroup(child.pid, { graceMs: 400 });
            void killPromise.finally(finish);
          } else {
            finish();
          }
        }, timeoutMs);
        child.on("error", finish);
        child.on("close", () => {
          if (killPromise) void killPromise.finally(finish);
          else finish();
        });
      });
      const rawTools = Array.isArray(capturedPayload?.tools)
        ? capturedPayload.tools.flatMap((t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : [t]))
        : [];
      const capturedTools = rawTools.map((t) => t?.name).filter(Boolean);
      const toolSchemas = Object.fromEntries(
        rawTools
          .filter((t) => t?.name)
          .map((t) => [t.name, Object.keys(t.input_schema?.properties ?? t.parameters?.properties ?? {}).sort()]),
      );
      const contractErrors = [];
      for (const [toolName, reqField] of Object.entries(WIRE_TOOL_REQUIRED_FIELDS)) {
        if (toolSchemas[toolName] && !toolSchemas[toolName].includes(reqField)) {
          contractErrors.push(`${toolName}: missing expected field "${reqField}" in [${toolSchemas[toolName].join(",")}]`);
        }
      }
      results.push({ host: spec.host, ok: capturedTools.length > 0 && contractErrors.length === 0, capturedTools, toolSchemas, contractErrors });
    } catch (err) {
      results.push({ host: spec.host, ok: false, capturedTools: [], toolSchemas: {}, contractErrors: [], error: err.message });
    } finally {
      try {
        server.closeAllConnections?.();
        server.close();
      } catch {}
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  return { ok: results.every((r) => r.ok), hosts: results };
}

export async function check(argv = process.argv.slice(2), deps = {}) {
  const usage = "usage: compat-check.mjs --repo <tedy-kit checkout> [--agy | --all] [--check] [--wire-probe] [--no-network] [--json] [--handled <x.y.z>]";
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(usage);
    return 0;
  }
  let repo = null;
  let isAgy = false;
  let runAll = false;
  let readOnly = false;
  let wireProbe = false;
  let noNetwork = false;
  let json = false;
  let handledVer = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo" && argv[i + 1] && !argv[i + 1].startsWith("-")) repo = argv[++i];
    else if (arg === "--handled") {
      handledVer = argv[++i] ?? "";
    } else if (arg === "--agy") isAgy = true;
    else if (arg === "--all") runAll = true;
    else if (arg === "--check") readOnly = true;
    else if (arg === "--wire-probe") wireProbe = true;
    else if (arg === "--no-network") noNetwork = true;
    else if (arg === "--json") json = true;
    else {
      console.error(usage);
      return 2;
    }
  }
  const defaultWireSpecs = () => {
    const specs = [];
    if (runAll || !isAgy) specs.push({ host: "claude", cmd: "claude", args: ["-p", "--no-session-persistence", "--setting-sources", "project", "ping"] });
    if (runAll || isAgy) specs.push({ host: "agy", cmd: "agy", args: ["-p", "ping", "--output-format", "stream-json"] });
    return specs;
  };
  if (wireProbe && !readOnly && !runAll) {
    const probe = await probeRuntimeWireSchemas({ hosts: defaultWireSpecs() });
    if (json) console.log(JSON.stringify(probe, null, 2));
    else for (const h of probe.hosts) console.log(`${h.host} wire-probe: ok=${h.ok} tools=[${h.capturedTools.join(",")}]`);
    return probe.ok ? 0 : 1;
  }
  if (!repo || (runAll && (handledVer !== null || isAgy))) {
    console.error(usage);
    return 2;
  }
  if (readOnly || runAll) {
    const targets = runAll ? [false, true] : [isAgy];
    const hosts = [];
    for (const flag of targets) {
      hosts.push(await inspectSingleHost(repo, flag, { noNetwork, deps }));
    }
    const probe = wireProbe ? await probeRuntimeWireSchemas({ hosts: defaultWireSpecs() }) : null;
    const stampsOk = hosts.every((h) => !h.error && h.inSync);
    const overallOk = stampsOk && (!probe || probe.ok);
    if (json) console.log(JSON.stringify({ ok: overallOk, hosts, ...(probe ? { wireProbe: probe } : {}) }, null, 2));
    else {
      for (const h of hosts) console.log(`${h.host}: installed=${h.installed ?? "n/a"}, stamp=${h.stamp ?? "n/a"}, inSync=${h.inSync}`);
      if (probe) for (const h of probe.hosts) console.log(`${h.host} wire-probe: ok=${h.ok} tools=[${h.capturedTools.join(",")}]`);
    }
    return overallOk ? 0 : 1;
  }
  const hostName = isAgy ? "Antigravity" : "Claude Code";
  const releaseLabel = isAgy ? "an Antigravity release" : "a Claude Code release";
  const compatRel = isAgy ? "docs/prior-art/private/agy-compat.md" : "docs/prior-art/private/compat.md";
  const d = {
    installed: isAgy ? installedAgyVersion : installedVersion,
    fetchChangelog: isAgy ? fetchAgyChangelog : fetchChangelog,
    settingsText: () => (existsSync(CLAUDE_SETTINGS) ? readFileSync(CLAUDE_SETTINGS, "utf8") : "{}"),
    stateFile: join(STATE_DIR, isAgy ? "compat-agy-last-notified.json" : "compat-last-notified.json"),
    today: () => new Date().toISOString().slice(0, 10),
    ...deps,
  };
  if (handledVer !== null) return handled(repo, handledVer, d, { compatRel, hostName });
  const agendaFile = join(repo, "docs/prior-art/private/agenda.md");
  const agenda = agendaTriggers(existsSync(agendaFile) ? readFileSync(agendaFile, "utf8") : "");
  const last = existsSync(d.stateFile) ? JSON.parse(readFileSync(d.stateFile, "utf8")) : {};
  let compat = null;
  let installed = null;
  let changelog = null;
  let fetchError = null;
  try {
    compat = compatRows(readFileSync(join(repo, compatRel), "utf8"));
    installed = d.installed();
    if (installed !== compat.stamp && installed !== last.version) changelog = await d.fetchChangelog();
  } catch (error) {
    fetchError = error.message.split("\n")[0];
  }
  const result = decide({
    installed,
    compat,
    changelog,
    fetchError,
    last,
    aliases: isAgy ? undefined : aliasHash(d.settingsText()),
    today: d.today(),
    agenda,
    hostName,
    releaseLabel,
    checkAliases: !isAgy,
  });
  const resolved = resolveMap(repo);
  if (result.stubs.length && !resolved) throw new Error(`no project map covers ${repo}, so the stub has nowhere to go; run /tedy:setup`);
  for (const item of result.stubs) {
    const file = stub(resolved.map, item.title);
    if (item.body) appendFileSync(file, `\n${item.body}\n`);
    console.log(file);
  }
  mkdirSync(dirname(d.stateFile), { recursive: true });
  writeFileSync(d.stateFile, `${JSON.stringify(result.last)}\n`);
  if (fetchError) console.error(`compat-check: ${fetchError}`);
  return result.failed ? 1 : 0;
}

export async function run() {
  process.exitCode = await check();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

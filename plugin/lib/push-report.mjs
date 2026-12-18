import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, readFileSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { isScannedFile, newComments } from "./comment-scan.mjs";
import { CTX_TOOL, bashInputs, classify } from "../gates/git-gate.mjs";
import { walkCommands } from "./shell-segments.mjs";
import { strings } from "../gates/tracker-token-gate.mjs";
import { commandHead } from "./gate-log-call.mjs";
import { gateSwitches, logGate, openRegularFileReadOnly, readHookInput, spillHookOutput } from "./hook-io.mjs";
import { revokeSessionGrants, rootSession } from "./action-grant.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const BASE_CANDIDATES = ["origin/dev", "origin/develop", "origin/main", "origin/master"];
const MAX_SHOWN = 5;

const git = (dir, args) =>
  execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    env: scrubGitEnv(process.env),
  });

function tryGit(dir, args) {
  try {
    return git(dir, args);
  } catch {
    return null;
  }
}

const lines = (output) => (output ?? "").split("\n").map((line) => line.trim()).filter(Boolean);

export function pushTargets(command, cwd) {
  const targets = [];
  for (const { text: segment, dir } of walkCommands(command, cwd).parts) {
    const action = classify(segment, dir);
    if (action.kind === "push" || action.kind === "pr-create") targets.push(action.dir);
  }
  return [...new Set(targets)];
}

function rangeStart(dir) {
  const previous = tryGit(dir, ["rev-parse", "--verify", "--quiet", "@{u}@{1}"])?.trim();
  if (previous) return previous;
  const remoteHead = tryGit(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.trim();
  const upstream = tryGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])?.trim();
  let best = null;
  for (const ref of new Set([...BASE_CANDIDATES, remoteHead].filter(Boolean))) {
    if (ref === upstream || tryGit(dir, ["rev-parse", "--verify", "--quiet", ref]) === null) continue;
    const ahead = Number(tryGit(dir, ["rev-list", "--count", `${ref}..HEAD`]) ?? Infinity);
    if (best === null || ahead < best.ahead) best = { ref, ahead };
  }
  return best && git(dir, ["merge-base", best.ref, "HEAD"]).trim();
}

function hiddenIndexDrift(dir) {
  const v = tryGit(dir, ["ls-files", "-v", "-z"]);
  if (!v) return [];
  const sparse = tryGit(dir, ["config", "--bool", "core.sparseCheckout"])?.trim() === "true";
  const masked = [];
  for (const raw of v.split("\0")) {
    if (!raw || !/^[Shscrm] /.test(raw)) continue;
    if (sparse && raw.startsWith("S ")) continue;
    masked.push(raw.slice(2));
  }
  if (!masked.length) return [];
  const drifted = [];
  for (const rel of masked) {
    const headBlob = tryGit(dir, ["show", `HEAD:${rel}`]);
    if (headBlob === null) continue;
    try {
      const diskText = readFileSync(join(dir, rel), "utf8");
      if (diskText !== headBlob) drifted.push(`S ${rel} (skip-worktree or assume-unchanged modified)`);
    } catch {
      drifted.push(`S ${rel} (skip-worktree or assume-unchanged missing)`);
    }
  }
  return drifted;
}

export function pushFindings(dir, { comments: checkComments = true } = {}) {
  const dirty = [...lines(git(dir, ["status", "--porcelain", "--untracked-files=no"])), ...hiddenIndexDrift(dir)];
  const start = rangeStart(dir);
  const comments = [];
  if (start && checkComments) {
    for (const file of lines(git(dir, ["diff", "--name-only", "--diff-filter=ACMR", start, "HEAD"])).filter(isScannedFile)) {
      for (const comment of newComments(tryGit(dir, ["show", `${start}:${file}`]) ?? "", tryGit(dir, ["show", `HEAD:${file}`]) ?? "", file)) {
        comments.push(`${file}:${comment.line} ${comment.text.split("\n")[0].slice(0, 100)}`);
      }
    }
  }
  return { dirty, comments };
}

const listed = (items) => items.slice(0, MAX_SHOWN).map((item) => `  - ${item}`).join("\n") + (items.length > MAX_SHOWN ? `\n  - … ${items.length - MAX_SHOWN} more` : "");

export const pushFailed = (output) => /failed to push|\[rejected\]|^fatal:/m.test(output);

const PERSISTED_TAIL_BYTES = 65_536;

export function recoverPersistedToolOutput(toolResponse, env = process.env) {
  const rawPath = toolResponse?.persistedOutputPath ?? toolResponse?.persisted_output_path;
  if (typeof rawPath !== "string" || !rawPath.trim()) return "";
  let fd;
  try {
    const home = env?.HOME || homedir();
    const configRoot = env?.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home, ".claude");
    const projectsRoot = join(configRoot, "projects");
    if (!existsSync(projectsRoot) || !existsSync(rawPath)) return "";
    if (lstatSync(rawPath).isSymbolicLink()) return "";
    const realProjects = realpathSync(projectsRoot);
    const realFile = realpathSync(rawPath);
    if (!realFile.startsWith(realProjects + sep)) return "";
    const rel = realFile.slice(realProjects.length + 1);
    const segments = rel.split(sep);
    if (!segments.slice(0, -1).includes("tool-results")) return "";
    const opened = openRegularFileReadOnly(realFile);
    fd = opened.fd;
    const size = opened.stat.size;
    if (size <= 0) return "";
    const len = Math.min(size, PERSISTED_TAIL_BYTES);
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = readSync(fd, buf, 0, len, size - len);
    let start = 0;
    if (len < size) {
      while (start < bytesRead && (buf[start] & 0xc0) === 0x80) start += 1;
    }
    const decoded = buf.subarray(start, bytesRead).toString("utf8");
    if (len < size) {
      const nl = decoded.indexOf("\n");
      return nl === -1 ? ` ${decoded}` : decoded.slice(nl + 1);
    }
    return decoded;
  } catch (error) {
    logGate({ hook: "push-report", decision: "persisted-output-read-failed", error: error.message });
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch (closeError) {
        logGate({ hook: "push-report", decision: "persisted-fd-close-failed", error: closeError.message });
      }
    }
  }
}

export function batchFailed(input, output) {
  if (input?.hook_event_name === "PostToolUseFailure" || input?.is_interrupt === true || Boolean(input?.error)) return true;
  if (input?.tool_response?.interrupted === true) return true;
  const code = input?.tool_response?.exitCode ?? input?.tool_response?.exit_code;
  if (typeof code === "number" && code !== 0) return true;
  return /publish-batch: item \d+ of \d+ failed|refused by publish-batch|^(?:Command|Process) exited with code [1-9]\d*\b/m.test(String(output ?? ""));
}

export function revokeOnBatchFailure(input, command, output, options = {}) {
  if (!/\bpublish-batch\.mjs\b/.test(String(command ?? "")) || !batchFailed(input, output)) return 0;
  try {
    return revokeSessionGrants(rootSession(input), { reason: "post-tool-batch-failure", ...options });
  } catch (revokeError) {
    logGate({ hook: "push-report", decision: "revoke-on-failure-error", error: revokeError.message });
    return 0;
  }
}

export function reportText(dir, { dirty, comments }) {
  if (!dirty.length && !comments.length) return null;
  const parts = [`tedy report: what was just pushed from ${dir} needs a line in this reply to the user.`];
  if (comments.length) parts.push(`- It adds code comments:\n${listed(comments)}\n  Move each explanation into the commit message or PR description and push a follow-up commit, unless the user keeps them.`);
  if (dirty.length) parts.push(`- Tracked files were left uncommitted, so the pushed commit may differ from what was built and tested:\n${listed(dirty)}`);
  return parts.join("\n");
}

export function run() {
  const input = readHookInput();
  const { inputs = [] } = bashInputs(input);
  const command = inputs.map((item) => item.tool_input?.command ?? "").join("\n");
  try {
    const inlineOutput = CTX_TOOL.test(String(input.tool_name ?? "")) ? strings(input.tool_response).join("\n") : `${input.tool_response?.stdout ?? ""}\n${input.tool_response?.stderr ?? ""}`;
    const persistedOutput = recoverPersistedToolOutput(input.tool_response);
    const output = persistedOutput ? `${inlineOutput}\n${persistedOutput}` : inlineOutput;
    revokeOnBatchFailure(input, command, output);
    if (input?.hook_event_name === "PostToolUseFailure") process.exit(0);
    const targets = [...new Set(inputs.flatMap((item) => pushTargets(item.tool_input?.command ?? "", item.cwd ?? process.cwd())))];
    if (!targets.length) process.exit(0);
    if (pushFailed(output)) {
      logGate({ hook: "push-report", decision: "skipped-failed-push", command: commandHead(command, input.cwd), cwd: input.cwd });
      process.exit(0);
    }
    const reports = targets
      .filter((dir) => tryGit(dir, ["rev-parse", "--is-inside-work-tree"])?.trim() === "true")
      .map((dir) => reportText(dir, pushFindings(dir, { comments: gateSwitches().noComments !== false })))
      .filter(Boolean);
    logGate({ hook: "push-report", decision: reports.length ? "reported" : "clean", command: commandHead(command, input.cwd), cwd: input.cwd });
    if (reports.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: spillHookOutput(reports.join("\n\n"), { prefix: "push-report" }).text } }));
  } catch (error) {
    logGate({ hook: "push-report", decision: "error", command: commandHead(command, input.cwd), error: error.message });
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: spillHookOutput(`tedy report could not check this push (${error.message}). Tell the user, and check \`git status\` and the pushed diff by hand.`, { prefix: "push-report" }).text } }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

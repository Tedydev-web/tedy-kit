import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isScannedFile, newComments } from "./comment-scan.mjs";
import { CTX_TOOL, bashInputs, classify } from "../gates/git-gate.mjs";
import { walkCommands } from "./shell-segments.mjs";
import { strings } from "../gates/tracker-token-gate.mjs";
import { commandHead } from "./gate-log-call.mjs";
import { gateSwitches, logGate, readHookInput } from "./hook-io.mjs";

const BASE_CANDIDATES = ["origin/dev", "origin/develop", "origin/main", "origin/master"];
const MAX_SHOWN = 5;
const SAFE_GIT_FLAGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "diff.ignoreSubmodules=all", "-c", "log.showSignature=false"];

const git = (dir, args) =>
  execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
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
  const v = tryGit(dir, ["ls-files", "-v"]);
  if (!v) return [];
  const sparse = tryGit(dir, ["config", "--bool", "core.sparseCheckout"])?.trim() === "true";
  const masked = [];
  for (const raw of v.split("\n")) {
    if (!/^[Shscrm]\s+/.test(raw)) continue;
    if (sparse && raw.startsWith("S ")) continue;
    masked.push(raw.slice(2).trim());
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
    const targets = [...new Set(inputs.flatMap((item) => pushTargets(item.tool_input?.command ?? "", item.cwd ?? process.cwd())))];
    if (!targets.length) process.exit(0);
    const output = CTX_TOOL.test(String(input.tool_name ?? "")) ? strings(input.tool_response).join("\n") : `${input.tool_response?.stdout ?? ""}\n${input.tool_response?.stderr ?? ""}`;
    if (pushFailed(output)) {
      logGate({ hook: "push-report", decision: "skipped-failed-push", command: commandHead(command, input.cwd), cwd: input.cwd });
      process.exit(0);
    }
    const reports = targets
      .filter((dir) => tryGit(dir, ["rev-parse", "--is-inside-work-tree"])?.trim() === "true")
      .map((dir) => reportText(dir, pushFindings(dir, { comments: gateSwitches().noComments !== false })))
      .filter(Boolean);
    logGate({ hook: "push-report", decision: reports.length ? "reported" : "clean", command: commandHead(command, input.cwd), cwd: input.cwd });
    if (reports.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: reports.join("\n\n") } }));
  } catch (error) {
    logGate({ hook: "push-report", decision: "error", command: commandHead(command, input.cwd), error: error.message });
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `tedy report could not check this push (${error.message}). Tell the user, and check \`git status\` and the pushed diff by hand.` } }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

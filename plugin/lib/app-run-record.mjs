import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, readdirSync, readFileSync, readSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { atomicWriteSync, openRegularFileReadOnly } from "./hook-io.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";
import { STATE_DIR } from "./state-dir.mjs";

export const appRunsDir = (state = STATE_DIR) => join(state, "app-runs");

function git(dir, args) {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: scrubGitEnv(process.env),
    }).trim();
  } catch {
    return null;
  }
}

export const commonDir = (dir) => git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
export const originSlug = (dir) => /([^/:]+\/[^/:]+?)(?:\.git)?\/*$/.exec(git(dir, ["remote", "get-url", "origin"]) ?? "")?.[1] ?? null;

export function verifyRecipe(dir) {
  const common = commonDir(dir);
  if (!common) return null;
  const roots = [".claude/skills", ".agents/skills"].map((rel) => resolve(common, "..", rel));
  for (const skills of roots) {
    const verify = join(skills, "verify/SKILL.md");
    if (existsSync(verify)) return verify;
  }
  for (const skills of roots) {
    if (!existsSync(skills)) continue;
    const run = readdirSync(skills).filter((name) => name.startsWith("run-")).sort().map((name) => join(skills, name, "SKILL.md")).find(existsSync);
    if (run) return run;
  }
  return null;
}

const branchTip = (dir, branch) => git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]) ?? git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);

function branchKey(dir, head = null) {
  const common = commonDir(dir);
  const branch = head ?? git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const sha = head === null ? git(dir, ["rev-parse", "HEAD"]) : branchTip(dir, head);
  if (!common || !branch || !sha) return null;
  return { branch, sha, file: `${createHash("sha256").update(`${common}\n${branch}`).digest("hex").slice(0, 32)}.json` };
}

export function recordAppRun(dir, fields, { runs = appRunsDir(), now = Date.now() } = {}) {
  const key = branchKey(dir);
  if (!key) return null;
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  const file = join(runs, key.file);
  atomicWriteSync(file, `${JSON.stringify({ created: now, branch: key.branch, sha: key.sha, ...fields })}\n`, { mode: 0o600 });
  return key;
}

export function clearAppRun(dir, runs = appRunsDir()) {
  const key = branchKey(dir);
  if (!key || !existsSync(join(runs, key.file))) return null;
  rmSync(join(runs, key.file), { force: true });
  return key;
}

export function commitWithoutBranch(dir) {
  return git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]) ? null : git(dir, ["rev-parse", "HEAD"]);
}

export function appRunFor(dir, runs = appRunsDir(), head = null) {
  return readRecord(dir, runs, branchKey(dir, head));
}

export function failedAppRun(dir, runs = appRunsDir()) {
  const record = appRunFor(dir, runs);
  return record?.outcome === "fail" ? record : null;
}

function readRecord(dir, runs, key) {
  if (!key || !existsSync(join(runs, key.file))) return null;
  let record;
  try {
    record = JSON.parse(readFileSync(join(runs, key.file), "utf8"));
  } catch {
    return null;
  }
  if (!/^[0-9a-f]{40}$/.test(record?.sha ?? "")) return null;
  if (record.outcome === "fail") return record;
  return git(dir, ["merge-base", "--is-ancestor", record.sha, key.sha]) === null ? null : record;
}

function reportStatus(report, expected) {
  const { fd, stat } = openRegularFileReadOnly(report);
  try {
    if (!stat.size) return { status: "missing-report" };
    if (expected === undefined) return { status: "report", integrity: "unverified" };
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytes;
    while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytes));
    }
    return { status: "report", integrity: hash.digest("hex") === expected ? "verified" : "changed" };
  } finally {
    closeSync(fd);
  }
}

export function appRunStatus(dir, runs = appRunsDir()) {
  const key = branchKey(dir);
  if (!key) return { status: commitWithoutBranch(dir) ? "detached" : "no-checkout" };
  const record = readRecord(dir, runs, key);
  if (!record) return { status: "no-record" };
  const { sha, outcome, report, seen, notRun, reason, failed } = record;
  if (outcome === "fail") return { status: "failed", commit: sha === key.sha ? "current" : "earlier", sha, outcome, report, seen, notRun, failed };
  const commit = sha === key.sha ? "current" : "ancestor";
  if (outcome === "none" && !report && typeof reason === "string" && reason.trim()) {
    return { status: "skipped", commit, sha, outcome, reason };
  }
  if (typeof report !== "string" || !report || !["seen", "none"].includes(outcome)) return { status: "no-record" };
  const details = { commit, sha, outcome, report, seen, notRun };
  try {
    return { ...details, ...reportStatus(report, record.reportSha256) };
  } catch {
    return { ...details, status: "missing-report" };
  }
}

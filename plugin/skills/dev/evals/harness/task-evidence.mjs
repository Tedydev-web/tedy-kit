import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertFullModel } from "./arm-launch.mjs";
import { summarizeExecution } from "../../../../lib/verified-eval.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
export const knownCost = value => Number.isFinite(value) && value >= 0;

export function trialRoot(evalRoot, id, arm, n, model) {
  assertFullModel(model);
  if (!/^[\w-][\w.-]*$/.test(id) || !["kit", "kit-skill", "no-plugin"].includes(arm) || !Number.isSafeInteger(n) || n < 1) throw new Error("invalid task, arm or run number");
  return join(evalRoot, id, model, `${arm}-run${n}`);
}

export function bundleDigest(dir) {
  if (!dir) return null;
  const files = readdirSync(dir, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => !file.isDirectory()).map(file => {
    if (!file.isFile()) throw new Error("expected regular plugin files");
    return join(file.parentPath, file.name).slice(dir.length + 1);
  });
  return digest(JSON.stringify(paths.sort().map(path => [path, digest(readFileSync(join(dir, path)))])));
}

export function trialPrompt(task, arm) {
  return `${arm === "kit-skill" ? "/tedy:dev " : ""}${task.prompt}\n\nYou are already in the task worktree on branch ${task.branch}; work here. Only report back; push nothing.`;
}

export function trialIdentity(task, stateDir, arm, n, model) {
  const hidden = task.hidden_tests.map(path => digest(readFileSync(join(stateDir, "dev-eval", "tasks", task.id, "hidden", path))));
  const revision = digest(JSON.stringify([{ ...task, accepted_by_user: undefined }, hidden, trialPrompt(task, "no-plugin")]));
  return { id: task.id, revision, model, arm, n, promptHash: digest(trialPrompt(task, arm)) };
}

export function recordExecution(root, identity, proc, elapsedMs) {
  const raw = proc.stdout ?? "";
  const receipt = {
    ...identity, elapsedMs, trace: digest(raw), status: proc.status ?? null,
    signal: proc.signal ?? null, error: Boolean(proc.error)
  };
  writeFileSync(join(root, "trace.jsonl"), raw, { flag: "wx", mode: 0o600 });
  writeFileSync(join(root, "execution.json"), JSON.stringify(receipt), { flag: "wx", mode: 0o600 });
}

export function checkExecution(root, observed, raw, trace) {
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(join(root, "execution.json"), "utf8"));
  } catch {
    receipt = null;
  }
  const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  const bound = receipt && ["id", "model", "arm", "n"].every(key => receipt[key] === observed[key])
    && isHash(receipt.revision) && isHash(receipt.promptHash)
    && (observed.arm === "no-plugin" ? receipt.bundle === null : isHash(receipt.bundle));
  const identity = bound
    ? { ...observed, revision: receipt.revision, promptHash: receipt.promptHash, bundle: receipt.bundle }
    : { ...observed, bundle: null };
  const invalid = { identity, execution: { ok: false, reason: "invalid-receipt" }, elapsedMs: null };
  if (!bound || observed.revision !== receipt.revision || observed.promptHash !== receipt.promptHash || receipt.trace !== digest(raw)
    || !Object.hasOwn(receipt, "status") || !Object.hasOwn(receipt, "signal") || typeof receipt.error !== "boolean"
    || !Number.isFinite(receipt.elapsedMs) || receipt.elapsedMs < 0) return invalid;
  try {
    if (receipt.bundle !== bundleDigest(observed.arm === "no-plugin" ? null : join(root, "plugin"))) return invalid;
  } catch {
    return invalid;
  }
  const { execution } = summarizeExecution(receipt, raw, "claude");
  const reason = execution.reason ?? (trace.invalid ? "invalid-stream"
    : trace.stopReason !== null && trace.stopReason !== "end_turn" ? "incomplete-turn"
    : !trace.modelPinned ? "model-mismatch" : null);
  return { identity, execution: { ok: reason === null, reason }, elapsedMs: receipt.elapsedMs };
}

export const reportName = ({ id, revision, model, arm, n }) => `${id}-${revision}-${model}-${arm}-run${n}.json`;

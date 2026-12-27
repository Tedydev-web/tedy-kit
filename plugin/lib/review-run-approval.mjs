import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { STATE_DIR, atomicWriteSync, logGate, readHookInput } from "./hook-io.mjs";
import { recordActionGrants } from "./action-grant.mjs";
import { chatLanguage, labels } from "./labels.mjs";

export const runApprovalsDir = (state = STATE_DIR) => join(state, "review-runs");
const HEAD_SHA = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g;
const RUN_SCOPES = { "run.lint": "lint", "run.all": "all", "run.app": "app" };
const stripRecommended = (label) => String(label).replace(/^\(Recommended\)\s+|\s+\(Recommended\)$/g, "");

function answered(input) {
  const questions = Array.isArray(input?.tool_input?.questions) ? input.tool_input.questions : [];
  const response = input?.tool_response;
  if (!response || typeof response !== "object" || response.afkTimeoutMs !== undefined || response.followUp || response.response !== undefined) return [];
  const answers = response.answers;
  const annotations = response.annotations ?? {};
  if (!answers || typeof answers !== "object") return [];
  return questions.flatMap((question) => {
    const text = question?.question;
    if (typeof text !== "string" || question.multiSelect || questions.filter((other) => other?.question === text).length !== 1 || annotations[text]?.notes) return [];
    const answer = answers[text];
    const chosen = (Array.isArray(question.options) ? question.options : []).filter((option) => option?.label === answer);
    return chosen.length === 1 ? [{ question, text, answer }] : [];
  });
}

function agyAnswersByIndex(result, count) {
  const bodyLines = String(result)
    .split("\n")
    .filter((line) => !/^(?:Created|Completed) At: /.test(line));
  const byIndex = new Map();
  let current = null;
  for (const line of bodyLines) {
    const match = /^A(\d+):\s*(.*)$/.exec(line);
    if (match) {
      current = Number(match[1]) - 1;
      byIndex.set(current, match[2]);
    } else if (current !== null) {
      byIndex.set(current, `${byIndex.get(current)}\n${line}`);
    }
  }
  if (byIndex.size === 0 && count === 1) {
    const trimmed = bodyLines.join("\n").trim();
    if (trimmed) byIndex.set(0, trimmed);
  }
  return byIndex;
}

function agyRunApprovals(input, names) {
  if (input?.agy_error || typeof input?.agy_result !== "string") return [];
  const questions = Array.isArray(input?.tool_input?.questions) ? input.tool_input.questions : [];
  if (!questions.length) return [];
  const byIndex = agyAnswersByIndex(input.agy_result, questions.length);
  const allowed = new Set([names["run.lint"], names["run.all"], names["run.app"], names["run.none"]]);
  const approving = new Set([names["run.lint"], names["run.all"], names["run.app"]]);
  return questions.flatMap((question, index) => {
    const text = question?.question;
    const options = Array.isArray(question?.options) ? question.options : [];
    if (typeof text !== "string" || question.is_multi_select || question.multiSelect || options.length < 2 || !options.every((opt) => typeof opt === "string")) return [];
    const stripped = options.map(stripRecommended);
    if (!stripped.every((opt) => allowed.has(opt)) || !stripped.includes(names["run.none"]) || !stripped.some((opt) => approving.has(opt))) return [];
    const answer = byIndex.get(index);
    if (typeof answer !== "string" || options.filter((opt) => opt === answer).length !== 1) return [];
    const clean = stripRecommended(answer);
    const key = Object.keys(RUN_SCOPES).find((name) => names[name] === clean);
    const shas = [...new Set(text.match(HEAD_SHA) ?? [])];
    return key && shas.length === 1 ? [{ sha: shas[0], scope: RUN_SCOPES[key] }] : [];
  });
}

function runApprovals(input, lang) {
  const names = labels(lang ?? chatLanguage());
  const agy = agyRunApprovals(input, names);
  if (agy.length) return agy;
  const found = answered(input);
  if (!found.length) return [];
  return found.flatMap(({ question, text, answer }) => {
    if (question.header !== names["run.header"] || typeof answer !== "string") return [];
    const key = Object.keys(RUN_SCOPES).find((name) => names[name] === stripRecommended(answer));
    const shas = [...new Set(text.match(HEAD_SHA) ?? [])];
    return key && shas.length === 1 ? [{ sha: shas[0], scope: RUN_SCOPES[key] }] : [];
  });
}

function writeRunRecords(dir, records) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  for (const [sha, record] of records) atomicWriteSync(join(dir, `${sha}.json`), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

export function recordRunApprovals(input, { dir = runApprovalsDir(), lang, now = Date.now() } = {}) {
  const approvals = runApprovals(input, lang);
  if (!approvals.length) return [];
  writeRunRecords(dir, approvals.map(({ sha, scope }) => [sha, { created: now, session_id: input.session_id ?? null, tool_use_id: input.tool_use_id ?? null, scope, source: "card" }]));
  return approvals.map(({ sha }) => sha);
}

export function recordRuleRun({ sha, pr, base }, { dir = runApprovalsDir(), now = Date.now() } = {}) {
  writeRunRecords(dir, [[sha, { created: now, session_id: null, tool_use_id: null, scope: "app", source: "rule", pr, base }]]);
}

export const hasRunApproval = (sha, dir = runApprovalsDir()) => existsSync(join(dir, `${sha}.json`));

export function answeredOtherwise(sha, dir = runApprovalsDir()) {
  if (!hasRunApproval(sha, dir)) return false;
  try {
    return JSON.parse(readFileSync(join(dir, `${sha}.json`), "utf8"))?.scope !== "app";
  } catch {
    return true;
  }
}

export function run() {
  const input = readHookInput();
  try {
    const heads = recordRunApprovals(input);
    if (heads.length) logGate({ hook: "review-run-approval", decision: "approved", heads, tool_use_id: input.tool_use_id });
    const grants = recordActionGrants(input);
    if (grants.length) logGate({ hook: "action-grant", decision: "approved", grants, tool_use_id: input.tool_use_id });
  } catch (error) {
    logGate({ hook: "review-run-approval", decision: "record-failed", error: error.message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

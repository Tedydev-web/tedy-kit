import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ISSUE_OR_PR, PINNED_BLOB } from "./prior-art.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

const EVIDENCE = /^\s*- (\S+)(?: "(.+)")?\s*$/;
const COMMAND = /^\s*- `[^`]+` \(/;
const LOCAL_PATH = /^(?:~\/|[\w.-]+\/)\S*:\d+(?:-\d+)?$/;
const QUERY_LINE = /^no (social )?prior art: /;
const GITHUB_EVIDENCE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:blob|issues|pull)\/\S+/;
const BROKEN = new Set(["missing", "wrong-lines", "excerpt-absent", "no-excerpt", "unparsed", "empty-body"]);
const TRANSIENT_API_ERR = /(?:HTTP (?:408|429|5\d\d)|rate limit|abuse detection|timed? out|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|network error|socket hang up)/i;

const squash = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

function safeApiCall(ghApi, args) {
  try {
    return ghApi(args);
  } catch (error) {
    const msg = String(error?.stderr || error?.message || "");
    if (TRANSIENT_API_ERR.test(msg)) return { unresolvable: msg.trim() || "transient-network-error" };
    throw error;
  }
}

export function ghCli(args) {
  try {
    return execFileSync("gh", ["api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  } catch (error) {
    const stderr = String(error.stderr || error.message || "");
    if (/HTTP (?:404|410)/.test(stderr)) return null;
    if (TRANSIENT_API_ERR.test(stderr)) return { unresolvable: stderr.trim() };
    throw new Error(`gh api ${args.join(" ")}: ${stderr.trim()}`);
  }
}

function blobLabel(match, excerpt, ghApi) {
  const wanted = squash(excerpt);
  if (!wanted) return ["no-excerpt"];
  const [, owner, repo, sha, path, start, end] = match;
  const raw = safeApiCall(ghApi, ["-H", "Accept: application/vnd.github.raw", `repos/${owner}/${repo}/contents/${path}?ref=${sha}`]);
  if (raw && typeof raw === "object" && raw.unresolvable) return ["unresolvable"];
  if (raw === null) return ["missing"];
  if (!squash(raw)) return ["empty-body"];
  const lines = String(raw).split("\n");
  if (squash(lines.slice(Number(start) - 1, Number(end || start)).join(" ")).includes(wanted)) return ["ok"];
  return squash(raw).includes(wanted) ? ["wrong-lines"] : ["missing"];
}

function issueLabels(match, excerpt, ghApi) {
  const wanted = squash(excerpt);
  if (!wanted) return ["no-excerpt"];
  const [, owner, repo, , number] = match;
  const base = `repos/${owner}/${repo}`;
  const raw = safeApiCall(ghApi, [`${base}/issues/${number}`]);
  if (raw && typeof raw === "object" && raw.unresolvable) return ["unresolvable"];
  if (raw === null) return ["missing"];
  if (!squash(raw)) return ["empty-body"];
  let issue;
  try {
    issue = JSON.parse(raw);
  } catch {
    return ["unresolvable"];
  }
  let state = issue.state;
  if (state === "closed" && issue.pull_request) {
    const pullRaw = safeApiCall(ghApi, [`${base}/pulls/${number}`]);
    if (pullRaw && typeof pullRaw === "object" && pullRaw.unresolvable) return ["unresolvable"];
    if (!pullRaw) return ["missing"];
    state = JSON.parse(pullRaw)?.merged_at ? "merged" : "closed-unmerged";
  } else if (state === "closed") {
    state = { completed: "completed", not_planned: "not-planned" }[issue.state_reason] || "closed";
  }
  const commentsRaw = safeApiCall(ghApi, [`${base}/issues/${number}/comments`, "--paginate", "--jq", ".[].body"]);
  if (commentsRaw && typeof commentsRaw === "object" && commentsRaw.unresolvable) return ["unresolvable"];
  const comments = commentsRaw || "";
  const combined = squash(`${issue.body || ""} ${comments}`);
  if (!combined) return [state, "empty-body"];
  return [state, combined.includes(wanted) ? "excerpt-found" : "excerpt-absent"];
}

function lineLabels(line, ghApi) {
  if (QUERY_LINE.test(line) || COMMAND.test(line)) return { ref: line.trim(), labels: ["unchecked"] };
  const evidence = line.match(EVIDENCE);
  const github = line.match(GITHUB_EVIDENCE);
  if (!evidence) return github ? { ref: github[0], labels: ["unparsed"] } : null;
  const [, ref, excerpt] = evidence;
  const pinned = ref.match(PINNED_BLOB);
  const issue = ref.match(ISSUE_OR_PR);
  if (github && !pinned && !issue) return { ref, labels: ["unparsed"] };
  if (pinned || issue) {
    if (excerpt === undefined) return { ref, labels: ["no-excerpt"] };
    return { ref, labels: pinned ? blobLabel(pinned, excerpt, ghApi) : issueLabels(issue, excerpt, ghApi) };
  }
  return ref.startsWith("https://") || LOCAL_PATH.test(ref) ? { ref, labels: ["unchecked"] } : null;
}

export function verifyText(label, text, ghApi = ghCli) {
  return text.split("\n").flatMap((line, index) => {
    const row = lineLabels(line, ghApi);
    if (!row) return [];
    const broken = row.labels.some((name) => BROKEN.has(name));
    const unresolvable = !broken && row.labels.some((name) => name === "unchecked" || name === "unresolvable");
    const verdict = broken ? "false" : unresolvable ? "unresolvable" : "true";
    return [{ label, line: index + 1, ...row, broken, unresolvable, verdict }];
  });
}

function readSnapshot(file) {
  const rows = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("expected a nonempty research snapshot");
  const byId = new Map();
  for (const [index, row] of rows.entries()) {
    const valid = ["id", "source", "decision", "check"].every((key) => typeof row?.[key] === "string" && row[key].trim() === row[key] && row[key]);
    const pin = valid && row.source.match(PINNED_BLOB);
    if (!pin || Number(pin[5]) < 1 || Number(pin[6] ?? pin[5]) < Number(pin[5]) ||
        (row.sha256 !== null && (typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.sha256))) ||
        !["passed", "failed", "unmeasured"].includes(row.result) || byId.has(row.id)) {
      throw new Error(`invalid or duplicate observation at row ${index + 1} in ${file}`);
    }
    byId.set(row.id, { row, revision: pin[3], location: [pin[1], pin[2], pin[4], pin[5], pin[6] ?? pin[5]].join("/") });
  }
  return byId;
}

function compareSnapshots(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].map((id) => {
    const a = before.get(id);
    const b = after.get(id);
    const changes = [];
    if (!a || !b) changes.push(a ? "removed" : "added");
    if (a && b) {
      if (a.revision !== b.revision) changes.push("revision");
      if (a.location !== b.location) changes.push("location");
      if (a.row.sha256 && b.row.sha256 && a.row.sha256 !== b.row.sha256) changes.push("content");
      for (const field of ["decision", "check", "result"]) {
        if (a.row[field] !== b.row[field]) changes.push(field);
      }
    }
    if (a?.row.sha256 === null || b?.row.sha256 === null) changes.push("unresolved");
    if (b?.row.result === "unmeasured") changes.push("unmeasured");
    return { id, changes, result: b?.row.result ?? null };
  });
}

function main(args) {
  if (args[0] === "--compare") {
    try {
      if (args.length !== 3) throw new Error("usage: prior-art-verify.mjs --compare before.json after.json");
      const diff = compareSnapshots(readSnapshot(args[1]), readSnapshot(args[2]));
      process.stdout.write(`${JSON.stringify(diff, null, 2)}\n`);
      return 0;
    } catch (err) {
      process.stderr.write(`prior-art-verify: ${err.message}\n`);
      return 2;
    }
  }
  const strictUnresolvable = args.includes("--strict-unresolvable");
  const files = args.filter((arg) => arg !== "--strict-unresolvable");
  if (!files.length || files.some((file) => !existsSync(file) || !statSync(file).isFile())) {
    process.stderr.write("usage: prior-art-verify.mjs [--strict-unresolvable] <adr-or-card.md>...   (every file must exist)\n");
    return 2;
  }
  let rows;
  try {
    rows = files.flatMap((file) => verifyText(file, readFileSync(file, "utf8")));
  } catch (error) {
    process.stderr.write(`prior-art-verify: ${error.message}\n`);
    return 2;
  }
  if (rows.length) process.stdout.write(`${rows.map((row) => `${row.label}:${row.line} ${row.labels.join(" ")} ${row.ref}`).join("\n")}\n`);
  const broken = rows.filter((row) => row.broken).length;
  const unresolvable = rows.filter((row) => row.labels.includes("unresolvable")).length;
  process.stderr.write(`prior-art-verify: ${rows.length} line(s), ${broken} broken${unresolvable ? `, ${unresolvable} unresolvable` : ""}\n`);
  return broken || (strictUnresolvable && unresolvable) ? 1 : 0;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

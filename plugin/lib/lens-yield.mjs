import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseFlags } from "./cli-flags.mjs";
import { sanitizePrCommentBody } from "./pr-safety.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseDraft } from "./draft-lint.mjs";
import { loadMaps } from "./project-map.mjs";
import { lensFindings } from "./review-findings.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const LENSES = ["bugs", "spec", "standards", "infra"];
const CLASSES = ["fixed", "not-fixed", "fixed-differently", "argued"];
const NEAR = 5;
const DRAFT = /^review-.*-pr\d+-line-comments\.md$/;

export const repliesFile = (state = STATE_DIR) => join(state, "review-replies.jsonl");
const projectsDir = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

const listDir = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n"));

function readRun(jsonl, meta) {
  const events = readFileSync(jsonl, "utf8").split("\n").flatMap((line) => {
    try {
      return line ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
  const prompt = textOf(events.find((event) => event.type === "user")?.message?.content);
  const output = textOf(events.findLast((event) => event.type === "assistant")?.message?.content);
  const lens = (prompt.match(/\blens[:\s]+`?(spec|bugs|standards|infra)\b/i) ?? meta.description?.match(/\b(spec|bugs|standards|infra)\b/))?.[1]?.toLowerCase();
  const pr = prompt.match(/\bPR\s*#?(\d+)/i)?.[1];
  const head = prompt.match(/\bhead(?:\s+SHA)?[:\s]+`?([0-9a-f]{7,40})\b/i)?.[1];
  if (!lens || !pr || !head || /\bno PR yet\b/i.test(prompt)) return null;
  return { lens, pr: Number(pr), head, findings: lensFindings(output) };
}

export function reviewerRuns(projects = projectsDir()) {
  const runs = [];
  for (const project of listDir(projects).filter((entry) => entry.isDirectory())) {
    for (const session of listDir(join(projects, project.name)).filter((entry) => entry.isDirectory())) {
      const subagents = join(projects, project.name, session.name, "subagents");
      for (const entry of listDir(subagents).filter((file) => file.name.endsWith(".meta.json"))) {
        let meta;
        try {
          meta = JSON.parse(readFileSync(join(subagents, entry.name), "utf8"));
        } catch {
          continue;
        }
        const jsonl = join(subagents, entry.name.replace(/\.meta\.json$/, ".jsonl"));
        if (meta.agentType !== "tedy:reviewer" || !existsSync(jsonl)) continue;
        const run = readRun(jsonl, meta);
        if (run) runs.push(run);
      }
    }
  }
  return runs;
}

export function postedDrafts(dirs) {
  return dirs.flatMap((dir) => listDir(dir).filter((entry) => entry.isFile() && DRAFT.test(entry.name)).flatMap((entry) => {
    try {
      return [parseDraft(readFileSync(join(dir, entry.name), "utf8"))];
    } catch {
      return [];
    }
  }));
}

function defaultDraftDirs() {
  const roots = loadMaps().flatMap((entry) => entry.map.paths ?? []);
  return [...new Set(roots.flatMap((root) => [root, ...listDir(root).filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name))]))].map((dir) => join(dir, "plans", "archive", "drafts"));
}

function latestReplies(file) {
  if (!existsSync(file)) return [];
  const latest = new Map();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const record = JSON.parse(line);
    latest.set(`${record.repo}#${record.comment}`, record);
  }
  return [...latest.values()];
}

const samePath = (a, b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
const near = (finding, comment) => samePath(finding.path, comment.path) && Math.abs(finding.line - comment.line) <= NEAR;
const sameHead = (a, b) => a.startsWith(b) || b.startsWith(a);

export function lensYield({ projects = projectsDir(), drafts = defaultDraftDirs(), replies = repliesFile() } = {}) {
  const groups = new Map();
  for (const run of reviewerRuns(projects)) {
    const key = `${run.pr}@${run.head}`;
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  const posted = postedDrafts(drafts);
  const records = latestReplies(replies);
  const lenses = Object.fromEntries(LENSES.map((lens) => [lens, { runs: 0, confirmed: 0, plausible: 0, reached: 0, unique: 0, replies: {} }]));
  let joined = 0;
  let comments = 0;
  let unmatched = 0;
  for (const runs of groups.values()) {
    const draft = posted.find((candidate) => candidate.pr === runs[0].pr && sameHead(candidate.sha, runs[0].head));
    if (!draft) continue;
    joined += 1;
    comments += draft.comments.length;
    for (const run of runs) {
      const stats = lenses[run.lens];
      stats.runs += 1;
      for (const finding of run.findings) {
        stats[finding.label === "CONFIRMED" ? "confirmed" : "plausible"] += 1;
        if (draft.comments.some((comment) => near(finding, comment))) stats.reached += 1;
      }
    }
    for (const comment of draft.comments) {
      const finders = [...new Set(runs.filter((run) => run.findings.some((finding) => near(finding, comment))).map((run) => run.lens))];
      if (!finders.length) unmatched += 1;
      if (finders.length === 1) lenses[finders[0]].unique += 1;
      const record = records.find((candidate) => candidate.pr === draft.pr && samePath(candidate.path, comment.path) && candidate.line === comment.line);
      if (!record) continue;
      const kind = record.class ?? (record.replies.length ? "replied" : "no-reply");
      for (const lens of finders) lenses[lens].replies[kind] = (lenses[lens].replies[kind] ?? 0) + 1;
    }
  }
  return { runs: groups.size, joined, comments, unmatched, lenses };
}

function report(flags) {
  const result = lensYield({
    ...(typeof flags.projects === "string" && { projects: flags.projects }),
    ...(typeof flags.drafts === "string" && { drafts: [flags.drafts] }),
    ...(typeof flags.replies === "string" && { replies: flags.replies }),
  });
  console.log(`joined ${result.joined} of ${result.runs} PR review runs to a posted draft; ${result.comments} draft comments, ${result.unmatched} matched by no lens`);
  for (const [lens, stats] of Object.entries(result.lenses)) {
    const replies = Object.entries(stats.replies).map(([kind, count]) => `${kind} ${count}`).join(", ") || "-";
    console.log(`${lens.padEnd(10)} runs ${stats.runs}  confirmed ${stats.confirmed}  plausible ${stats.plausible}  reached ${stats.reached}  unique ${stats.unique}  replies ${replies}`);
  }
  console.log(`A finding reached the draft when a comment sits within ${NEAR} lines of it in the same file; posted means archived under plans/archive/drafts.`);
  return 0;
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

function parseClasses(value) {
  if (value === undefined) return new Map();
  return new Map(String(value).split(",").filter(Boolean).map((pair) => {
    const [id, kind] = pair.split("=");
    if (!/^\d+$/.test(id ?? "")) throw new Error(`--classes takes <comment id>=<class>, got "${pair}"`);
    if (!CLASSES.includes(kind)) throw new Error(`class "${kind}" is not one of ${CLASSES.join(", ")}`);
    return [Number(id), kind];
  }));
}

function replies(pr, flags) {
  if (!/^\d+$/.test(pr ?? "") || typeof flags.repo !== "string") throw new Error("usage: lens-yield.mjs replies <pr> --repo <owner/repo> [--classes <comment id>=<class>,...]");
  const classes = parseClasses(flags.classes);
  const me = gh(["api", "user", "-q", ".login"]).trim();
  const all = JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${flags.repo}/pulls/${pr}/comments`])).flat();
  const mine = all.filter((comment) => !comment.in_reply_to_id && comment.user?.login === me);
  const file = repliesFile();
  const known = new Map(latestReplies(file).map((record) => [`${record.repo}#${record.comment}`, record]));
  let written = 0;
  for (const comment of mine) {
    const record = {
      repo: flags.repo,
      pr: Number(pr),
      comment: comment.id,
      path: comment.path,
      line: comment.original_line ?? comment.line,
      replies: all.filter((reply) => String(reply.in_reply_to_id) === String(comment.id) && reply.user?.login !== me).map((reply) => ({ author: reply.user?.login, at: reply.created_at, body: sanitizePrCommentBody(reply.body ?? "", { maxChars: 200 }) })),
      ...(classes.has(comment.id) && { class: classes.get(comment.id) }),
    };
    const previous = known.get(`${record.repo}#${record.comment}`);
    if (previous && JSON.stringify({ ...previous, at: undefined }) === JSON.stringify({ at: undefined, ...record })) continue;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
    written += 1;
  }
  console.log(`recorded ${written} of ${mine.length} comments of ${me} on ${flags.repo}#${pr}`);
  return 0;
}

const USAGE = "usage: lens-yield.mjs report [--projects <dir>] [--drafts <dir>] [--replies <file>] | replies <pr> --repo <owner/repo> [--classes <comment id>=<class>,...]";

function main(input) {
  const [command, ...args] = input;
  const { positional, flags, unknownFlags } = parseFlags(args, { boolean: [], value: ["projects", "drafts", "replies", "repo", "classes"] });
  if (unknownFlags.length) {
    console.error(USAGE);
    return 2;
  }
  if (command === "report") return report(flags);
  if (command === "replies") return replies(positional[0], flags);
  console.error(USAGE);
  return 2;
}

export function run() {
  try {
    exitAfterOutput(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`lens-yield: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

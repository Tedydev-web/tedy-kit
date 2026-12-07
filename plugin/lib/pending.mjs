import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMap } from "./project-map.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const slugOf = (text) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${String(date.getFullYear()).slice(2)}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

const capture = (command, args, cwd) => {
  try {
    const finalArgs = command === "git" ? [...SAFE_GIT_FLAGS, ...args] : args;
    return execFileSync(command, finalArgs, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000, env: scrubGitEnv(process.env) });
  } catch {
    return null;
  }
};

export function repoDirs(map) {
  const root = map.paths[0];
  const repos = (map.repos ?? []).filter((repo) => !repo.readonly).map((repo) => (isAbsolute(repo.path) ? repo.path : resolve(root, repo.path)));
  const seen = new Set();
  return [root, ...repos].filter((dir) => existsSync(dir)).filter((dir) => {
    const real = realpathSync(dir);
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}

function walk(folder, problems) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    problems.push(`${folder}: ${error.code ?? error.message}`);
    return [];
  }
  return entries
    .filter((entry) => !entry.name.startsWith("."))
    .flatMap((entry) => (entry.isDirectory() ? walk(join(folder, entry.name), problems) : entry.isFile() ? [join(folder, entry.name)] : []));
}

export function draftFiles(dirs, problems = []) {
  return dirs.flatMap((dir) => {
    const drafts = join(dir, "plans", "drafts");
    return existsSync(drafts) && lstatSync(drafts).isDirectory() ? walk(drafts, problems).sort() : [];
  });
}

const isRepoRoot = (dir) => capture("git", ["-C", dir, "rev-parse", "--show-toplevel"], dir)?.trim() === realpathSync(dir);

export function gitWaiting(dir) {
  const refs = capture("git", ["-C", dir, "for-each-ref", "refs/heads", "--format=%(refname)\t%(upstream:short)\t%(upstream:track)"], dir);
  if (refs === null || !isRepoRoot(dir)) return [];
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const checkedOut = new Set((capture("git", ["-C", dir, "worktree", "list", "--porcelain"], dir) ?? "").split("\n").filter((line) => line.startsWith("branch refs/heads/")).map((line) => line.slice("branch refs/heads/".length)));
  return refs.split("\n").filter(Boolean).flatMap((line) => {
    const [ref, upstream, track] = line.split("\t");
    const branch = ref.slice("refs/heads/".length);
    if (!(upstream && !track.includes("gone")) && !checkedOut.has(branch)) return [];
    const local = Number(capture("git", ["-C", dir, "rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"], dir) ?? 0);
    return local ? [`${branch}: ${plural(local, "commit")} on no remote`] : [];
  });
}

export function draftPrs(dir) {
  try {
    const out = execFileSync("gh", ["pr", "list", "--draft", "--author", "@me", "--limit", "100", "--json", "number,title,url"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000, env: scrubGitEnv(process.env) });
    return { items: JSON.parse(out).map((pr) => `#${pr.number} ${pr.title} ${pr.url}`) };
  } catch (error) {
    const reason = String(error.stderr ?? "").split("\n").find((line) => line.trim()) ?? error.message;
    return /not a git repository|no git remotes|none of the git remotes/i.test(reason) ? { items: [] } : { items: [], error: reason.trim() };
  }
}

export function archive(file, map) {
  const path = resolve(file);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`${file} is not a file`);
  const real = realpathSync(path);
  const plans = repoDirs(map).map((dir) => join(dir, "plans")).filter((dir) => existsSync(dir)).map((dir) => realpathSync(dir)).filter((root) => real.startsWith(root + sep)).sort((a, b) => b.length - a.length)[0];
  if (!plans) throw new Error(`${file} is not under plans/ of this project`);
  const inside = relative(plans, real);
  if (inside.startsWith(`archive${sep}`)) throw new Error(`${file} is already in plans/archive`);
  const to = join(plans, "archive", inside);
  if (existsSync(to)) throw new Error(`${to} is already archived; rename ${file} first`);
  mkdirSync(dirname(to), { recursive: true });
  renameSync(real, to);
  const log = join(plans, "archive", "MOVES.tsv");
  if (!existsSync(log)) writeFileSync(log, "from\tto\n");
  appendFileSync(log, `${real}\t${to}\n`);
  return to;
}

export function stub(map, action) {
  const slug = slugOf(action);
  if (!slug) throw new Error(`the action has no words: ${action}`);
  const dir = join(map.paths[0], "plans", "drafts");
  mkdirSync(dir, { recursive: true });
  let file = join(dir, `${stamp()}-${slug}.md`);
  for (let n = 2; existsSync(file); n += 1) file = join(dir, `${stamp()}-${slug}-${n}.md`);
  writeFileSync(file, `${action.trim()}\n`);
  return file;
}

export const clean = (text) => String(text).replace(/[\p{Cc}\p{Cf}`]/gu, " ").replace(/\s+/g, " ").trim();
export const clip = (text, size = 120) => {
  const value = clean(text);
  return value.length > size ? `${value.slice(0, size - 1)}…` : value;
};
export const MORE = "/tedy:pending lists them all";
const render = (groups, limit) => groups.filter(([, items]) => items.length).map(([title, items]) => `${title}:\n${items.slice(0, limit).map((item) => `- ${clean(item)}`).join("\n")}${items.length > limit ? `\n- … ${items.length - limit} more; ${MORE}` : ""}`).join("\n\n");

export function parseDraftDueDate(filePath, text = "") {
  const dueLine = /^due:\s*(20\d{2}-\d{2}-\d{2})\b/im.exec(text);
  if (dueLine) return dueLine[1];
  const base = basename(filePath, ".md");
  const isoInName = /^\d{6}-\d{4}-(20\d{2}-\d{2}-\d{2})\b/.exec(base);
  if (isoInName) return isoInName[1];
  const isoInBody = /^(20\d{2}-\d{2}-\d{2})\b/.exec(text.trim());
  if (isoInBody) return isoInBody[1];
  const ymdRaw = /^\d{6}-\d{4}-(\d{6})-/.exec(base)?.[1] ?? /^(\d{6})\s+[A-Za-z]/.exec(text.trim())?.[1];
  if (ymdRaw) {
    const yy = Number(ymdRaw.slice(0, 2));
    const mm = Number(ymdRaw.slice(2, 4));
    const dd = Number(ymdRaw.slice(4, 6));
    if (yy >= 26 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `20${String(yy).padStart(2, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  }
  return null;
}

function worktreeHiddenDrift(wtPath) {
  const raw = capture("git", ["-C", wtPath, "ls-files", "-v", "-z"], wtPath);
  if (!raw) return false;
  const sparse = capture("git", ["-C", wtPath, "config", "--bool", "core.sparseCheckout"], wtPath)?.trim() === "true";
  for (const entry of raw.split("\0")) {
    if (!entry || !/^[Shscrm] /.test(entry)) continue;
    if (sparse && entry.startsWith("S ")) continue;
    const rel = entry.slice(2);
    const headBlob = capture("git", ["-C", wtPath, "show", `HEAD:${rel}`], wtPath);
    if (headBlob === null) continue;
    try {
      if (readFileSync(join(wtPath, rel), "utf8") !== headBlob) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function worktreeHasAutostash(wtPath) {
  const rel = capture("git", ["-C", wtPath, "rev-parse", "--git-path", "MERGE_AUTOSTASH"], wtPath)?.trim();
  if (!rel) return false;
  const abs = resolve(wtPath, rel);
  try {
    return existsSync(abs) && readFileSync(abs, "utf8").trim().length > 0;
  } catch {
    return false;
  }
}

export function worktreeIssues(dir) {
  const raw = capture("git", ["-C", dir, "worktree", "list", "--porcelain"], dir);
  if (raw === null || !isRepoRoot(dir)) return [];
  const mainReal = realpathSync(dir);
  const issues = [];
  for (const block of raw.trim().split("\n\n")) {
    const lines = block.split("\n");
    const wtPath = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (!wtPath || !existsSync(wtPath)) continue;
    let wtReal = wtPath;
    try {
      wtReal = realpathSync(wtPath);
      if (wtReal === mainReal) continue;
    } catch {
      continue;
    }
    const liveRelease = process.env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release");
    const isLiveRelease = existsSync(liveRelease) && wtReal === realpathSync(liveRelease);
    const isDetached = lines.includes("detached");
    const dirty = (capture("git", ["-C", wtPath, "status", "--porcelain"], wtPath) ?? "").trim();
    const hiddenDrift = worktreeHiddenDrift(wtPath);
    const autostash = worktreeHasAutostash(wtPath);
    const reflogOnly = Number(capture("git", ["-C", wtPath, "rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"], wtPath)?.trim() ?? 0);
    if (isLiveRelease && !dirty && !hiddenDrift && !autostash && reflogOnly === 0) continue;
    const tags = [];
    if (isDetached) tags.push("detached HEAD");
    if (dirty) tags.push("dirty working tree");
    if (hiddenDrift) tags.push("hidden skip-worktree/assume-unchanged drift");
    if (autostash) tags.push("unapplied MERGE_AUTOSTASH");
    if (reflogOnly > 0) tags.push(`${reflogOnly} reflog_only commit${reflogOnly === 1 ? "" : "s"}`);
    if (tags.length) issues.push(`${wtPath} (${tags.join(", ")})`);
  }
  return issues;
}

export function waitingText(
  map,
  { offline = false, limit = Infinity, budgetMs = Infinity, clipReasons = false, today = new Date().toISOString().slice(0, 10), includeScheduled = false } = {},
) {
  const root = map.paths[0];
  const dirs = repoDirs(map);
  const deadline = Date.now() + budgetMs;
  const problems = [];
  const allDrafts = draftFiles(dirs, problems);
  const drafts = [];
  const scheduled = [];
  for (const file of allDrafts) {
    let sample = "";
    try {
      sample = readFileSync(file, "utf8").slice(0, 400);
    } catch {}
    const due = parseDraftDueDate(file, sample);
    if (due && due > today) scheduled.push(`${file} (due ${due})`);
    else drafts.push(file);
  }
  const unpushed = [];
  const wtWarnings = [];
  for (const dir of dirs) {
    if (Date.now() > deadline) {
      problems.push(`${relative(root, dir) || "."} git: skipped, the session-start time budget ran out`);
      continue;
    }
    for (const line of gitWaiting(dir)) unpushed.push(`${relative(root, dir) || "."} ${line}`);
    for (const wtLine of worktreeIssues(dir)) wtWarnings.push(wtLine);
  }
  const label = (dir) => relative(root, dir) || ".";
  const prs = offline ? [] : dirs.filter(isRepoRoot).map((dir) => ({ dir, ...draftPrs(dir) }));
  const unchecked = [...problems, ...prs.filter(({ error }) => error).map(({ dir, error }) => `${label(dir)} draft PRs: ${error}`)];
  const groups = [
    ["Drafts waiting on the user", drafts],
    ["Unpushed work", unpushed],
    ["Dirty or detached worktrees", wtWarnings],
    ["Draft PRs", prs.flatMap(({ dir, items }) => items.map((line) => `${label(dir)} ${line}`))],
    ...(includeScheduled ? [["Scheduled follow-ups (not yet due)", scheduled]] : []),
    ["Could not check", clipReasons ? unchecked.map((problem) => clip(problem)) : unchecked],
  ];
  return render(groups, limit);
}

function main([command, ...args]) {
  if (command === "--help" || command === "-h") {
    console.log('usage: pending.mjs list [--offline] [--all] | done <file under plans/> | stub "<action>"');
    return 0;
  }
  const resolved = resolveMap(process.cwd());
  if (!resolved) throw new Error(`no project map covers ${process.cwd()}; run /tedy:setup`);
  if (command === "list") {
    console.log(waitingText(resolved.map, { offline: args.includes("--offline"), includeScheduled: args.includes("--all") }) || "Nothing waits on the user.");
    return 0;
  }
  if (command === "done" && args[0]) {
    console.log(`archived: ${archive(args[0], resolved.map)}`);
    return 0;
  }
  if (command === "stub" && args.join(" ").trim()) {
    console.log(stub(resolved.map, args.join(" ")));
    return 0;
  }
  console.error('usage: pending.mjs list [--offline] | done <file under plans/> | stub "<action>"');
  return 2;
}

export function run() {
  try {
    exitAfterOutput(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`pending: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMap } from "./project-map.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { openRegularFileReadOnly } from "./hook-io.mjs";
import { assessPrMergeReadiness, sanitizePrCommentBody, stripHiddenHtmlComments } from "./pr-safety.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";
import { shortenHomePath } from "./shell-segments.mjs";

export { shortenHomePath };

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
  const root = resolve(map.paths[0]);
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

function unpublishedCounter(dir) {
  const listed = captureLarge(dir, ["rev-list", "--parents", "--branches", "--not", "--remotes"]);
  if (listed === null) return (branch) => Number(capture("git", ["-C", dir, "rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"], dir) ?? 0);
  const parentsOf = new Map(listed.split("\n").filter(Boolean).map((line) => line.split(" ")).map(([sha, ...parents]) => [sha, parents]));
  return (branch, tip) => {
    const seen = new Set();
    const queue = [tip];
    while (queue.length) {
      const sha = queue.pop();
      if (seen.has(sha) || !parentsOf.has(sha)) continue;
      seen.add(sha);
      queue.push(...parentsOf.get(sha));
    }
    return seen.size;
  };
}

export function gitWaiting(dir) {
  const refs = capture("git", ["-C", dir, "for-each-ref", "refs/heads", "--format=%(refname)\t%(upstream:short)\t%(upstream:track)\t%(objectname)"], dir);
  if (refs === null || !isRepoRoot(dir)) return [];
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const checkedOut = new Set((capture("git", ["-C", dir, "worktree", "list", "--porcelain"], dir) ?? "").split("\n").filter((line) => line.startsWith("branch refs/heads/")).map((line) => line.slice("branch refs/heads/".length)));
  const unpublished = unpublishedCounter(dir);
  return refs.split("\n").filter(Boolean).flatMap((line) => {
    const [ref, upstream, track, tip] = line.split("\t");
    const branch = ref.slice("refs/heads/".length);
    if (!(upstream && !track.includes("gone")) && !checkedOut.has(branch)) return [];
    const local = unpublished(branch, tip);
    return local ? [`${branch}: ${plural(local, "commit")} on no remote`] : [];
  });
}

const prBlocks = (pr) => assessPrMergeReadiness(pr).blockedReasons.filter((reason) => reason !== "draft" && reason !== "merge_state:DRAFT").join(", ");

export function formatDraftPrLine(pr) {
  const base = `#${pr.number} ${sanitizePrCommentBody(pr.title ?? "", { maxChars: 240 })} ${pr.url}`;
  const blocks = prBlocks(pr);
  return blocks ? `${base} [${blocks}]` : base;
}

export function draftPrs(dir) {
  try {
    const out = execFileSync(
      "gh",
      ["pr", "list", "--draft", "--author", "@me", "--limit", "100", "--json", "number,title,url,updatedAt,state,isDraft,mergeable,mergeStateStatus,reviewDecision,isCrossRepository,statusCheckRollup"],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000, env: scrubGitEnv(process.env) },
    );
    const prs = JSON.parse(out);
    return { items: prs.map(formatDraftPrLine), raw: prs };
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
export const stripHtmlComments = stripHiddenHtmlComments;

export function classifyPendingActionability(text = "", filePath = "") {
  const raw = stripHtmlComments(text);
  const name = basename(String(filePath ?? ""));
  const explicitBlocked = /^\s*(?:[-*]\s*)?blocked\s+by\s*:\s*(.+)$/im.exec(raw)?.[1]?.trim() ?? "";
  const explicitGated = /^\s*(?:[-*]\s*)?gated\s+by\s*:\s*(.+)$/im.exec(raw)?.[1]?.trim() ?? "";
  const hasStructuredCommentDraft = /-comments\.md$/i.test(name) && /^(?:#{1,3}\s|(?:Target|Anchor|Document|File|Node|Comment)\s*:)/im.test(raw);
  const isPublishDraft =
    /(?:^review-.*-line-comments\.md$|^pr-.*draft|^publish-)/i.test(name) ||
    hasStructuredCommentDraft ||
    /\[AP-[0-9a-f]{8}\]/i.test(raw);
  const gatedBy = explicitGated || (isPublishDraft ? "human approval" : "");
  const blockedBy = explicitBlocked;
  const category = blockedBy ? "blocked" : gatedBy ? "gated" : "ready";
  return { category, blockedBy, gatedBy, explicit: Boolean(explicitBlocked || explicitGated) };
}
export const MORE = "/tedy:pending lists them all";
const render = (groups, limit) => groups.filter(([, items]) => items.length).map(([title, items]) => `${title}:\n${items.slice(0, limit).map((item) => `- ${clean(item)}`).join("\n")}${items.length > limit ? `\n- … ${items.length - limit} more; ${MORE}` : ""}`).join("\n\n");

export function parseDraftDueDate(filePath, text = "") {
  const due = writtenDueDate(filePath, text);
  return due && !Number.isNaN(Date.parse(`${due}T00:00:00Z`)) ? due : null;
}

function writtenDueDate(filePath, text) {
  const body = stripHtmlComments(text);
  const dueLine = /^due:\s*(20\d{2}-\d{2}-\d{2})\b/im.exec(body);
  if (dueLine) return dueLine[1];
  const base = basename(filePath, ".md");
  const isoInName = /^\d{6}-\d{4}-(20\d{2}-\d{2}-\d{2})\b/.exec(base);
  if (isoInName) return isoInName[1];
  const isoInBody = /^(20\d{2}-\d{2}-\d{2})\b/.exec(body.trim());
  if (isoInBody) return isoInBody[1];
  const ymdRaw = /^\d{6}-\d{4}-(\d{6})-/.exec(base)?.[1] ?? /^(\d{6})\s+[A-Za-z]/.exec(body.trim())?.[1];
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

function resolveDefaultBaseRef(dir) {
  for (const candidate of ["origin/main", "origin/master", "main", "master"]) {
    const rev = capture("git", ["-C", dir, "rev-parse", "--verify", "--quiet", candidate], dir)?.trim();
    if (rev) return candidate;
  }
  return null;
}

const captureLarge = (dir, args, input) => {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
      cwd: dir,
      input,
      encoding: "latin1",
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      timeout: 5000,
      maxBuffer: 16 * 1024 * 1024,
      env: scrubGitEnv(process.env),
    });
  } catch {
    return null;
  }
};

function commitsOnTheSameFiles(dir, commits, mergeBase, branchHead) {
  const pairs = [[branchHead, mergeBase], ...commits].map((pair) => `${pair.join(" ")}\n`).join("");
  const listed = captureLarge(dir, ["diff-tree", "--stdin", "-r", "--raw", "--no-renames"], pairs);
  if (listed === null) return commits;
  const filesOf = new Map();
  let sha = "";
  for (const line of listed.split("\n")) {
    if (line.startsWith(":")) filesOf.set(sha, `${filesOf.get(sha) ?? ""}${line.slice(line.indexOf("\t"))}`);
    else sha = line;
  }
  const wanted = filesOf.get(branchHead);
  return wanted === undefined ? [] : commits.filter(([commit]) => filesOf.get(commit) === wanted);
}

function patchIdBetween(dir, from, to) {
  const patch = captureLarge(dir, ["diff-tree", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", from, to]);
  return patch && captureLarge(dir, ["patch-id", "--verbatim"], patch)?.split(" ")[0];
}

function isSquashMergedReadOnly(dir, branchHead, baseRef) {
  if (!branchHead || !baseRef) return false;
  const mergeBase = capture("git", ["-C", dir, "merge-base", baseRef, branchHead], dir)?.trim();
  if (!mergeBase) return false;
  if (mergeBase === branchHead) return false;
  const baseCommits = (capture("git", ["-C", dir, "rev-list", "--parents", "--max-count=50", `${mergeBase}..${baseRef}`], dir) ?? "")
    .split("\n")
    .map((line) => line.trim().split(" ").slice(0, 2))
    .filter(([, parent]) => parent);
  const candidates = baseCommits.length ? commitsOnTheSameFiles(dir, baseCommits, mergeBase, branchHead) : [];
  if (!candidates.length) return false;
  const branchPatchId = patchIdBetween(dir, mergeBase, branchHead);
  return Boolean(branchPatchId) && candidates.some(([commit, parent]) => patchIdBetween(dir, parent, commit) === branchPatchId);
}

function isAncestorReadOnly(dir, headSha, baseRef) {
  if (!headSha || !baseRef) return false;
  try {
    execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, "merge-base", "--is-ancestor", headSha, baseRef], {
      cwd: dir,
      stdio: "ignore",
      timeout: 3000,
      env: scrubGitEnv(process.env),
    });
    return true;
  } catch {
    return false;
  }
}

const TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024;
const ACTIVE_TRANSCRIPT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function readTailText(filePath, maxBytes = TRANSCRIPT_TAIL_BYTES) {
  let fd;
  try {
    const opened = openRegularFileReadOnly(filePath);
    fd = opened.fd;
    const size = opened.stat.size;
    if (size <= 0) return "";
    const len = Math.min(size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function discoverActiveTranscriptPaths(now = Date.now()) {
  const candidates = [];
  const cutoff = now - ACTIVE_TRANSCRIPT_WINDOW_MS;
  const roots = [
    process.env.TEDY_TRANSCRIPTS_DIR,
    process.env.TEDY_CLAUDE_PROJECTS_DIR || join(homedir(), ".claude", "projects"),
    join(homedir(), ".gemini", "antigravity", "brain"),
  ].filter((d) => typeof d === "string" && d && existsSync(d));
  const pushIfRecent = (abs) => {
    try {
      const st = statSync(abs);
      if (st.isFile() && st.mtimeMs >= cutoff) candidates.push({ abs, mtimeMs: st.mtimeMs });
    } catch {
      return;
    }
  };
  for (const root of roots) {
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const sub = join(root, entry.name);
        if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          pushIfRecent(sub);
        } else if (entry.isDirectory()) {
          const agyLog = join(sub, ".system_generated", "logs", "transcript.jsonl");
          if (existsSync(agyLog)) pushIfRecent(agyLog);
          try {
            for (const child of readdirSync(sub, { withFileTypes: true })) {
              if (child.isFile() && child.name.endsWith(".jsonl")) pushIfRecent(join(sub, child.name));
            }
          } catch {
            continue;
          }
        }
      }
    } catch {
      continue;
    }
  }
  return candidates
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 12)
    .map((c) => c.abs);
}

function readTranscriptPinTargets(transcriptPaths) {
  const list = transcriptPaths === undefined ? discoverActiveTranscriptPaths() : Array.isArray(transcriptPaths) ? transcriptPaths : [];
  const chunks = [];
  for (const p of list) {
    if (typeof p !== "string" || !p || !existsSync(p)) continue;
    const text = readTailText(p, TRANSCRIPT_TAIL_BYTES);
    if (text) chunks.push(text);
  }
  return chunks;
}

function mentionsPathWithBoundary(haystack, targetPath) {
  if (!haystack || !targetPath) return false;
  const trimmed = targetPath.replace(/[\\/]+$/, "");
  if (!trimmed) return false;
  let from = 0;
  for (;;) {
    const idx = haystack.indexOf(trimmed, from);
    if (idx === -1) return false;
    const prev = idx > 0 ? haystack[idx - 1] : "";
    const next = idx + trimmed.length < haystack.length ? haystack[idx + trimmed.length] : "";
    const leftOk = !prev || /[\s"'`=:(,[{]/.test(prev) || haystack.slice(Math.max(0, idx - 7), idx) === "file://";
    const rightOk = !next || /[\s"'`,;)}\]\\/?#]/.test(next);
    if (leftOk && rightOk) return true;
    from = idx + 1;
  }
}

export function auditWorktrees(dir, { baseRef = null, transcriptPaths, deadline = Infinity, leftOut = [] } = {}) {
  const raw = capture("git", ["-C", dir, "worktree", "list", "--porcelain"], dir);
  if (raw === null || !isRepoRoot(dir)) return [];
  const mainReal = realpathSync(dir);
  const resolvedBase = baseRef ?? resolveDefaultBaseRef(dir);
  const transcriptContents = readTranscriptPinTargets(transcriptPaths);
  const liveRelease = process.env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release");
  const liveReleaseReal = existsSync(liveRelease) ? realpathSync(liveRelease) : null;
  const records = [];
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
    if (Date.now() > deadline) {
      leftOut.push(wtPath);
      continue;
    }
    const branchLine = lines.find((l) => l.startsWith("branch refs/heads/"));
    const branch = branchLine ? branchLine.slice("branch refs/heads/".length) : null;
    const head = lines.find((l) => l.startsWith("HEAD "))?.slice("HEAD ".length)?.trim() || null;
    const isLiveRelease = Boolean(liveReleaseReal && wtReal === liveReleaseReal);
    const isDetached = lines.includes("detached");
    const locked = lines.some((l) => l === "locked" || l.startsWith("locked "));
    const statusRaw = capture("git", ["-C", wtPath, "status", "--porcelain"], wtPath);
    const reflogRaw = capture("git", ["-C", wtPath, "rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"], wtPath);
    const probeFailed = statusRaw === null || reflogRaw === null;
    const dirty = statusRaw !== null && Boolean(statusRaw.trim());
    const hiddenDrift = worktreeHiddenDrift(wtPath);
    const autostash = worktreeHasAutostash(wtPath);
    const reflogOnly = reflogRaw !== null ? Number(reflogRaw.trim() || 0) : 0;
    const merged = Boolean(!isLiveRelease && branch && head && resolvedBase && isAncestorReadOnly(dir, head, resolvedBase));
    const squashMerged = Boolean(!isLiveRelease && !merged && branch && head && resolvedBase && isSquashMergedReadOnly(dir, head, resolvedBase));
    const transcriptPinned = transcriptContents.some((txt) => mentionsPathWithBoundary(txt, wtPath) || mentionsPathWithBoundary(txt, wtReal));
    const safeToPrune =
      !isLiveRelease &&
      !locked &&
      !probeFailed &&
      !dirty &&
      !hiddenDrift &&
      !autostash &&
      reflogOnly === 0 &&
      !transcriptPinned &&
      (merged || squashMerged);
    records.push({
      path: wtPath,
      realPath: wtReal,
      branch,
      head,
      isLiveRelease,
      isDetached,
      locked,
      probeFailed,
      dirty,
      hiddenDrift,
      autostash,
      reflogOnly,
      merged,
      squashMerged,
      transcriptPinned,
      safeToPrune,
    });
  }
  return records;
}

function isCleanLiveReleaseWorktree(wt) {
  return Boolean(wt.isLiveRelease && !wt.dirty && !wt.hiddenDrift && !wt.autostash && wt.reflogOnly === 0 && !wt.probeFailed);
}

function worktreeHazardTags(wt, { includeSafeTag = false } = {}) {
  const tags = [];
  if (wt.isDetached) tags.push("detached HEAD");
  if (wt.locked) tags.push("locked");
  if (wt.probeFailed) tags.push("probe failed");
  if (wt.dirty) tags.push("dirty working tree");
  if (wt.hiddenDrift) tags.push("hidden skip-worktree/assume-unchanged drift");
  if (wt.autostash) tags.push("unapplied MERGE_AUTOSTASH");
  if (wt.reflogOnly > 0) tags.push(`${wt.reflogOnly} reflog_only commit${wt.reflogOnly === 1 ? "" : "s"}`);
  if (wt.squashMerged) tags.push("squash-merged");
  if (wt.transcriptPinned) tags.push("transcript-pinned");
  if (includeSafeTag && wt.safeToPrune) tags.push("safe-to-prune");
  return tags;
}

export function worktreeIssues(dir, opts = {}) {
  const issues = [];
  for (const wt of auditWorktrees(dir, opts)) {
    if (isCleanLiveReleaseWorktree(wt)) continue;
    const tags = worktreeHazardTags(wt, { includeSafeTag: true });
    if (tags.length) issues.push(`${wt.path} (${tags.join(", ")})`);
  }
  return issues;
}

export function headlineOf(text, file) {
  if (file.endsWith(".html")) return { headline: clean(text.match(/<title>([^<]*)/i)?.[1] ?? ""), oneLine: false };
  if (!/\.(?:md|txt)$/.test(file)) return { headline: "", oneLine: false };
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, "");
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  return { headline: clean((lines[0] ?? "").replace(/^(?:#{1,6}|>|[-*])\s+/, "")), oneLine: lines.length === 1 && !lines[0].startsWith("#") };
}

export function collectPendingSummary(
  map,
  { offline = false, budgetMs = Infinity, clipReasons = false, today = new Date().toISOString().slice(0, 10), includeScheduled = false, nowMs = Date.now(), home = homedir() } = {},
) {
  const root = map.paths[0];
  const dirs = repoDirs(map);
  const deadline = Date.now() + budgetMs;
  const problems = [];
  const allDrafts = draftFiles(dirs, problems);
  const drafts = [];
  const agingDrafts = [];
  const scheduled = [];
  for (const file of allDrafts) {
    let sample = "";
    let ageDays = 0;
    let mtimeMs = 0;
    try {
      sample = stripHtmlComments(readFileSync(file, "utf8")).slice(0, 600);
      mtimeMs = statSync(file).mtimeMs;
      ageDays = Math.max(0, Math.floor((nowMs - mtimeMs) / 86_400_000));
    } catch {}
    const due = parseDraftDueDate(file, sample);
    if (due && due > today) {
      scheduled.push({ path: file, displayPath: shortenHomePath(file, home), due });
      continue;
    }
    const actionability = classifyPendingActionability(sample, file);
    const entry = {
      path: file,
      mtimeMs,
      due,
      ...headlineOf(sample, file),
      displayPath: shortenHomePath(file, home),
      ageDays,
      aging: ageDays >= 3,
      ...actionability,
    };
    drafts.push(entry);
    if (entry.aging) agingDrafts.push(entry);
  }
  const unpushed = [];
  const hazardousWorktrees = [];
  const safeToPruneWorktrees = [];
  for (const dir of dirs) {
    if (Date.now() > deadline) {
      problems.push(`${relative(root, dir) || "."} git: skipped, the session-start time budget ran out`);
      continue;
    }
    for (const line of gitWaiting(dir)) unpushed.push(`${relative(root, dir) || "."} ${line}`);
    const leftOut = [];
    for (const wt of auditWorktrees(dir, { deadline, leftOut })) {
      if (isCleanLiveReleaseWorktree(wt)) continue;
      if (wt.safeToPrune) {
        const kind = wt.squashMerged ? "squash-merged" : "merged";
        safeToPruneWorktrees.push({
          path: wt.path,
          displayPath: shortenHomePath(wt.path, home),
          branch: wt.branch,
          detail: `${wt.path} (${kind}, safe-to-prune)`,
        });
        continue;
      }
      const tags = worktreeHazardTags(wt);
      if (tags.length) {
        hazardousWorktrees.push({
          path: wt.path,
          displayPath: shortenHomePath(wt.path, home),
          branch: wt.branch,
          tags,
          detail: `${wt.path} (${tags.join(", ")})`,
        });
      }
    }
    if (leftOut.length) problems.push(`${relative(root, dir) || "."} worktrees: ${leftOut.length} not checked, the session-start time budget ran out`);
  }
  const label = (dir) => relative(root, dir) || ".";
  const prs = offline ? [] : dirs.filter(isRepoRoot).map((dir) => ({ dir, ...draftPrs(dir) }));
  const draftPrLines = prs.flatMap(({ dir, items }) => items.map((line) => `${label(dir)} ${line}`));
  const prItems = prs.flatMap(({ dir, raw }) => (raw ?? []).map((pr) => ({ dir, number: pr.number, title: sanitizePrCommentBody(pr.title ?? "", { maxChars: 240 }), url: pr.url, blocks: prBlocks(pr), updatedMs: Date.parse(pr.updatedAt) || 0 })));
  const rawUnchecked = [...problems, ...prs.filter(({ error }) => error).map(({ dir, error }) => `${label(dir)} draft PRs: ${error}`)];
  const unchecked = clipReasons ? rawUnchecked.map((problem) => clip(problem)) : rawUnchecked;
  const hiddenScheduledCount = includeScheduled ? 0 : scheduled.length;
  const footer = hiddenScheduledCount > 0 ? `Hidden: ${hiddenScheduledCount} scheduled (--all)` : "";
  return {
    drafts,
    agingDrafts,
    scheduled,
    hiddenScheduledCount,
    unpushed,
    hazardousWorktrees,
    safeToPruneWorktrees,
    draftPrs: draftPrLines,
    prItems,
    unchecked,
    footer,
  };
}

export function formatPendingSummary(summary, { limit = Infinity, includeScheduled = false } = {}) {
  const draftLines = (summary?.drafts ?? []).map((d) => {
    const tags = [];
    if (d.blockedBy) tags.push(`blocked by: ${d.blockedBy}`);
    if (d.gatedBy) tags.push(`gated by: ${d.gatedBy}`);
    return tags.length ? `${d.path} (${tags.join("; ")})` : d.path;
  });
  const groups = [
    ["Drafts waiting on the user", draftLines],
    ["Unpushed work", summary?.unpushed ?? []],
    ["Dirty or detached worktrees", (summary?.hazardousWorktrees ?? []).map((w) => w.detail)],
    ["Safe-to-prune worktrees", (summary?.safeToPruneWorktrees ?? []).map((w) => w.detail)],
    ["Draft PRs", summary?.draftPrs ?? []],
    ...(includeScheduled ? [["Scheduled follow-ups (not yet due)", (summary?.scheduled ?? []).map((s) => `${s.path} (due ${s.due})`)]] : []),
    ["Could not check", summary?.unchecked ?? []],
  ];
  const body = render(groups, limit);
  if (summary?.footer) return body ? `${body}\n\n${summary.footer}` : summary.footer;
  return body;
}

export function waitingText(
  map,
  { offline = false, limit = Infinity, budgetMs = Infinity, clipReasons = false, today = new Date().toISOString().slice(0, 10), includeScheduled = false } = {},
) {
  const summary = collectPendingSummary(map, { offline, budgetMs, clipReasons, today, includeScheduled });
  return formatPendingSummary(summary, { limit, includeScheduled });
}

function archivedBefore(file, map) {
  const path = resolve(file);
  if (existsSync(path)) return null;
  const plans = repoDirs(map).map((dir) => join(dir, "plans")).filter((dir) => existsSync(dir)).flatMap((dir) => [dir, realpathSync(dir)]).find((dir) => path.startsWith(dir + sep));
  const to = plans && join(plans, "archive", relative(plans, path));
  return to && existsSync(to) && statSync(to).isFile() ? to : null;
}

async function main([command, ...args]) {
  if (command === "--help" || command === "-h") {
    console.log('usage: pending.mjs list [--offline] [--all] | done <file under plans/> | stub "<action>"');
    return 0;
  }
  const resolved = resolveMap(process.cwd());
  if (!resolved) throw new Error(`no project map covers ${process.cwd()}; run /tedy:setup`);
  if (command === "list") {
    const { worksText } = await import("./pending-works.mjs");
    console.log(worksText(resolved.map, { offline: args.includes("--offline"), all: args.includes("--all") }) || "Nothing waits on the user.");
    return 0;
  }
  if (command === "done" && args[0]) {
    const before = archivedBefore(args[0], resolved.map);
    console.log(before ? `already archived: ${before}` : `archived: ${archive(args[0], resolved.map)}`);
    return 0;
  }
  if (command === "stub" && args.join(" ").trim()) {
    console.log(stub(resolved.map, args.join(" ")));
    return 0;
  }
  console.error('usage: pending.mjs list [--offline] [--all] | done <file under plans/> | stub "<action>"');
  return 2;
}

export async function run() {
  try {
    exitAfterOutput(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(`pending: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

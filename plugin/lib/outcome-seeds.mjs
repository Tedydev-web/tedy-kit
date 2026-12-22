import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { draftFiles } from "./pending.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const hour = 3600000;
const horizon = 72 * hour;

export function seed(key, kind, facts) {
  const group = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return { group, split: parseInt(group[0], 16) < 8 ? "train" : "heldout", kind, ...facts };
}

export function draftAge(dirs, now) {
  const errors = [];
  const seen = new Set();
  let overdue = 0;
  let oldestDays = null;
  for (const file of draftFiles(dirs, errors)) {
    try {
      const { dev, ino, mtimeMs } = statSync(file);
      const id = dev + ":" + ino;
      if (seen.has(id)) continue;
      seen.add(id);
      const days = (now - mtimeMs) / (24 * hour);
      if (days > 14) overdue++;
      oldestDays = Math.max(oldestDays ?? 0, Math.floor(days));
    } catch {
      errors.push("stat");
    }
  }
  return { count: seen.size, overdue, oldestDays, unreadable: errors.length };
}

export function localHistory(dir, since) {
  const git = args => execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    env: scrubGitEnv(), encoding: "utf8", timeout: 5000, maxBuffer: 8_000_000, stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    const branches = git(["for-each-ref", "--format=%(refname)", "refs/heads/main", "refs/heads/master"]).trim().split("\n");
    const ref = branches.find(b => b === "refs/heads/main") ?? branches.find(b => b === "refs/heads/master");
    if (!ref) return null;
    const sinceArgs = Number.isFinite(since) && since > horizon ? ["--since=" + new Date(since - horizon).toISOString()] : [];
    const raw = git(["log", ref, "--first-parent", "--no-ext-diff", "--no-textconv", "--max-count=1001",
      ...sinceArgs, "-z", "--format=%x00%H%x00%ct%x00%B", "--name-only"]);
    const commits = raw.split(/\0(?=[a-f0-9]{40,64}\0\d+\0)/).slice(1).map(record => {
      const [sha, seconds, message, ...names] = record.split("\0");
      return { sha, at: Number(seconds) * 1000, message, files: names.map(f => f.replace(/^\n/, "")).filter(Boolean) };
    });
    return commits.length > 1000 ? null : commits;
  } catch {
    return null;
  }
}

export function historySignals(histories, since, now) {
  const parents = new Map();
  const signals = new Map();
  for (const history of histories) {
    if (!history) continue;
    const recent = new Map();
    for (const { sha, at, message, files } of [...history].reverse()) {
      if (at >= now) continue;
      const target = message.match(/^This reverts commit ([a-f0-9]{40,64})\b/im)?.[1];
      const title = message.replace(/^Merge pull request [^\n]+\n\s*/, "").split("\n")[0];
      const revert = target || /^(?:Revert "|revert(?:\([^)]*\))?!?:)/i.test(title);
      const fix = !revert && /^fix(?:\([^)]*\))?!?:/i.test(title);
      const linked = message.match(/^Fixes:\s*([a-f0-9]{7,64})\b/im)?.[1];
      let origin = target;
      let basis = target ? "trailer" : "subject";
      if (fix || linked) {
        const possible = linked ? history.filter(c => c.sha.startsWith(linked)) : files.map(f => recent.get(f)).filter(Boolean);
        const candidates = possible.filter(c => c.at <= at && at - c.at <= horizon && c.sha !== sha);
        if (!revert && (!linked || possible.length === 1)) {
          origin = candidates.sort((a, b) => b.at - a.at)[0]?.sha;
          basis = linked ? "trailer" : "same-file";
        }
      }
      if (origin && origin !== sha) parents.set(sha, origin);
      if (at >= since && (revert || origin)) {
        signals.set(sha, { kind: revert ? "revert" : "fix-forward-candidate", basis });
      }
      for (const file of files) recent.set(file, { sha, at });
    }
  }
  const groups = new Map();
  for (const sha of parents.keys()) {
    const path = new Set();
    let cursor = sha;
    while (parents.has(cursor) && !path.has(cursor) && !groups.has(cursor)) {
      path.add(cursor);
      cursor = parents.get(cursor);
    }
    const root = groups.get(cursor) ?? cursor;
    for (const item of path) groups.set(item, root);
  }
  const rows = [...signals].map(([sha, { kind, basis }]) => seed("git:" + (groups.get(sha) ?? sha), kind, { basis }));
  return { rows, groups, missing: histories.filter(h => !h).length };
}

export function gateCounts(rows, now) {
  if (!rows) return null;
  return ["git-gate", "reviewer-gate", "profile-guard-gate"].map(hook => ({
    hook, denials: rows.filter(r => r.hook === hook && r.decision === "deny" && Date.parse(r.at) < now).length, falsePositives: null,
  }));
}

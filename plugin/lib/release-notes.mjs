import { execFileSync } from "node:child_process";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
const CONVENTIONAL = /^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;
const RANK = { patch: 0, minor: 1, major: 2 };
const GROUPS = [["breaking", "Breaking:"], ["feat", "Features:"], ["fix", "Fixes:"], ["other", "Other:"]];

export const versionOf = (tag) => tag.replace(/^v/, "").split(".").map(Number);

export function previousTag(repo, tag, ref = "HEAD") {
  try {
    return git(repo, "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--exclude", tag, ref);
  } catch {
    return null;
  }
}

function classify(subject, body) {
  const match = subject.match(CONVENTIONAL);
  if (!match) return { group: "other", line: subject };
  const [, type, scope, bang, description] = match;
  if (type === "build" && /^release /.test(description)) return null;
  const line = scope ? `${scope}: ${description}` : description;
  if (bang || /^BREAKING[ -]CHANGE:/m.test(body)) return { group: "breaking", line };
  return { group: type === "feat" || type === "fix" ? type : "other", line };
}

export function releaseNotes(repo, tag, ref = "HEAD") {
  const previous = previousTag(repo, tag, ref);
  const range = previous ? `${previous}..${ref}` : ref;
  const raw = git(repo, "log", "--reverse", "--format=%s%x1f%b%x1e", range);
  const entries = raw.split("\x1e").map((record) => record.trim()).filter(Boolean).map((record) => classify(...record.split("\x1f"))).filter(Boolean);
  const lines = [tag, ""];
  for (const [group, header] of GROUPS) {
    const items = entries.filter((entry) => entry.group === group);
    if (items.length) lines.push(header, ...items.map((entry) => `- ${entry.line}`), "");
  }
  const level = entries.some((entry) => entry.group === "breaking") ? "major" : entries.some((entry) => entry.group === "feat") ? "minor" : "patch";
  return { previous, level, text: lines.join("\n") };
}

export function semverWarning(previous, tag, level) {
  if (!previous) return null;
  const [a, b] = [versionOf(previous), versionOf(tag)];
  const actual = b[0] > a[0] ? "major" : b[1] > a[1] ? "minor" : "patch";
  const needed = a[0] === 0 && level === "major" ? "minor" : level;
  if (RANK[actual] >= RANK[needed]) return null;
  return `warn: ${tag} is a ${actual} release, but the commits since ${previous} hold ${level === "major" ? "breaking changes" : "features"}; the tag stays as given`;
}

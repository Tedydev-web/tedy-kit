import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

const MANIFEST = "overrides.json";
const MARKERS = /^(?:<{7}|>{7}) /m;

export const blobHash = (content) => {
  const bytes = Buffer.from(content);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
};

function cleanPath(rel) {
  const clean = normalize(rel ?? "");
  if (!rel || isAbsolute(rel) || clean.startsWith("..")) throw new Error(`${rel}: give a relative path inside the profile`);
  return clean;
}

export function readPins(dir) {
  const file = join(dir, MANIFEST);
  if (!existsSync(file)) return {};
  let pins;
  try {
    pins = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: not valid JSON (${error.message})`);
  }
  if (!pins || typeof pins !== "object" || Array.isArray(pins)) throw new Error(`${file}: must be a JSON object of path to base`);
  return pins;
}

function writePin(dir, rel, base) {
  const pins = { ...readPins(dir), [rel]: { blob: base.blob, ...(base.commit && { commit: base.commit }) } };
  const sorted = Object.fromEntries(Object.keys(pins).sort().map((key) => [key, pins[key]]));
  writeFileSync(join(dir, MANIFEST), `${JSON.stringify(sorted, null, 2)}\n`);
}

function kitGit(shared, rel) {
  const run = (...args) => execFileSync("git", ["-C", shared, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
  try {
    run("ls-files", "--error-unmatch", "--", rel);
    return run;
  } catch {
    return null;
  }
}

function override(rel, { dir, shared }) {
  const clean = cleanPath(rel);
  const mine = join(dir, clean);
  const kit = join(shared, clean);
  if (!existsSync(mine) || !existsSync(kit)) throw new Error(`${clean} is not an override: it needs both ${mine} and ${kit}`);
  return { rel: clean, mine, kit };
}

const backupOf = (rel, stateDir) => join(stateDir, "override-rebase", rel);
const nameOf = (rel) => `\`profile.mjs pin ${rel}\``;
const unpinned = (rel) => `no base recorded; run ${nameOf(rel)} after checking it`;
const newer = (rel, commit) => `the base of ${rel} is kit commit ${commit.slice(0, 7)}, which this plugin checkout does not hold; update the plugin here before a rebase or a pin, because a pin here would move the shared base back`;

function holds(run, commit) {
  try {
    run("merge-base", "--is-ancestor", commit, "HEAD");
    return true;
  } catch {
    return false;
  }
}

const markersIn = (rel) => `${rel} holds conflict markers, which models would read as text; resolve them, then run \`profile.mjs rebase ${rel}\` or ${nameOf(rel)}`;

export function overrideStatus(paths, opts) {
  const pins = readPins(opts.dir);
  return paths.map((path) => {
    const { rel, mine, kit } = override(path, opts);
    if (MARKERS.test(readFileSync(mine, "utf8"))) return { path: rel, status: "conflict", detail: markersIn(rel) };
    const base = pins[rel];
    if (!base) return { path: rel, status: "unpinned", detail: unpinned(rel) };
    if (blobHash(readFileSync(kit)) === base.blob) return { path: rel, status: "ok", detail: `unchanged since its base ${base.blob.slice(0, 7)}` };
    const run = kitGit(opts.shared, rel);
    if (!run) return { path: rel, status: "stale", detail: `the kit file changed since its base, and the plugin is no git checkout to say how; compare the two by hand, then run ${nameOf(rel)}` };
    if (!base.commit) return { path: rel, status: "stale", detail: `the kit file changed since its base, which was pinned outside a git checkout; compare the two by hand, then run ${nameOf(rel)}` };
    if (!holds(run, base.commit)) return { path: rel, status: "stale", detail: newer(rel, base.commit) };
    const commits = run("log", "--format=%h %s", `${base.commit}..HEAD`, "--", rel).trim().split("\n").filter(Boolean);
    if (!commits.length) return { path: rel, status: "stale", detail: `the kit file differs from its base in no kit commit, so the plugin checkout has an uncommitted edit; compare the two by hand, then run ${nameOf(rel)}` };
    return { path: rel, status: "stale", detail: `the kit file changed since its base in ${commits.join(", ")}; run \`profile.mjs rebase ${rel}\`` };
  });
}

function currentBase(rel, kit, shared) {
  const blob = blobHash(readFileSync(kit));
  const run = kitGit(shared, rel);
  let commit = null;
  try {
    if (run && run("rev-parse", `HEAD:./${rel}`).trim() === blob) commit = run("rev-parse", "HEAD").trim();
  } catch {
    commit = null;
  }
  return { blob, commit };
}

export function pinOverride(path, { dir, shared, stateDir }) {
  const { rel, mine, kit } = override(path, { dir, shared });
  if (MARKERS.test(readFileSync(mine, "utf8"))) throw new Error(markersIn(rel));
  const recorded = readPins(dir)[rel]?.commit;
  const run = kitGit(shared, rel);
  if (recorded && run && !holds(run, recorded)) throw new Error(newer(rel, recorded));
  const base = currentBase(rel, kit, shared);
  writePin(dir, rel, base);
  rmSync(backupOf(rel, stateDir), { force: true });
  return { rel, ...base };
}

function mergeFile(ours, base, theirs, label) {
  const work = mkdtempSync(join(tmpdir(), "tedy-rebase-"));
  try {
    const files = { ours: join(work, "ours"), base: join(work, "base"), theirs: join(work, "theirs") };
    writeFileSync(files.ours, ours);
    writeFileSync(files.base, base);
    writeFileSync(files.theirs, theirs);
    const result = spawnSync("git", ["merge-file", "-p", "-L", "override", "-L", "base", "-L", label, files.ours, files.base, files.theirs], { encoding: "utf8" });
    if (result.status === null || result.status > 127) throw new Error(`git merge-file failed: ${result.stderr || result.error?.message}`);
    return { text: result.stdout, conflicts: result.status };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function rebaseOverride(path, { dir, shared, stateDir }) {
  const { rel, mine, kit } = override(path, { dir, shared });
  let ours = readFileSync(mine, "utf8");
  if (MARKERS.test(ours)) throw new Error(markersIn(rel));
  const base = readPins(dir)[rel];
  if (!base) throw new Error(`${unpinned(rel)}; rebase never guesses a base`);
  const run = kitGit(shared, rel);
  if (!run) throw new Error(`rebase of ${rel} needs the plugin's git checkout; compare the two by hand, then run ${nameOf(rel)}`);
  if (!base.commit) throw new Error(`the base of ${rel} has no kit commit, because it was pinned outside a git checkout; compare the two by hand, then run ${nameOf(rel)}`);
  if (!holds(run, base.commit)) throw new Error(newer(rel, base.commit));
  const commits = run("rev-list", "--reverse", `${base.commit}..HEAD`, "--", rel).trim().split("\n").filter(Boolean);
  const backup = backupOf(rel, stateDir);
  if (!commits.length) {
    rmSync(backup, { force: true });
    return { status: "current", rel };
  }
  if (!existsSync(backup)) {
    mkdirSync(dirname(backup), { recursive: true });
    writeFileSync(backup, ours);
  }
  let previous = run("cat-file", "blob", base.blob);
  const applied = [];
  for (const [index, commit] of commits.entries()) {
    const theirs = run("show", `${commit}:./${rel}`);
    const short = commit.slice(0, 7);
    const merged = mergeFile(ours, previous, theirs, `kit@${short}`);
    ours = merged.text;
    writeFileSync(mine, ours);
    writePin(dir, rel, { blob: blobHash(theirs), commit });
    previous = theirs;
    const subject = run("log", "-1", "--format=%s", commit).trim();
    if (merged.conflicts) return { status: "conflict", rel, file: mine, at: short, subject, applied, remaining: commits.length - index - 1 };
    applied.push(`${short} ${subject}`);
  }
  rmSync(backup, { force: true });
  return { status: "clean", rel, applied };
}

export function resolveRebase(path, choice, target, { dir, shared, stateDir }) {
  const { rel, mine, kit } = override(path, { dir, shared });
  const backup = backupOf(rel, stateDir);
  if (!existsSync(backup)) throw new Error(`no rebase of ${rel} is in progress`);
  if (choice === "fork") {
    const name = cleanPath(target);
    if (existsSync(join(shared, name))) throw new Error(`${name}: a kit file shadows it, so it would be an override again; pick another name`);
    if (existsSync(join(dir, name))) throw new Error(`${join(dir, name)} already exists`);
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), readFileSync(backup));
    return `copied your pre-rebase ${rel} to ${join(dir, name)}; no kit file shadows ${name}, so no skill reads it until one is pointed at it, and doctor never compares it. ${rel} is still mid-rebase: pick keep-old, use-upstream or edit-overlay for it`;
  }
  if (choice === "keep-old") writeFileSync(mine, readFileSync(backup));
  else if (choice === "use-upstream") writeFileSync(mine, readFileSync(kit));
  else throw new Error(`${choice}: resolve with keep-old, use-upstream or fork <new-path>; for edit-overlay, edit the file and run the rebase again`);
  const base = pinOverride(rel, { dir, shared, stateDir });
  return `${choice === "keep-old" ? "kept your file as it was before the rebase" : "took the kit file"} and pinned ${rel} to ${base.blob.slice(0, 7)}`;
}

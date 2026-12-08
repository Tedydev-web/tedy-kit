import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { slugOf, stamp } from "./pending.mjs";
import { resolveMap } from "./project-map.mjs";
import { secretShaped } from "./public-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const REQUIRED_HANDOFF_SECTIONS = [
  "Settled Decisions",
  "Tried and Failed",
  "Live Git and PR State",
  "First Safe Step",
  "Artifact Pointers",
];

function tryGit(cwd, ...args) {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 4000,
      env: scrubGitEnv(process.env),
    }).trim();
  } catch {
    return "";
  }
}

export function captureLiveGitState(cwd = process.cwd()) {
  const top = tryGit(cwd, "rev-parse", "--show-toplevel");
  if (!top) return [`- Working directory: \`${cwd}\` (not a git repository)`];
  const branch = tryGit(top, "branch", "--show-current") || `DETACHED@${tryGit(top, "rev-parse", "--short", "HEAD")}`;
  const headShort = tryGit(top, "rev-parse", "--short=12", "HEAD");
  const head = tryGit(top, "log", "-1", "--format=%h %s");
  const dirty = tryGit(top, "status", "--porcelain").split("\n").filter(Boolean);
  const wts = tryGit(top, "worktree", "list").split("\n").filter(Boolean);
  return [
    `- Repo root: \`${top}\``,
    `- Active branch: \`${branch}\` (${head || "no commits"})`,
    ...(headShort ? [`- Head SHA: \`${headShort}\``] : []),
    `- Working tree: ${dirty.length ? `${dirty.length} modified/untracked path(s)` : "clean"}`,
    `- Worktrees (${wts.length}): ${wts.map((w) => `\`${w.replace(/\s+/g, " ")}\``).join("; ")}`,
  ];
}

function extractHandoffSection(text, heading) {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  const re = new RegExp(`^##\\s+${heading.replace(/\s+/g, "\\s+")}\\s*$`, "im");
  const m = re.exec(raw);
  if (!m) return "";
  const after = raw.slice(m.index + m[0].length);
  const nextIdx = after.search(/^##\s+/m);
  return (nextIdx === -1 ? after : after.slice(0, nextIdx)).trim();
}

function parseBulletItems(sectionBody) {
  if (!sectionBody) return [];
  return sectionBody
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter((line) => line && !/^none recorded in this session\.?$/i.test(line));
}

export function extractHandoffSummary(text) {
  const unverified = parseBulletItems(extractHandoffSection(text, "Unverified / Working Hypotheses"));
  return {
    firstSafeStep: parseBulletItems(extractHandoffSection(text, "First Safe Step")),
    reversals: parseBulletItems(extractHandoffSection(text, "Reversals and Do-Not-Repeat")),
    ...(unverified.length ? { unverified } : {}),
  };
}

function isWithinRoot(candidate, root) {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isDirectory(dir) {
  try {
    return existsSync(dir) && statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export function checkHandoffHeadDrift(text, cwd = process.cwd()) {
  const gitSection = extractHandoffSection(text, "Live Git and PR State");
  const shaMatch =
    /^- Head SHA:\s*`([0-9a-f]{7,40})`/im.exec(gitSection) ??
    /^- Active branch:\s*`[^`]+`\s+\(([0-9a-f]{7,40})\b/im.exec(gitSection);
  if (!shaMatch) return { status: "unknown", recordedHead: null, currentHead: null, drifted: false };
  const recordedHead = shaMatch[1].toLowerCase();
  const resolvedCwd = resolve(cwd);
  const cwdTop = tryGit(resolvedCwd, "rev-parse", "--show-toplevel");
  const mapPaths = resolveMap(resolvedCwd)?.map?.paths ?? [];
  const allowedRoots = [resolvedCwd, ...(cwdTop ? [cwdTop] : []), ...mapPaths].map((p) => resolve(p));
  const rootMatch = /^- Repo root:\s*`([^`]+)`/m.exec(gitSection);
  let repoTarget = resolvedCwd;
  if (rootMatch && isAbsolute(rootMatch[1])) {
    const candidate = resolve(rootMatch[1]);
    if (
      allowedRoots.some((root) => isWithinRoot(candidate, root)) &&
      isDirectory(candidate) &&
      tryGit(candidate, "rev-parse", "--is-inside-work-tree") === "true"
    ) {
      repoTarget = candidate;
    }
  }
  const currentFull = tryGit(repoTarget, "rev-parse", "HEAD").toLowerCase();
  if (!currentFull) return { status: "unknown", recordedHead, currentHead: null, drifted: false };
  const currentHead = currentFull.slice(0, 12);
  const drifted = !currentFull.startsWith(recordedHead);
  return { status: drifted ? "drifted" : "current", recordedHead, currentHead, drifted };
}

export function lintHandoffText(text) {
  const errors = [];
  const raw = String(text ?? "");
  raw.split("\n").forEach((line, idx) => {
    if (secretShaped(line)) errors.push(`line ${idx + 1}: contains secret-shaped token; redact before saving handoff`);
  });
  for (const heading of REQUIRED_HANDOFF_SECTIONS) {
    const re = new RegExp(`^##\\s+${heading.replace(/\s+/g, "\\s+")}\\s*$`, "im");
    const m = re.exec(raw);
    if (!m) {
      errors.push(`missing required section "## ${heading}"`);
      continue;
    }
    const after = raw.slice(m.index + m[0].length);
    const nextIdx = after.search(/^##\s+/m);
    const body = (nextIdx === -1 ? after : after.slice(0, nextIdx)).trim();
    if (body.length < 4) errors.push(`section "## ${heading}" must not be empty`);
  }
  return { ok: errors.length === 0, errors };
}

export function createHandoff({
  cwd = process.cwd(),
  outDir,
  slug = "session",
  settled = ["None recorded in this session."],
  triedAndFailed = ["None recorded in this session."],
  reversals = [],
  unverified = [],
  firstSafeStep,
  pointers = ["None recorded in this session."],
} = {}) {
  if (!firstSafeStep || !String(firstSafeStep).trim()) throw new Error("handoff requires a non-empty firstSafeStep");
  const resolved = resolveMap(cwd);
  const baseRoot = outDir ? resolve(outDir) : join(resolved ? resolved.map.paths[0] : resolve(cwd), "plans", "drafts");
  mkdirSync(baseRoot, { recursive: true });
  const cleanSlug = slugOf(slug) || "session";
  const file = join(baseRoot, `handoff-${stamp()}-${cleanSlug}.md`);
  const collapseLine = (x) => String(x ?? "").replace(/\r?\n+/g, " ").trim();
  const bullets = (arr) => (arr.length ? arr.map((x) => `- ${collapseLine(x)}`).join("\n") : "- None recorded in this session.");
  const reversalLines = Array.isArray(reversals) && reversals.length ? ["", "## Reversals and Do-Not-Repeat", bullets(reversals)] : [];
  const cleanUnverified = (Array.isArray(unverified) ? unverified : [])
    .map((item) => collapseLine(item).replace(/^UNVERIFIED:\s*/i, ""))
    .filter(Boolean);
  const unverifiedLines = cleanUnverified.length
    ? ["", "## Unverified / Working Hypotheses", cleanUnverified.map((item) => `- UNVERIFIED: ${item}`).join("\n")]
    : [];
  const content = [
    `# Session Handoff: ${slug}`,
    "",
    "## Settled Decisions",
    bullets(settled),
    "",
    "## Tried and Failed",
    bullets(triedAndFailed),
    ...reversalLines,
    ...unverifiedLines,
    "",
    "## Live Git and PR State",
    captureLiveGitState(cwd).join("\n"),
    "",
    "## First Safe Step",
    `- ${collapseLine(firstSafeStep)}`,
    "",
    "## Artifact Pointers",
    bullets(pointers),
    "",
  ].join("\n");

  const verdict = lintHandoffText(content);
  if (!verdict.ok) throw new Error(`handoff failed validation: ${verdict.errors.join("; ")}`);
  writeFileSync(file, content, "utf8");
  return file;
}

export function listHandoffs(cwd = process.cwd()) {
  const resolved = resolveMap(cwd);
  const dirs = resolved ? resolved.map.paths : [resolve(cwd)];
  const found = [];
  for (const d of dirs) {
    const drafts = join(d, "plans", "drafts");
    if (!existsSync(drafts)) continue;
    for (const f of readdirSync(drafts).filter((n) => n.startsWith("handoff-") && n.endsWith(".md")).sort()) {
      found.push(join(drafts, f));
    }
  }
  return found;
}

export function runHandoffCli(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const USAGE =
    'usage: handoff.mjs <create --slug <s> --next "<step>" [--settled "<item>"] [--failed "<item>"] [--reversal "<item>"] [--unverified "<item>"] [--pointer "<path>"] | check <file> | list> [--json] [--help]';
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const [sub, ...rest] = argv;
  const json = rest.includes("--json");
  if (sub === "list") {
    if (rest.some((a) => a !== "--json")) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const files = listHandoffs(cwd);
    if (json) process.stdout.write(`${JSON.stringify({ files }, null, 2)}\n`);
    else process.stdout.write(files.length ? `${files.map((f) => `- ${f}`).join("\n")}\n` : "handoff: none\n");
    return 0;
  }
  if (sub === "check") {
    const positionals = [];
    for (const a of rest) {
      if (a === "--json") continue;
      if (a.startsWith("-")) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      positionals.push(a);
    }
    if (positionals.length !== 1) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const absTarget = resolve(cwd, positionals[0]);
    let isFile = false;
    try {
      isFile = existsSync(absTarget) && statSync(absTarget).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const raw = readFileSync(absTarget, "utf8");
    const res = lintHandoffText(raw);
    const headDrift = checkHandoffHeadDrift(raw, cwd);
    const summary = extractHandoffSummary(raw);
    const maskSecrets = (items) => items.map((item) => (secretShaped(item) ? "[redacted]" : item));
    const safeSummary = {
      firstSafeStep: maskSecrets(summary.firstSafeStep),
      reversals: maskSecrets(summary.reversals),
      ...(summary.unverified ? { unverified: maskSecrets(summary.unverified) } : {}),
    };
    const payload = { ...res, headDrift, ...safeSummary };
    if (json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    else {
      const driftNote = headDrift.drifted ? ` (warning: HEAD drifted from ${headDrift.recordedHead} to ${headDrift.currentHead})` : "";
      if (res.ok) process.stdout.write(`handoff: ok${driftNote}\n`);
      else process.stdout.write(`handoff: invalid${driftNote}:\n${res.errors.map((e) => `- ${e}`).join("\n")}\n`);
      if (safeSummary.firstSafeStep.length) process.stdout.write(`first safe step: ${safeSummary.firstSafeStep.join("; ")}\n`);
      if (safeSummary.reversals.length) process.stdout.write(`reversals: ${safeSummary.reversals.join("; ")}\n`);
      if (safeSummary.unverified?.length) process.stdout.write(`unverified: ${safeSummary.unverified.join("; ")}\n`);
    }
    return res.ok ? 0 : 1;
  }
  if (sub === "create") {
    let slug = "session";
    let firstSafeStep = "";
    const settled = [];
    const triedAndFailed = [];
    const reversals = [];
    const unverified = [];
    const pointers = [];
    const CREATE_VALUE_FLAGS = new Set(["--slug", "--next", "--settled", "--failed", "--reversal", "--unverified", "--pointer"]);
    const CREATE_ALL_FLAGS = new Set([...CREATE_VALUE_FLAGS, "--json"]);
    for (let i = 0; i < rest.length; i += 1) {
      const a = rest[i];
      if (a === "--json") continue;
      const eqIdx = a.indexOf("=");
      const flag = eqIdx > 0 ? a.slice(0, eqIdx) : a;
      if (!CREATE_VALUE_FLAGS.has(flag)) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      let val;
      if (eqIdx > 0) {
        val = a.slice(eqIdx + 1);
      } else {
        const next = rest[i + 1];
        if (!next || CREATE_ALL_FLAGS.has(next)) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        val = rest[++i];
      }
      if (!val) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
      if (flag === "--slug") slug = val;
      else if (flag === "--next") firstSafeStep = val;
      else if (flag === "--settled") settled.push(val);
      else if (flag === "--failed") triedAndFailed.push(val);
      else if (flag === "--reversal") reversals.push(val);
      else if (flag === "--unverified") unverified.push(val);
      else if (flag === "--pointer") pointers.push(val);
    }
    try {
      const file = createHandoff({
        cwd,
        slug,
        settled: settled.length ? settled : undefined,
        triedAndFailed: triedAndFailed.length ? triedAndFailed : undefined,
        reversals,
        unverified,
        firstSafeStep,
        pointers: pointers.length ? pointers : undefined,
      });
      if (json) process.stdout.write(`${JSON.stringify({ ok: true, file }, null, 2)}\n`);
      else process.stdout.write(`wrote ${file}\n`);
      return 0;
    } catch (err) {
      process.stderr.write(`handoff: ${err.message}\n`);
      return 1;
    }
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

export function run(argv = process.argv.slice(2)) {
  exitAfterOutput(runHandoffCli(argv));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

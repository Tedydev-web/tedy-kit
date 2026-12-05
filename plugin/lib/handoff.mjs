import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { slugOf, stamp } from "./pending.mjs";
import { resolveMap } from "./project-map.mjs";
import { secretShaped } from "./public-scan.mjs";

export const REQUIRED_HANDOFF_SECTIONS = [
  "Settled Decisions",
  "Tried and Failed",
  "Live Git and PR State",
  "First Safe Step",
  "Artifact Pointers",
];

function tryGit(cwd, ...args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 4000 }).trim();
  } catch {
    return "";
  }
}

export function captureLiveGitState(cwd = process.cwd()) {
  const top = tryGit(cwd, "rev-parse", "--show-toplevel");
  if (!top) return [`- Working directory: \`${cwd}\` (not a git repository)`];
  const branch = tryGit(top, "branch", "--show-current") || `DETACHED@${tryGit(top, "rev-parse", "--short", "HEAD")}`;
  const head = tryGit(top, "log", "-1", "--format=%h %s");
  const dirty = tryGit(top, "status", "--porcelain").split("\n").filter(Boolean);
  const wts = tryGit(top, "worktree", "list").split("\n").filter(Boolean);
  return [
    `- Repo root: \`${top}\``,
    `- Active branch: \`${branch}\` (${head || "no commits"})`,
    `- Working tree: ${dirty.length ? `${dirty.length} modified/untracked path(s)` : "clean"}`,
    `- Worktrees (${wts.length}): ${wts.map((w) => `\`${w.replace(/\s+/g, " ")}\``).join("; ")}`,
  ];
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
  firstSafeStep,
  pointers = ["None recorded in this session."],
} = {}) {
  if (!firstSafeStep || !String(firstSafeStep).trim()) throw new Error("handoff requires a non-empty firstSafeStep");
  const resolved = resolveMap(cwd);
  const baseRoot = outDir ? resolve(outDir) : join(resolved ? resolved.map.paths[0] : resolve(cwd), "plans", "drafts");
  mkdirSync(baseRoot, { recursive: true });
  const cleanSlug = slugOf(slug) || "session";
  const file = join(baseRoot, `handoff-${stamp()}-${cleanSlug}.md`);
  const bullets = (arr) => (arr.length ? arr.map((x) => `- ${String(x).trim()}`).join("\n") : "- None recorded in this session.");
  const content = [
    `# Session Handoff: ${slug}`,
    "",
    "## Settled Decisions",
    bullets(settled),
    "",
    "## Tried and Failed",
    bullets(triedAndFailed),
    "",
    "## Live Git and PR State",
    captureLiveGitState(cwd).join("\n"),
    "",
    "## First Safe Step",
    `- ${String(firstSafeStep).trim()}`,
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
    'usage: handoff.mjs <create --slug <s> --next "<step>" [--settled "<item>"] [--failed "<item>"] [--pointer "<path>"] | check <file> | list> [--json] [--help]';
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const [sub, ...rest] = argv;
  const json = rest.includes("--json");
  if (sub === "list") {
    const files = listHandoffs(cwd);
    if (json) process.stdout.write(`${JSON.stringify({ files }, null, 2)}\n`);
    else process.stdout.write(files.length ? `${files.map((f) => `- ${f}`).join("\n")}\n` : "handoff: none\n");
    return 0;
  }
  if (sub === "check") {
    const target = rest.find((a) => !a.startsWith("-"));
    if (!target || !existsSync(resolve(cwd, target))) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const res = lintHandoffText(readFileSync(resolve(cwd, target), "utf8"));
    if (json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else process.stdout.write(res.ok ? "handoff: ok\n" : `handoff: invalid:\n${res.errors.map((e) => `- ${e}`).join("\n")}\n`);
    return res.ok ? 0 : 1;
  }
  if (sub === "create") {
    let slug = "session";
    let firstSafeStep = "";
    const settled = [];
    const triedAndFailed = [];
    const pointers = [];
    for (let i = 0; i < rest.length; i += 1) {
      const a = rest[i];
      if (a === "--json") continue;
      if (a === "--slug" && rest[i + 1]) slug = rest[++i];
      else if (a === "--next" && rest[i + 1]) firstSafeStep = rest[++i];
      else if (a === "--settled" && rest[i + 1]) settled.push(rest[++i]);
      else if (a === "--failed" && rest[i + 1]) triedAndFailed.push(rest[++i]);
      else if (a === "--pointer" && rest[i + 1]) pointers.push(rest[++i]);
      else {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
    }
    try {
      const file = createHandoff({
        cwd,
        slug,
        settled: settled.length ? settled : undefined,
        triedAndFailed: triedAndFailed.length ? triedAndFailed : undefined,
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

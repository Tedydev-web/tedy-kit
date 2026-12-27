import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import { originSlug, verifyRecipe } from "./app-run-record.mjs";
import { gateSwitches } from "./hook-io.mjs";
import { chatLanguage, labels } from "./labels.mjs";
import { answeredOtherwise, hasRunApproval, recordRuleRun } from "./review-run-approval.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";
import { collapseDisplayPadding, findUnsafeUnicode, stripTerminalControls } from "./unicode-safety.mjs";

const DEPENDENCY_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const LOCKFILE = /(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
const EXECUTED_CONFIG = /(^|\/)(?:[^/]+\.config\.(?:(?!(?:d|test|spec)\.)[^/.]+\.)?(?:[cm]?[jt]s|json)|[^/]+\.workspace\.(?:[cm]?[jt]s|json)|\.(?:eslintrc|prettierrc|babelrc|stylelintrc|mocharc|nycrc|c8rc|swcrc|lintstagedrc|postcssrc|yarnrc|oxlintrc|commitlintrc)[^/]*|(?:jest|vitest)\.setup[^/]*|setupTests[^/]*|\.npmrc|\.pnpmfile\.cjs|bunfig\.toml|(?:GNUm|[Mm])akefile|(?:gulp|[Gg]runt)file[^/]*|(?:turbo|nx)\.json|biome\.jsonc?|\.?lefthook\.ya?ml|(?:ts|js)config[^/]*\.json)$|(^|\/)\.husky\//;
const PACKAGE_LAYOUT = /(^|\/)pnpm-workspace\.yaml$|(^|\/)(?:patches|\.yarn)\//;
const PACKAGE_LISTED = ["scripts", ...DEPENDENCY_SECTIONS, "packageManager"];
const PACKAGE_CONFIG = ["eslintConfig", "prettier", "babel", "stylelint", "jest", "mocha", "ava", "nyc", "c8", "lint-staged"];
const TEST_FILE = /(^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const DOWNLOADS = /(?:^|[\s;&|(])(?:npx|bunx|pnpx)\s|\b(?:pnpm|yarn)\s+dlx\b/;
const VENDORED = /(^|\/)node_modules\//;
const LOCAL_SPECIFIER = /["'`](\.{1,2}\/[^"'`\s]*)["'`]/g;
const LINK_MODE = "120000";
const SUBMODULE_MODE = "160000";
const MEDIA_FILE = /\.(?:png|jpe?g|gif|webp|avif|hei[cf]|tiff?|ico|bmp|woff2?|tt[cf]|otf|eot|mp[34]|m4[av]|aac|flac|opus|webm|mov|wav|ogg|glb|wasm|pdf|zip|gz|tgz|tar|7z|br)$/i;
const GH_TIMEOUT_MS = 15_000;
const CHANGES_TOOLING = "changes packages, scripts, tool config or checkout settings";
const NOT_JSON = "(not valid JSON at the head)";
const NOT_CHECKED = "not checked: files imported more than one level from a config or a named script, packages a config names, and code a tool loads from node_modules";
const NOT_COMPLETE = "running any project script (tests, typecheck, lint) runs code from this PR; this list is only what the kit can see, not a complete list";

const gitIn = (dir) => (...args) =>
  execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: scrubGitEnv(process.env),
  });

const GITATTR_TRAP_RE = /(?:^|\s)(?:(?:filter|diff|merge)=(?!lfs(?:\s|$))[^\s]+|textconv=[^\s]+)/m;
const DEVCONTAINER_HOOK_RE = /"(?:initializeCommand|onCreateCommand|updateContentCommand|postCreateCommand|postStartCommand|postAttachCommand)"\s*:/;
const VSCODE_SETTINGS_TRAP_RE = /"(?:git\.path|eslint\.nodePath|rust-analyzer\.server\.path|python\.defaultInterpreterPath|terminal\.integrated\.profiles\.[A-Za-z]+)"\s*:|"typescript\.tsdk"\s*:\s*"(?!(?:\.\/)?node_modules\/typescript\/lib")/;

function scanRepoTraps(git, headSha, changed) {
  const traps = [];
  for (const rawFile of changed) {
    const file = stripTerminalControls(rawFile);
    if (rawFile.includes("\ufffd")) {
      traps.push(`${file} (its name is not UTF-8, so it was not read)`);
    }
    const text = showAt(git, headSha, rawFile);
    if (!text) continue;
    if (/(?:^|\/)\.gitattributes$/.test(rawFile) && GITATTR_TRAP_RE.test(text)) {
      traps.push(`${file} (gitattributes filter/diff/merge driver)`);
    }
    if (/(?:^|\/)\.gitmodules$/.test(rawFile)) {
      traps.push(`${file} (gitmodules change)`);
    }
    if (/(?:^|\/)(?:\.devcontainer\.json|\.devcontainer\/devcontainer\.json)$/.test(rawFile) && DEVCONTAINER_HOOK_RE.test(text)) {
      traps.push(`${file} (devcontainer lifecycle command)`);
    }
    if (/(?:^|\/)\.vscode\/tasks\.json$/.test(rawFile) && /"runOn"\s*:\s*"folderOpen"/.test(text)) {
      traps.push(`${file} (VS Code folderOpen auto-task)`);
    }
    if (/(?:^|\/)\.vscode\/settings\.json$/.test(rawFile) && VSCODE_SETTINGS_TRAP_RE.test(text)) {
      traps.push(`${file} (VS Code executable path override)`);
    }
    if (/(?:^|\/)(?:\.mcp\.json|\.(?:cursor|vscode)\/mcp\.json|\.claude\/settings(?:\.local)?\.json|\.gemini\/settings\.json|\.codex\/config\.toml)$/.test(rawFile)) {
      traps.push(`${file} (workspace MCP/agent hook config)`);
    }
    const unsafe = MEDIA_FILE.test(rawFile) ? [] : findUnsafeUnicode(text);
    const stealthHit = unsafe.find((u) => u.kind === "bidi-control" || u.kind === "unicode-tag" || u.kind === "variation-selector-supplement");
    if (stealthHit) {
      traps.push(`${file} (${stealthHit.kind} ${stealthHit.codePoint})`);
    }
  }
  return traps;
}

function commitOf(git, ref) {
  try {
    return git("rev-parse", "--verify", "-q", `${ref}^{commit}`).trim();
  } catch {
    throw new Error(`${ref} is not a commit in this repository`);
  }
}

function packageAt(git, rev, file) {
  let text;
  try {
    text = git("show", `${rev}:${file}`);
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return null;
  }
}

const entries = (value) => (value && typeof value === "object" ? value : {});

function changedEntries(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return names.filter((name) => before[name] !== after[name]).map((name) => ({ name, before: before[name] ?? null, after: after[name] ?? null }));
}

function changedPaths(git, from, to) {
  const fields = git("diff", "--raw", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", from, to).split("\0");
  const changed = [];
  const symlinks = [];
  const submodules = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [before, after] = fields[index].slice(1).split(" ");
    changed.push(fields[index + 1]);
    if (before === LINK_MODE || after === LINK_MODE) symlinks.push(fields[index + 1]);
    if (before === SUBMODULE_MODE || after === SUBMODULE_MODE) submodules.push(fields[index + 1]);
  }
  return { changed, symlinks, submodules };
}

const inside = (file, path) => path === "." || file === path || file.startsWith(`${path}/`);

function scriptPaths(line, folder) {
  const root = posix.normalize(folder);
  return line.split(/[\s;&|()<>=,"'`]+/).filter((token) => token && !token.startsWith("-") && !/^[a-z]+:\/\//i.test(token)).map((token) => posix.normalize(posix.join(folder, token)).replace(/\/+$/, "")).filter((path) => path && path !== root && path !== "." && !path.startsWith("../"));
}

function importedPaths(text, file, changed) {
  const folder = posix.dirname(file);
  const hits = new Set();
  for (const [, specifier] of text.matchAll(LOCAL_SPECIFIER)) {
    const path = posix.normalize(posix.join(folder, specifier)).replace(/\/+$/, "");
    const stems = inside(folder, path) ? [posix.join(path, "index")] : [path, posix.join(path, "index")];
    for (const candidate of changed) if (candidate === path || stems.some((stem) => candidate.startsWith(`${stem}.`) && !candidate.includes("/", stem.length))) hits.add(candidate);
  }
  return [...hits];
}

function showAt(git, rev, file) {
  try {
    return git("show", `${rev}:${file}`);
  } catch {
    return "";
  }
}

export function executionSurface(dir, base, head) {
  const git = gitIn(dir);
  const headSha = commitOf(git, head);
  commitOf(git, base);
  const mergeBase = git("merge-base", base, headSha).trim();
  const { changed, symlinks, submodules } = changedPaths(git, mergeBase, headSha);
  const changedSet = new Set(changed);
  const tree = git("ls-tree", "-r", "-z", "--full-tree", "--name-only", headSha).split("\0").filter((file) => file && !VENDORED.test(file));
  const files = new Set(tree);
  const folders = new Set(tree.flatMap((file) => file.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"))));
  const repoTraps = [...scanRepoTraps(git, headSha, changed), ...submodules.map((file) => `${file} (submodule commit)`)];
  const surface = { base, head, headSha, mergeBase, changed: changed.length, scripts: [], dependencies: [], lockfiles: changed.filter((file) => LOCKFILE.test(file)), config: changed.filter((file) => EXECUTED_CONFIG.test(file) || PACKAGE_LAYOUT.test(file)), named: [], imported: [], vendored: changed.filter((file) => VENDORED.test(file)), symlinks, downloads: [], repoTraps, tests: changed.filter((file) => TEST_FILE.test(file)).length };
  for (const file of changed.filter((path) => posix.basename(path) === "package.json")) {
    const before = packageAt(git, mergeBase, file) ?? {};
    const after = packageAt(git, headSha, file);
    if (after === null) {
      surface.scripts.push({ file, name: "", before: null, after: NOT_JSON });
      continue;
    }
    for (const entry of changedEntries(entries(before.scripts), entries(after.scripts))) surface.scripts.push({ file, ...entry });
    for (const section of DEPENDENCY_SECTIONS) for (const entry of changedEntries(entries(before[section]), entries(after[section]))) surface.dependencies.push({ file, section, ...entry });
    if (before.packageManager !== after.packageManager) surface.dependencies.push({ file, section: "packageManager", name: "", before: before.packageManager ?? null, after: after.packageManager ?? null });
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) if (!PACKAGE_LISTED.includes(field) && JSON.stringify(before[field]) !== JSON.stringify(after[field])) surface.config.push(`${file} ${field}`);
  }
  const importers = tree.filter((file) => EXECUTED_CONFIG.test(file) && !changedSet.has(file)).map((file) => ({ file, by: file, text: () => showAt(git, headSha, file) }));
  for (const file of tree.filter((path) => posix.basename(path) === "package.json")) {
    const manifest = packageAt(git, headSha, file);
    const folder = posix.dirname(file);
    for (const field of PACKAGE_CONFIG) if (manifest?.[field] !== undefined) importers.push({ file, by: `${file} ${field}`, text: () => JSON.stringify(manifest[field]) });
    for (const [name, line] of Object.entries(entries(manifest?.scripts))) {
      if (typeof line !== "string") continue;
      const by = `${file} scripts.${name}`;
      for (const path of new Set(scriptPaths(line, folder))) {
        const count = folders.has(path) ? changed.filter((candidate) => candidate.startsWith(`${path}/`)).length : 0;
        if (changedSet.has(path)) surface.named.push({ file: path, by });
        else if (count) surface.named.push({ file: `${path}/`, by, changed: count });
        if (files.has(path) && !changedSet.has(path)) importers.push({ file: path, by: path, text: () => showAt(git, headSha, path) });
      }
      if (DOWNLOADS.test(line)) surface.downloads.push({ file, name, line });
    }
  }
  surface.named = [...new Map(surface.named.map((entry) => [`${entry.file}\0${entry.by}`, entry])).values()];
  const seen = new Set();
  for (const { file, by, text } of importers) {
    if (seen.has(by)) continue;
    seen.add(by);
    for (const hit of importedPaths(text(), file, changed)) surface.imported.push({ file: hit, by });
  }
  surface.lintSurfaceChanged = Boolean(surface.scripts.length || surface.config.length || surface.named.length || surface.imported.length || surface.vendored.length || surface.symlinks.length || surface.repoTraps.length || surface.dependencies.some((entry) => entry.section === "packageManager"));
  return surface;
}

const shown = (value) => (value === null ? "(none)" : value);
const oneLine = (text) => collapseDisplayPadding(text).replace(/[\r\n\u2028\u2029]/g, "\\n");
const listed = (label, items) => (items.length ? items.map((item) => `${label}: ${oneLine(item)}`) : [`${label}: none`]);

export function formatSurface(surface) {
  const traps = surface.repoTraps ?? [];
  const lintParts = [["scripts", surface.scripts.length], ["config", surface.config.length], ["named by a script", surface.named.length], ["imported", surface.imported.length], ["node_modules", surface.vendored.length], ["symlinks", surface.symlinks.length], ["checkout/editor traps", traps.length], ["packageManager", surface.dependencies.some((entry) => entry.section === "packageManager")]].filter(([, hit]) => hit).map(([label]) => label);
  return [
    `execution surface of ${oneLine(surface.head)} (${surface.headSha.slice(0, 7)}) against ${oneLine(surface.base)} (merge base ${surface.mergeBase.slice(0, 7)}), ${surface.changed} changed file${surface.changed === 1 ? "" : "s"}`,
    ...listed("scripts", surface.scripts.map((entry) => (entry.name ? `${entry.file} scripts.${entry.name}: ${JSON.stringify(shown(entry.before))} -> ${JSON.stringify(shown(entry.after))}` : `${entry.file}: ${entry.after}`))),
    ...listed("dependencies", surface.dependencies.map((entry) => `${entry.file} ${entry.section}${entry.name ? `.${entry.name}` : ""}: ${shown(entry.before)} -> ${shown(entry.after)}`)),
    ...listed("lockfiles", surface.lockfiles),
    ...listed("config", surface.config),
    ...listed("named by a script", surface.named.map((entry) => `${entry.file} (${entry.changed ? `${entry.changed} changed file${entry.changed === 1 ? "" : "s"}, ` : ""}${entry.by})`)),
    ...listed("imported by an unchanged config or named script", surface.imported.map((entry) => `${entry.file} (${entry.by})`)),
    ...listed("committed under node_modules", surface.vendored),
    ...listed("symlinks", surface.symlinks),
    ...listed("downloads and runs", surface.downloads.map((entry) => `${entry.file} scripts.${entry.name}: ${entry.line}`)),
    ...(traps.length ? listed("checkout/editor traps", traps) : []),
    `changed test files: ${surface.tests}`,
    surface.lintSurfaceChanged ? `typecheck/lint surface: changes seen (${lintParts.join(", ")})` : "typecheck/lint surface: no change seen",
    NOT_CHECKED,
    NOT_COMPLETE,
  ].join("\n");
}

const changesTooling = (surface) => surface.lintSurfaceChanged || surface.dependencies.length > 0 || surface.lockfiles.length > 0;

export function askReason(named, whole, github) {
  if (!github) return "GitHub's state of the PR could not be read";
  if (github.state !== "OPEN") return "the PR is not open";
  if (github.isCrossRepository === true) return "the PR comes from a fork";
  if (github.isCrossRepository !== false) return "GitHub did not say whether the PR comes from a fork";
  if (github.headRefOid !== named.headSha) return "the head moved";
  if (!whole.changed) return "the PR changes no file";
  if (changesTooling(named)) return `the PR ${CHANGES_TOOLING}`;
  if (changesTooling(whole)) return `the PR's base branch ${CHANGES_TOOLING}`;
  return null;
}

function pullRequestState(dir, pr) {
  const slug = originSlug(dir);
  if (!slug) throw new Error("origin names no repository");
  return JSON.parse(execFileSync("gh", ["pr", "view", String(pr), "--repo", slug, "--json", "state,isCrossRepository,headRefOid"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: GH_TIMEOUT_MS, env: scrubGitEnv(process.env) }));
}

function applyRunRule(dir, surface, pr) {
  if (answeredOtherwise(surface.headSha)) return "this head already has another answer";
  let failure = "GitHub's state of the PR could not be read";
  try {
    const github = pullRequestState(dir, pr);
    failure = "the default branch could not be read";
    const reason = askReason(surface, executionSurface(dir, "origin/HEAD", surface.headSha), github);
    if (reason) return reason;
    failure = "the record could not be written";
    if (!hasRunApproval(surface.headSha)) recordRuleRun({ sha: surface.headSha, pr, base: surface.base });
    return null;
  } catch (error) {
    console.error(`pr-execution-surface: ${oneLine(error.message)}`);
    return failure;
  }
}

function allowedByRule(dir, surface, pr) {
  if (gateSwitches().reviewRuns !== "same-repo") return false;
  const reason = applyRunRule(dir, surface, pr);
  console.log(reason ? `run asked: ${reason}` : "run allowed by rule: app");
  return !reason;
}

export function run() {
  const [base, head, ...rest] = process.argv.slice(2);
  if (!base || !head || rest.length) {
    console.error("usage: pr-execution-surface.mjs <base ref> <head ref>   (run in the reviewed repository, e.g. origin/<base> refs/pr/<n>)");
    process.exit(2);
  }
  try {
    const surface = executionSurface(process.cwd(), base, head);
    console.log(formatSurface(surface));
    const pr = /^refs\/pr\/([1-9]\d*)$/.exec(head)?.[1];
    if (pr && !allowedByRule(process.cwd(), surface, Number(pr))) {
      const names = labels(chatLanguage());
      const fields = { head: surface.headSha };
      for (const key of ["run.header", "run.none", "run.lint", "run.all"]) fields[key] = names[key];
      if (verifyRecipe(process.cwd())) fields["run.app"] = names["run.app"];
      console.log(`run question fields: ${JSON.stringify(fields)}`);
    }
  } catch (error) {
    console.error(`pr-execution-surface: ${oneLine(error.message)}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

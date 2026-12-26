import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import { lintSkillGates } from "./skill-gate-lint.mjs";
import { findComments } from "./comment-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const LINK = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const PATH_SPAN = /`((?:(?:plugin|docs|scripts)\/[\w./-]+?|README\.md|AGENTS\.md|CLAUDE\.md|GLOSSARY\.md|SECURITY\.md|kit\.manifest\.json))(?::(\d+)(?:-(\d+))?)?`/g;
const FENCE = /^\s*(?:```|~~~)/;
const MANIFEST = "plugin/.claude-plugin/plugin.json";
const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const CARD = /^---\n(?:(?!---\n)[^\n]*\n)*?name: /;
const parts = (version) => version.split(".").map(Number);
const behind = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] < y[at];
};
const git = (repo, ...args) =>
  execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 26, env: scrubGitEnv(process.env) });

const latestRelease = (tags) => tags.filter((tag) => RELEASE_TAG.test(tag)).map((tag) => tag.slice(1)).reduce((a, b) => (a && !behind(a, b) ? a : b), null);

export function showAt(repo, ref, path) {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repo, "show", `${ref}:${path}`], {
      encoding: "utf8",
      maxBuffer: 1 << 26,
      stdio: ["ignore", "pipe", "pipe"],
      env: scrubGitEnv(process.env),
    });
  } catch {
    return undefined;
  }
}

export function tagVersionErrors({ tags, manifestAt, headVersion }) {
  const releases = tags.filter((tag) => RELEASE_TAG.test(tag));
  const errors = releases.flatMap((tag) => (manifestAt(tag) === tag.slice(1) ? [] : [`tag ${tag} holds plugin.json version ${manifestAt(tag)}`]));
  const latest = latestRelease(releases);
  if (latest && behind(headVersion, latest)) errors.push(`plugin.json at HEAD is ${headVersion}, behind the latest release tag v${latest}`);
  return errors;
}

export function kitTagVersions(repo) {
  const version = (text) => (text ? JSON.parse(text).version : undefined);
  const manifestAt = (tag) => version(showAt(repo, tag, MANIFEST));
  return { tags: git(repo, "tag").split("\n").filter(Boolean), manifestAt, headVersion: version(readFileSync(join(repo, MANIFEST), "utf8")) };
}

function githubHeadingSlug(raw) {
  return String(raw ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

function markdownAnchors(text) {
  const anchors = new Set();
  const seen = new Map();
  let fenced = false;
  for (const line of String(text ?? "").split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    for (const m of line.matchAll(/<a\s+[^>]*(?:id|name)=["']([^"']+)["']/gi)) {
      anchors.add(m[1].toLowerCase());
    }
    const hm = /^#{1,6}\s+(.+?)(?:\s+#+\s*)?$/.exec(line.trim());
    if (!hm) continue;
    const base = githubHeadingSlug(hm[1]);
    if (!base) continue;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

export function docReferenceErrors({ files, read, exists, ignored = () => false }) {
  const errors = [];
  const anchorCache = new Map();
  const anchorsOf = (path) => {
    if (!anchorCache.has(path)) {
      try {
        anchorCache.set(path, markdownAnchors(read(path)));
      } catch {
        anchorCache.set(path, new Set());
      }
    }
    return anchorCache.get(path);
  };
  for (const file of files) {
    let fenced = false;
    read(file).split("\n").forEach((line, index) => {
      if (FENCE.test(line)) fenced = !fenced;
      if (fenced) return;
      const where = `${file}:${index + 1}`;
      for (const [, target] of line.matchAll(LINK)) {
        if (/^[a-z][\w+.-]*:/i.test(target)) continue;
        const hashIdx = target.indexOf("#");
        const rawPath = hashIdx === -1 ? target : target.slice(0, hashIdx);
        const rawAnchor = hashIdx === -1 ? "" : target.slice(hashIdx + 1);
        const path = decodeURIComponent(rawPath);
        const resolvedPath = path ? normalize(path.startsWith("/") ? path.slice(1) : join(dirname(file), path)) : file;
        if (path && !exists(resolvedPath)) {
          errors.push(`${where}: link ${path} does not resolve`);
          continue;
        }
        if (rawAnchor && resolvedPath.endsWith(".md")) {
          const anchor = decodeURIComponent(rawAnchor).toLowerCase();
          if (anchor && !anchorsOf(resolvedPath).has(anchor)) {
            errors.push(`${where}: link ${target} anchor #${rawAnchor} does not match any heading in ${resolvedPath}`);
          }
        }
      }
      for (const [, path, start, end] of line.matchAll(PATH_SPAN)) {
        if (path.includes("...") || ignored(path)) continue;
        if (!exists(path)) {
          errors.push(`${where}: ${path} does not exist`);
          continue;
        }
        const last = Number(end ?? start ?? 0);
        const lines = last ? read(path).split("\n").length - (read(path).endsWith("\n") ? 1 : 0) : 0;
        if (last > lines) errors.push(`${where}: ${path} has ${lines} lines, not line ${last}`);
      }
    });
  }
  return errors;
}

export function kitDocFiles(repo) {
  const card = (file) => CARD.test(readFileSync(join(repo, file), "utf8"));
  const rootFiles = ["README.md", "AGENTS.md", "CLAUDE.md", "GLOSSARY.md", "SECURITY.md"].filter((f) => existsSync(join(repo, f)));
  const files = git(repo, "ls-files", ...rootFiles, "docs", "plugin").split("\n")
    .filter((file) => file.endsWith(".md") && !file.startsWith("docs/adr/") && !file.startsWith("docs/prior-art/sweeps/") && !card(file));
  const isFile = (path) => existsSync(join(repo, path)) && statSync(join(repo, path)).isFile();
  const ignored = (path) => {
    try {
      git(repo, "check-ignore", "-q", path);
      return true;
    } catch {
      return false;
    }
  };
  return { files, read: (path) => readFileSync(join(repo, path), "utf8"), exists: (path) => existsSync(join(repo, path)) && (isFile(path) || !/\.\w+$/.test(path)), ignored };
}

export function retiredReferenceErrors({ retired, scanned }) {
  const names = (text, name) => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text);
  return scanned.flatMap(({ file, text }) => retired.filter((name) => names(text, name)).map((name) => `${file} names the retired ${name}`));
}

export function kitRetiredNames(repo) {
  const now = git(repo, "ls-files").split("\n").filter(Boolean);
  const present = new Set(now.map((file) => basename(file)));
  const gone = [["log", "--format="], ["diff", "HEAD"]].flatMap((command) => git(repo, ...command, "--diff-filter=D", "--name-only", "--", "plugin").split("\n"));
  const deleted = gone.filter(Boolean).map((file) => basename(file));
  const retired = [...new Set(deleted)].filter((name) => !present.has(name) && /\.(?:mjs|md|json|sh|py)$/.test(name) && !/^(?:SKILL|README)\.md$/.test(name)).sort();
  const rootDocs = new Set(["README.md", "AGENTS.md", "CLAUDE.md", "GLOSSARY.md", "SECURITY.md", "kit.manifest.json", ".claude-plugin/marketplace.json"]);
  const scanned = now.filter((file) => (file.startsWith("plugin/") || file.startsWith("docs/specs/") || file.startsWith("scripts/") || rootDocs.has(file)) && /\.(?:mjs|md|json|sh|py)$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") }));
  return { retired, scanned };
}

export function skillSectionErrors(skills) {
  return skills.flatMap(({ name, text }) => {
    const body = text.replace(FRONT_MATTER, "");
    const laws = body.search(/^## Iron laws$/m);
    const notThis = body.search(/^## Not this skill$/m);
    if (laws < 0) return [`${name}: no ## Iron laws section`];
    const errors = body.slice(0, laws).trim().split(/\n\s*\n/).at(-1).startsWith("You ") ? [] : [`${name}: the paragraph before ## Iron laws is not a persona opening with "You "`];
    if (notThis < laws) errors.push(`${name}: no ## Not this skill section after ## Iron laws`);
    return errors;
  });
}

function hasUnsafePlainYamlEdge(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('"')) return !/^"(?:\\.|[^"\\])*"$/.test(trimmed);
  if (trimmed.startsWith("'")) return !/^'(?:''|[^'])*'$/.test(trimmed);
  if (/^[[{|>]/.test(trimmed)) return false;
  return /:$/.test(trimmed) || /^[-?:](?:\s|$)/.test(trimmed) || /^[!&#*%@`,\]}]/.test(trimmed) || /^(?:---|\.\.\.)(?:\s|$)/.test(trimmed);
}

export function skillDescriptionErrors(skills) {
  return skills.flatMap(({ name, text }) => {
    const description = text.match(FRONT_MATTER)?.[1].match(/^description: (.*)$/m)?.[1];
    if (description === undefined || /^[|>]/.test(description)) return [`${name}: no one-line description in the front matter`];
    const errors = description.length < 1024 ? [] : [`${name}: the description is ${description.length} characters, not under 1,024`];
    if (/ #|: /.test(description)) errors.push(`${name}: the description holds " #" or ": ", which plain YAML reads as a comment or a mapping`);
    if (hasUnsafePlainYamlEdge(description)) errors.push(`${name}: the description holds unquoted YAML syntax (trailing ":", leading indicator, or document marker)`);
    if (/(?:^|\s)@[\w./-]+\.(?:md|json|mjs)\b/.test(description)) errors.push(`${name}: the description holds an @file force-load token`);
    if (!/(?:^|[.\s])Use (?:when|for)\b/.test(description)) errors.push(`${name}: the description lacks a "Use when" or "Use for" trigger clause`);
    if (!/(?:^|[.\s])Not for\b/.test(description)) errors.push(`${name}: the description lacks a "Not for" negative-boundary clause`);
    return errors;
  });
}

export function kitSkills(repo) {
  const root = join(repo, "plugin/skills");
  return readdirSync(root).filter((name) => existsSync(join(root, name, "SKILL.md"))).map((name) => ({ name, text: readFileSync(join(root, name, "SKILL.md"), "utf8") }));
}

export function kitAgents(repo) {
  const root = join(repo, "plugin/agents");
  return readdirSync(root).filter((file) => file.endsWith(".md")).map((file) => ({ name: file.slice(0, -3), text: readFileSync(join(root, file), "utf8") }));
}

export const SKILL_KEYS = ["name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation", "user-invocable", "allowed-tools", "disallowed-tools", "model", "effort", "context", "agent", "background", "hooks", "paths", "shell", "metadata", "license", "compatibility"];
export const AGENT_KEYS = ["name", "description", "tools", "disallowedTools", "model", "permissionMode", "maxTurns", "autoCompactWindow", "skills", "mcpServers", "hooks", "memory", "background", "omitClaudeMd", "effort", "isolation", "color", "initialPrompt", "experimental"];

export function frontMatterKeyErrors(files, known) {
  return files.flatMap(({ name, text }) => {
    const pairs = (text.match(FRONT_MATTER)?.[1] ?? "").split("\n").map((line) => line.match(/^([A-Za-z_][\w-]*):(?: (.*))?$/)).filter(Boolean);
    const keys = pairs.map((pair) => pair[1]);
    return [
      ...[...new Set(keys)].flatMap((key) => [
        ...(known.includes(key) ? [] : [`${name}: front matter key ${key} is not one Claude Code reads here`]),
        ...(keys.indexOf(key) === keys.lastIndexOf(key) ? [] : [`${name}: the front matter sets ${key} twice`]),
      ]),
      ...pairs.filter(([, , value = ""]) => !/^["'[{|>]/.test(value) && / #|: /.test(value)).map(([, key]) => `${name}: the value of ${key} holds " #" or ": " outside quotes, which plain YAML reads as a comment or a mapping`),
      ...pairs.filter(([, , value = ""]) => hasUnsafePlainYamlEdge(value)).map(([, key]) => `${name}: the value of ${key} holds unquoted YAML syntax (trailing ":", leading indicator, or document marker)`),
    ];
  });
}

const SAME_WORDS = 0.5;

export function similarDescriptionErrors(skills) {
  const words = skills.map(({ text }) => new Set((text.match(FRONT_MATTER)?.[1].match(/^description: (.*)$/m)?.[1] ?? "").toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []));
  return skills.flatMap((skill, at) => skills.slice(at + 1).flatMap((other, offset) => {
    const [one, two] = [words[at], words[at + 1 + offset]];
    const shared = [...one].filter((word) => two.has(word)).length;
    const share = shared / (one.size + two.size - shared || 1);
    return share < SAME_WORDS ? [] : [`${skill.name} and ${other.name}: the descriptions share ${Math.round(share * 100)}% of their words, so one request can trigger either`];
  }));
}

export function skillReferenceErrors({ names, scanned }) {
  return scanned.flatMap(({ file, text }) => [...new Set([...text.matchAll(/\/tedy:([a-z][a-z0-9-]*)/g)].map((hit) => hit[1]))]
    .filter((name) => !names.includes(name))
    .map((name) => `${file} names /tedy:${name}, which is no skill of this plugin`));
}

export function sourceCommentErrors({ scripts }) {
  return scripts.flatMap(({ file, text }) => findComments(text, file).map((comment) => `${file}:${comment.line}: ${comment.text}`));
}

export function kitSourceFiles(repo) {
  const tracked = git(repo, "ls-files").split("\n").filter(Boolean);
  return {
    scripts: tracked.filter((file) => /\.(?:mjs|cjs|js|sh)$/.test(file)).map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") })),
  };
}

const PER_TURN_EVENTS = ["UserPromptSubmit", "UserPromptExpansion", "InstructionsLoaded", "SubagentStart"];

export function hookEventErrors(events) {
  return events.filter((event) => PER_TURN_EVENTS.includes(event)).map((event) => `hooks.json registers ${event}, whose output enters the context on every prompt or every subagent spawn`);
}

export const kitHooks = (repo) => JSON.parse(readFileSync(join(repo, "plugin/hooks/hooks.json"), "utf8")).hooks ?? {};

export const kitHookEvents = (repo) => Object.keys(kitHooks(repo));

export function skillModelErrors(skills) {
  return skills.filter(({ text }) => /^model:/m.test(text.match(FRONT_MATTER)?.[1] ?? "")).map(({ name }) => `${name}: sets model: in its front matter, which switches the session model and starts a cold prompt cache`);
}

const BARE_NODE_SPAWN = /\b(?:execFileSync|spawnSync|spawn|execFile)\(\s*["']node["']/;

export function testProcessExecPathErrors(tests) {
  return tests.flatMap(({ file, text }) =>
    text
      .split("\n")
      .flatMap((line, index) => (BARE_NODE_SPAWN.test(line) ? [`${file}:${index + 1}: spawns "node" from PATH instead of process.execPath`] : [])),
  );
}

export function kitTestFiles(repo) {
  const root = join(repo, "plugin/tests");
  return readdirSync(root)
    .filter((file) => file.endsWith(".mjs"))
    .sort()
    .map((file) => ({ file: `plugin/tests/${file}`, text: readFileSync(join(root, file), "utf8") }));
}

const SKILL_BANG_INJECTION_RE = /(?:^|\s)(!`[^`\n]+`)/;

export function skillShellInjectionErrors(docs) {
  const errors = [];
  for (const { file, text } of docs) {
    String(text ?? "")
      .split("\n")
      .forEach((line, idx) => {
        const hit = SKILL_BANG_INJECTION_RE.exec(line);
        if (hit) errors.push(`${file}:${idx + 1}: unescaped ${hit[1]} triggers load-time shell execution in Claude Code skills`);
      });
  }
  return errors;
}

export function skillInstructionErrors(repo) {
  const docs = kitSkillMarkdownFiles(repo);
  return [...skillShellInjectionErrors(docs), ...lintSkillGates(docs).errors];
}

export function kitSkillMarkdownFiles(repo) {
  return git(repo, "ls-files", "plugin/skills", "plugin/shared", "plugin/agents")
    .split("\n")
    .filter((f) => f.endsWith(".md"))
    .map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") }));
}

const NPM_RUN_RE = /\bnpm\s+run(?:-script)?\s+([A-Za-z0-9_.:-]+)\b/g;
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
const SPEC_PLACEHOLDER_RE = /\b(?:TBD|TODO|FIXME)\b/;

export function isScaffoldStubCli(repo, cli) {
  if (!repo || !cli?.id || !cli?.module) return false;
  const abs = join(repo, cli.module);
  if (!existsSync(abs)) return false;
  const text = readFileSync(abs, "utf8");
  return (
    text.includes(`process.stdout.write("usage: ${cli.id}.mjs [--help]\\n");`) &&
    text.includes(`console.error("usage: ${cli.id}.mjs [--help]");`)
  );
}

export function livingSpecCoverageErrors(manifest, specEntries, { repo = "" } = {}) {
  const errors = [];
  const combinedSpecs = specEntries.map((s) => s.text).join("\n");
  for (const { rel, text } of specEntries) {
    const withoutComments = String(text ?? "").replace(/<!--[\s\S]*?-->/g, "");
    const seenHeadings = new Set();
    let openFence = null;
    withoutComments.split("\n").forEach((line, idx) => {
      const fm = FENCE_OPEN_RE.exec(line);
      if (fm) {
        const marker = fm[1];
        if (!openFence) {
          openFence = { char: marker[0], len: marker.length };
          return;
        }
        if (marker[0] === openFence.char && marker.length >= openFence.len && line.slice(fm[0].length).trim() === "") {
          openFence = null;
          return;
        }
      }
      if (openFence) return;
      const unspanned = line.replace(/`[^`]*`/g, "");
      if (SPEC_PLACEHOLDER_RE.test(unspanned)) {
        errors.push(`living spec ${rel}:${idx + 1} contains unresolved TBD/TODO/FIXME placeholder outside code fences`);
      }
      const hm = /^(#{2,3})\s+(.+)$/.exec(line.trim());
      if (!hm) return;
      const key = `${hm[1]} ${hm[2].trim().toLowerCase()}`;
      if (seenHeadings.has(key)) errors.push(`living spec ${rel} has duplicate heading "${hm[0]}"`);
      seenHeadings.add(key);
    });
  }
  for (const skill of manifest.skills ?? []) {
    if (!combinedSpecs.includes(`plugin/skills/${skill.id}/SKILL.md`)) {
      errors.push(`living specs do not document skill "${skill.id}" (${skill.path})`);
    }
  }
  for (const gate of manifest.gates ?? []) {
    if (!combinedSpecs.includes(gate.module)) {
      errors.push(`living specs do not document gate "${gate.id}" (${gate.module})`);
    }
  }
  for (const agent of manifest.agents ?? []) {
    if (!combinedSpecs.includes(agent.path)) {
      errors.push(`living specs do not document agent "${agent.id}" (${agent.path})`);
    }
  }
  for (const hook of manifest.hooks ?? []) {
    if (!combinedSpecs.includes(hook.module) && !combinedSpecs.includes(`plugin/scripts/${hook.id}.mjs`)) {
      errors.push(`living specs do not document hook "${hook.id}" (${hook.module})`);
    }
  }
  for (const cli of manifest.clis ?? []) {
    if (isScaffoldStubCli(repo, cli)) continue;
    if (!combinedSpecs.includes(`${cli.id}.mjs`) && !combinedSpecs.includes(cli.module)) {
      errors.push(`living specs do not document CLI "${cli.id}" (${cli.module})`);
    }
  }
  for (const tracker of manifest.trackers ?? []) {
    if (!combinedSpecs.includes(`plugin/trackers/${tracker}`)) {
      errors.push(`living specs do not document tracker "${tracker}"`);
    }
  }
  for (const deployer of manifest.deployers ?? []) {
    if (!combinedSpecs.includes(`plugin/deployers/${deployer}`)) {
      errors.push(`living specs do not document deployer "${deployer}"`);
    }
  }
  const hasManifestSets =
    Array.isArray(manifest.skills) ||
    Array.isArray(manifest.gates) ||
    Array.isArray(manifest.agents) ||
    Array.isArray(manifest.clis) ||
    Array.isArray(manifest.hooks) ||
    Array.isArray(manifest.trackers) ||
    Array.isArray(manifest.deployers);
  if (hasManifestSets) {
    const knownSkills = new Set((manifest.skills ?? []).map((s) => `plugin/skills/${s.id}/SKILL.md`));
    const knownGates = new Set((manifest.gates ?? []).map((g) => g.module));
    const knownAgents = new Set((manifest.agents ?? []).map((a) => a.path));
    const knownTrackers = new Set((manifest.trackers ?? []).map((t) => `plugin/trackers/${t}/`));
    const knownDeployers = new Set((manifest.deployers ?? []).map((d) => `plugin/deployers/${d}/`));
    const knownScripts = new Set([
      ...(manifest.gates ?? []).filter((g) => g.shimmed).map((g) => `plugin/scripts/${g.id}.mjs`),
      ...(manifest.hooks ?? []).map((h) => `plugin/scripts/${h.id}.mjs`),
      ...(manifest.clis ?? []).map((c) => `plugin/scripts/${c.id}.mjs`),
    ]);
    const specRefRe = /`(plugin\/(?:skills\/[a-z0-9-]+\/SKILL\.md|gates\/[a-z0-9-]+\.mjs|agents\/[a-z0-9-]+\.md|trackers\/[a-z0-9-]+\/|deployers\/[a-z0-9-]+\/|trackers\/[a-z0-9./-]+\.mjs|deployers\/[a-z0-9./-]+\.mjs|scripts\/[a-z0-9-]+\.mjs|lib\/[a-z0-9-]+\.mjs))`/g;
    for (const { rel, text } of specEntries) {
      const seenStale = new Set();
      let openFence = null;
      for (const line of String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
        const fm = FENCE_OPEN_RE.exec(line);
        if (fm) {
          const marker = fm[1];
          if (!openFence) {
            openFence = { char: marker[0], len: marker.length };
            continue;
          }
          if (marker[0] === openFence.char && marker.length >= openFence.len && line.slice(fm[0].length).trim() === "") {
            openFence = null;
            continue;
          }
        }
        if (openFence) continue;
        for (const [, ref] of line.matchAll(specRefRe)) {
          if (seenStale.has(ref)) continue;
          let stale = false;
          if (ref.startsWith("plugin/skills/") && Array.isArray(manifest.skills) && !knownSkills.has(ref)) stale = true;
          else if (ref.startsWith("plugin/gates/") && Array.isArray(manifest.gates) && !knownGates.has(ref)) stale = true;
          else if (ref.startsWith("plugin/agents/") && Array.isArray(manifest.agents) && !knownAgents.has(ref)) stale = true;
          else if (ref.startsWith("plugin/trackers/") && ref.endsWith("/") && Array.isArray(manifest.trackers) && !knownTrackers.has(ref)) stale = true;
          else if (ref.startsWith("plugin/deployers/") && ref.endsWith("/") && Array.isArray(manifest.deployers) && !knownDeployers.has(ref)) stale = true;
          else if (ref.startsWith("plugin/scripts/") && Array.isArray(manifest.clis) && !knownScripts.has(ref)) stale = true;
          else if (ref.endsWith(".mjs") && repo && !existsSync(join(repo, ref))) stale = true;
          if (stale) {
            seenStale.add(ref);
            errors.push(`living spec ${rel} references stale or unmanifested component "${ref}"`);
          }
        }
      }
    }
  }
  return errors;
}

export function packageScriptReferenceErrors({ scripts = {}, docs = [] }) {
  const known = new Set(Object.keys(scripts ?? {}));
  const errors = [];
  for (const { file, text } of docs) {
    String(text ?? "")
      .split("\n")
      .forEach((line, idx) => {
        for (const m of line.matchAll(NPM_RUN_RE)) {
          const name = m[1];
          if (!known.has(name)) errors.push(`${file}:${idx + 1}: references unknown package.json script "npm run ${name}"`);
        }
      });
  }
  return errors;
}

export function kitPackageScripts(repo) {
  const pkgPath = join(repo, "package.json");
  const scripts = existsSync(pkgPath) ? (JSON.parse(readFileSync(pkgPath, "utf8")).scripts ?? {}) : {};
  const tracked = git(repo, "ls-files", "README.md", "AGENTS.md", "CLAUDE.md", "docs/specs", ".github/workflows", "plugin/skills/advisor")
    .split("\n")
    .filter((f) => /\.(?:md|ya?ml)$/.test(f));
  return {
    scripts,
    docs: tracked.map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") })),
  };
}

export function assessDocFreshness(repo, docRel, codeRel) {
  if (!String(docRel ?? "").trim() || !String(codeRel ?? "").trim()) {
    return { status: "cant-tell", reason: "empty doc or code path" };
  }
  const cleanEnv = scrubGitEnv(process.env);
  const tryGitOut = (...args) => {
    try {
      return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: cleanEnv,
      }).trim();
    } catch {
      return null;
    }
  };
  const shallow = tryGitOut("rev-parse", "--is-shallow-repository");
  if (shallow === "true") {
    return { status: "cant-tell", reason: "shallow clone cannot compare full commit history timestamps" };
  }
  const docMeta = tryGitOut("log", "-1", "--format=%ct %H", "--", docRel);
  const codeMeta = tryGitOut("log", "-1", "--format=%ct %H", "--", codeRel);
  if (!docMeta || !codeMeta) {
    return { status: "cant-tell", reason: "missing git commit history for doc or code path" };
  }
  const [docTsRaw, docHash] = docMeta.split(/\s+/);
  const [codeTsRaw, codeHash] = codeMeta.split(/\s+/);
  const docTs = Number(docTsRaw);
  const codeTs = Number(codeTsRaw);
  if (!Number.isFinite(docTs) || !Number.isFinite(codeTs)) {
    return { status: "cant-tell", reason: "unparseable git commit timestamp" };
  }
  if (codeTs > docTs) {
    return { status: "stale", docTs, codeTs, lagSeconds: codeTs - docTs, reason: `${codeRel} changed after ${docRel}` };
  }
  if (codeTs === docTs && docHash && codeHash && docHash !== codeHash) {
    const isAncestor = tryGitOut("merge-base", "--is-ancestor", docHash, codeHash) !== null;
    if (isAncestor) {
      return { status: "stale", docTs, codeTs, lagSeconds: 0, reason: `${codeRel} changed in a newer same-second commit after ${docRel}` };
    }
  }
  return { status: "current", docTs, codeTs, lagSeconds: 0, reason: `${docRel} is at least as recent as ${codeRel}` };
}

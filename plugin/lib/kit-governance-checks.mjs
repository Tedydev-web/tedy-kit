import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CLI_CAPABILITIES } from "./cli-registry.mjs";
import { maskStringsAndComments } from "./comment-scan.mjs";
import { isScaffoldStubCli, kitSkills } from "./kit-checks.mjs";
import { moduleBoundaryErrors, moduleConcentrationMetrics } from "./kit-graph.mjs";
import { FIXED_CEILINGS_REGISTRY, controlAvailabilityErrors, dataFlowEgressErrors, exactSourceRuleRatchetErrors, fixedCeilingRegistryErrors, offlineCapabilityInvariantErrors, readMaskedConstExpression, styleEnforcementRegistryErrors } from "./kit-invariants-registry.mjs";
import { scanTree } from "./public-scan.mjs";
import { KIT_PUBLISH_APPLY_VERBS, KIT_PUBLISH_WRITE_VERBS } from "./publish-approval-settings.mjs";
import { trackerWriters } from "./tracker.mjs";
import { evaluateSkillRoutingLexical } from "./verified-eval.mjs";

const SKIP_DIRS = new Set([".git", "node_modules", "results", "evals"]);
const HOOK_TOP_KEYS = new Set(["hooks", "description"]);
const HOOK_GROUP_KEYS = new Set(["matcher", "hooks"]);
const HOOK_HANDLER_KEYS = new Set(["type", "command", "timeout", "onFailure", "if", "async", "statusMessage"]);
const MAX_POST_COMPACT_SKILL_CHARS = 19600;

const EXTRA_CLI_VERBS = {
  "antigravity-build.mjs": ["build", "check"],
  "doc-comment-file.mjs": ["post"],
  "domain-check.mjs": ["scan", "verify-findings"],
  "draft-lint.mjs": ["pin-sources", "pr-comment", "carry", "pr-reply", "doc-comment", "figma-comment"],
  "dual-host-smoke.mjs": ["check", "dist-check", "fixture-smoke", "live"],
  "evidence.mjs": ["build", "check", "none"],
  "figma-comments.mjs": ["list", "preview", "post", "reply", "delete"],
  "figma-read.mjs": ["text", "style", "props", "diff", "versions", "changes", "image", "snapshot"],
  "gdoc-comments.mjs": ["list", "changed", "export", "reply", "anchor", "edit", "delete"],
  "github-write.mjs": ["post", "reply", "edit", "pr-body", "resolve", "unresolve"],
  "handoff.mjs": ["create", "check", "list"],
  "infra-run.mjs": ["read", "preview", "run", "input"],
  "kb-search.mjs": ["search", "agenda", "get", "stats", "rebuild"],
  "kit-ctl.mjs": ["check", "mcp-pin", "inspect", "adr", "impact", "audit", "verify-grader", "aa-noise", "graph-write", "map-html", "trace-slice", "scaffold", "delete"],
  "lens-yield.mjs": ["report", "replies"],
  "op-status.mjs": ["plan"],
  "outbox.mjs": ["summary", "list", "stage", "clear"],
  "pending.mjs": ["list", "stub", "done"],
  "prd-section.mjs": ["find", "index", "shard"],
  "prior-art-index.mjs": ["check", "write"],
  "prior-art-sweep.mjs": ["subtitle"],
  "profile.mjs": ["init", "doctor", "show", "set", "path", "pin", "rebase", "publish-approval", "antigravity-sync"],
  "project-map.mjs": ["resolve", "missing", "get", "set", "doctor", "explain", "schema", "init-schema", "migrate", "discover"],
  "project-state.mjs": ["get", "set", "migrate"],
  "public-scan.mjs": ["tree", "file", "history"],
  "review-calibration.mjs": ["match", "record", "stale", "stamp", "trust"],
  "review-worktree.mjs": ["create", "remove", "path"],
  "session-search.mjs": ["search", "around", "recap", "recent", "stats"],
  "studio.mjs": ["reply", "cockpit", "canvas", "risk-map", "help"],
  "tedy-cli.mjs": ["init", "sync", "config", "codex-hook", "doctor", "compat", "clean-host", "uninstall", "release", "kb", "session", "adr", "impact", "inspect", "check", "graph-write", "map-html", "audit", "trace-slice", "sweep", "studio", "status", "handoff", "env", "runtime", "outbox", "undo", "map", "domain-check", "ui-check", "digest", "version", "help"],
  "undo.mjs": ["list", "pop"],
  "verify-secret.mjs": ["init", "set", "run", "list", "has", "probe", "unlock"],
};

export const RULES_ENFORCEMENT_LEDGER = Object.freeze([
  { rule: 1, mode: "judgment-only", surfaces: ["plugin/shared/agent-core.md"] },
  { rule: 2, mode: "mechanical", surfaces: ["plugin/lib/draft-lint.mjs", "plugin/tests/draft-lint.test.mjs"] },
  { rule: 3, mode: "mechanical", surfaces: ["plugin/gates/publish-quote-gate.mjs", "plugin/lib/action-grant.mjs"] },
  { rule: 4, mode: "mechanical", surfaces: ["plugin/gates/git-gate.mjs", "plugin/gates/host-write-gate.mjs"] },
  { rule: 5, mode: "mechanical", surfaces: ["plugin/gates/git-gate.mjs", "plugin/lib/release.mjs"] },
  { rule: 6, mode: "mechanical", surfaces: ["plugin/gates/git-gate.mjs", "plugin/lib/project-map.mjs"] },
  { rule: 7, mode: "mechanical", surfaces: ["plugin/lib/verified-eval.mjs", "plugin/shared/reconcile-flow.md"] },
  { rule: 8, mode: "judgment-only", surfaces: ["plugin/shared/decision-points.md"] },
  { rule: 9, mode: "judgment-only", surfaces: ["plugin/skills/dev/references/rebut.md"] },
  { rule: 10, mode: "mechanical", surfaces: ["plugin/gates/no-comments-gate.mjs", "plugin/lib/comment-scan.mjs"] },
  { rule: 11, mode: "mechanical", surfaces: ["plugin/lib/push-report.mjs", "plugin/gates/git-gate.mjs"] },
  { rule: 12, mode: "mechanical", surfaces: ["plugin/lib/studio-render.mjs", "plugin/lib/evidence.mjs"] },
  { rule: 13, mode: "mechanical", surfaces: ["plugin/lib/session-hooks.mjs", "plugin/lib/action-grant.mjs"] },
  { rule: 14, mode: "judgment-only", surfaces: ["plugin/shared/decision-points.md"] },
  { rule: 15, mode: "judgment-only", surfaces: ["plugin/shared/decision-points.md"] },
  { rule: 16, mode: "mechanical", surfaces: ["plugin/lib/verified-eval.mjs", "plugin/lib/session-hooks.mjs"] },
  { rule: 17, mode: "mechanical", surfaces: ["plugin/lib/session-hooks.mjs", "plugin/lib/antigravity-hook.mjs"] },
  { rule: 18, mode: "mechanical", surfaces: ["plugin/gates/host-write-gate.mjs", "plugin/gates/tester-gate.mjs"] },
  { rule: 19, mode: "mechanical", surfaces: ["plugin/lib/task-lint.mjs", "plugin/tests/task-lint.test.mjs"] },
  { rule: 20, mode: "mechanical", surfaces: ["plugin/lib/pending.mjs", "plugin/tests/pending.test.mjs"] },
  { rule: 21, mode: "mechanical", surfaces: ["plugin/gates/git-gate.mjs", "plugin/lib/tracker.mjs"] },
  { rule: 22, mode: "judgment-only", surfaces: ["plugin/shared/reconcile-flow.md"] },
  { rule: 23, mode: "judgment-only", surfaces: ["plugin/skills/review-pr/SKILL.md"] },
  { rule: 24, mode: "judgment-only", surfaces: ["plugin/skills/dev/SKILL.md"] },
  { rule: 25, mode: "mechanical", surfaces: ["plugin/lib/publish-batch.mjs", "plugin/gates/git-gate.mjs"] },
  { rule: 26, mode: "mechanical", surfaces: ["plugin/lib/review-calibration.mjs"] },
  { rule: 27, mode: "mechanical", surfaces: ["plugin/lib/kit-ctl.mjs", "plugin/lib/kit-digest.mjs"] },
]);

export { isScaffoldStubCli as isUntouchedScaffoldCli };

export function compareCountedBaseline(current, baseline, label) {
  if (current > baseline) return [`${label} grew (${current} > ${baseline}); fix the new violation`];
  if (current < baseline) return [`${label} shrank (${current} < ${baseline}); lower the baseline constant to ${current}`];
  return [];
}

export function compareFileBaselines(currentMap, baselineMap, label) {
  const errors = [];
  const files = [...new Set([...Object.keys(currentMap ?? {}), ...Object.keys(baselineMap ?? {})])].sort();
  for (const file of files) {
    const cur = Number(currentMap?.[file] ?? 0);
    const base = Number(baselineMap?.[file] ?? 0);
    if (cur > base) {
      errors.push(`${label} [${file}] grew (${cur} > ${base}); fix the new violation`);
    } else if (cur < base) {
      errors.push(`${label} [${file}] shrank (${cur} < ${base}); lower its baseline entry to ${cur}`);
    }
  }
  return errors;
}

const AGY_ONLY_TOOL_RE = /\b(?:ask_question|run_command|write_file|edit_file|invoke_subagent|manage_task)\b/;
const UNPORTABLE_CLAUDE_VAR_RE = /\$(?:\{CLAUDE_(?!PLUGIN_ROOT\b)[A-Z0-9_]+\}|CLAUDE_(?!PLUGIN_ROOT\b)[A-Z0-9_]+\b)/g;
const BRACED_OR_QUOTED_POS_ARG_RE = /\$\{[1-9]\}|`\$[1-9]`/;
const BARE_POS_ARG_RE = /(?:^|[\s"'=])(\$[1-9])(?=$|[\s"'`.,;:/)|>])/g;
const CURRENCY_PREFIX_RE = /\b(?:about|around|costs?|price|priced|pay|paid|spend|spent|budget|worth|under|over|below|above|per|usd|only|roughly|~)\s*$/i;
const CURRENCY_SUFFIX_RE = /^\s*(?:[-–—]\s*\$?\d|\/|\b(?:per|each|a\s+(?:day|week|month|year|run)|usd|dollars?|bucks?|cents?)\b)/i;

function hasPositionalArgPlaceholder(line) {
  if (BRACED_OR_QUOTED_POS_ARG_RE.test(line)) return true;
  for (const m of line.matchAll(BARE_POS_ARG_RE)) {
    const start = m.index + m[0].length - m[1].length;
    const before = line.slice(Math.max(0, start - 24), start);
    const after = line.slice(start + m[1].length, start + m[1].length + 24);
    if (CURRENCY_PREFIX_RE.test(before) || CURRENCY_SUFFIX_RE.test(after)) continue;
    return true;
  }
  return false;
}

export function crossHostSkillCompatErrors(repo) {
  const errors = [];
  const targets = [];
  for (const s of kitSkills(repo)) {
    targets.push({ rel: `plugin/skills/${s.name}/SKILL.md`, text: s.text });
    const refsDir = join(repo, "plugin/skills", s.name, "references");
    if (existsSync(refsDir)) {
      for (const rf of readdirSync(refsDir).filter((f) => f.endsWith(".md")).sort()) {
        targets.push({ rel: `plugin/skills/${s.name}/references/${rf}`, text: readFileSync(join(refsDir, rf), "utf8") });
      }
    }
  }
  if (existsSync(join(repo, "plugin/agents"))) {
    for (const f of readdirSync(join(repo, "plugin/agents")).filter((n) => n.endsWith(".md")).sort()) {
      targets.push({ rel: `plugin/agents/${f}`, text: readFileSync(join(repo, "plugin/agents", f), "utf8") });
    }
  }
  for (const { rel, text } of targets) {
    text.split("\n").forEach((line, idx) => {
      const agy = AGY_ONLY_TOOL_RE.exec(line);
      if (agy) errors.push(`${rel}:${idx + 1}: canonical Claude file references Antigravity-only tool "${agy[0]}"`);
      for (const m of line.matchAll(UNPORTABLE_CLAUDE_VAR_RE)) {
        errors.push(`${rel}:${idx + 1}: uses unportable host variable "${m[0]}" (only \${CLAUDE_PLUGIN_ROOT} compiles cross-host)`);
      }
      if (hasPositionalArgPlaceholder(line)) {
        errors.push(`${rel}:${idx + 1}: uses raw positional shell placeholder ($1..$9) which does not expand portably across hosts`);
      }
    });
  }
  return errors;
}

export function specNumericSymmetryErrors(repo) {
  const errors = [];
  for (const item of FIXED_CEILINGS_REGISTRY) {
    if (!item.spec || !item.specRe) continue;
    const codeAbs = join(repo, item.file);
    const specAbs = join(repo, item.spec);
    if (!existsSync(codeAbs)) {
      errors.push(`spec-numeric-symmetry: missing contracted code file ${item.file}`);
      continue;
    }
    if (!existsSync(specAbs)) {
      errors.push(`spec-numeric-symmetry: missing contracted spec file ${item.spec}`);
      continue;
    }
    const codeText = readFileSync(codeAbs, "utf8");
    const specText = readFileSync(specAbs, "utf8");
    const found = readMaskedConstExpression(codeText, item.symbol, { exportedOnly: true });
    if (found === null) {
      errors.push(`${item.file}: missing exported constant ${item.symbol} required by ${item.spec}`);
      continue;
    }
    if (found !== item.expected) {
      errors.push(`${item.file}: ${item.symbol} is "${found}", drifted from contract "${item.expected}" in ${item.spec}`);
    }
    if (!item.specRe.test(specText)) {
      errors.push(`${item.spec}: missing documented limit matching ${item.file} (${item.symbol})`);
    }
  }
  return errors;
}

const DISJOINT_DELIM_GROUP_RE = /^\((?:\?:)?\[((?:\\.|[^\]\\])+)\][+*](\\?[./,:;-])\)$/;

function charClassMatchesDelim(charClass, delim) {
  if (charClass.startsWith("^")) return true;
  try {
    return new RegExp(`[${charClass}]`).test(delim);
  } catch {
    return true;
  }
}

function isDisjointDelimitedGroup(groupText) {
  const m = DISJOINT_DELIM_GROUP_RE.exec(groupText);
  if (!m) return false;
  const delim = m[2].startsWith("\\") ? m[2].slice(1) : m[2];
  return !charClassMatchesDelim(m[1], delim);
}

function readUnboundedQuantifierLen(src, pos) {
  const ch = src[pos];
  if (ch === "+" || ch === "*") return 1;
  if (ch === "{") {
    const m = /^\{\d+,\d*\}/.exec(src.slice(pos));
    if (m) return m[0].length;
  }
  return 0;
}

function hasNestedQuantifierStack(rawSource) {
  const src = maskSafeDelimitedGroups(String(rawSource ?? ""));
  const stack = [{ hasQuant: false }];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "[") {
      i += 1;
      while (i < src.length && src[i] !== "]") {
        if (src[i] === "\\") i += 1;
        i += 1;
      }
      continue;
    }
    if (ch === "(") {
      stack.push({ hasQuant: false });
      continue;
    }
    if (ch === ")") {
      const top = stack.length > 1 ? stack.pop() : { hasQuant: false };
      const qLen = readUnboundedQuantifierLen(src, i + 1);
      if (qLen > 0) {
        if (top.hasQuant) return true;
        stack[stack.length - 1].hasQuant = true;
        i += qLen;
      } else if (top.hasQuant) {
        stack[stack.length - 1].hasQuant = true;
      }
      continue;
    }
    const qLen = readUnboundedQuantifierLen(src, i);
    if (qLen > 0) {
      stack[stack.length - 1].hasQuant = true;
      i += qLen - 1;
    }
  }
  return false;
}

function maskSafeDelimitedGroups(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src[i] === "\\") {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (src[i] === "[") {
      let j = i + 1;
      while (j < src.length && src[j] !== "]") {
        j += src[j] === "\\" ? 2 : 1;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (src[i] === "(") {
      let depth = 1;
      let j = i + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "[") {
          j += 1;
          while (j < src.length && src[j] !== "]") j += src[j] === "\\" ? 2 : 1;
          j += 1;
          continue;
        }
        if (src[j] === "(") depth += 1;
        else if (src[j] === ")") depth -= 1;
        j += 1;
      }
      const grp = src.slice(i, j);
      if (isDisjointDelimitedGroup(grp)) {
        out += "X";
        i = j;
        continue;
      }
    }
    out += src[i];
    i += 1;
  }
  return out;
}

export function staticRedosPatternErrors(entries) {
  const errors = [];
  for (const { name, source } of entries) {
    if (hasNestedQuantifierStack(source)) {
      errors.push(`static ReDoS hazard in regex "${name}": nested quantifier detected`);
    }
  }
  return errors;
}

function extractConstRegexFromLine(line) {
  const head = /^\s*(?:export\s+)?const\s+([A-Z0-9_]+)\s*=\s*\//.exec(line);
  if (!head) return null;
  let inClass = false;
  let i = head[0].length;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]" && inClass) inClass = false;
    else if (ch === "/" && !inClass) {
      const rest = line.slice(i + 1);
      if (/^[a-z]*\s*;?\s*$/.test(rest)) {
        return { id: head[1], source: line.slice(head[0].length, i) };
      }
      return null;
    }
    i += 1;
  }
  return null;
}

function scanRepoCriticalRegexes(repo) {
  const collected = [];
  for (const rel of [
    "plugin/lib/api-request.mjs",
    "plugin/lib/secret-redact.mjs",
    "plugin/lib/public-scan.mjs",
    "plugin/lib/domain-check.mjs",
    "plugin/lib/domain-check-rules.mjs",
    "plugin/lib/prior-art-sweep.mjs",
  ]) {
    const abs = join(repo, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, idx) => {
      const m = extractConstRegexFromLine(line);
      if (m) collected.push({ name: `${rel}:${idx + 1} (${m.id})`, source: m.source });
    });
  }
  return staticRedosPatternErrors(collected);
}

const CORE_MODULE_HOTSPOT_BASELINE = Object.freeze({
  "plugin/lib/project-map.mjs": 38,
  "plugin/gates/git-gate.mjs": 23,
  "plugin/lib/gate-dispatch.mjs": 23,
  "plugin/lib/tracker.mjs": 15,
  "plugin/lib/gate-log-call.mjs": 12,
});

export function cliCapabilityCoverageErrors(repo, manifest) {
  const errors = [];
  const manifestIds = new Set();
  for (const cli of manifest.clis ?? []) {
    manifestIds.add(`${cli.id}.mjs`);
    if (isScaffoldStubCli(repo, cli)) continue;
    const cap = CLI_CAPABILITIES[`${cli.id}.mjs`];
    if (!cap) {
      errors.push(`CLI_CAPABILITIES missing entry for manifest CLI "${cli.id}.mjs"`);
      continue;
    }
    if (cap.id !== cli.id) {
      errors.push(`CLI_CAPABILITIES["${cli.id}.mjs"].id is "${cap.id}", expected "${cli.id}"`);
    }
    const eff = cap.effects;
    if (!eff || typeof eff.writesState !== "boolean" || typeof eff.networkWrite !== "boolean" || typeof eff.mutatesHost !== "boolean") {
      errors.push(`CLI_CAPABILITIES["${cli.id}.mjs"] missing boolean effects { writesState, networkWrite, mutatesHost }`);
    }
  }
  const retired = new Set(manifest.retired ?? []);
  if ((manifest.clis ?? []).length >= 40) {
    for (const key of Object.keys(CLI_CAPABILITIES)) {
      if (key === "tedy.mjs" || key === "tedy-cli.mjs" || retired.has(key)) continue;
      if (!manifestIds.has(key)) {
        errors.push(`CLI_CAPABILITIES["${key}"] has no matching entry in kit.manifest.json clis`);
      }
    }
  }
  return errors;
}

function buildKnownCliVerbsMap() {
  const map = new Map();
  const addVerbs = (script, verbs) => {
    if (!Array.isArray(verbs)) return;
    if (!map.has(script)) map.set(script, new Set());
    const set = map.get(script);
    for (const v of verbs) {
      if (typeof v === "string" && !v.startsWith("-")) set.add(v);
    }
  };
  for (const [script, cap] of Object.entries(CLI_CAPABILITIES)) {
    if (Array.isArray(cap.readVerbs)) addVerbs(script, cap.readVerbs);
    if (Array.isArray(cap.reviewerVerbs)) addVerbs(script, cap.reviewerVerbs);
  }
  for (const [script, verbs] of Object.entries(KIT_PUBLISH_WRITE_VERBS)) addVerbs(script, verbs);
  for (const [script, verbs] of Object.entries(KIT_PUBLISH_APPLY_VERBS)) addVerbs(script, verbs);
  for (const adapter of trackerWriters()) {
    addVerbs(adapter.cli, [...(adapter.readVerbs ?? []), ...(adapter.writeVerbs ?? []), ...(adapter.applyVerbs ?? []), "preview", "pr-body"]);
  }
  for (const [script, verbs] of Object.entries(EXTRA_CLI_VERBS)) addVerbs(script, verbs);
  return map;
}

function walkMarkdownFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdownFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

export function cliVerbReferenceErrors(repo) {
  const knownMap = buildKnownCliVerbsMap();
  const files = [
    ...["README.md", "AGENTS.md", "CLAUDE.md"].map((f) => join(repo, f)).filter((f) => existsSync(f)),
    ...walkMarkdownFiles(join(repo, "docs/specs")),
    ...walkMarkdownFiles(join(repo, "plugin")),
  ];
  const spanRe = /`([^`\n]+)`/g;
  const callRe = /(?:^|\s)(?:node\s+)?(?:(?:\$\{CLAUDE_PLUGIN_ROOT\}|<plugin>|plugin|scripts)\/[A-Za-z0-9_./-]*\/)?([a-z][a-z0-9-]*\.mjs)\s+([a-z][a-z0-9-]*)(?=\s|$)/g;
  const errors = [];
  for (const abs of files) {
    const rel = relative(repo, abs).replace(/\\/g, "/");
    const lines = readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, idx) => {
      for (const span of line.matchAll(spanRe)) {
        const content = span[1];
        for (const m of content.matchAll(callRe)) {
          const [, scriptName, verb] = m;
          const allowed = knownMap.get(scriptName);
          if (!allowed || allowed.size === 0) continue;
          if (!allowed.has(verb)) {
            errors.push(`${rel}:${idx + 1}: references unknown subcommand "${scriptName} ${verb}" (allowed: ${[...allowed].sort().join(", ")})`);
          }
        }
      }
    });
  }
  return errors;
}

const CSO_WORKFLOW_PATTERNS = [
  /\((?:[^)]*,\s*){2,}(?:build|verify|commit|post|approve|push)[^)]*\)/i,
  /\b(?:post them (?:only )?after|hand the run to a|turn a \w+ into a [\w\s]+,\s*draft)\b/i,
  /\bstep\s*1\b/i,
];

export function csoDescriptionErrors(skills) {
  const errors = [];
  for (const { name, text } of skills) {
    const desc = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1]?.match(/^description:\s*(.+)$/m)?.[1] ?? "";
    const [positivePart] = desc.split(/\.\s*Not for\b/i);
    if (CSO_WORKFLOW_PATTERNS.some((re) => re.test(positivePart))) {
      errors.push(`${name}: description contains multi-step workflow summary (CSO shortcut hazard); state triggering symptoms and boundaries only`);
    }
  }
  return errors;
}

export function findDuplicateJsonKeys(jsonText) {
  const src = String(jsonText ?? "");
  let pos = 0;
  const duplicates = [];

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  };

  const readString = () => {
    if (src[pos] !== '"') return null;
    pos += 1;
    let out = "";
    while (pos < src.length) {
      const ch = src[pos++];
      if (ch === '"') return out;
      if (ch === "\\") {
        if (pos >= src.length) break;
        const esc = src[pos++];
        if (esc === "u") {
          const hex = src.slice(pos, pos + 4);
          pos += 4;
          out += String.fromCharCode(Number.parseInt(hex, 16) || 0);
        } else {
          out += esc;
        }
      } else {
        out += ch;
      }
    }
    return out;
  };

  const parseValue = (pathPrefix) => {
    skipWs();
    if (pos >= src.length) return;
    const ch = src[pos];
    if (ch === "{") {
      pos += 1;
      const seen = new Set();
      skipWs();
      if (src[pos] === "}") {
        pos += 1;
        return;
      }
      while (pos < src.length) {
        skipWs();
        const key = readString();
        if (key === null) break;
        const fullKey = `${pathPrefix}.${key}`;
        if (seen.has(key)) duplicates.push(fullKey);
        seen.add(key);
        skipWs();
        if (src[pos] === ":") pos += 1;
        parseValue(fullKey);
        skipWs();
        if (src[pos] === ",") {
          pos += 1;
          continue;
        }
        if (src[pos] === "}") {
          pos += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === "[") {
      pos += 1;
      skipWs();
      if (src[pos] === "]") {
        pos += 1;
        return;
      }
      let idx = 0;
      while (pos < src.length) {
        parseValue(`${pathPrefix}[${idx++}]`);
        skipWs();
        if (src[pos] === ",") {
          pos += 1;
          continue;
        }
        if (src[pos] === "]") {
          pos += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    while (pos < src.length && !/[\s,\]}]/.test(src[pos])) pos += 1;
  };

  parseValue("$");
  return duplicates;
}

export function hooksJsonIntegrityErrors(repo, manifest) {
  const errors = [];
  for (const rel of ["plugin/hooks/hooks.json", "kit.manifest.json", "plugin/.claude-plugin/plugin.json"]) {
    const abs = join(repo, rel);
    if (!existsSync(abs)) continue;
    const raw = readFileSync(abs, "utf8");
    for (const dup of findDuplicateJsonKeys(raw)) {
      errors.push(`${rel}: duplicate JSON key at ${dup}`);
    }
  }
  const hooksAbs = join(repo, "plugin/hooks/hooks.json");
  if (existsSync(hooksAbs)) {
    const parsed = JSON.parse(readFileSync(hooksAbs, "utf8"));
    for (const k of Object.keys(parsed)) {
      if (!HOOK_TOP_KEYS.has(k)) errors.push(`plugin/hooks/hooks.json: unknown top-level key "${k}"`);
    }
    for (const [event, groups] of Object.entries(parsed.hooks ?? {})) {
      if (!Array.isArray(groups)) {
        errors.push(`plugin/hooks/hooks.json: hooks.${event} must be an array`);
        continue;
      }
      groups.forEach((group, gIdx) => {
        for (const gk of Object.keys(group ?? {})) {
          if (!HOOK_GROUP_KEYS.has(gk)) errors.push(`plugin/hooks/hooks.json: hooks.${event}[${gIdx}] unknown key "${gk}"`);
        }
        for (const [hIdx, handler] of (Array.isArray(group?.hooks) ? group.hooks : []).entries()) {
          for (const hk of Object.keys(handler ?? {})) {
            if (!HOOK_HANDLER_KEYS.has(hk)) {
              errors.push(`plugin/hooks/hooks.json: hooks.${event}[${gIdx}].hooks[${hIdx}] unknown key "${hk}"`);
            }
          }
        }
      });
    }
  }
  for (const skill of manifest?.skills ?? []) {
    const abs = join(repo, skill.path);
    if (!existsSync(abs)) continue;
    const len = readFileSync(abs, "utf8").length;
    if (len > MAX_POST_COMPACT_SKILL_CHARS) {
      errors.push(`${skill.path}: ${len} chars exceeds post-compaction skill ceiling (${MAX_POST_COMPACT_SKILL_CHARS})`);
    }
  }
  return errors;
}

export function rulesEnforcementLedgerErrors(repo) {
  const errors = [];
  const seen = new Set();
  for (const entry of RULES_ENFORCEMENT_LEDGER) {
    seen.add(entry.rule);
    if (entry.mode !== "mechanical" && entry.mode !== "judgment-only") {
      errors.push(`RULES_ENFORCEMENT_LEDGER rule ${entry.rule}: invalid mode "${entry.mode}"`);
    }
    if (!Array.isArray(entry.surfaces) || !entry.surfaces.length) {
      errors.push(`RULES_ENFORCEMENT_LEDGER rule ${entry.rule}: must declare at least one surface`);
      continue;
    }
    for (const surf of entry.surfaces) {
      if (!existsSync(join(repo, surf))) {
        errors.push(`RULES_ENFORCEMENT_LEDGER rule ${entry.rule}: missing surface "${surf}"`);
      }
    }
  }
  for (let r = 1; r <= 27; r += 1) {
    if (!seen.has(r)) errors.push(`RULES_ENFORCEMENT_LEDGER missing rule ${r}`);
  }
  return errors;
}

export function gateEmptyCatchErrors(repo) {
  const gatesDir = join(repo, "plugin/gates");
  const targets = [
    ...(existsSync(gatesDir) ? readdirSync(gatesDir).filter((f) => f.endsWith(".mjs")).sort().map((f) => `plugin/gates/${f}`) : []),
    "plugin/lib/action-grant.mjs",
    "plugin/lib/antigravity-hook.mjs",
    "plugin/lib/codex-hook.mjs",
    "plugin/lib/gate-dispatch.mjs",
    "plugin/lib/hook-io.mjs",
  ];
  const errors = [];
  const emptyCatchRe = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
  for (const rel of targets) {
    const abs = join(repo, rel);
    if (!existsSync(abs)) continue;
    const raw = readFileSync(abs, "utf8");
    const masked = maskStringsAndComments(raw, "js");
    for (const m of masked.matchAll(emptyCatchRe)) {
      const line = masked.slice(0, m.index).split("\n").length;
      errors.push(`${rel}:${line}: empty catch {} on security gate boundary`);
    }
  }
  return errors;
}

const PRODUCTION_ENTRY_PREFIXES = [
  "bin/",
  "scripts/",
  "plugin/scripts/",
  "plugin/gates/",
  "plugin/trackers/",
  "plugin/deployers/",
  "plugin/skills/",
];

export function productionReachabilityErrors(repo, graph) {
  const libDir = join(repo, "plugin/lib");
  if (!existsSync(libDir) || !graph || !Array.isArray(graph.moduleEdges)) return [];
  const libModules = readdirSync(libDir)
    .filter((f) => f.endsWith(".mjs"))
    .sort()
    .map((f) => `plugin/lib/${f}`);
  if (!libModules.length) return [];
  const adj = new Map();
  const seeds = new Set();
  for (const edge of graph.moduleEdges) {
    if (edge.kind !== "imports" && edge.kind !== "dynamic-imports") continue;
    if (!adj.has(edge.from)) adj.set(edge.from, []);
    adj.get(edge.from).push(edge.to);
    if (PRODUCTION_ENTRY_PREFIXES.some((prefix) => edge.from.startsWith(prefix))) {
      seeds.add(edge.from);
    }
  }
  const visited = new Set(seeds);
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i];
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  const errors = [];
  for (const mod of libModules) {
    if (!visited.has(mod)) {
      errors.push(`production-reachability: ${mod} is unreachable from production entrypoints (bin/, scripts/, plugin/scripts/, plugin/gates/, plugin/trackers/, plugin/deployers/, plugin/skills/)`);
    }
  }
  return errors;
}

const KNOWN_PUBLIC_SCAN_FILE = "docs/public-scan-known.txt";

export function parsePublicScanKnownFile(repo, knownRel = KNOWN_PUBLIC_SCAN_FILE) {
  const knownFile = join(repo, knownRel);
  const entries = [];
  const formatErrors = [];
  if (!existsSync(knownFile)) return { entries, formatErrors };
  const lines = readFileSync(knownFile, "utf8").split("\n");
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("commit:") && !/^commit:[0-9a-f]{12} \S+ 1$/.test(trimmed)) {
      formatErrors.push(`${knownRel}:${index + 1} is not "commit:<12 hex> <rule> 1"`);
      return;
    }
    const match = /^(.+) (\S+) (\d+)$/.exec(trimmed);
    if (!match) {
      formatErrors.push(`${knownRel}:${index + 1} is not "<path> <rule> <count>"`);
      return;
    }
    const count = Number(match[3]);
    if (!Number.isInteger(count) || count <= 0) {
      formatErrors.push(`${knownRel}:${index + 1} must have a positive integer count`);
      return;
    }
    entries.push({ sourcePath: match[1], ruleId: match[2], exactCount: count });
  });
  return { entries, formatErrors };
}

export function publicScanKnownRatchetErrors(repo, hits = null, { knownRel = KNOWN_PUBLIC_SCAN_FILE, checkDenylistRules = false } = {}) {
  const { entries, formatErrors } = parsePublicScanKnownFile(repo, knownRel);
  const actualHits = hits ?? scanTree(repo, []);
  const currentEntries = actualHits.map(({ label, rule }) => ({ sourcePath: label, ruleId: rule, exactCount: 1 }));
  const inFiles = entries.filter(({ sourcePath }) => !sourcePath.startsWith("commit:"));
  const ratchetErrors = exactSourceRuleRatchetErrors(currentEntries, inFiles, "public-scan", {
    repo,
    skipShrinkForRule: checkDenylistRules ? null : (ruleId) => ruleId.startsWith("denylist#"),
  });
  return [...formatErrors, ...ratchetErrors];
}

export function runGovernanceChecks(repo, manifest) {
  const routing = evaluateSkillRoutingLexical(repo);
  const graphPath = manifest?.graph ? join(repo, manifest.graph) : "";
  const graph = graphPath && existsSync(graphPath) ? JSON.parse(readFileSync(graphPath, "utf8")) : null;
  const boundaryErrors = graph ? moduleBoundaryErrors(graph) : [];
  const reachabilityErrors = graph ? productionReachabilityErrors(repo, graph) : [];
  const hotspotMap = Object.fromEntries(
    (graph ? moduleConcentrationMetrics(graph).hotspots : [])
      .filter((h) => h.file.startsWith("plugin/lib/") || h.file.startsWith("plugin/gates/"))
      .map((h) => [h.file, h.fanIn + h.fanOut]),
  );
  const concentrationErrors = graph ? compareFileBaselines(hotspotMap, CORE_MODULE_HOTSPOT_BASELINE, "module-concentration-hotspot") : [];
  return [
    ...cliCapabilityCoverageErrors(repo, manifest),
    ...cliVerbReferenceErrors(repo),
    ...csoDescriptionErrors(kitSkills(repo)),
    ...hooksJsonIntegrityErrors(repo, manifest),
    ...rulesEnforcementLedgerErrors(repo),
    ...gateEmptyCatchErrors(repo),
    ...boundaryErrors,
    ...reachabilityErrors,
    ...concentrationErrors,
    ...crossHostSkillCompatErrors(repo),
    ...specNumericSymmetryErrors(repo),
    ...dataFlowEgressErrors(repo),
    ...offlineCapabilityInvariantErrors(repo, graph, CLI_CAPABILITIES),
    ...controlAvailabilityErrors(repo, manifest),
    ...fixedCeilingRegistryErrors(repo, manifest),
    ...styleEnforcementRegistryErrors(repo),
    ...publicScanKnownRatchetErrors(repo),
    ...scanRepoCriticalRegexes(repo),
    ...routing.failures.map((f) => `skill-routing: ${f}`),
  ];
}

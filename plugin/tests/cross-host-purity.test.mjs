import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { buildAntigravityPlugin, compileRulesForAgy } from "../lib/antigravity-build.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { buildCodexPlugin } from "../lib/codex-build.mjs";
import { languageReminder } from "../lib/session-hooks.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const PLUGIN_ROOT = new URL("../", import.meta.url).pathname.replace(/\/$/, "");
const MANIFEST = JSON.parse(readFileSync(new URL("../../kit.manifest.json", import.meta.url), "utf8"));
const SKILL_ALT = MANIFEST.skills.map((s) => s.id).join("|");
const AGENT_ALT = MANIFEST.agents.map((a) => a.id).join("|");

function walkMarkdownFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "evals") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdownFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

const AGY_FORBIDDEN_PATTERNS = [
  { name: "AskUserQuestion tool name", re: /\bAskUserQuestion\b/ },
  { name: "Claude AskUserQuestion option labels/descriptions schema", re: /option labels and descriptions|each option's label and\s+description|Every option description states|header at most 12 characters/ },
  { name: "Claude AskUserQuestion multiSelect field", re: /`multiSelect:\s*true`/ },
  { name: "Claude Skill tool invocation prose", re: /through the Skill tool/ },
  { name: "Claude Agent subagent_type parameter", re: /\bsubagent_type\b/ },
  { name: "Claude colon-prefixed skill slash syntax", re: /\/tedy:[a-z*]/ },
  { name: "Claude colon-prefixed role or agent identifier", re: new RegExp(`\\btedy:(?:${SKILL_ALT}|${AGENT_ALT})\\b`) },
  { name: "unexpanded ${CLAUDE_PLUGIN_ROOT}", re: /\$\{CLAUDE_PLUGIN_ROOT\}/ },
  { name: "Claude Bash background option prose", re: /Bash tool's background option/ },
  { name: "Claude-only tool names", re: /\b(?:TodoWrite|NotebookEdit|MultiEdit|WebFetch|WebSearch)\b/ },
  { name: "Claude /reload-plugins command", re: /\/reload-plugins\b/ },
  { name: "Claude foreground Agent spawn prose", re: /spawn [^\n]* in the foreground|spawned in the foreground/ },
  { name: "unmapped skills/<role>/ path without tedy- prefix", re: new RegExp(`skills/(?:${SKILL_ALT})/`) },
];

const CLAUDE_FORBIDDEN_IN_SKILLS_AND_AGENTS = [
  { name: "Antigravity invoke_subagent tool in Claude skills/agents", re: /\binvoke_subagent\b/ },
  { name: "Antigravity ask_question tool in Claude skills/agents", re: /\bask_question\b/ },
  { name: "Antigravity run_command flags in Claude skills/agents", re: /\b(?:WaitMsBeforeAsync|IsDaemon)\b/ },
  { name: "Antigravity hyphen-prefixed skill slash syntax in Claude skills/agents", re: new RegExp(`/tedy-(?:${SKILL_ALT})\\b`) },
];

test("every <plugin> path a page names exists in the build that ships the page, on each host", () => {
  const codex = join(tempDir("tedy-paths-codex-"), "plugins", "tedy");
  const agy = join(tempDir("tedy-paths-agy-"), "plugins", "tedy");
  buildCodexPlugin(codex, { sourceDir: PLUGIN_ROOT });
  buildAntigravityPlugin(agy, { sourceDir: PLUGIN_ROOT });
  for (const root of [PLUGIN_ROOT, codex, agy]) {
    const named = walkMarkdownFiles(root).flatMap((page) => [...readFileSync(page, "utf8").matchAll(/(?:<plugin>|\$\{CLAUDE_PLUGIN_ROOT\})\/([\w./-]*[\w-]\.(?:md|mjs|json|js))/g)].map(([, path]) => [relative(root, page), path]));
    assert.ok(named.length > 100, `${named.length} paths in ${root}`);
    assert.deepEqual(named.filter(([, path]) => !existsSync(join(root, path))), []);
  }
});

test("compiled Antigravity bundle and compiled rules contain zero leaked Claude-exclusive syntax", () => {
  const bundleDir = join(tempDir("tedy-purity-agy-"), "tedy");
  buildAntigravityPlugin(bundleDir, { sourceDir: PLUGIN_ROOT });

  const mdFiles = walkMarkdownFiles(bundleDir);
  assert.ok(mdFiles.length >= 25, `expected >= 25 markdown files in bundle, got ${mdFiles.length}`);

  const violations = [];
  for (const file of mdFiles) {
    const rel = relative(bundleDir, file);
    const text = readFileSync(file, "utf8");
    for (const { name, re } of AGY_FORBIDDEN_PATTERNS) {
      const match = re.exec(text);
      if (match) violations.push(`${rel} [${name}]: ${JSON.stringify(match[0])}`);
    }
  }

  const templateCompiled = compileRulesForAgy(readFileSync(join(PLUGIN_ROOT, "shared", "rules-template.md"), "utf8"));
  const personalFixture = compileRulesForAgy(
    [
      "# Personal working style",
      "Ask in one AskUserQuestion (options from findings, recommended first, each with its consequence).",
      "No question before a command whose own prompt approves it (push, merge, publish, release.mjs); /tedy:* skills.",
      "Route PRs to /tedy:review-pr, tasks to /tedy:pm, code to /tedy:dev, pending to /tedy:pending.",
      "Status moves through /tedy:dev or /tedy:review-pr, each approved at its publish prompt, after the text is quoted.",
    ].join("\n"),
  );

  for (const [label, text] of [
    ["compiled rules-template.md", templateCompiled],
    ["compiled personal rules fixture", personalFixture],
  ]) {
    for (const { name, re } of AGY_FORBIDDEN_PATTERNS) {
      const match = re.exec(text);
      if (match) violations.push(`${label} [${name}]: ${JSON.stringify(match[0])}`);
    }
  }

  assert.deepEqual(violations, [], `Claude-only syntax leaked into Antigravity bundle:\n${violations.join("\n")}`);
});

test("canonical Claude skills and agents remain native to Claude Code without Antigravity tool leaks", () => {
  const claudeMdFiles = [
    ...walkMarkdownFiles(join(PLUGIN_ROOT, "skills")),
    ...walkMarkdownFiles(join(PLUGIN_ROOT, "agents")),
  ];
  assert.ok(claudeMdFiles.length >= 15);

  const violations = [];
  for (const file of claudeMdFiles) {
    const rel = relative(PLUGIN_ROOT, file);
    const text = readFileSync(file, "utf8");
    for (const { name, re } of CLAUDE_FORBIDDEN_IN_SKILLS_AND_AGENTS) {
      const match = re.exec(text);
      if (match) violations.push(`${rel} [${name}]: ${JSON.stringify(match[0])}`);
    }
  }
  assert.deepEqual(violations, [], `Antigravity-only syntax leaked into Claude skills/agents:\n${violations.join("\n")}`);

  const claudeHooks = JSON.parse(readFileSync(join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf8"));
  assert.ok(claudeHooks.hooks?.PreToolUse);
  assert.ok(claudeHooks.hooks?.PostToolUse);
  assert.ok(claudeHooks.hooks?.SessionStart);
  assert.ok(claudeHooks.hooks?.Stop);
  assert.match(JSON.stringify(claudeHooks), /\$\{CLAUDE_PLUGIN_ROOT\}/);
});

test("runtime reminders and Antigravity hook responses emit native schemas per host", async () => {
  const claudeLang = languageReminder("vi", "claude");
  assert.match(claudeLang, /AskUserQuestion/);
  assert.match(claudeLang, /option labels and descriptions/);
  assert.doesNotMatch(claudeLang, /ask_question/);

  const agyLang = languageReminder("vi", "agy");
  assert.match(agyLang, /ask_question/);
  assert.match(agyLang, /plain-string entry in options/);
  assert.doesNotMatch(agyLang, /AskUserQuestion|option labels and descriptions|\bheader\b/);

  const prevProfile = process.env.TEDY_PROFILE_DIR;
  const prevState = process.env.TEDY_STATE_DIR;
  process.env.TEDY_PROFILE_DIR = profileWith({ language: { chat: "vi" } });
  process.env.TEDY_STATE_DIR = tempDir("tedy-purity-hook-state-");
  try {
    const startRes = await dispatchAntigravityHook(
      JSON.stringify({ hookEventName: "SessionStart", conversationId: "p1", rootConversationId: "p1", cwd: tempDir("tedy-purity-cwd-") }),
      "SessionStart",
    );
    const startMsg = startRes.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
    assert.match(startMsg, /ask_question/);
    for (const { name, re } of AGY_FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(startMsg, re, `SessionStart leaked ${name}: ${startMsg}`);
    }
  } finally {
    process.env.TEDY_PROFILE_DIR = prevProfile;
    process.env.TEDY_STATE_DIR = prevState;
  }
});

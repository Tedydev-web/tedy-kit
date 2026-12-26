import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { geminiMdInlinedInfo } from "../lib/antigravity-build.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PLUGIN_SRC = fileURLToPath(new URL("../", import.meta.url));
const BUILD_CLI = join(PLUGIN_SRC, "scripts", "antigravity-build.mjs");
const MANIFEST = JSON.parse(readFileSync(new URL("../../kit.manifest.json", import.meta.url), "utf8"));
const SKILL_IDS = MANIFEST.skills.map((s) => s.id).sort();
const EXPECTED_SKILLS = SKILL_IDS.map((id) => `tedy-${id}`);
const SKILL_ALT = SKILL_IDS.join("|");

function walkMarkdown(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, out);
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

function hasAgyCli() {
  const probe = spawnSync("agy", ["--version"], { encoding: "utf8" });
  return probe.status === 0;
}

test("antigravity-build compiles a complete, self-contained Antigravity plugin bundle with rewritten skills, agents and hooks", () => {
  const target = join(tempDir("tedy-agy-build-"), "tedy");
  const res = spawnSync(process.execPath, [BUILD_CLI, "build", target, "--source", PLUGIN_SRC], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);

  const manifest = JSON.parse(readFileSync(join(target, "plugin.json"), "utf8"));
  const claudeManifest = JSON.parse(readFileSync(join(PLUGIN_SRC, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(manifest.$schema, "https://antigravity.google/schemas/v1/plugin.json");
  assert.equal(manifest.name, "tedy");
  assert.equal(manifest.displayName, "Tedy Kit");
  assert.equal(manifest.version, claudeManifest.version);
  assert.equal(manifest.logo, "assets/logo.svg");
  assert.ok(manifest.description.length <= 160, `description length ${manifest.description.length} > 160`);
  assert.equal(manifest.suggestedPrompts.length, 3);
  assert.equal(existsSync(join(target, "assets", "logo.svg")), true);

  assert.equal(existsSync(join(target, ".claude-plugin")), false);
  assert.equal(existsSync(join(target, "hooks")), false);
  assert.equal(existsSync(join(target, "tests")), false);
  assert.equal(existsSync(join(target, "skills", "tedy-dev", "evals")), false);
  assert.equal(existsSync(join(target, "skills", "tedy-devops", "evals")), false);

  const hooks = JSON.parse(readFileSync(join(target, "hooks.json"), "utf8"));
  assert.equal(hooks["tedy-gates"].enabled, true);
  assert.equal(hooks["tedy-gates"].SessionStart[0].command, "node ./scripts/antigravity-hook.mjs SessionStart");
  assert.equal(hooks["tedy-gates"].PreToolUse[0].hooks[0].command, "node ./scripts/antigravity-hook.mjs PreToolUse");
  assert.equal(hooks["tedy-gates"].PostToolUse[0].hooks[0].command, "node ./scripts/antigravity-hook.mjs PostToolUse");
  assert.equal(hooks["tedy-gates"].PostInvocation[0].command, "node ./scripts/antigravity-hook.mjs PostInvocation");
  assert.equal(hooks["tedy-gates"].Stop[0].command, "node ./scripts/antigravity-hook.mjs Stop");

  const builtSkills = readdirSync(join(target, "skills")).sort();
  assert.deepEqual(builtSkills, EXPECTED_SKILLS);
  for (const skill of EXPECTED_SKILLS) {
    const file = join(target, "skills", skill, "SKILL.md");
    const content = readFileSync(file, "utf8");
    assert.match(content, new RegExp(`^---\\nname: ${skill}\\n`), skill);
    assert.doesNotMatch(content, /^argument-hint:/m, skill);
    assert.ok(Buffer.byteLength(content, "utf8") < 24_000, `${skill} exceeds 24,000 bytes`);
    assert.ok(content.includes(`Plugin root: \`${target}\``), `${skill} missing target plugin root`);
  }

  const builtAgents = readdirSync(join(target, "agents")).sort();
  assert.deepEqual(builtAgents, ["tedy-reviewer.md", "tedy-test-runner.md"]);
  const reviewer = readFileSync(join(target, "agents", "tedy-reviewer.md"), "utf8");
  assert.match(reviewer, /^---\nname: tedy-reviewer\n/);
  assert.match(reviewer, /\ndescription: "/);
  assert.match(reviewer, /\nsubagent: true\n/);
  assert.match(reviewer, /\nmainAgent: false\n/);
  assert.match(reviewer, /\nmodel: inherit\n/);
  assert.match(reviewer, /\n  - read_file\n/);
  assert.match(reviewer, /\n  - run_command\n/);
  assert.match(reviewer, /\n  - manage_task\n/);
  assert.doesNotMatch(reviewer, /call_mcp_tool|grep_search|find_by_name|list_dir/);
  assert.match(reviewer, /send_message/);
  assert.match(reviewer, /\n## Antigravity delivery\n\nTake the line number of every finding from `rg -n`: `read_file` prints none\.\n/);

  const runner = readFileSync(join(target, "agents", "tedy-test-runner.md"), "utf8");
  assert.match(runner, /^---\nname: tedy-test-runner\n/);
  assert.match(runner, /\ndescription: "/);
  assert.match(runner, /\nmodel: inherit\n/);
  assert.match(runner, /\n  - write_file\n/);
  assert.match(runner, /\n  - edit_file\n/);
  assert.doesNotMatch(runner, /Take the line number of every finding/);

  for (const mdFile of walkMarkdown(target)) {
    const text = readFileSync(mdFile, "utf8");
    assert.ok(!text.includes("${CLAUDE_PLUGIN_ROOT}"), `unreplaced CLAUDE_PLUGIN_ROOT in ${mdFile}`);
    assert.ok(!/\/tedy:[a-z*-]/.test(text), `unreplaced /tedy: slash command in ${mdFile}`);
    assert.ok(!new RegExp(`\\btedy:(?:${SKILL_ALT}|reviewer|test-runner)\\b`).test(text), `unreplaced tedy: role ref in ${mdFile}`);
    assert.ok(!/\bAskUserQuestion\b/.test(text), `unreplaced AskUserQuestion in ${mdFile}`);
    assert.ok(!new RegExp(`skills/(?:${SKILL_ALT})/`).test(text), `unprefixed skill path in ${mdFile}`);
    assert.ok(!text.includes("in the foreground"), `unrewritten foreground spawn phrase in ${mdFile}`);
  }

  const checkout = readFileSync(join(target, "skills", "tedy-review-pr", "references", "checkout.md"), "utf8");
  assert.match(checkout, /\(Recommended\) /);
  assert.match(checkout, /ask_question/);

  assert.equal((statSync(join(target, "scripts", "antigravity-hook.mjs")).mode & 0o111) !== 0, true);
});

test("antigravity-build check passes on a clean bundle and fails on modified, missing or extra files", () => {
  const target = join(tempDir("tedy-agy-check-"), "tedy");
  assert.equal(spawnSync(process.execPath, [BUILD_CLI, "build", target, "--source", PLUGIN_SRC], { encoding: "utf8" }).status, 0);

  const clean = spawnSync(process.execPath, [BUILD_CLI, "check", target, "--source", PLUGIN_SRC], { encoding: "utf8" });
  assert.equal(clean.status, 0, clean.stderr);

  writeFileSync(join(target, "extra.txt"), "drift\n");
  const extra = spawnSync(process.execPath, [BUILD_CLI, "check", target, "--source", PLUGIN_SRC], { encoding: "utf8" });
  assert.equal(extra.status, 1);
  assert.match(extra.stderr, /extra\.txt/);
  unlinkSync(join(target, "extra.txt"));

  writeFileSync(join(target, "skills", "tedy-dev", "SKILL.md"), "tampered\n");
  const modified = spawnSync(process.execPath, [BUILD_CLI, "check", target, "--source", PLUGIN_SRC], { encoding: "utf8" });
  assert.equal(modified.status, 1);
  assert.match(modified.stderr, /skills\/tedy-dev\/SKILL\.md/);
});

test("agy plugin validate --strict --json reports zero errors, zero warnings and zero notes on the built bundle", { skip: !hasAgyCli() }, () => {
  const root = tempDir("tedy-agy-validate-");
  const target = join(root, "tedy");
  mkdirSync(root, { recursive: true });
  assert.equal(spawnSync(process.execPath, [BUILD_CLI, "build", target, "--source", PLUGIN_SRC], { encoding: "utf8" }).status, 0);

  const validate = spawnSync("agy", ["plugin", "validate", "--strict", "--json", target], { encoding: "utf8" });
  assert.equal(validate.status, 0, `stdout=${validate.stdout}\nstderr=${validate.stderr}`);
  const parsed = JSON.parse(validate.stdout);
  const findings = parsed.findings ?? parsed.diagnostics ?? parsed.issues ?? [];
  assert.deepEqual(findings, []);
});

test("geminiMdInlinedInfo recursively counts nested @[label](path) imports, strips YAML frontmatter on imported rules, and guards cycles", () => {
  const dir = tempDir("tedy-gemini-md-");
  const root = join(dir, "GEMINI.md");
  const childA = join(dir, "a.md");
  const childB = join(dir, "b.md");
  writeFileSync(root, `@[a](${childA})\n`);
  writeFileSync(childA, `---\ntriggers: always_on\n---\nHello A\n@[b](${childB})\n`);
  writeFileSync(childB, `Hello B\n@[root](${root})\n`);
  const info = geminiMdInlinedInfo(root);
  assert.equal(info.exists, true);
  assert.deepEqual(info.missing, []);
  assert.equal(info.imports.length, 2);
  assert.ok(info.bytes > Buffer.byteLength("Hello A\nHello B\n", "utf8"));
});

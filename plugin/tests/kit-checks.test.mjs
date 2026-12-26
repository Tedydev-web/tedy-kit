import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_KEYS, SKILL_KEYS, assessDocFreshness, docReferenceErrors, frontMatterKeyErrors, hookEventErrors, kitAgents, kitHookEvents, kitTestFiles, skillModelErrors, kitDocFiles, kitRetiredNames, kitSkills, kitSourceFiles, kitTagVersions, retiredReferenceErrors, similarDescriptionErrors, skillDescriptionErrors, skillReferenceErrors, skillSectionErrors, sourceCommentErrors, tagVersionErrors, testProcessExecPathErrors } from "../lib/kit-checks.mjs";

import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));

test("a release tag whose manifest names another version, or a manifest behind the latest tag, fails", () => {
  const manifests = { "v0.2.11": "0.2.11", "v0.2.12": "0.2.11" };
  assert.deepEqual(tagVersionErrors({ tags: ["v0.2.11", "v0.2.12", "pre-split"], manifestAt: (tag) => manifests[tag], headVersion: "0.2.10" }), [
    "tag v0.2.12 holds plugin.json version 0.2.11",
    "plugin.json at HEAD is 0.2.10, behind the latest release tag v0.2.12",
  ]);
  assert.deepEqual(tagVersionErrors({ tags: ["v0.2.9", "v0.2.10"], manifestAt: (tag) => tag.slice(1), headVersion: "0.2.10" }), []);
});

test("a dead relative link, a missing repository path or a line past the end of its file fails", () => {
  const files = {
    "README.md": "See [the guide](docs/guide.md#start) and [gone](docs/gone.md), `plugin/lib/a.mjs:3`, `plugin/lib/a.mjs:40`, `plugin/lib/none.mjs` and `plugin/...`.\n",
    "docs/guide.md": "# Start\n\n```\n[ignored](nowhere.md)\n```\nhttps://example.com/x and [mail](mailto:a@b.c)\n",
    "plugin/lib/a.mjs": "1\n2\n3\n",
  };
  const errors = docReferenceErrors({ files: ["README.md", "docs/guide.md"], read: (f) => files[f], exists: (f) => f in files });
  assert.deepEqual(errors, ["README.md:1: link docs/gone.md does not resolve", "README.md:1: plugin/lib/a.mjs has 3 lines, not line 40", "README.md:1: plugin/lib/none.mjs does not exist"]);
});

test("a path git ignores, such as the machine-local private knowledge base, is not required to exist", () => {
  const files = { "docs/p.md": "It writes `docs/prior-art/private/index.md` and `docs/prior-art/private/index.md:9`, not `docs/gone.md`.\n" };
  const ignored = (path) => path.startsWith("docs/prior-art/private/");
  assert.deepEqual(docReferenceErrors({ files: ["docs/p.md"], read: (f) => files[f], exists: (f) => f in files, ignored }), ["docs/p.md:1: docs/gone.md does not exist"]);
});

test("a published file that still names a retired file fails, and a longer name that ends in it does not", () => {
  const errors = retiredReferenceErrors({ retired: ["old-gate.mjs", "old-log.mjs"], scanned: [{ file: "plugin/hooks/hooks.json", text: '"command": "old-gate.mjs"' }, { file: "README.md", text: "clean" }, { file: "plugin/lib/a.mjs", text: 'import "./edit-old-log.mjs"; import "./bold-log.mjs";' }, { file: "plugin/lib/b.mjs", text: 'import "./old-log.mjs";' }] });
  assert.deepEqual(errors, ["plugin/hooks/hooks.json names the retired old-gate.mjs", "plugin/lib/b.mjs names the retired old-log.mjs"]);
});

test("a skill without a persona before its iron laws, or without a not-this-skill section after them, fails", () => {
  const front = "---\nname: x\ndescription: Does x.\n---\n\n";
  const good = `${front}Plugin root: here.\n\nYou are the reviewer.\n\n## Iron laws\n\n1. x\n\n## Not this skill\n\nY goes to /z.\n`;
  assert.deepEqual(skillSectionErrors([{ name: "good", text: good }]), []);
  assert.deepEqual(skillSectionErrors([
    { name: "no-persona", text: `${front}Plugin root: here.\n\n## Iron laws\n\n## Not this skill\n` },
    { name: "no-laws", text: `${front}You are x.\n\n## Not this skill\n` },
    { name: "no-not-this", text: `${front}You are x.\n\n## Iron laws\n` },
    { name: "not-this-first", text: `${front}## Not this skill\n\nYou are x.\n\n## Iron laws\n` },
  ]), [
    'no-persona: the paragraph before ## Iron laws is not a persona opening with "You "',
    "no-laws: no ## Iron laws section",
    "no-not-this: no ## Not this skill section after ## Iron laws",
    "not-this-first: no ## Not this skill section after ## Iron laws",
  ]);
});

test("a skill description of 1,024 characters or more, holding ' #' or ': ', missing trigger clauses, or not on one line, fails", () => {
  const skill = (name, description) => ({ name, text: `---\nname: ${name}\ndescription: ${description}\n---\nbody\n` });
  assert.deepEqual(skillDescriptionErrors([skill("ok", "Use for reviewing a pull request - and drafting hints. Not for merging.")]), []);
  assert.deepEqual(skillDescriptionErrors([
    skill("long", `Use when ${"x".repeat(1010)}. Not for y.`),
    skill("hash", "Use when reviewing it #now. Not for writing."),
    skill("colon", "Use for: reviews. Not for writing."),
    skill("no-trigger", "Reviews pull requests. Not for writing."),
    skill("no-boundary", "Use for reviewing pull requests."),
    skill("block", ">-\n  folded text"),
    { name: "none", text: "---\nname: none\n---\nbody\n" },
  ]), [
    "long: the description is 1031 characters, not under 1,024",
    'hash: the description holds " #" or ": ", which plain YAML reads as a comment or a mapping',
    'colon: the description holds " #" or ": ", which plain YAML reads as a comment or a mapping',
    'no-trigger: the description lacks a "Use when" or "Use for" trigger clause',
    'no-boundary: the description lacks a "Not for" negative-boundary clause',
    "block: no one-line description in the front matter",
    "none: no one-line description in the front matter",
  ]);
});

test("a JavaScript comment fails, a tool directive or comment-like string does not", () => {
  const scripts = [
    { file: "clean.mjs", text: "// eslint-disable-next-line no-console\nconst url = \"https://example.com/a\";\n" },
    { file: "noted.mjs", text: "const a = 1;\n/* why a */\nconst b = 2; // why b\n" },
  ];
  assert.deepEqual(sourceCommentErrors({ scripts }), [
    "noted.mjs:2: /* why a */",
    "noted.mjs:3: // why b",
  ]);
});

test("the kit's release tags match their manifests and its manifest is not behind the latest tag", () => {
  assert.deepEqual(tagVersionErrors(kitTagVersions(REPO)), []);
});

test("the kit's published docs hold no dead link, missing path or out-of-range line", () => {
  assert.deepEqual(docReferenceErrors(kitDocFiles(REPO)), []);
});

test("no published kit file names a file the kit retired", () => {
  assert.deepEqual(retiredReferenceErrors(kitRetiredNames(REPO)), []);
});

test("a file counts as retired from the moment its deletion is staged, not only after the commit", () => {
  const repo = tempDir("tedy-retired-");
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { encoding: "utf8" });
  git("init", "-q");
  for (const folder of ["plugin/tests", "docs"]) mkdirSync(join(repo, folder), { recursive: true });
  for (const file of ["plugin/old-name.mjs", "plugin/moved.mjs", "docs/elsewhere.md"]) writeFileSync(join(repo, file), "1;\n");
  writeFileSync(join(repo, "plugin/tests/uses.test.mjs"), "old-name.mjs moved.mjs elsewhere.md\n");
  git("add", ".");
  git("commit", "-q", "-m", "both");
  assert.deepEqual(retiredReferenceErrors(kitRetiredNames(repo)), []);
  git("rm", "-q", "plugin/old-name.mjs", "plugin/moved.mjs", "docs/elsewhere.md");
  writeFileSync(join(repo, "plugin/tests/moved.mjs"), "written again in another folder\n");
  git("add", ".");
  const named = ["plugin/tests/uses.test.mjs names the retired old-name.mjs"];
  assert.deepEqual(retiredReferenceErrors(kitRetiredNames(repo)), named);
  git("commit", "-q", "-m", "delete");
  assert.deepEqual(retiredReferenceErrors(kitRetiredNames(repo)), named);
});

test("every kit skill opens with a persona paragraph, then iron laws, then a not-this-skill section", () => {
  const skills = kitSkills(REPO);
  assert.ok(skills.length >= 6, String(skills.length));
  assert.deepEqual(skillSectionErrors(skills), []);
});

test("every kit skill description is under 1,024 characters and reads the same in plain YAML", () => {
  assert.deepEqual(skillDescriptionErrors(kitSkills(REPO)), []);
});

test("the kit's tracked JavaScript holds no comment other than a tool directive", () => {
  const source = kitSourceFiles(REPO);
  assert.ok(source.scripts.length >= 150, `${source.scripts.length} scripts`);
  assert.deepEqual(sourceCommentErrors(source), []);
});

test("a kit hook on an event that adds text to every prompt or every subagent spawn fails", () => {
  assert.deepEqual(hookEventErrors(["PreToolUse", "SessionStart", "Stop"]), []);
  assert.deepEqual(hookEventErrors(["UserPromptSubmit", "UserPromptExpansion", "SubagentStart", "Stop"]), [
    "hooks.json registers UserPromptSubmit, whose output enters the context on every prompt or every subagent spawn",
    "hooks.json registers UserPromptExpansion, whose output enters the context on every prompt or every subagent spawn",
    "hooks.json registers SubagentStart, whose output enters the context on every prompt or every subagent spawn",
  ]);
});

test("a skill that sets model: in its front matter fails", () => {
  const skill = (name, front) => ({ name, text: `---\nname: ${name}\ndescription: d\n${front}---\nbody\n` });
  assert.deepEqual(skillModelErrors([skill("ok", ""), skill("pinned", "model: claude-haiku-5-5\n")]), [
    "pinned: sets model: in its front matter, which switches the session model and starts a cold prompt cache",
  ]);
});

test("the kit's hook events and skill models stay within the quota rules", () => {
  assert.deepEqual(hookEventErrors(kitHookEvents(REPO)), []);
  assert.deepEqual(skillModelErrors(kitSkills(REPO)), []);
});

test("a front matter key Claude Code does not read, or a key set twice, fails for a skill and for an agent", () => {
  const file = (name, front) => ({ name, text: `---\nname: ${name}\ndescription: d\n${front}---\nbody\nstray: line\n` });
  assert.deepEqual(frontMatterKeyErrors([file("ok", 'argument-hint: "[x]"\nhooks:\n  PreToolUse: []\n')], SKILL_KEYS), []);
  assert.deepEqual(frontMatterKeyErrors([file("typo", "argument_hint: x\n"), file("twice", "model: a\nmodel: b\n"), file("agent-key", "omitClaudeMd: true\n")], SKILL_KEYS), [
    "typo: front matter key argument_hint is not one Claude Code reads here",
    "twice: the front matter sets model twice",
    "agent-key: front matter key omitClaudeMd is not one Claude Code reads here",
  ]);
  assert.deepEqual(frontMatterKeyErrors([file("ok", "tools: Read\nomitClaudeMd: true\n"), file("skill-key", "argument-hint: x\n")], AGENT_KEYS), [
    "skill-key: front matter key argument-hint is not one Claude Code reads here",
  ]);
  assert.deepEqual(frontMatterKeyErrors([file("quoted", 'argument-hint: "scope: epic #1"\n'), file("bare", "argument-hint: scope: epic\n"), file("hash", "tools: Read #all\n")], [...SKILL_KEYS, "tools"]), [
    'bare: the value of argument-hint holds " #" or ": " outside quotes, which plain YAML reads as a comment or a mapping',
    'hash: the value of tools holds " #" or ": " outside quotes, which plain YAML reads as a comment or a mapping',
  ]);
});

test("two skill descriptions that share half of their words fail, and unrelated ones do not", () => {
  const skill = (name, description) => ({ name, text: `---\nname: ${name}\ndescription: ${description}\n---\nbody\n` });
  assert.deepEqual(similarDescriptionErrors([
    skill("review", "Review a teammate's pull request against the product document and draft line comments."),
    skill("setup", "Build the project map from the workspace and a few questions."),
  ]), []);
  assert.deepEqual(similarDescriptionErrors([
    skill("review", "Review a teammate's pull request against the product document and draft line comments."),
    skill("inspect", "Review a teammate's pull request against the product document and post line comments."),
    skill("setup", "Build the project map from the workspace and a few questions."),
  ]), ["review and inspect: the descriptions share 82% of their words, so one request can trigger either"]);
});

test("a slash reference to a skill the plugin does not have fails", () => {
  const gone = "/tedy" + ":learn";
  assert.deepEqual(skillReferenceErrors({ names: ["dev", "review-pr"], scanned: [
    { file: "plugin/skills/dev/SKILL.md", text: `Reviewing a PR is /tedy${":"}review-pr; a fix is /tedy${":"}dev.` },
    { file: "README.md", text: `Run ${gone} then ${gone}, or /tedy${":"}dev.` },
  ] }), [`README.md names ${gone}, which is no skill of this plugin`]);
});

test("the kit's skills and agent use only front matter keys Claude Code reads, differ in their descriptions, and are named correctly wherever the plugin refers to them", () => {
  const manifest = JSON.parse(readFileSync(join(REPO, "kit.manifest.json"), "utf8"));
  const skills = kitSkills(REPO);
  assert.equal(skills.length, manifest.skills.length);
  assert.deepEqual(frontMatterKeyErrors(skills, SKILL_KEYS), []);
  assert.deepEqual(kitAgents(REPO).map((agent) => agent.name), manifest.agents.map((a) => a.id).sort());
  assert.deepEqual(frontMatterKeyErrors(kitAgents(REPO), AGENT_KEYS), []);
  assert.deepEqual(similarDescriptionErrors(skills), []);
  assert.deepEqual(skillReferenceErrors({ names: skills.map((skill) => skill.name), scanned: kitRetiredNames(REPO).scanned }), []);
});

test("the reviewer agent runs on the model measured at parity and without the user's CLAUDE.md, as measured", () => {
  const front = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8").split("---")[1];
  assert.match(front, /^model: sonnet$/m);
  assert.match(front, /^omitClaudeMd: true$/m);
});

test("the reviewer agent's description tells the spawning session to hold a push until its report, also where the host starts it in the background", () => {
  const front = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8").split("---")[1];
  const description = /^description: (.+)$/m.exec(front)?.[1] ?? "";
  assert.match(description, /report before any push/);
  assert.match(description, /in the background, end the turn and continue from its completion notice/);
  assert.doesNotMatch(description, / #|: /);
});

test("the reviewer agent lists the three Figma read tools under both server names, the hand-added one and the official plugin's, and no other Figma tool", () => {
  const front = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8").split("---")[1];
  const tools = (/^tools: (.+)$/m.exec(front)?.[1] ?? "").split(", ");
  const read = ["get_metadata", "get_screenshot", "get_design_context"];
  const expected = ["mcp__figma__", "mcp__plugin_figma_figma__"].flatMap((prefix) => read.map((tool) => prefix + tool));
  assert.deepEqual(tools.filter((tool) => tool.startsWith("mcp__")), expected);
  const access = readFileSync(join(REPO, "plugin/shared/source-access.md"), "utf8");
  for (const tool of expected) assert.ok(access.includes(`\`${tool}\``), tool);
});

test("every kit sentence that spawns the reviewer names the foreground", () => {
  const root = join(REPO, "plugin");
  const files = readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".md"));
  const spawns = files.flatMap((name) =>
    readFileSync(join(root, name), "utf8")
      .split("\n")
      .flatMap((line, index) => (/spawn the `tedy:reviewer` agent/i.test(line) ? [{ at: `${name}:${index + 1}`, line }] : [])),
  );
  assert.ok(spawns.length >= 5, String(spawns.length));
  assert.deepEqual(spawns.filter((spawn) => !spawn.line.includes("in the foreground")).map((spawn) => spawn.at), []);
});

test("every test spawns Node through process.execPath instead of looking up a bare node on PATH", () => {
  const fn = "spawn" + "Sync";
  assert.deepEqual(testProcessExecPathErrors([{ file: "a.test.mjs", text: `${fn}("node", ["x.mjs"]);\n` }, { file: "b.test.mjs", text: `${fn}(process.execPath, ["x.mjs"]);\n` }]), [
    'a.test.mjs:1: spawns "node" from PATH instead of process.execPath',
  ]);
  assert.deepEqual(testProcessExecPathErrors(kitTestFiles(REPO)), []);
});

test("assessDocFreshness returns a valid tri-state verdict on repo paths and cant-tell on empty paths", () => {
  const res = assessDocFreshness(REPO, "docs/specs/extensibility.md", "plugin/lib/kit-checks.mjs");
  assert.ok(["current", "stale", "cant-tell"].includes(res.status), res.status);
  assert.equal(assessDocFreshness(REPO, "", "plugin/lib/kit-checks.mjs").status, "cant-tell");
  assert.equal(assessDocFreshness(REPO, "docs/specs/extensibility.md", "").status, "cant-tell");
});

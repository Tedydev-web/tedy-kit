import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  AGY_SETTINGS_REASON,
  GRANTS_REASON,
  RELEASE_REASON,
  UNDIFFABLE_TIER_REASON,
  evaluate as profileGuardEvaluate,
} from "../gates/profile-guard-gate.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { createHandoff, lintHandoffText } from "../lib/handoff.mjs";
import { getKnowledgeDoc, notesElsewhere, queryKnowledgeBase, resolveDefaultKbRepo } from "../lib/kb-search.mjs";
import { inspectKit, traceSlice } from "../lib/kit-ctl.mjs";
import { queryImpact } from "../lib/kit-graph.mjs";
import { waitingText } from "../lib/pending.mjs";
import { release } from "../lib/release.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY_BIN = join(REPO, "bin/tedy.mjs");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];
Object.assign(process.env, {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
});

test("tedy CLI provides --help, version --json, zero-to-live init with canonical agent-core fallback, 3-way SHA256 sync, security doctor, quarantine clean-host, and safe uninstall", () => {
  const helpRes = spawnSync(process.execPath, [TEDY_BIN, "--help"], { encoding: "utf8" });
  assert.equal(helpRes.status, 0, helpRes.stderr);
  assert.match(helpRes.stdout, /usage: tedy <command>/);

  const verRes = spawnSync(process.execPath, [TEDY_BIN, "version", "--json"], { encoding: "utf8" });
  assert.equal(verRes.status, 0, verRes.stderr);
  assert.equal(typeof JSON.parse(verRes.stdout).version, "string");

  const home = tempDir("tedy-zero-init-");
  const profile = join(home, "profile");
  const state = join(home, "state");
  const gemini = join(home, "gemini");
  const t3Providers = join(home, "t3-providers");
  const claudeSettings = join(home, ".claude", "settings.json");
  const claudeMd = join(home, ".claude", "CLAUDE.md");
  mkdirSync(join(t3Providers, "prov-alpha", "config", "skills"), { recursive: true });

  const env = {
    ...process.env,
    TEDY_PROFILE_DIR: profile,
    TEDY_STATE_DIR: state,
    TEDY_GEMINI_DIR: gemini,
    TEDY_T3_PROVIDERS_DIR: t3Providers,
    TEDY_CLAUDE_SETTINGS: claudeSettings,
    TEDY_CLAUDE_MD: claudeMd,
    TEDY_SHARED_CORE: join(home, "missing-shared-core.md"),
  };

  const initRes = spawnSync(process.execPath, [TEDY_BIN, "init", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(initRes.status, 0, initRes.stderr);
  const initJson = JSON.parse(initRes.stdout);
  assert.equal(initJson.ok, true);
  assert.equal(existsSync(join(profile, "config.json")), true);
  assert.equal(existsSync(join(profile, "public-denylist.txt")), true);
  const geminiMdText = readFileSync(join(gemini, "GEMINI.md"), "utf8");
  assert.match(geminiMdText, /@\[shared-core\]\(.*agent-core\.md\)/);
  assert.equal(existsSync(join(state, "target-hashes.json")), true);

  const syncOk = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(syncOk.status, 0, syncOk.stderr);
  assert.equal(JSON.parse(syncOk.stdout).ok, true);

  writeFileSync(join(gemini, "GEMINI.md"), `${geminiMdText}\nmanual edit\n`);
  mkdirSync(join(t3Providers, "prov-beta"), { recursive: true });
  const syncDrift = spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(syncDrift.status, 1);
  const driftPayload = JSON.parse(syncDrift.stdout);
  assert.equal(driftPayload.ok, false);
  assert.ok(driftPayload.drifted.length >= 1);
  assert.ok(driftPayload.unlinkedProviders.includes("prov-beta"));

  const syncRepair = spawnSync(process.execPath, [TEDY_BIN, "sync", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(syncRepair.status, 0, syncRepair.stderr);
  assert.equal(
    spawnSync(process.execPath, [TEDY_BIN, "sync", "--check", "--json"], { cwd: REPO, encoding: "utf8", env }).status,
    0,
  );

  const realSkillDir = join(home, "ext-skill");
  mkdirSync(realSkillDir, { recursive: true });
  writeFileSync(join(realSkillDir, "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n");
  const t3Skills = join(t3Providers, "prov-alpha", "config", "skills");
  symlinkSync(realSkillDir, join(t3Skills, "classroom-skills:demo"));
  symlinkSync(realSkillDir, join(t3Skills, "demo"));
  const inPlaceRealSkill = join(t3Skills, "real-skill");
  mkdirSync(inPlaceRealSkill, { recursive: true });
  writeFileSync(join(inPlaceRealSkill, "SKILL.md"), "---\nname: real-skill\ndescription: real\n---\n");
  symlinkSync(inPlaceRealSkill, join(t3Skills, "zz-dup-real-skill"));
  mkdirSync(join(gemini, "config"), { recursive: true });
  writeFileSync(join(gemini, "config", "mcp_config.json"), JSON.stringify({ mcpServers: { "context-mode": { command: "context-mode" } } }));

  const secDoc = spawnSync(process.execPath, [TEDY_BIN, "doctor", "--security", "--json"], { cwd: REPO, encoding: "utf8", env });
  const secJson = JSON.parse(secDoc.stdout);
  assert.ok(secJson.securityFindings.some((f) => f.kind === "duplicate-skill-symlink"));
  assert.ok(secJson.securityFindings.some((f) => f.kind === "retired-mcp-server"));

  const cleanDry = spawnSync(process.execPath, [TEDY_BIN, "clean-host", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(cleanDry.status, 0, cleanDry.stderr);
  assert.equal(existsSync(join(t3Skills, "demo")), true);

  const cleanApply = spawnSync(process.execPath, [TEDY_BIN, "clean-host", "--apply", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(cleanApply.status, 0, cleanApply.stderr);
  const cleanJson = JSON.parse(cleanApply.stdout);
  assert.ok(cleanJson.movedCount >= 2);
  assert.equal(existsSync(join(cleanJson.quarantineDir, "manifest.json")), true);
  assert.equal(lstatSync(inPlaceRealSkill).isDirectory(), true, "real skill directory must never be quarantined");
  assert.equal(existsSync(join(t3Skills, "zz-dup-real-skill")), false, "duplicate symlink to real skill must be quarantined");

  const uninst = spawnSync(process.execPath, [TEDY_BIN, "uninstall", "--json"], { cwd: REPO, encoding: "utf8", env });
  assert.equal(uninst.status, 0, uninst.stderr);
  assert.equal(existsSync(join(gemini, "config", "plugins", "tedy")), false);
  assert.equal(existsSync(join(profile, "config.json")), true);
});

test("release() auto-bootstraps a missing live release worktree instead of failing after pushing", () => {
  const root = tempDir("tedy-rel-autoboot-");
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const live = join(root, "nonexistent-live-wt");
  const state = join(root, "state");
  mkdirSync(join(repo, "plugin/.claude-plugin"), { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "plugin/.claude-plugin/plugin.json"), '{"name":"tedy","version":"0.1.0"}\n');
  writeFileSync(join(repo, "README.md"), "#v0.1.0\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  git("tag", "-a", "v0.1.0", "-m", "v0.1.0");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main", "v0.1.0");
  git("commit", "-q", "--allow-empty", "-m", "feat: next");

  const code = release("v0.2.0", { repo, live, state, gemini: join(root, "no-gemini"), smoke: () => {} });
  assert.equal(code, 0);
  assert.equal(existsSync(join(live, ".git")), true);
  assert.equal(readFileSync(join(state, "release-tag"), "utf8"), "v0.2.0\n");
});

test("kb-search indexes prior-art cards, ADRs, specs, and agenda rows via built-in node:sqlite FTS5 with Vietnamese đ->d folding", () => {
  const state = tempDir("tedy-kb-state-");
  const resEn = queryKnowledgeBase(REPO, "TigerStyle u128 overflow", { state, limit: 5 });
  assert.ok(resEn.hits.length >= 1);
  assert.ok(resEn.hits.some((h) => h.slug.includes("tigerbeetle") || h.id.includes("0069")));

  const fakeRepo = tempDir("tedy-kb-vi-");
  mkdirSync(join(fakeRepo, "docs/prior-art/private/notes"), { recursive: true });
  mkdirSync(join(fakeRepo, "docs/adr"), { recursive: true });
  mkdirSync(join(fakeRepo, "docs/specs"), { recursive: true });
  writeFileSync(
    join(fakeRepo, "docs/prior-art/sample-card.md"),
    "---\nname: test/card\npinned: https://github.com/a/b/tree/0123456789abcdef0123456789abcdef01234567\nlicense: MIT\nstudied: 2026-12-05\nchannel: github\ndomains: governance\nuse-when: kiểm định chồng chéo quyết định kiến trúc\n---\n\n# test/card\n\nGiải quyết triệt để chồng chéo quyết định và đồng bộ đường dẫn.\n",
  );
  writeFileSync(
    join(fakeRepo, "docs/prior-art/private/agenda.md"),
    "# Research agenda\n\n| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n| Q13 | dự án làm sàn Cex như Binance thì đáp ứng được không | 261017 | map | open | - | TigerBeetle u128 fixed-point ledger | 261216 | Cex, đồng bộ, quyết định |\n",
  );
  const resVi = queryKnowledgeBase(fakeRepo, "chong cheo quyet dinh dong bo", { state: tempDir("tedy-kb-vi-state-"), limit: 5 });
  assert.ok(resVi.hits.some((h) => h.slug === "sample-card"), "unaccented Vietnamese query with d must match đ and stacked diacritics");

  const resAgenda = queryKnowledgeBase(fakeRepo, "du an lam san Cex", { state: tempDir("tedy-kb-ag-state-"), kind: "agenda", limit: 5 });
  assert.equal(resAgenda.hits.length, 1);
  assert.equal(resAgenda.hits[0].id, "Q13");
});

test("traceSlice computes real approvalTotals, reads rotated gate-log.1.jsonl, deduplicates held-one-way pairs, and inspectKit skips transcript scan", () => {
  const state = tempDir("tedy-slice-fix-");
  const projects = tempDir("tedy-slice-proj-");
  mkdirSync(join(projects, "p1"), { recursive: true });
  const now = new Date().toISOString();
  const baseMs = Date.now() - 60_000;
  const t1 = new Date(baseMs).toISOString();
  const t2 = new Date(baseMs + 8).toISOString();
  writeFileSync(
    join(state, "gate-log.1.jsonl"),
    `${JSON.stringify({ at: t1, hook: "git-gate", decision: "deny", tool: "Bash", reason: "rotated deny" })}\n`,
  );
  writeFileSync(
    join(state, "gate-log.jsonl"),
    [
      JSON.stringify({ at: t1, hook: "profile-guard-gate", decision: "ask", tool: "Bash", reason: "release" }),
      JSON.stringify({ at: t2, hook: "gate-dispatch", decision: "held-one-way", tool: "Bash", reason: "one-way door held [AP-12345678]" }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(projects, "p1", "s1.jsonl"),
    [
      JSON.stringify({ type: "user", timestamp: now, message: { content: "ship it" } }),
      JSON.stringify({
        type: "assistant",
        timestamp: now,
        message: { content: [{ type: "tool_use", id: "q1", name: "AskUserQuestion", input: { questions: [{ question: "Approve?" }] } }] },
      }),
    ].join("\n") + "\n",
  );

  const slice = traceSlice(state, { days: 7, projects, agyBrains: [] });
  assert.notEqual(slice.approvalTotals, null);
  assert.equal(slice.approvalTotals.questions, 1);
  assert.equal(slice.approvalTotals.prompts, 1);
  assert.equal(slice.countsByHook["git-gate:deny"], 1, "must include rotated gate-log.1.jsonl");
  assert.equal(slice.countsByHook["gate-dispatch:held-one-way"], 1);
  assert.equal(slice.countsByHook["profile-guard-gate:ask"] ?? 0, 0, "paired ask before held-one-way must not double-count");

  const t0 = performance.now();
  const inspected = inspectKit(REPO, { state });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 1500, `inspectKit should be fast (<1500ms), took ${elapsed}ms`);
  assert.equal(typeof inspected.counts.skills, "number");
});

test("kit-graph indexes dynamic await import() and script-array targets, and tight SKILL.md files have >= 900 chars headroom", () => {
  const graph = JSON.parse(readFileSync(join(REPO, "docs/kit-graph.json"), "utf8"));
  const infraImpact = queryImpact(graph, "plugin/gates/infra-gate.mjs");
  assert.ok(infraImpact.directImporters.includes("plugin/lib/gate-dispatch.mjs"), "dynamic await import in gate-dispatch.mjs must be indexed");

  for (const skillPath of ["plugin/skills/pm/SKILL.md", "plugin/skills/review-pr/SKILL.md", "plugin/skills/dev/SKILL.md"]) {
    const len = readFileSync(join(REPO, skillPath), "utf8").length;
    assert.ok(len <= 8100, `${skillPath} length ${len} should be <= 8100 chars`);
  }
});

test("pending waitingText separates future-dated follow-ups and detects dirty/detached secondary worktrees, while handoff enforces 5 sections and secret redaction", () => {
  const root = tempDir("tedy-smart-pending-");
  const repo = join(root, "app");
  mkdirSync(join(repo, "plans/drafts"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "index.js"), "export const x = 1;\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "init"]);

  const wt = join(root, "wt-dirty");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", wt, "HEAD"]);
  writeFileSync(join(wt, "uncommitted.txt"), "dirty\n");

  writeFileSync(join(repo, "plans/drafts/actionable-now.md"), "Review PR #42\n");
  writeFileSync(join(repo, "plans/drafts/261205-0900-2099-01-26-future-check.md"), "2099-01-26 future review check\n");

  const map = { name: "demo", paths: [root], repos: [{ path: "app", role: "app" }] };
  const defaultOut = waitingText(map, { offline: true, today: "2026-12-05" });
  assert.match(defaultOut, /actionable-now\.md/);
  assert.doesNotMatch(defaultOut, /2099-01-26-future-check\.md/);
  assert.match(defaultOut, /Dirty or detached worktrees:[\s\S]*wt-dirty/);

  const allOut = waitingText(map, { offline: true, today: "2026-12-05", includeScheduled: true });
  assert.match(allOut, /Scheduled follow-ups \(not yet due\):[\s\S]*2099-01-26-future-check\.md/);

  const syntheticToken = ["ghp", "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"].join("_");
  const badSecret = lintHandoffText([
    "# Handoff",
    "## Settled Decisions\n- Keep zero-daemon.",
    "## Tried and Failed\n- Daemon died under systemd scope.",
    "## Live Git and PR State\n- main clean",
    `## First Safe Step\n- Run tests \`${syntheticToken}\``,
    "## Artifact Pointers\n- docs/adr/0071.md",
  ].join("\n\n"));
  assert.equal(badSecret.ok, false);
  assert.ok(badSecret.errors.some((e) => /secret/i.test(e)));

  const handoffFile = createHandoff({
    cwd: repo,
    slug: "wave1-check",
    settled: ["Zero-daemon SQLite FTS5 chosen"],
    triedAndFailed: ["OR-substring grep missed Vietnamese diacritics"],
    firstSafeStep: "Run node bin/tedy.mjs kb search",
    pointers: ["plugin/lib/kb-search.mjs"],
  });
  assert.equal(existsSync(handoffFile), true);
  assert.equal(lintHandoffText(readFileSync(handoffFile, "utf8")).ok, true);

  assert.equal(matchesScriptContract(`node ${TEDY_BIN} kb search "tigerstyle"`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} doctor --security --json`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} init`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} clean-host --apply`, REPO), false);
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: `node ${TEDY_BIN} kb search /tmp/state/grants/AP-deadbeef.json` } }, { state: "/tmp/state" }),
    GRANTS_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "./bin/tedy.mjs init" } }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "npx tedy sync" } }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node plugin/lib/tedy-cli.mjs clean-host --apply" } }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs release v0.46.0" } }),
    RELEASE_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map set shop tracker false" } }),
    UNDIFFABLE_TIER_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map-html ~/.gemini/GEMINI.md" } },
      { gemini: join(process.env.HOME, ".gemini") },
    ),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: `node plugin/scripts/kit-ctl.mjs --topic check map-html ${join(process.env.TEDY_GEMINI_DIR, "GEMINI.md")}` },
    }),
    AGY_SETTINGS_REASON,
  );
});

test("gate-dispatch stages [AP-<8hex>] one-way hold (not deny-shape) for tedy map set weakening commands", async () => {
  const verdict = await dispatchPreToolUse({
    session_id: "test-tedy-map-set-hold",
    cwd: REPO,
    tool_name: "Bash",
    tool_input: { command: `node ${TEDY_BIN} map set shop tracker false` },
  });
  assert.equal(verdict.kind, "deny");
  assert.match(verdict.reason, /\[AP-[0-9a-f]{8}\]/);
  assert.doesNotMatch(verdict.reason, /do not edit infra\.json or a project map through Bash/);
});

test("kb uses the current kit checkout and can retrieve public and private notes with the same name", () => {
  const repo = tempDir("tedy-kb-public-");
  const other = tempDir("tedy-kb-other-");
  const state = tempDir("tedy-kb-state-");
  const note = "docs/prior-art/notes/example.md";
  const overlay = "docs/prior-art/private/notes/example.md";
  mkdirSync(join(repo, "docs/prior-art/notes"), { recursive: true });
  mkdirSync(join(other, "docs/prior-art/private"), { recursive: true });
  writeFileSync(join(repo, "kit.manifest.json"), "{}");
  writeFileSync(join(repo, note), "---\ntitle: Sample public note\nread: 2026-12-01\ndomains: evals\n---\nUseful observation.");
  assert.equal(resolveDefaultKbRepo(repo, { TEDY_DEV_DIR: other }), repo);
  const search = () => queryKnowledgeBase(repo, "Sample", { state, kind: "note" }).hits;
  assert.deepEqual(search().map(hit => hit.path), [note]);
  mkdirSync(join(repo, "docs/prior-art/private/notes"), { recursive: true });
  writeFileSync(join(repo, overlay), "Sample private note");
  const hits = search();
  assert.equal(hits.length, 2);
  for (const hit of hits) assert.equal(getKnowledgeDoc(repo, [hit.id]).docs[0].path, hit.path);
  assert.equal(getKnowledgeDoc(repo, ["note:example"]).docs[0].path, overlay);
});

test("kb says where the private notes are when the folder it searched has none", () => {
  const repo = tempDir("tedy-kb-worktree-");
  const main = tempDir("tedy-kb-main-");
  for (const dir of [join(repo, "docs/prior-art/notes"), join(main, "docs/prior-art/private/notes")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(repo, "kit.manifest.json"), "{}");
  writeFileSync(join(repo, "docs/prior-art/notes/sample.md"), "---\ntitle: Sample note\nread: 2026-12-01\ndomains: evals\n---\nUseful.");
  const ask = (...words) => spawnSync(process.execPath, [join(REPO, "plugin/scripts/kb-search.mjs"), ...words], { cwd: repo, encoding: "utf8", env: { ...process.env, TEDY_DEV_DIR: main } });
  const missing = `kb: the private notes were not searched: this folder has none, and ${main} has them\n`;
  assert.deepEqual([ask("search", "nothing at all").stderr, ask("search", "Sample").stderr, ask("agenda", "Sample").stderr], [missing, missing, missing]);
  const json = ask("search", "Sample", "--json");
  assert.equal(json.stderr, missing);
  const { hits } = JSON.parse(json.stdout);
  assert.equal(hits.length, 1);
  const got = ask("get", "note:only-in-the-other-folder");
  assert.deepEqual([got.status, got.stdout, got.stderr], [1, "kb get: not found (note:only-in-the-other-folder)\n", missing]);
  assert.deepEqual([["note:only-in-the-other-folder", "--json"], [hits[0].id, "note:only-in-the-other-folder"], [hits[0].id]].map((ids) => ask("get", ...ids).stderr), [missing, missing, ""]);
  const fork = tempDir("tedy-kb-fork-");
  assert.deepEqual([[repo, fork], [repo, fork, main], [repo, main, fork]].map((places) => notesElsewhere(repo, places)), [null, main, main]);
  mkdirSync(join(repo, "docs/prior-art/private"));
  assert.deepEqual([ask("search", "Sample").stderr, ask("get", "note:missing").stderr, notesElsewhere(repo, [repo, main])], ["", "", null]);
});

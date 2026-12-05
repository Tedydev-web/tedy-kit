import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkKit, deleteComponent, loadManifest, scaffoldComponent, writeKitGraph } from "../../scripts/kit-ctl.mjs";
import { releaseProblems } from "../lib/release.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const KIT_CTL = join(REPO, "scripts/kit-ctl.mjs");
const RELEASE_CLI = join(REPO, "plugin/scripts/release.mjs");

function copyCleanFork() {
  const fork = tempDir("tedy-kit-fork-");
  const tracked = execFileSync("git", ["-C", REPO, "ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const extras = [
    "kit.manifest.json",
    "docs/kit-graph.json",
    "scripts/kit-ctl.mjs",
    "plugin/lib/kit-ctl.mjs",
    "plugin/lib/kit-graph.mjs",
    "plugin/lib/kit-graph-html.mjs",
    "plugin/scripts/kit-ctl.mjs",
    "AGENTS.md",
    "CLAUDE.md",
    "plugin/shared/radar-sources.json",
    "plugin/skills/advisor/SKILL.md",
    "plugin/skills/advisor/references/research-and-distill.md",
    "plugin/skills/advisor/references/system-and-role-design.md",
    "plugin/skills/advisor/references/domain-and-topology-overlays.md",
    "plugin/skills/advisor/references/kit-and-model-evolution.md",
    ...loadManifest(REPO).specs,
  ];
  for (const rel of new Set([...tracked, ...extras])) {
    const src = join(REPO, rel);
    if (!existsSync(src)) continue;
    const st = lstatSync(src);
    if (!st.isFile()) continue;
    const dst = join(fork, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }
  execFileSync("git", ["-C", fork, "init", "-q", "-b", "main"]);
  execFileSync("git", ["-C", fork, "config", "user.email", "fork@example.com"]);
  execFileSync("git", ["-C", fork, "config", "user.name", "Fork Test"]);
  execFileSync("git", ["-C", fork, "add", "."]);
  execFileSync("git", ["-C", fork, "commit", "-q", "-m", "chore: initial fork"]);
  return fork;
}

test("checkKit passes with zero errors on the repository", () => {
  assert.deepEqual(checkKit(REPO), []);
});

test("clean fork without private overlay or personal denylist passes check, inspect, scaffold (preserving RED test), delete, and release --no-denylist", () => {
  const fork = copyCleanFork();
  const emptyProfile = tempDir("tedy-fork-profile-");
  const emptyState = tempDir("tedy-fork-state-");
  const emptyRelease = tempDir("tedy-fork-release-");
  const env = { ...process.env, TEDY_PROFILE_DIR: emptyProfile, TEDY_STATE_DIR: emptyState };

  assert.equal(existsSync(join(fork, "docs/prior-art/private")), false);

  const checkRes = spawnSync(process.execPath, [KIT_CTL, "check", "--repo", fork], { encoding: "utf8", env });
  assert.equal(checkRes.status, 0, checkRes.stderr);

  const inspectRes = spawnSync(process.execPath, [KIT_CTL, "inspect", "--topic", "approval", "--json", "--repo", fork], { encoding: "utf8", env });
  assert.equal(inspectRes.status, 0, inspectRes.stderr);
  const info = JSON.parse(inspectRes.stdout);
  assert.equal(info.overlays.privatePriorArt, false);
  assert.equal(info.overlays.personalDenylist, false);
  assert.ok(info.topicMatches.livingSpecs.length > 0);
  assert.ok(info.topicMatches.rejectedAdr0007.length > 0);

  const probeId = ["sample", "probe"].join("-");
  const probeFile = `${probeId}.mjs`;
  const preExistingRedTest = join(fork, "plugin/tests", `${probeId}.test.mjs`);
  const redTestContent = 'import "./test-isolation.mjs";\n';
  writeFileSync(preExistingRedTest, redTestContent);

  const scafRes = spawnSync(process.execPath, [KIT_CTL, "scaffold", "cli", probeId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(scafRes.status, 0, scafRes.stderr);
  assert.equal(readFileSync(preExistingRedTest, "utf8"), redTestContent);
  assert.deepEqual(checkKit(fork), []);
  const probeHelp = spawnSync(process.execPath, [join(fork, "plugin/scripts", probeFile), "--help"], { encoding: "utf8", env });
  assert.equal(probeHelp.status, 0);

  const readmePath = join(fork, "README.md");
  const originalReadme = readFileSync(readmePath, "utf8");
  writeFileSync(readmePath, `${originalReadme}\nUses ${probeFile} here.\n`);

  const refusedDel = spawnSync(process.execPath, [KIT_CTL, "delete", "cli", probeId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(refusedDel.status, 1);
  assert.match(refusedDel.stderr, /README\.md/);

  writeFileSync(readmePath, originalReadme);
  const okDel = spawnSync(process.execPath, [KIT_CTL, "delete", "cli", probeId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(okDel.status, 0, okDel.stderr);
  assert.equal(existsSync(join(fork, "plugin/lib", probeFile)), false);
  assert.ok(loadManifest(fork).retired.includes(probeFile));
  assert.deepEqual(checkKit(fork), []);

  writeFileSync(readmePath, `${originalReadme}\nDangling ${probeFile} mention.\n`);
  const retiredErrs = checkKit(fork);
  assert.ok(retiredErrs.some((e) => e.includes(`retired component "${probeFile}"`)));
  writeFileSync(readmePath, originalReadme);

  const skillId = ["sample", "role"].join("-");
  const scafSkill = spawnSync(process.execPath, [KIT_CTL, "scaffold", "skill", skillId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(scafSkill.status, 0, scafSkill.stderr);
  const rolesSpecPath = join(fork, "docs/specs/roles.md");
  const origRolesSpec = readFileSync(rolesSpecPath, "utf8");
  assert.ok(checkKit(fork).some((e) => e.includes(`living specs do not document skill "${skillId}"`)));
  writeFileSync(rolesSpecPath, `${origRolesSpec}\n- \`plugin/skills/${skillId}/SKILL.md\`\n`);
  assert.ok(checkKit(fork).some((e) => e.includes("docs/kit-graph.json is out of sync")));
  writeKitGraph(fork);
  assert.deepEqual(checkKit(fork), []);

  writeFileSync(readmePath, `${originalReadme}\nInvoke /tedy-${skillId} on Antigravity.\n`);
  const refusedSkillDel = spawnSync(process.execPath, [KIT_CTL, "delete", "skill", skillId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(refusedSkillDel.status, 1);
  assert.match(refusedSkillDel.stderr, /README\.md/);

  writeFileSync(readmePath, originalReadme);
  writeFileSync(rolesSpecPath, origRolesSpec);
  const okSkillDel = spawnSync(process.execPath, [KIT_CTL, "delete", "skill", skillId, "--repo", fork], { encoding: "utf8", env });
  assert.equal(okSkillDel.status, 0, okSkillDel.stderr);
  assert.deepEqual(checkKit(fork), []);

  execFileSync("git", ["-C", fork, "add", "."]);
  execFileSync("git", ["-C", fork, "commit", "-q", "-m", "chore: restore after lifecycle check"]);

  const strictProblems = releaseProblems(fork, "v99.0.0", emptyRelease, {
    denylist: join(emptyProfile, "public-denylist.txt"),
    fetch: false,
    allowMissingDenylist: false,
  });
  assert.ok(strictProblems.some((p) => p.includes("no public-scan denylist")));

  const forkProblems = releaseProblems(fork, "v99.0.0", emptyRelease, {
    denylist: join(emptyProfile, "public-denylist.txt"),
    fetch: false,
    allowMissingDenylist: true,
  });
  assert.deepEqual(forkProblems, []);
});

test("trace-slice returns raw gate-log failure slices and strict CLI parsers reject unknown or incomplete flags", () => {
  const state = tempDir("tedy-trace-state-");
  const nowIso = new Date().toISOString();
  writeFileSync(
    join(state, "gate-log.jsonl"),
    [
      JSON.stringify({ at: nowIso, hook: "git-gate", decision: "held-one-way", tool: "Bash", reason: "push held" }),
      JSON.stringify({ at: nowIso, hook: "git-gate", decision: "allow", tool: "Bash" }),
    ].join("\n") + "\n",
  );
  const env = { ...process.env, TEDY_STATE_DIR: state };
  const sliceRes = spawnSync(process.execPath, [KIT_CTL, "trace-slice", "--days", "3", "--limit", "5", "--json"], { encoding: "utf8", env });
  assert.equal(sliceRes.status, 0, sliceRes.stderr);
  const parsed = JSON.parse(sliceRes.stdout);
  assert.equal(parsed.countsByHook["git-gate:held-one-way"], 1);
  assert.equal(parsed.rawFailureEvents.length, 1);
  assert.equal(parsed.rawFailureEvents[0].reason, "push held");

  assert.equal(spawnSync(process.execPath, [KIT_CTL, "check", "--repo"], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [KIT_CTL, "trace-slice", "--repo", REPO], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [KIT_CTL, "scaffold", "cli", "bad-flag", "--dry-run"], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [KIT_CTL, "--unknown"], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [RELEASE_CLI, "--dry-run", "v99.0.0"], { encoding: "utf8" }).status, 2);

  const symRepo = copyCleanFork();
  assert.throws(() => deleteComponent(symRepo, "skill", ".."), /invalid component id/);
  const outside = tempDir("tedy-escape-outside-");
  rmSync(join(symRepo, "plugin/skills"), { recursive: true, force: true });
  symlinkSync(outside, join(symRepo, "plugin/skills"));
  assert.throws(() => scaffoldComponent(symRepo, "skill", "escaped-role"), /escapes repository/);
});

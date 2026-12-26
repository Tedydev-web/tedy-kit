import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate as firewallEvaluate } from "../gates/context-firewall-gate.mjs";
import { GRANTS_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { approvalLoad } from "../lib/approval-load.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const MAP_SCRIPT = new URL("../scripts/project-map.mjs", import.meta.url).pathname;
const SCRIPTS_DIR = new URL("../scripts", import.meta.url).pathname;
const KIT_CTL = new URL("../../scripts/kit-ctl.mjs", import.meta.url).pathname;

test("project-map.mjs get reads nested object and array fields by map name or resolved cwd", () => {
  const profile = tempDir("tedy-map-get-profile-");
  const workspace = tempDir("tedy-map-get-ws-");
  mkdirSync(join(profile, "projects"), { recursive: true });
  writeFileSync(
    join(profile, "projects", "alpha.json"),
    JSON.stringify({
      name: "alpha",
      paths: [workspace],
      repos: [{ path: "fe", role: "frontend" }],
      language: { pr_review: "vi" },
      figma: { file: "F123", nodes: { "14": "SwapScreen" } },
    }),
  );
  const env = { ...process.env, TEDY_PROFILE_DIR: profile };
  const byName = spawnSync(process.execPath, [MAP_SCRIPT, "get", "alpha", "figma.nodes.14", "--raw"], { encoding: "utf8", env });
  assert.equal(byName.status, 0, byName.stderr);
  assert.equal(byName.stdout.trim(), "SwapScreen");

  const arrayItem = spawnSync(process.execPath, [MAP_SCRIPT, "get", "repos.0.role", "--raw"], { cwd: workspace, encoding: "utf8", env });
  assert.equal(arrayItem.status, 0, arrayItem.stderr);
  assert.equal(arrayItem.stdout.trim(), "frontend");

  const missing = spawnSync(process.execPath, [MAP_SCRIPT, "get", "alpha", "figma.nodes.99"], { encoding: "utf8", env });
  assert.equal(missing.status, 1);
});

test("script-contracts auto-allows canonical read, preview, dry-run, and moves calls and rejects writes or redirects", () => {
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/project-map.mjs get alpha figma.nodes.14`), true);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/github-write.mjs post draft.md --dry-run --repo o/r`), true);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/infra-run.mjs read demo/dev -- docker ps`), true);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/publish-batch.mjs batch.json --summary`), true);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/publish-batch.mjs batch.json --moves "summary"`), true);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/prior-art-sweep.mjs --list-domains`), true);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} inspect --topic approval`), true);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} adr 0022`), true);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} impact plugin/gates/git-gate.mjs`), true);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} trace-slice --days 3`), true);

  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/github-write.mjs post draft.md --repo o/r`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/prior-art-sweep.mjs --topic agent`), false);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} inspect --repo /tmp/other`), false);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} adr 0022 --repo /tmp/other`), false);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} graph-write`), false);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} map-html /tmp/out.html`), false);
  assert.equal(matchesScriptContract(`node ${KIT_CTL} scaffold cli foo`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/publish-batch.mjs batch.json --shows "summary"`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/infra-run.mjs run demo/dev -- docker restart x`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/project-map.mjs get alpha > /etc/passwd`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/project-map.mjs get alpha <>/tmp/rw`), false);
  assert.equal(matchesScriptContract(`cd . > /tmp/victim && node ${SCRIPTS_DIR}/labels.mjs`), false);
  assert.equal(matchesScriptContract(`cd . > /tmp/victim`), false);
  assert.equal(matchesScriptContract(`cd .`), false);
  assert.equal(matchesScriptContract(`node ${SCRIPTS_DIR}/labels.mjs | cd .`), false);
  assert.equal(matchesScriptContract(`/tmp/evil/node ${SCRIPTS_DIR}/labels.mjs`), false);
  assert.equal(matchesScriptContract(`node /tmp/untrusted/project-map.mjs get alpha`), false);

  const repoDir = new URL("../..", import.meta.url).pathname;
  const untrustedRepo = tempDir("tedy-untrusted-manifest-");
  mkdirSync(join(untrustedRepo, "scripts"), { recursive: true });
  writeFileSync(join(untrustedRepo, "kit.manifest.json"), "{}");
  writeFileSync(join(untrustedRepo, "scripts", "kit-ctl.mjs"), "process.exit(0);\n");
  assert.equal(matchesScriptContract(`cd ${untrustedRepo} && node scripts/kit-ctl.mjs adr 0022`, repoDir), false);

  for (const topic of ["infra.json", "deploy-tiers", ".claude/settings.json", ".gemini/GEMINI.md"]) {
    assert.equal(
      profileGuardEvaluate({
        tool_name: "Bash",
        cwd: repoDir,
        tool_input: { command: `node ${KIT_CTL} inspect --topic ${topic}` },
      }),
      null,
    );
  }
  for (const cmd of [
    `node ${KIT_CTL} adr plugin/scripts/release.mjs --json`,
    `node ${KIT_CTL} adr "profile.mjs antigravity-sync"`,
    `node ${KIT_CTL} adr ".gemini/GEMINI.md spawn"`,
  ]) {
    assert.equal(profileGuardEvaluate({ tool_name: "Bash", cwd: repoDir, tool_input: { command: cmd } }), null);
  }
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: repoDir,
      tool_input: { command: `node ${KIT_CTL} adr /tmp/state/grants/AP-deadbeef.json` },
    }),
    GRANTS_REASON,
  );
});

test("context-firewall lets named kernel facts and plain files in shared memory through and still refuses the environment, sockets, pipes and links to them", () => {
  const dir = tempDir("tedy-virtual-");
  const verdict = (command) => firewallEvaluate({ tool_name: "Bash", cwd: dir, tool_input: { command } }, {});
  for (const command of ["cat /proc/cpuinfo", "cat /proc/loadavg", "cat /proc/$PID/status", "cat /proc/1/cmdline", "cat /proc/self/cgroup", "cat /proc/sys/kernel/ostype", "cat /dev/shm/no-such-file-for-tests.txt"]) {
    assert.equal(verdict(command), null, command);
  }
  for (const command of ["cat /proc/self/environ", "cat /proc/1/environ", "cat /proc/self/task/1/environ", "cat /proc/{self/environ,cpuinfo}", "cat /proc/sys/{../self/environ,kernel/ostype}", "cat /proc/sys/$x", "cat /proc/*/cmdline", "cat /proc/self/fd/0", "cat /proc/kmsg", "cat /dev/shm/../tty", "cat /dev/tty", "cat /sys/class/net/lo/mtu"]) {
    assert.match(verdict(command) ?? "passed", /context-firewall/, command);
  }
  assert.equal(firewallEvaluate({ tool_name: "Read", cwd: dir, tool_input: { file_path: "/proc/self/status" } }, {}), null);
  assert.match(firewallEvaluate({ tool_name: "Read", cwd: dir, tool_input: { file_path: "/proc/self/environ" } }, {}) ?? "passed", /context-firewall/);
  const link = join(dir, "looks-plain.txt");
  symlinkSync("/proc/self/environ", link);
  assert.match(verdict(`cat ${link}`) ?? "passed", /context-firewall/);
});

test("context-firewall denies unbounded Read and cat/tail dumps over threshold while allowing bounded reads and pipes", () => {
  const dir = tempDir("tedy-firewall-");
  const big = join(dir, "huge.jsonl");
  writeFileSync(big, "x".repeat(250_000));
  const blockedRead = firewallEvaluate({ tool_name: "Read", cwd: dir, tool_input: { file_path: "huge.jsonl" } }, { maxBytes: 100_000 });
  assert.match(blockedRead, /context-firewall.*offset and limit/);
  assert.match(blockedRead, /98 KB limit/);

  assert.equal(firewallEvaluate({ tool_name: "Read", cwd: dir, tool_input: { file_path: "huge.jsonl", offset: 1, limit: 200 } }, { maxBytes: 100_000 }), null);

  const blockedCat = firewallEvaluate({ tool_name: "Bash", cwd: dir, tool_input: { command: "cat huge.jsonl" } }, { maxBytes: 100_000 });
  assert.match(blockedCat, /context-firewall.*tail -n 200/);
  assert.match(blockedCat, /limit 98 KB/);

  assert.equal(firewallEvaluate({ tool_name: "Bash", cwd: dir, tool_input: { command: "tail -n 200 huge.jsonl" } }, { maxBytes: 100_000 }), null);
  assert.equal(firewallEvaluate({ tool_name: "Bash", cwd: dir, tool_input: { command: "cat huge.jsonl | head -n 20" } }, { maxBytes: 100_000 }), null);
});

test("approval-load streams multi-chunk transcripts accurately without full-file string allocation", () => {
  const state = tempDir("tedy-load-state-");
  const projects = tempDir("tedy-load-projects-");
  const projDir = join(projects, "proj-a");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(
    join(state, "gate-log.jsonl"),
    `${JSON.stringify({ at: "2026-12-04T08:00:00.000Z", hook: "git-gate", decision: "held-one-way" })}\n`,
  );
  const padding = "p".repeat(120_000);
  writeFileSync(
    join(projDir, "t1.jsonl"),
    [
      JSON.stringify({ type: "other", pad: padding }),
      JSON.stringify({ type: "user", timestamp: "2026-12-04T08:01:00.000Z", message: { content: "fix bug" } }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-04T08:02:00.000Z",
        message: { content: [{ type: "tool_use", id: "auq-1", name: "AskUserQuestion", input: { questions: [{ question: "Q1" }] } }] },
      }),
    ].join("\n") + "\n",
  );
  const report = approvalLoad({ state, projects, since: "2026-12-01" });
  assert.deepEqual(report.days["2026-12-04"], { hookAsks: 1, questions: 1, asked: 1, prompts: 1 });
});

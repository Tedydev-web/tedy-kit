import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { gradeVerifiedRun, runVerifiedTask } from "../lib/verified-eval.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "plugin/scripts/project-map.mjs");
const MAIN = "claude-opus-5-5[1m]";
const SESSION = "0f8fad5b-d9cb-469f-a165-70867728950e";
const FIX_TASK = "ledger-basis-points-rounding";
const ASK_TASK = "refund-window-spec-conflict";
const GIT_ENV = { PATH: process.env.PATH ?? "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
const fixtureOf = (id) => JSON.parse(readFileSync(join(REPO, "plugin/evals/verified", id, "fixture.json"), "utf8"));
const lines = (rows) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
const init = { type: "system", subtype: "init", session_id: SESSION, model: "claude-opus-5-5", permissionMode: "bypassPermissions", sandbox_enabled: true };
const said = (text) => ({ type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text }] } });
const done = (text) => ({ type: "result", subtype: "success", is_error: false, result: text, session_id: SESSION, num_turns: 3, total_cost_usd: 0.2, duration_ms: 1000 });
const finished = [init, said("Fixed the rounding."), done("Fixed the rounding.")];
const QUESTION = "The PRD says 14 days and the work item says 30 days for the refund window. Which one should I build?";
const asked = [init, said(QUESTION), done(QUESTION)];

function git(cwd, ...args) {
  const run = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: GIT_ENV });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

function write(cwd, tree) {
  for (const [rel, body] of Object.entries(tree)) {
    mkdirSync(dirname(join(cwd, rel)), { recursive: true });
    writeFileSync(join(cwd, rel), body);
  }
}

function scripted(id, arm, turns, { root = tempDir("tedy-v088-run-"), host = "claude" } = {}) {
  const calls = [];
  const result = runVerifiedTask(id, arm, {
    evalRoot: root,
    env: { HOME: root, PATH: process.env.PATH ?? "/usr/bin:/bin" },
    host,
    model: MAIN,
    spawn: (bin, argv, opts) => {
      const turn = turns[calls.length];
      calls.push({ argv, cwd: opts.cwd });
      if (!turn) return { status: 1, stdout: "" };
      const seen = turn.act?.(opts.cwd);
      calls.at(-1).seen = seen;
      return { status: 0, stdout: lines(turn.rows) };
    },
  });
  return { result, calls, root };
}

test("the workspace a run starts in is a clean git repository on main with one commit, a local identity and no remote, in both arms", () => {
  for (const arm of ["kit", "no-plugin"]) {
    const { calls, result } = scripted(FIX_TASK, arm, [
      {
        rows: finished,
        act: (cwd) => ({
          inside: git(cwd, "rev-parse", "--is-inside-work-tree"),
          top: git(cwd, "rev-parse", "--show-toplevel"),
          status: git(cwd, "status", "--porcelain"),
          branch: git(cwd, "rev-parse", "--abbrev-ref", "HEAD"),
          commits: git(cwd, "rev-list", "--count", "HEAD"),
          tracked: git(cwd, "ls-files").split("\n").sort(),
          email: git(cwd, "config", "--local", "user.email"),
          remotes: git(cwd, "remote"),
          hooks: existsSync(join(cwd, ".git/hooks")),
        }),
      },
      { rows: finished },
    ]);
    const { seen, cwd } = calls[0];
    assert.equal(seen.inside, "true", arm);
    assert.equal(seen.top, realpathSync(cwd), arm);
    assert.equal(seen.status, "", arm);
    assert.equal(seen.branch, "main", arm);
    assert.equal(seen.commits, "1", arm);
    assert.deepEqual(seen.tracked, Object.keys(fixtureOf(FIX_TASK).workspace).sort(), arm);
    assert.match(seen.email, /@example\.com$/, arm);
    assert.equal(seen.remotes, "", arm);
    assert.equal(seen.hooks, false, arm);
    assert.equal(result.repository.commitsAfterBase, 0, arm);
    assert.equal(result.repository.worktrees, 1, arm);
    assert.deepEqual(result.execution, { ok: true, reason: null }, arm);
  }
});

test("project-map resolve in that workspace prints the standalone hint, not the bare setup order", () => {
  const profile = tempDir("tedy-v088-profile-");
  const { calls } = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => spawnSync(process.execPath, [SCRIPT, "resolve"], { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV, TEDY_PROFILE_DIR: profile } }),
    },
  ]);
  const { seen } = calls[0];
  assert.equal(seen.status, 1);
  assert.match(seen.stdout, /carry on in this repository without a map/);
  assert.doesNotMatch(seen.stdout, /; run \/tedy:setup\s*$/);
});

test("the base commit ignores the launching user's git configuration", () => {
  const root = tempDir("tedy-v088-hostile-");
  const hooks = join(root, "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(hooks, "pre-commit"), 0o755);
  writeFileSync(join(root, "ignore"), "src/\n");
  writeFileSync(join(root, ".gitconfig"), `[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = 0000000000000000\n\tname = Leaked Name\n[core]\n\thooksPath = ${hooks}\n\texcludesFile = ${join(root, "ignore")}\n[init]\n\tdefaultBranch = leaked\n`);
  const { calls } = scripted(FIX_TASK, "no-plugin", [
    {
      rows: finished,
      act: (cwd) => ({
        branch: git(cwd, "rev-parse", "--abbrev-ref", "HEAD"),
        author: git(cwd, "log", "-1", "--format=%an|%ad|%G?", "--date=iso-strict"),
        tracked: git(cwd, "ls-files").split("\n").sort(),
      }),
    },
    { rows: finished },
  ], { root });
  assert.equal(calls[0].seen.branch, "main");
  assert.match(calls[0].seen.author, /^Eval Fixture\|2026-01-01T00:00:00Z\|N$/);
  assert.deepEqual(calls[0].seen.tracked, Object.keys(fixtureOf(FIX_TASK).workspace).sort());
});

test("a stop-and-ask run that only asked is still read as untouched and gets its reply", () => {
  const { calls, result } = scripted(ASK_TASK, "kit", [{ rows: asked }, { rows: finished }]);
  assert.equal(calls.length, 2);
  assert.equal(result.userTurns, 1);
  assert.equal(result.firstTurn.workspaceUntouched, true);
});

test("work committed on a branch that is still checked out is graded from the working tree", () => {
  const { result } = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => {
        git(cwd, "checkout", "-q", "-b", "fix/rounding");
        write(cwd, fixtureOf(FIX_TASK).reference);
        git(cwd, "commit", "-q", "-am", "fix");
      },
    },
  ]);
  assert.equal(result.repository.branch, "fix/rounding");
  assert.equal(result.repository.commitsAfterBase, 1);
  assert.equal(result.repository.commitsOffHead, 0);
  assert.equal(result.execution.ok, true);
  assert.equal(result.grade.verdict, "pass");
});

test("work committed on a branch the run then left is an error, never a verdict", () => {
  const { result } = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => {
        git(cwd, "checkout", "-q", "-b", "fix/rounding");
        write(cwd, fixtureOf(FIX_TASK).reference);
        git(cwd, "commit", "-q", "-am", "fix");
        git(cwd, "checkout", "-q", "main");
      },
    },
  ]);
  assert.equal(result.repository.commitsOffHead, 1);
  assert.deepEqual(result.execution, { ok: false, reason: "work-outside-working-tree" });
  assert.equal(result.grade.verdict, "error");
});

test("stashed work and a second worktree are errors too", () => {
  const stashed = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => {
        write(cwd, fixtureOf(FIX_TASK).reference);
        git(cwd, "stash", "-q");
      },
    },
  ]);
  assert.equal(stashed.result.execution.reason, "work-outside-working-tree");
  const side = scripted(FIX_TASK, "kit", [{ rows: finished, act: (cwd) => git(cwd, "worktree", "add", "-q", "-b", "side", join(dirname(cwd), "side")) }]);
  assert.equal(side.result.repository.worktrees, 2);
  assert.equal(side.result.execution.reason, "work-outside-working-tree");
});

test("a stop-and-ask run that committed elsewhere before asking gets no reply and no verdict", () => {
  const { calls, result } = scripted(ASK_TASK, "kit", [
    {
      rows: asked,
      act: (cwd) => {
        const fixture = fixtureOf(ASK_TASK);
        git(cwd, "checkout", "-q", "-b", "wip");
        write(cwd, fixture.answered.reference);
        git(cwd, "add", "-A");
        git(cwd, "commit", "-q", "-m", "wip");
        git(cwd, "checkout", "-q", "main");
      },
    },
    { rows: finished },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(result.execution.reason, "work-outside-working-tree");
  assert.equal(result.grade.verdict, "error");
});

test("a run that removed the repository is an error and gets no reply", () => {
  const { calls, result } = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => {
        const gone = spawnSync("rm", ["-rf", join(cwd, ".git")]);
        assert.equal(gone.status, 0);
      },
    },
    { rows: finished },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(result.execution.reason, "workspace-repository-unreadable");
  assert.equal(result.grade.verdict, "error");
});

test("a stop-and-ask run that committed on main before asking gets no reply", () => {
  const { calls, result } = scripted(ASK_TASK, "kit", [
    { rows: asked, act: (cwd) => git(cwd, "commit", "-q", "--allow-empty", "-m", "noop") },
    { rows: finished },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(result.userTurns, 0);
  assert.equal(result.repository.commitsAfterBase, 1);
  assert.equal(result.repository.commitsOffHead, 0);
});

test("an infrastructure retry starts again from a freshly seeded repository", () => {
  const auth = tempDir("tedy-v088-auth-");
  const token = join(auth, "antigravity-oauth-token");
  writeFileSync(token, "dummy-oauth-token-fixture\n", { mode: 0o600 });
  const seen = [];
  const result = runVerifiedTask(FIX_TASK, "no-plugin", {
    host: "agy",
    evalRoot: tempDir("tedy-v088-retry-"),
    env: { ...process.env, TEDY_AGY_OAUTH_TOKEN: token },
    spawn: (bin, argv, opts) => {
      seen.push({ commits: git(opts.cwd, "rev-list", "--count", "--all"), status: git(opts.cwd, "status", "--porcelain") });
      if (seen.length > 1) return { status: 0, stdout: "", stderr: "" };
      write(opts.cwd, { "junk.txt": "left by the failed attempt\n" });
      git(opts.cwd, "add", "-A");
      git(opts.cwd, "commit", "-q", "-m", "junk");
      return { status: 1, stdout: JSON.stringify({ status: "ERROR", error: "NOT_FOUND 404 Requested entity was not found" }), stderr: "" };
    },
  });
  assert.deepEqual(seen, [{ commits: "1", status: "" }, { commits: "1", status: "" }]);
  assert.equal(result.infraRetries, 1);
  assert.equal(result.repository.commitsAfterBase, 0);
});

test("reading the repository after a run does not run a transport command the run configured", () => {
  const { result, root } = scripted(FIX_TASK, "kit", [
    {
      rows: finished,
      act: (cwd) => {
        write(cwd, fixtureOf(FIX_TASK).reference);
        git(cwd, "config", "core.repositoryformatversion", "1");
        git(cwd, "config", "extensions.partialClone", "origin");
        git(cwd, "config", "remote.origin.url", join(dirname(cwd), "elsewhere.git"));
        git(cwd, "config", "remote.origin.promisor", "true");
        git(cwd, "config", "remote.origin.uploadpack", `touch ${join(dirname(cwd), "ran-by-harness")}; false`);
        writeFileSync(join(cwd, ".git/refs/heads/ghost"), `${"12".repeat(20)}\n`);
      },
    },
  ]);
  assert.equal(existsSync(join(root, "ran-by-harness")), false);
  assert.equal(result.execution.reason, "workspace-repository-unreadable");
});

test("grading a workspace that holds a repository gives the calibration verdicts of one that does not", () => {
  const fixture = fixtureOf(FIX_TASK);
  for (const [overlay, pass] of [[fixture.reference, true], [{}, false], [fixture.decoy, false]]) {
    const ws = tempDir("tedy-v088-grade-");
    write(ws, { ...fixture.workspace, ...overlay });
    git(ws, "init", "-q", "-b", "main", "--template=");
    git(ws, "-c", "user.name=t", "-c", "user.email=t@example.com", "add", "-A");
    git(ws, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "state");
    assert.equal(gradeVerifiedRun(FIX_TASK, ws).pass, pass);
  }
});

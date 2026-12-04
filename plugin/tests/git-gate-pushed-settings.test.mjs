import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const FILLER = "A1b2C3d4E5".repeat(3);
const SECRETS = {
  "an OpenAI or Anthropic key": "sk-" + "ant-" + FILLER,
  "a GitHub token": "ghp" + "_" + FILLER,
  "a fine-grained GitHub token": "github" + "_pat_" + FILLER,
  "a Slack token": "xo" + "xb-1234567890-" + FILLER,
  "a JWT": "ey" + "J" + FILLER + ".ey" + "J" + FILLER + "." + FILLER,
  "an AWS access key": "AK" + "IA" + "ABCDEFGHIJKLMNOP",
  "a private key": "-----BEGIN " + "RSA PRIVATE KEY-----",
};

function workRepo() {
  const root = tempDir("tedy-pushed-settings-");
  const work = join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "feat", join(root, "remote.git")]);
  execFileSync("git", ["clone", "-q", join(root, "remote.git"), work], { stdio: "ignore" });
  const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const commit = (path, text) => {
    const file = join(work, path);
    if (text === null) rmSync(file);
    else {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    git("add", "-A");
    git("commit", "-qm", `change ${path}`);
  };
  commit("a.txt", "a\n");
  git("push", "-q", "-u", "origin", "feat");
  return { root, work, git, commit };
}

const refused = (result, path) => {
  assert.equal(result.allow, false);
  assert.notEqual(result.ask, true, result.reason);
  assert.ok(result.reason.includes(path), result.reason);
};

test("a push whose commits add or change a settings.local.json at any depth is refused, naming the file", () => {
  for (const path of [".claude/settings.local.json", "apps/web/.claude/settings.local.json", ".gemini/settings.local.json", "apps/web/.gemini/settings.local.json"]) {
    const { work, commit } = workRepo();
    commit(path, '{ "permissions": { "allow": ["Bash(npm test)"] } }\n');
    for (const command of ["git push", "git push -u origin feat", "git push origin HEAD:feat"]) refused(evaluate(command, work), path);
  }
  const { work, git, commit } = workRepo();
  commit(".claude/settings.local.json", "{}\n");
  git("push", "-q", "origin", "feat");
  commit(".claude/settings.local.json", '{ "permissions": {} }\n');
  refused(evaluate("git push", work), ".claude/settings.local.json");
});

test("a push that only deletes a pushed settings.local.json, or touches no settings file, goes through", () => {
  const { work, git, commit } = workRepo();
  commit(".claude/settings.local.json", "{}\n");
  git("push", "-q", "origin", "feat");
  commit(".claude/settings.local.json", null);
  assert.equal(evaluate("git push", work).allow, true);
  commit("b.txt", "b\n");
  commit(".claude/settings.json", '{ "permissions": { "allow": ["Bash(npm test)"] }, "env": { "DEBUG": "1" } }\n');
  assert.equal(evaluate("git push -u origin feat", work).allow, true);
});

test("a secret-looking value added to a .claude/settings*.json is refused, naming the file and never the value", () => {
  for (const [shape, secret] of Object.entries(SECRETS)) {
    for (const path of [".claude/settings.json", "pkg/.claude/settings.team.json", ".gemini/settings.json", ".agents/mcp_config.json", ".mcp.json", "_agent/hooks.json", ".antigravity-plugin/plugin.json"]) {
      const { work, commit } = workRepo();
      commit(path, `{ "permissions": { "allow": ["Bash(curl -H 'x: ${secret}' https://api.example.com)"] } }\n`);
      const result = evaluate("git push", work);
      refused(result, path);
      assert.ok(!result.reason.includes(secret), `${shape}: ${result.reason}`);
      assert.match(result.reason, /secret/i, shape);
    }
  }
});

test("a secret added and removed again within the pushed commits is still refused, because the history carries it", () => {
  const { work, commit } = workRepo();
  commit(".claude/settings.json", `{ "env": { "API_TOKEN": "${SECRETS["a GitHub token"]}" } }\n`);
  commit(".claude/settings.json", '{ "env": {} }\n');
  refused(evaluate("git push", work), ".claude/settings.json");
});

test("a commit already on another remote is still checked when it goes to a remote that lacks it", () => {
  const { root, work, git, commit } = workRepo();
  execFileSync("git", ["init", "-q", "--bare", join(root, "backup.git")]);
  git("remote", "add", "backup", join(root, "backup.git"));
  commit(".claude/settings.local.json", "{}\n");
  git("push", "-q", "backup", "feat");
  refused(evaluate("git push origin feat", work), ".claude/settings.local.json");
  git("push", "-q", "origin", "feat");
  assert.equal(evaluate("git push origin feat", work).allow, true);
});

test("the settings check stays silent outside a git repository", () => {
  assert.equal(evaluate("git push -u origin feat", "/w").allow, true);
  const outside = evaluate("git push", tempDir("tedy-not-a-repo-"));
  assert.equal(outside.ask, true);
  assert.doesNotMatch(outside.reason, /settings/);
  assert.match(outside.reason, /cannot read the branch/);
});

test("the secret check reads the patch the same way whatever the user's diff prefix or path quoting", () => {
  const prefixed = workRepo();
  prefixed.git("config", "diff.noprefix", "true");
  prefixed.commit(".claude/settings.json", `{ "env": { "API_TOKEN": "${SECRETS["a GitHub token"]}" } }\n`);
  refused(evaluate("git push", prefixed.work), ".claude/settings.json");
  const accented = workRepo();
  accented.commit("dự-án/.claude/settings.json", `{ "env": { "API_TOKEN": "${SECRETS["a GitHub token"]}" } }\n`);
  refused(evaluate("git push", accented.work), "dự-án/.claude/settings.json");
});

test("push options that take a value do not hide the remote or the pushed branch", () => {
  const { work, commit } = workRepo();
  commit(".claude/settings.local.json", "{}\n");
  for (const command of ["git push -o ci.skip origin feat", "git push --push-option ci.skip origin feat", "git push --receive-pack git-receive-pack origin feat"]) refused(evaluate(command, work), ".claude/settings.local.json");
});

test("a settings file whose path differs only in case is refused too, since macOS opens it as the same file", () => {
  const { work, commit } = workRepo();
  commit(".Claude/Settings.Local.json", "{ \"permissions\": { \"allow\": [\"Bash(npm test)\"] } }\n");
  refused(evaluate("git push", work), ".Claude/Settings.Local.json");
  const other = workRepo();
  other.commit("apps/.CLAUDE/SETTINGS.json", `{ \"env\": { \"KEY\": \"${SECRETS["a GitHub token"]}\" } }\n`);
  refused(evaluate("git push", other.work), "apps/.CLAUDE/SETTINGS.json");
});

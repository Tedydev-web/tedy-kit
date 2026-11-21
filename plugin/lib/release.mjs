import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stateDir } from "./state-dir.mjs";
import { releaseDir } from "../gates/profile-guard-gate.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function tagCommit(repo, tag) {
  try {
    return git(repo, "rev-parse", `${tag}^{commit}`);
  } catch {
    return null;
  }
}

export function releaseProblems(repo, tag, release = releaseDir()) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) return [`${tag ?? "no tag"} is not a vX.Y.Z tag`];
  const problems = [];
  const branch = git(repo, "branch", "--show-current");
  if (branch !== "main") problems.push(`the clone is on ${branch || "a detached HEAD"}, not main`);
  if (git(repo, "status", "--porcelain")) problems.push("the working tree is not clean");
  const version = JSON.parse(readFileSync(join(repo, "plugin/.claude-plugin/plugin.json"), "utf8")).version;
  if (`v${version}` !== tag) problems.push(`plugin.json says ${version}, not ${tag.slice(1)}`);
  const tagged = tagCommit(repo, tag);
  if (tagged && tagged !== git(repo, "rev-parse", "HEAD")) problems.push(`${tag} already points at another commit`);
  if (resolve(release) === resolve(repo)) problems.push("this is the release worktree; release from the development clone");
  return problems;
}

function step(label, action) {
  process.stdout.write(`${label} … `);
  action();
  process.stdout.write("ok\n");
}

function quiet(command, args, cwd) {
  try {
    execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const tail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim().split("\n").slice(-15).join("\n");
    throw new Error(`${command} ${args.join(" ")} failed in ${cwd}:\n${tail}`);
  }
}

export function release(tag, { repo = REPO, live = releaseDir(), state = stateDir() } = {}) {
  const smoke = mkdtempSync(join(tmpdir(), "tedy-release-smoke-"));
  const done = [];
  try {
    if (!tagCommit(repo, tag)) step(`tag ${tag}`, () => git(repo, "tag", "-a", tag, "-m", tag));
    done.push("tagged");
    step("smoke worktree", () => git(repo, "worktree", "add", "--detach", smoke, tag));
    step("smoke npm test", () => quiet("npm", ["test"], smoke));
    step("smoke plugin validate", () => quiet("claude", ["plugin", "validate", "plugin"], smoke));
    step("push main", () => git(repo, "push", "origin", "main"));
    done.push("pushed main");
    step(`push ${tag}`, () => git(repo, "push", "origin", tag));
    done.push(`pushed ${tag}`);
    step("release-tag", () => {
      mkdirSync(state, { recursive: true });
      writeFileSync(join(state, "release-tag"), `${tag}\n`);
    });
    step(`live root at ${tag}`, () => {
      git(live, "fetch", "--quiet", "--tags", "origin");
      git(live, "checkout", "--quiet", "--detach", tag);
    });
    done.push("live root moved");
    return 0;
  } catch (error) {
    process.stdout.write(`failed\nrelease: ${error.message}\nrelease: done before the failure: ${done.join(", ") || "nothing"}\n`);
    return 1;
  } finally {
    if (existsSync(join(smoke, ".git"))) git(repo, "worktree", "remove", "--force", smoke);
  }
}

export function run() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const tag = args.find((arg) => !arg.startsWith("--"));
  const problems = releaseProblems(REPO, tag);
  if (problems.length) {
    process.stdout.write(`release: not ready for ${tag ?? "a tag"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n`);
    return exitAfterOutput(2);
  }
  if (check) {
    process.stdout.write(`release: ${tag} is ready: main is clean and plugin.json matches\n`);
    return exitAfterOutput(0);
  }
  const code = release(tag);
  if (code === 0) process.stdout.write(`release: ${tag} is live; run /reload-plugins in each open session\n`);
  exitAfterOutput(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { DENIED_DIRS } from "./arm-launch.mjs";

export const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
export const SANDBOX_MASKS = [".bashrc", ".bash_profile", ".bash_login", ".profile", ".zshrc", ".zprofile", ".zshenv", ".zlogin", ".gitconfig", ".gitmodules", ".ripgreprc", ".mcp.json", ".vscode", ".idea", ".claude"];
const BUFFER = 256 * 1024 * 1024;
const CACHES = new Set([".cache", ".vite", ".vitest"]);

export const git = (cwd, args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-C", cwd, ...args], { encoding: "utf8", maxBuffer: BUFFER, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...GIT_ENV } });

export function sandboxed(cmd, cwd, { realHome, writable, timeout = 1800000 }) {
  const masks = DENIED_DIRS.map((dir) => join(realHome, dir)).filter((dir) => existsSync(dir)).flatMap((dir) => ["--tmpfs", dir]);
  const args = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", ...masks, "--bind", writable, writable, "--unshare-net", "--die-with-parent", "--chdir", cwd, "--", "sh", "-c", cmd];
  return spawnSync("bwrap", args, { encoding: "utf8", maxBuffer: BUFFER, timeout, env: { PATH: process.env.PATH, LANG: "C.UTF-8", CI: "true", HOME: join(writable, "home"), COREPACK_HOME: join(realHome, ".cache", "node", "corepack"), ...GIT_ENV } });
}

function walk(dir, found = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules") found.push(path);
    else if (name !== ".git" && lstatSync(path).isDirectory()) walk(path, found);
  }
  return found;
}

function hashTree(hash, root, dir) {
  for (const name of readdirSync(dir).sort().filter((entry) => !CACHES.has(entry))) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    hash.update(`${relative(root, path)}\0`);
    if (stat.isDirectory()) hashTree(hash, root, path);
    else if (stat.isSymbolicLink()) hash.update(readlinkSync(path));
    else if (stat.isFile()) hash.update(readFileSync(path));
  }
}

export function depsHash(root) {
  const hash = createHash("sha256");
  for (const dir of walk(root).sort()) hashTree(hash, root, dir);
  return hash.digest("hex");
}

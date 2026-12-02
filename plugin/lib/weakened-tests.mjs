import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";

export const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/)/;
const SKIPS = /\.(skip|only|todo)\(|\b(xit|xdescribe|xtest)\(/;
const ASSERTS = /\bexpect\(|\bassert[.(]/g;
const asserts = (text) => (text.match(ASSERTS) ?? []).length;

export function weakening(before, now) {
  const old = new Set(before.split("\n"));
  return [
    ...(asserts(now) < asserts(before) ? ["fewer assertions"] : []),
    ...(now.split("\n").some((line) => !old.has(line) && SKIPS.test(line)) ? ["new skip, only or todo"] : [])
  ];
}

function changes(git, from) {
  const tokens = git(["diff", "--no-ext-diff", "--no-textconv", "-M", "--name-status", "-z", from, "HEAD"]).split("\0").filter(Boolean);
  const list = [];
  for (let index = 0; index < tokens.length; ) {
    const status = tokens[index];
    const paths = /^[RC]/.test(status) ? 2 : 1;
    list.push({ status: status[0], was: tokens[index + 1], path: tokens[index + paths] });
    index += paths + 1;
  }
  return list;
}

export function weakenedTests(repo, base) {
  const git = (args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
  const from = git(["merge-base", base, "HEAD"]).trim();
  return changes(git, from).flatMap(({ status, was, path }) => {
    if (status === "D") return TEST_FILE.test(path) ? [{ path, reasons: ["deleted"] }] : [];
    if (!TEST_FILE.test(path)) return TEST_FILE.test(was) ? [{ path: was, reasons: ["moved out of the test paths"] }] : [];
    const reasons = weakening(status === "A" ? "" : git(["show", `${from}:${was}`]), git(["show", `HEAD:${path}`]));
    return reasons.length ? [{ path, reasons }] : [];
  });
}

export function run() {
  const { flags } = parseFlags(process.argv.slice(2));
  if (!flags.base) {
    console.error("usage: weakened-tests.mjs --base <integration branch>");
    return exitAfterOutput(2);
  }
  let found;
  try {
    found = weakenedTests(process.cwd(), flags.base);
  } catch (error) {
    console.error(`weakened-tests: ${String(error.stderr ?? "").trim() || error.message}`);
    return exitAfterOutput(2);
  }
  for (const { path, reasons } of found) console.log(`${path}: ${reasons.join(", ")}`);
  if (!found.length) console.log("No weakened tests since the integration base.");
  exitAfterOutput(found.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

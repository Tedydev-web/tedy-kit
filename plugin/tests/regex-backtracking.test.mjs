import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PROBE = fileURLToPath(new URL("./regex-backtracking-probe.mjs", import.meta.url));
const GATES_DIR = fileURLToPath(new URL("../gates/", import.meta.url));
const V8_FLAGS = ["--enable-experimental-regexp-engine-on-excessive-backtracks", "--regexp-backtracks-before-fallback=10000", "--trace-experimental-regexp-engine"];

function runProbe(env = {}) {
  const run = spawnSync(process.execPath, [...V8_FLAGS, PROBE], { encoding: "utf8", timeout: 240_000, env: { ...process.env, ...env } });
  assert.equal(run.signal, null, "the probe did not finish within 240 s");
  assert.equal(run.status, 0, run.stderr);
  const combined = `${run.stdout}\n${run.stderr}`;
  const backtracks = combined.split("\n").filter((line) => line.includes("Experimental execution"));
  const resultLine = run.stdout.split("\n").find((line) => line.startsWith("RESULT:"));
  assert.ok(resultLine, `missing RESULT line in: ${run.stdout}`);
  return { backtracks, slow: JSON.parse(resultLine.slice("RESULT:".length)) };
}

function hasNestedQuantifier(pattern) {
  const stack = [];
  for (let index = 0; index < pattern.length; index += 1) {
    const ch = pattern[index];
    if (ch === "\\") {
      index += 1;
      continue;
    }
    if (ch === "[") {
      index += 1;
      if (pattern[index] === "^") index += 1;
      if (pattern[index] === "]") index += 1;
      while (index < pattern.length && pattern[index] !== "]") {
        if (pattern[index] === "\\") index += 1;
        index += 1;
      }
      continue;
    }
    if (ch === "(") {
      const lookaround = pattern[index + 1] === "?" && (pattern[index + 2] === "=" || pattern[index + 2] === "!" || (pattern[index + 2] === "<" && (pattern[index + 3] === "=" || pattern[index + 3] === "!")));
      stack.push({ repeated: false, lookaround });
      continue;
    }
    if (ch === ")" && stack.length) {
      const group = stack.pop();
      const next = pattern[index + 1];
      const quantified = next === "*" || next === "+" || (next === "{" && /^\{\d+,\d*\}/.test(pattern.slice(index + 1)));
      if (quantified && group.repeated) return true;
      if ((quantified || group.repeated) && !group.lookaround && stack.length) stack.at(-1).repeated = true;
      continue;
    }
    if ((ch === "*" || ch === "+" || (ch === "{" && /^\{\d+,\d*\}/.test(pattern.slice(index)))) && stack.length) stack.at(-1).repeated = true;
  }
  return false;
}

test("no gate or linter exceeds V8's 10,000-backtrack ceiling or grows faster than linear in deterministic operation counts", () => {
  const { backtracks, slow } = runProbe();
  assert.deepEqual(backtracks, []);
  assert.deepEqual(slow, []);
});

test("no gate module carries a regex literal with nested unbounded quantifiers", () => {
  const hits = readdirSync(GATES_DIR)
    .filter((file) => file.endsWith(".mjs"))
    .flatMap((file) => {
      const src = readFileSync(join(GATES_DIR, file), "utf8");
      return [...src.matchAll(/(?:=|\(|\[|,|:|return|!|\|\||&&|\?)\s*\/((?:\\.|\[(?:\\.|[^\]])*\]|[^/\\\n])+)\/[dgimsuvy]*/g)]
        .filter((match) => hasNestedQuantifier(match[1]))
        .map((match) => `${file}: /${match[1]}/`);
    });
  assert.deepEqual(hits, []);
  assert.equal(hasNestedQuantifier("(a+)+$"), true);
  assert.equal(hasNestedQuantifier("(?:foo|bar)+$"), false);
});

test("no pattern of the kit switches a flag inside itself, because a hook that Node 22 runs could then load no gate", () => {
  const switched = /\(\?(?:[ims]+(?:-[ims]*)?|-[ims]+)[:)]/;
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const hits = ["plugin/lib", "plugin/gates", "plugin/scripts", "plugin/trackers", "plugin/deployers", "bin", "scripts"]
    .flatMap((dir) => readdirSync(join(root, dir), { recursive: true }).map((file) => join(dir, String(file))))
    .filter((file) => file.endsWith(".mjs") && switched.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(hits, []);
  assert.deepEqual(["(?-i:PASS)", "(?i)a", "(?im-s:a)", "(?:a)", "(?<!a)", "(?=a)"].map((pattern) => switched.test(pattern)), [true, true, true, false, false, false]);
});

test("the probe reports both excessive V8 regex backtracks and quadratic operation growth, and ignores a wall-clock stall", () => {
  const fixture = join(tempDir("tedy-growth-probe-"), "targets.mjs");
  writeFileSync(
    fixture,
    `export default {
  "quadratic slices": (text) => {
    for (let i = 0; i < text.length; i += 40) for (let j = i; j < text.length; j += 40) text.slice(j, j + 1);
  },
  "backtracking regex": (text) => /(a+)+$/.test(text.slice(0, 60) + "!"),
  "wall stall only": (text) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, text.length > 4000 ? 40 : 1);
    return text.indexOf("z");
  },
};
`,
  );
  const { backtracks, slow } = runProbe({ GROWTH_PROBE_TARGETS: fixture });
  assert.equal(backtracks.length >= 1, true, JSON.stringify(backtracks));
  assert.equal(slow.length, 1, JSON.stringify(slow));
  assert.match(slow[0], /^quadratic slices \/ .*: grows \d+\.\dx from 2000 to 8000 characters \(\d+ to \d+ ops\), above 6x$/);
});

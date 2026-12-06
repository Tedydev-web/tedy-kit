import { basename } from "node:path";
import { splitParts, tokenize } from "./shell-segments.mjs";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUNNERS = new Set(["vitest", "jest", "pytest", "mocha"]);
const EXEC_WORDS = new Set(["exec", "dlx", "x"]);
const TEST_SCRIPT = /^test(:[\w:.-]+)?$/;
const TASK_TARGET = /(^|:)test$/;
const SINKS = new Set(["tail", "head"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const READS_STATUS = /PIPESTATUS|pipestatus/;
const NO_TESTS_FLAG = /^--(?:passWithNoTests|pass-with-no-tests|allowNoTests)(?:=(?!false\b).*)?$/i;

function plainTokens(segment) {
  const tokens = tokenize(segment).filter((token, index, all) => !all.slice(0, index + 1).every((word) => ENV_ASSIGNMENT.test(word)));
  return tokens.length ? [basename(tokens[0]), ...tokens.slice(1)] : tokens;
}

export function isTestRun(tokens) {
  const [program = "", ...args] = tokens;
  const words = args.filter((arg) => !arg.startsWith("-"));
  if (PACKAGE_MANAGERS.has(program)) return words[0] === "t" || words.some((word) => TEST_SCRIPT.test(word)) || (EXEC_WORDS.has(words[0]) && RUNNERS.has(words[1]));
  if (program === "npx" || program === "bunx") return RUNNERS.has(words[0]) || (words[0] === "playwright" && words[1] === "test");
  if (RUNNERS.has(program)) return true;
  if (program === "playwright") return words[0] === "test";
  if (program === "node") return args.includes("--test");
  if (program === "python" || program === "python3") return args[0] === "-m" && args[1] === "pytest";
  if (program === "go" || program === "forge") return words[0] === "test";
  if (program === "cargo") return words[0] === "test" || words[0] === "nextest";
  if (program === "nx" || program === "turbo") return words.some((word) => TASK_TARGET.test(word));
  if (program === "make") return words.includes("test");
  return false;
}

function setsPipefail([program, ...args]) {
  if (program === "set") return args.some((arg, index) => arg === "pipefail" && /^-[A-Za-z]*o$/.test(args[index - 1] ?? ""));
  return program === "setopt" && args.some((arg) => /^pipe_?fail$/i.test(arg));
}

export function maskedTestRun(command, tokensOf = plainTokens) {
  const parts = splitParts(command).filter((part) => !part.comment && !part.expanded);
  let pipefail = false;
  for (let at = 0; at < parts.length; at += 1) {
    const tokens = tokensOf(parts[at].text);
    if (setsPipefail(tokens)) pipefail = true;
    if (!isTestRun(tokens)) continue;
    const noTestsFlag = tokens.slice(1).find((arg) => NO_TESTS_FLAG.test(arg));
    if (noTestsFlag) {
      return { kind: "pass-with-no-tests", pipeline: parts[at].text, program: tokens[0], flag: noTestsFlag };
    }
    if (pipefail) continue;
    let end = at;
    while (parts[end + 1]?.piped) end += 1;
    const later = parts.slice(at + 1, end + 1).map((part) => tokensOf(part.text)[0] ?? "");
    const sink = later.at(-1);
    if (!SINKS.has(sink)) continue;
    if (parts.slice(end + 1).some((part) => READS_STATUS.test(part.text))) continue;
    return { kind: "masked-pipe", pipeline: parts.slice(at, end + 1).map((part) => part.text).join(" | "), program: tokens[0], sink, onlyTail: later.every((name) => name === "tail") };
  }
  return null;
}

const TO_FILE = 'write the output to a file and print the status plus head/tail: `<test command> > /tmp/test.log 2>&1; echo "exit=$?"; head -n 20 /tmp/test.log; tail -n 40 /tmp/test.log`';

export function testExitReason(item) {
  if (item?.kind === "pass-with-no-tests") {
    return `tedy gate (test-exit-status): \`${item.pipeline.slice(0, 160)}\` passes \`${item.flag}\`, so zero matching tests exit 0 and read as passed. Run the test command without \`${item.flag}\` so at least one test executes.`;
  }
  const { pipeline, sink, onlyTail } = item;
  const fix = onlyTail ? `Put \`set -o pipefail;\` in front of the command, or ${TO_FILE}.` : `Here \`set -o pipefail\` would not help (head closes the pipe and the run exits 141; a filter with no match exits 1), so ${TO_FILE}.`;
  return `tedy gate (test-exit-status): \`${pipeline.slice(0, 160)}\` ends in ${sink}, so the command exits with ${sink}'s status and a failed test run reads as passed. ${fix} Then report the exit code you saw.`;
}

import { basename } from "node:path";
import { splitParts, tokenize } from "./shell-segments.mjs";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const RUNNERS = new Set(["vitest", "jest", "pytest", "mocha"]);
const EXEC_WORDS = new Set(["exec", "dlx", "x"]);
const TEST_SCRIPT = /^test(:[\w:.-]+)?$/;
const TASK_TARGET = /(^|:)test$/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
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

export function maskedTestRun(command, tokensOf = plainTokens) {
  const parts = splitParts(command).filter((part) => !part.comment && !part.expanded);
  for (const part of parts) {
    const tokens = tokensOf(part.text);
    if (!isTestRun(tokens)) continue;
    const noTestsFlag = tokens.slice(1).find((arg) => NO_TESTS_FLAG.test(arg));
    if (noTestsFlag) return { kind: "pass-with-no-tests", pipeline: part.text, program: tokens[0], flag: noTestsFlag };
  }
  return null;
}

export function testExitReason(item) {
  return `tedy gate (test-exit-status): \`${item.pipeline.slice(0, 160)}\` passes \`${item.flag}\`, so zero matching tests exit 0 and read as passed. Run the test command without \`${item.flag}\` so at least one test executes.`;
}

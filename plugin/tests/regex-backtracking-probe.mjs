import "./test-isolation.mjs";
import { pathToFileURL } from "node:url";
import { evaluate as gitGate, hiddenPublish, splitSegments } from "../gates/git-gate.mjs";
import { evaluate as trackerToken } from "../gates/tracker-token-gate.mjs";
import { checkEdit } from "../gates/no-comments-gate.mjs";
import { evaluate as profileGuard } from "../gates/profile-guard-gate.mjs";
import { publishes } from "../gates/publish-quote-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { reviewRunVerdict } from "../gates/review-run-gate.mjs";
import { extractGhPrIntent } from "../lib/action-grant.mjs";
import { lintChatComment, lintComment, parseDraft } from "../lib/draft-lint.mjs";
import { classifyCommand } from "../lib/infra-classify.mjs";
import { substitutions, tokenize, walkCommands } from "../lib/shell-segments.mjs";
import * as github from "../trackers/github/adapter.mjs";

const SMALL = 2_000;
const LARGE = 8_000;
const GROWTH_LIMIT = 6;
const FLOOR_OPS = 100;
const MIN_LARGE_OPS = 500;
const CEILING_OPS = 750_000;

let ops = 0;
let counting = false;

export const recordWork = (steps = 1) => {
  if (counting) ops += steps;
};

for (const [proto, names] of [
  [RegExp.prototype, ["exec", "test"]],
  [String.prototype, ["indexOf", "lastIndexOf", "slice", "substring", "split"]],
  [Array.prototype, ["slice"]],
]) {
  for (const name of names) {
    const orig = proto[name];
    proto[name] = function (...args) {
      if (counting) ops += 1;
      return orig.apply(this, args);
    };
  }
}

const SHAPES = {
  "repeated character": (n) => "a".repeat(n),
  "nested quotes": (n) => `"${'\\"'.repeat(Math.floor(n / 2))}`,
  "spaces between tokens": (n) => `gh${" ".repeat(n)}pr merge`,
  "unterminated heredoc": (n) => `cat <<EOF\n${"x\n".repeat(Math.floor(n / 2))}`,
  "publish prefix without --apply": (n) => "node openproject.mjs set ".repeat(Math.floor(n / 25)),
  "publish script without a verb": (n) => "node github-write.mjs ".repeat(Math.floor(n / 22)),
  "env assignments": (n) => `env ${"A=1 ".repeat(Math.floor(n / 4))}gh pr merge 1`,
  "dashes": (n) => "-".repeat(n),
  "separators written as escapes": (n) => `while IFS=${"$'\\t' ".repeat(Math.floor(n / 6))}`,
  "shell wrapper quotes": (n) => `bash -c '${"'".repeat(n)}`,
  "push flags": (n) => `git push ${"--force-with-lease=".repeat(Math.floor(n / 19))}`,
  "token path fragments": (n) => `'op' + ${"'op' + ".repeat(Math.floor(n / 7))}`,
  "host and verbs": (n) => "-X ".repeat(Math.floor(n / 3)),
  "block comment openers": (n) => "/*".repeat(Math.floor(n / 2)),
  "line comment slashes": (n) => "/".repeat(n),
  "locators": (n) => "step 1 BR1a ".repeat(Math.floor(n / 12)),
  "sentence punctuation": (n) => ". ".repeat(Math.floor(n / 2)),
  "draft headers": (n) => "## 1. `a:1`\n".repeat(Math.floor(n / 12)),
  "nested substitutions": (n) => "$(".repeat(Math.floor(n / 2)),
  "closed nested substitutions": (n) => `${"$(".repeat(Math.floor(n / 4))}${")".repeat(Math.floor(n / 4))}`,
  "many substitutions": (n) => "$(a) ".repeat(Math.floor(n / 5)),
  "nested expansions": (n) => "${".repeat(Math.floor(n / 2)),
  "closed nested expansions": (n) => `${"${a:-".repeat(Math.floor(n / 8))}${"}".repeat(Math.floor(n / 8))}`,
  "quoted substitutions": (n) => '"$(a)" '.repeat(Math.floor(n / 7)),
  "nested backticks and quotes": (n) => '`"'.repeat(Math.floor(n / 2)),
  "hashes inside words": (n) => "a#".repeat(Math.floor(n / 2)),
  "comment lines": (n) => "x #'\n".repeat(Math.floor(n / 5)),
  "heredoc bodies with substitutions": (n) => "cat <<E\n$(x) `y`\nE\n".repeat(Math.floor(n / 19)),
  "heredoc operators on one line": (n) => "<<a'".repeat(Math.floor(n / 4)),
  "heredoc inside a substitution": (n) => `$(cat <<EOF\n${"x\n".repeat(Math.floor(n / 2))}`,
  "nested parentheses in a substitution": (n) => `$(${"(".repeat(n)}`,
  "dotted names without a hash": (n) => "a.".repeat(Math.floor(n / 2)),
  "repo paths without a hash": (n) => "a/b ".repeat(Math.floor(n / 4)),
};

const SHELL_READER_SHAPES = {
  "function definitions": (n) => "f() { echo x; }\n".repeat(Math.floor(n / 16)),
  "function calls": (n) => `f() { echo "$1"; }; ${"f a; ".repeat(Math.floor(n / 5))}`,
  "functions with arguments": (n) => 'f() { ls "$1"; }; f abc; git status --short; npm test; '.repeat(Math.floor(n / 55)),
  "unfinished function heads": (n) => "f ".repeat(Math.floor(n / 2)) + "()",
  "case branches": (n) => "case a in b) x;; esac\n".repeat(Math.floor(n / 22)),
  "case patterns": (n) => `case a in ${"b.c|".repeat(Math.floor(n / 4))}`,
  "interpreter heredocs": (n) => "node <<'E'\nx\nE\n".repeat(Math.floor(n / 15)),
  "interpreter words before a heredoc": (n) => `${"a ".repeat(Math.floor(n / 2))}<<'E'\nx\nE`,
};
const SHELL_READER = /^(?:git-gate|shell-segments|infra-classify)/;

const SENTENCE_SHAPES = Object.fromEntries(
  ["giúp anh ", "update docs ", "update và docs ", "fix lỗi ", "rồi release ", "sau đó và ", "xem lại diff và ", "báo anh trong kênh ", "đã duyệt hết ", "duyệt lại xong ", "CI đã đều xanh hết ", "chờ CI xanh rồi ", "đừng merge #98 nhé ", "còn #98 thì khoan đã ", "ok rồi cho phép ", "bằng squash and merge ", "luôn nhé đi ", "như đã nói ", ", ", "fix docs, "].flatMap((words) =>
    ["merge #97 *", "merge #97 đi, *", "merge #97 rồi update *", "*merge #97", "update *rồi merge #97"].map((frame) => [`${frame.replace("*", `${words.trim()} … `)}`, (n) => frame.replace("*", words.repeat(Math.floor(Math.min(n, 380) / words.length)))]),
  ),
);
SENTENCE_SHAPES["many requests"] = (n) => "merge #97 nhé bằng squash, ".repeat(Math.floor(n / 27));
const SENTENCE_READER = /^typed-request/;

const TARGETS = {
  "git-gate evaluate (SHELL_WRAPPER, ENV_ASSIGNMENT, HEREDOC, PUBLISH, REWRITING_PUSH, prBody)": (text) => gitGate(text, "/w"),
  "git-gate hiddenPublish (PUBLISH)": (text) => hiddenPublish(text),
  "git-gate splitSegments (HEREDOC, SHELL_WRAPPER)": (text) => splitSegments(text),
  "shell-segments walkCommands and tokenize (spans, comments, substitutions)": (text) => walkCommands(text, "/w").parts.map((part) => tokenize(part.text)),
  "tracker-token-gate evaluate (TOKEN_FILE, WRITE_VERB)": (text) => trackerToken({ command: text }, "op.example.com"),
  "no-comments-gate checkEdit (comment-scan DIRECTIVE, TEST_PATH)": (text) => checkEdit("Edit", { file_path: "/w/x.mjs", old_string: "", new_string: text }),
  "publish-quote-gate publishes (SCRIPT)": (text) => publishes(text, "/w", () => ""),
  "review-run-gate reviewRunVerdict (MANAGERS, DIR_FLAGS, REVIEW_FOLDER)": (text) => reviewRunVerdict({ tool_name: "Bash", cwd: "/w", tool_input: { command: text } }),
  "profile-guard-gate evaluate (NAMES_SETTINGS, NAMES_TIER_FILES, stripReadCalls)": (text) =>
    profileGuard({ tool_name: "Bash", cwd: "/w", tool_input: { command: text } }, { profile: "/p", release: "/r", settings: "/s/settings.json", state: "/st" }),
  "reviewer-gate reviewerVerdict (scanParts, ghVerdict, gitVerdict)": (text) => reviewerVerdict(text, "/w"),
  "infra-classify classifyCommand (walkCommands, strippedWords)": (text) => classifyCommand(text, "/w", { maps: [], infra: null }),
  "draft-lint lintComment (COMMENT_RULES, DEV_WORDS, LOCATOR, PRD_HEADER, FOREIGN_SCRIPT)": (text) => lintComment(text, "en"),
  "draft-lint lintChatComment (DEV_WORDS, LOCATOR)": (text) => lintChatComment(text, "doc", "vi"),
  "draft-lint parseDraft (HEADER, SECTION)": (text) => parseDraft(text),
  "typed-request asksNow (DO, LOOK, LINKED, LISTED, WAITED, GREETING, OPENER, IN_ORDER, ALONGSIDE, NEWS, ASIDE)": (text) => extractGhPrIntent(text),
  "github pack refs (REF, URL_REF, KIT_BODY_HEADER, ISSUE_ENDPOINT)": (text) => [github.ref.hasRef(text), github.linkedIds(`https://github.com/${text}`), github.ownsGhWrite(["api", text])],
};

function measureOps(run, text) {
  substitutions("");
  ops = 0;
  counting = true;
  let thrown = null;
  try {
    run(text);
  } catch (error) {
    if (error instanceof RangeError) thrown = error;
  } finally {
    counting = false;
  }
  return { ops, thrown };
}

const fixture = process.env.GROWTH_PROBE_TARGETS;
const targets = fixture ? (await import(pathToFileURL(fixture).href)).default : TARGETS;
const slow = [];
for (const [target, run] of Object.entries(targets)) {
  const shapes = fixture ? Object.entries(SHAPES).slice(0, 1) : Object.entries({ ...SHAPES, ...(SHELL_READER.test(target) ? SHELL_READER_SHAPES : {}), ...(SENTENCE_READER.test(target) ? SENTENCE_SHAPES : {}) });
  for (const [shape, make] of shapes) {
    const label = `${target} / ${shape}`;
    const small = measureOps(run, make(SMALL));
    const large = measureOps(run, make(LARGE));
    const thrown = large.thrown ?? small.thrown;
    if (thrown) slow.push(`${label}: threw ${thrown.message}`);
    const growth = large.ops / Math.max(small.ops, FLOOR_OPS);
    if (large.ops > CEILING_OPS) slow.push(`${label}: ${large.ops} operations at ${LARGE} characters, above ${CEILING_OPS}`);
    else if (large.ops > MIN_LARGE_OPS && growth > GROWTH_LIMIT) slow.push(`${label}: grows ${growth.toFixed(1)}x from ${SMALL} to ${LARGE} characters (${small.ops} to ${large.ops} ops), above ${GROWTH_LIMIT}x`);
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(`RESULT:${JSON.stringify(slow)}\n`);

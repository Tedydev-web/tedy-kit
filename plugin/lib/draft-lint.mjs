import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STATE_DIR } from "./hook-io.mjs";
import { chatLanguage } from "./labels.mjs";
import { resolveMap } from "./project-map.mjs";
import { nodeId } from "./source-pin-links.mjs";
import { secretShaped } from "./public-scan.mjs";
import { findUnsafeUnicode } from "./unicode-safety.mjs";
import { describePin, pinSourcesOf, recordPins, writeReadPins } from "./source-pins.mjs";
import { prdLocator } from "./prd-section.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

export const MAX_BODY = 360;
export const MAX_CHAT = 600;
const HEADER = /^# PR #(\d+)(:| —) comment line by line \(head ([0-9a-f]{7,40})\)\s*$/m;
const SECTION = /^## (\d+)\. `([^`]+):(\d+)`\s*$/gm;
export const PRD_HEADER = /^PRD (?:EPIC (\d{2}) )?· (\S+) .+:$/;
export const SPEC_HEADER = /^SPEC (\S+\.md):(\d+):$/;
const FOREIGN_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const MENTION = /(?<![\w.@/+-])@[A-Za-z0-9][\w-]*/;
const COMMENT_RULES = {
  vi: { ending: "ạ.", fillers: /anh ơi|cảm ơn|thank|hy vọng[^\n]{0,20}giúp|chắc chắn rồi|câu hỏi rất hay|rất vui được hỗ trợ|nếu cần thêm[^\n]{0,20}cứ báo|hãy cùng đi sâu|nhìn chung,|tóm lại,|đóng vai trò then chốt|không chỉ [^\n]{1,40} mà còn/i, fillerHint: 'drop openers, AI-slop framing, and chatbot fillers such as "Anh ơi", "cảm ơn", "hy vọng giúp", or "nhìn chung,"', userSees: 'vd "app hiện đang theo Figma"' },
  en: { ending: ".", fillers: /^\W*(hi|hey|hello)\b|\bthanks?\b|thank you|\b(?:i hope this helps|certainly!|great question|happy to help|let me know if you have any questions|as an ai\b|delve into|here is the updated|let['’]s dive in|here['’]s the thing|it['’]s worth noting|it is important to note)|(?:^|[.!?]\s+)(?:in conclusion|to summarize),/i, fillerHint: 'drop openers, AI-slop framing, and chatbot fillers such as "Hi", "thanks", "I hope this helps", or "Let\'s dive in"', userSees: 'e.g. "the app follows Figma today"' },
};
const CURLY_QUOTES = /[“”]/;
const HEDGE_WEASELS = /\b(?:could potentially|may allow|could be used to|might possibly)\b|có thể tiềm ẩn khả năng/i;

export function commentRules(lang) {
  const rules = COMMENT_RULES[lang];
  if (!rules) throw new Error(`no comment rules for language "${lang}"; supported: ${Object.keys(COMMENT_RULES).join(", ")}`);
  return rules;
}

const DEV_WORDS = /(?<![\p{L}\d_])(BE|FE|backend|frontend|API|endpoint|schema|DB|database|Mongo|payload|relay|worker|cron|webhook|commit|merge|deploy|PR|on-chain|smart contract|contract(?! address)|v\d+)(?![\p{L}\d_])/giu;
const MAX_LOCATORS = 3;

export function parseDraft(text) {
  const header = text.match(HEADER);
  if (!header) throw new Error('draft has no "# PR #<n>: comment line by line (head <sha>)" header');
  const sections = [...text.matchAll(SECTION)];
  const comments = sections.map((section, position) => {
    const start = section.index + section[0].length;
    const end = position + 1 < sections.length ? sections[position + 1].index : text.length;
    const body = text.slice(start, end).replace(/\n---\s*$/, "").trim();
    return { index: Number(section[1]), path: section[2], line: Number(section[3]), body };
  });
  return { pr: Number(header[1]), separator: header[2], sha: header[3], comments };
}

export function diffLines(diffText) {
  const files = new Map();
  let current = null;
  let next = 0;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      current = path === "/dev/null" ? null : new Set();
      if (current) files.set(path, current);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!current || line.startsWith("diff --git") || line.startsWith("--- ") || line.startsWith("\\")) continue;
    if (line.startsWith("+") || line.startsWith(" ")) {
      current.add(next);
      next += 1;
    }
  }
  return files;
}

function withoutCodeSpans(text, filler = "``") {
  const runs = [...text.matchAll(/`+/g)].map((match) => [match.index, match[0].length]);
  const byLength = new Map();
  runs.forEach(([, length], at) => {
    if (!byLength.has(length)) byLength.set(length, { at: [], next: 0 });
    byLength.get(length).at.push(at);
  });
  let kept = "";
  let index = 0;
  for (let at = 0; at < runs.length; ) {
    const [start, length] = runs[at];
    const same = byLength.get(length);
    while (same.next < same.at.length && same.at[same.next] <= at) same.next += 1;
    if (same.next === same.at.length) {
      at += 1;
      continue;
    }
    const close = same.at[same.next];
    kept += text.slice(index, start) + filler;
    index = runs[close][0] + length;
    at = close + 1;
  }
  return kept + text.slice(index);
}

function withoutSpans(text) {
  return withoutCodeSpans(text).replace(/"[^"]*"/g, '""').replace(/“[^”]*”/g, '""');
}

export function lintComment(body, lang) {
  const rules = commentRules(lang);
  const problems = [];
  const text = body.normalize("NFC");
  const [first, ...rest] = text.split("\n");
  if (text.includes("```")) problems.push("no code block in a comment");
  if (text.length > MAX_BODY) problems.push(`body is ${text.length} characters; keep it at or under ${MAX_BODY}`);
  if (text.includes("![")) problems.push("no Markdown image in a comment");
  const code = withoutCodeSpans(text);
  const mention = code.match(MENTION);
  if (mention) problems.push(`"${mention[0]}" notifies that person; drop it or put it in backticks`);
  if (text.split("\n").some(secretShaped)) problems.push("credential-shaped text in the comment; remove it");
  if (findUnsafeUnicode(body).length) problems.push("invisible or bidirectional Unicode control characters in the comment; remove them");
  if (!first.trimEnd().endsWith(rules.ending)) problems.push(`the first line must end with "${rules.ending}"`);
  if (/[.!?]\s+\S/.test(withoutSpans(first.trim()).slice(0, -rules.ending.length))) problems.push("the first line must be one sentence");
  if (rules.fillers.test(withoutSpans(first))) problems.push(rules.fillerHint);
  if (CURLY_QUOTES.test(withoutCodeSpans(first))) problems.push('use straight double quotes ("...") instead of curly quotes so verbatim UI/PRD quote matching works');
  if (HEDGE_WEASELS.test(withoutSpans(first))) problems.push("avoid vague hedge phrasing; state the concrete defect or reachable condition instead");
  if (FOREIGN_SCRIPT.test(withoutCodeSpans(text, ""))) problems.push("non-Latin characters outside backticks");
  rest.forEach((line, offset) => {
    const previous = offset === 0 ? first : rest[offset - 1];
    if (!line.trim()) return;
    if (line.startsWith("PRD ") || line.startsWith("SPEC ")) {
      if (line.startsWith("PRD ") && !PRD_HEADER.test(line)) problems.push(`PRD header must read "PRD EPIC <nn> · <id> <locator>:" or, for a PRD not split by epic, "PRD · <id> <locator>:", got "${line}"`);
      if (line.startsWith("SPEC ") && !SPEC_HEADER.test(line)) problems.push(`SPEC header must read "SPEC <path>:<line>:" with the path of a prd.files markdown file, got "${line}"`);
      if (!rest[offset + 1]?.startsWith("> ")) problems.push(`"${line}" must be followed by a "> " quote line`);
      return;
    }
    if (line.startsWith("> ")) {
      if (!/^(PRD|SPEC) |^> /.test(previous)) problems.push('a "> " quote must sit right under its PRD or SPEC header');
      return;
    }
    problems.push(`only a PRD block or a SPEC block may follow the first sentence, got "${line}"`);
  });
  return problems;
}

export function lintChatComment(text, channel, lang, locator = prdLocator(undefined)) {
  const rules = commentRules(lang);
  const problems = [];
  const body = text.normalize("NFC").trim();
  if (!body) return ["the comment is empty"];
  if (body.includes("```")) problems.push("no code block in a comment");
  if (body.length > MAX_CHAT) problems.push(`comment is ${body.length} characters; keep it at or under ${MAX_CHAT}`);
  if (body.split("\n").some(secretShaped)) problems.push("credential-shaped text in the comment; remove it");
  if (findUnsafeUnicode(text).length) problems.push("invisible or bidirectional Unicode control characters in the comment; remove them");
  if (rules.fillers.test(withoutSpans(body))) problems.push(rules.fillerHint);
  if (CURLY_QUOTES.test(withoutCodeSpans(body))) problems.push('use straight double quotes ("...") instead of curly quotes so verbatim UI/PRD quote matching works');
  if (HEDGE_WEASELS.test(withoutSpans(body))) problems.push("avoid vague hedge phrasing; state the concrete defect or reachable condition instead");
  if (FOREIGN_SCRIPT.test(withoutCodeSpans(body, ""))) problems.push("non-Latin characters outside backticks");
  if (channel === "figma" && !/^@\S/.test(body)) problems.push("a Figma comment opens with the @handle of whoever owns the fix");
  if (channel === "doc" && /(^|\s)@\S/.test(body)) problems.push("a Doc comment tags nobody");
  const prose = body.replace(/"[^"]*"|“[^”]*”/g, "");
  const devWords = [...new Set([...prose.matchAll(DEV_WORDS)].map((match) => match[0]))];
  if (devWords.length) problems.push(`the PM and designer read business rules, not how it is built: say what the app user sees instead of ${devWords.map((word) => `"${word}"`).join(", ")} (${rules.userSees}), and keep the technical reason in the item's note`);
  const locators = prose.match(locator) ?? [];
  if (locators.length > MAX_LOCATORS) problems.push(`${locators.length} PRD places in one comment; one comment asks for one change, so split it (at most ${MAX_LOCATORS} places)`);
  if (/[→↔⇒]/.test(prose)) problems.push("write arrows out in words; a PM reads → and ↔ as code");
  return problems;
}

export function lintDraft(text, diffText, lang) {
  const parsed = parseDraft(text);
  const problems = [];
  if (parsed.separator !== ":") problems.push({ index: 0, location: "header", problem: 'use the header "# PR #<n>: comment line by line (head <sha8>)"' });
  if (!parsed.comments.length) problems.push({ index: 0, location: "header", problem: "the draft has no comments" });
  const lines = diffText === undefined ? null : diffLines(diffText);
  for (const comment of parsed.comments) {
    const location = `${comment.path}:${comment.line}`;
    for (const problem of lintComment(comment.body, lang)) problems.push({ index: comment.index, location, problem });
    if (!lines) continue;
    if (!lines.has(comment.path)) {
      const candidates = [...lines.keys()].filter((path) => path.endsWith(`/${comment.path}`));
      const hint = candidates.length === 1 ? `; use the full path ${candidates[0]}` : "";
      problems.push({ index: comment.index, location, problem: `${comment.path} is not in the PR diff${hint}` });
    } else if (!lines.get(comment.path).has(comment.line)) {
      problems.push({ index: comment.index, location, problem: `${location} is not in the PR diff; pick an added or context line of a hunk` });
    }
  }
  return { ...parsed, problems };
}

export function snapshotPath(file, dir = join(STATE_DIR, "drafts")) {
  return join(dir, resolve(file).replace(/\//g, "_"));
}

export function snapshotOnce(file, text, dir) {
  const path = snapshotPath(file, dir);
  if (existsSync(path)) return null;
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
}

export const TOO_LARGE = /too_large|exceeded the maximum number of lines/i;

export function readDiff(pr, repo, run = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] })) {
  try {
    return run(["pr", "diff", String(pr), ...(repo ? ["--repo", repo] : [])]);
  } catch (error) {
    if (!TOO_LARGE.test(`${error.stderr ?? ""}${error.message}`)) throw error;
    return run(["api", `repos/${repo ?? "{owner}/{repo}"}/pulls/${pr}/files`, "--paginate", "--jq", '.[] | "+++ b/" + .filename + "\\n" + (.patch // "")']);
  }
}

export const mapLanguage = (field) => resolveMap(process.cwd())?.map.language?.[field] ?? chatLanguage();

export const mapLocator = () => prdLocator(resolveMap(process.cwd())?.map);

async function sourcePins(text, extra, options) {
  const { pins, problems, warnings } = await pinSourcesOf(text, extra, options);
  for (const problem of problems) console.log(`sources: ${problem}`);
  return problems.length ? null : { pins, warnings };
}

function chatTargets(kind, flag) {
  const map = resolveMap(process.cwd())?.map;
  if (kind === "figma-comment") {
    const file = flag("--file") ?? map?.figma?.file;
    const node = flag("--node");
    if (node !== undefined && !nodeId(node)) throw new Error(`--node ${node} is not a Figma node id such as 12-34 or 12:34`);
    const warnings = file && !node ? [`warning: no --node, so Figma ${file} is pinned as a whole file and any edit to it refuses the post; lint with --node <node-id> of the node the comment goes on`] : [];
    return { extra: file ? { figma: [{ file, nodes: node ? [nodeId(node)] : [], whole: !node }] } : {}, warnings };
  }
  const doc = flag("--doc") ?? map?.prd?.doc;
  return { extra: doc ? { docs: [doc] } : {}, warnings: [] };
}

function prOf(flag) {
  const pr = flag("--pr");
  if (!/^\d+$/.test(pr ?? "")) throw new Error("pr-reply and pin-sources for a review need --pr <number>, so the PR head is pinned too");
  if (flag("--repo") === undefined) throw new Error(`--pr ${pr} needs --repo <owner/repo>, the repository the reply or review goes to, so the PR head is pinned from that repository only`);
  return pr;
}

function repoOf(flag) {
  const repo = flag("--repo");
  if (repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`--repo ${repo} is not <owner>/<repo>`);
  return repo;
}

async function record(file, text, pins, { clean, none, texts, pinnedAt, warnings, freeze = true }) {
  const kept = await recordPins(file, text, pins, { pinnedAt, texts, warnings });
  if (!kept) return 1;
  console.log(clean);
  console.log(kept.length ? kept.map(describePin).join("\n") : `pinned: ${none}`);
  const frozen = freeze && snapshotOnce(file, text);
  if (frozen) console.log(`original frozen: ${frozen}`);
  return 0;
}

async function pinSources(file, flag, flags) {
  const map = resolveMap(process.cwd())?.map;
  const nodes = (flag("--node") ?? "").split(",").filter(Boolean);
  const figma = flag("--file") ?? (nodes.length ? map?.figma?.file : undefined);
  if (figma && !nodes.length) throw new Error("pin-sources --file needs --node <node-id>[,<node-id>…]: a whole-file read pin would refuse on any edit to the file");
  const bad = nodes.filter((node) => !nodeId(node));
  if (bad.length) throw new Error(`--node ${bad.join(", ")} is not a Figma node id such as 12-34 or 12:34`);
  const doc = flag("--doc");
  const taken = await sourcePins("", { docs: doc ? [doc] : [], figma: figma ? [{ file: figma, nodes: nodes.map(nodeId), whole: false }] : [] }, { pr: flag("--pr") === undefined ? undefined : prOf(flag), repo: repoOf(flag), branches: flags("--branch") });
  if (!taken) return 1;
  console.log(`read pins for ${file}:`);
  for (const pin of writeReadPins(file, taken.pins)) console.log(describePin(pin));
  if (existsSync(snapshotPath(file))) {
    rmSync(snapshotPath(file));
    console.log(`a new read, so the frozen original of ${file} is dropped; its next clean lint freezes the redraft`);
  }
  return 0;
}

async function main([kind, file, ...flags]) {
  const flag = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
  const every = (name) => flags.flatMap((arg, index) => (arg === name && flags[index + 1] !== undefined ? [flags[index + 1]] : []));
  const pinnedAt = flag("--pinned-at");
  if (kind === "pin-sources" && file) return pinSources(file, flag, every);
  if (kind === "carry" && file) {
    const repo = repoOf(flag);
    if (!repo) throw new Error("carry needs --repo <owner/repo>, the repository the review goes to");
    const { carryDraft } = await import("./draft-carry.mjs");
    const { code, line } = carryDraft(file, repo);
    console.log(line);
    return code;
  }
  if ((kind === "doc-comment" || kind === "figma-comment") && file) {
    const text = readFileSync(file, "utf8");
    const problems = lintChatComment(text, kind.replace("-comment", ""), mapLanguage("doc_figma"), mapLocator());
    for (const problem of problems) console.log(problem);
    if (problems.length) return 1;
    const { extra, warnings } = chatTargets(kind, flag);
    const taken = await sourcePins(text, extra, { readKey: pinnedAt ?? file });
    if (!taken) return 1;
    const none = kind === "figma-comment" ? "no Figma file in the project map and no link in the comment" : "no PRD doc in the project map and no link in the comment";
    return record(file, text, taken.pins, { clean: `clean: ${kind}`, none, texts: [text], pinnedAt, warnings: [...warnings, ...taken.warnings] });
  }
  if (kind === "pr-reply" && file) {
    const pr = prOf(flag);
    const text = readFileSync(file, "utf8");
    const problems = lintComment(text.trim(), mapLanguage("pr_review"));
    for (const problem of problems) console.log(problem);
    if (problems.length) return 1;
    const taken = await sourcePins(text, {}, { pr, repo: repoOf(flag), readKey: pinnedAt ?? file });
    if (!taken) return 1;
    return record(file, text, taken.pins, { clean: "clean: pr-reply", none: "no repo in the project map", texts: [text], pinnedAt, warnings: taken.warnings, freeze: false });
  }
  if (kind !== "pr-comment" || !file) {
    console.error("usage: draft-lint.mjs pin-sources <draft or ledger> [--pr <n> [--repo <owner/repo>]] [--branch <repo>:<branch>]… [--doc <id>] [--file <key> --node <node-id>[,<node-id>…]] | pr-comment <draft.md> [--diff <file>] [--repo <owner/repo>] [--pinned-at <file>] | carry <draft.md> --repo <owner/repo> | pr-reply <body.txt> --pr <n> [--repo <owner/repo>] [--pinned-at <file>] | doc-comment <body.txt> [--doc <id>] [--pinned-at <file>] | figma-comment <body.txt> [--file <key>] [--node <node-id>] [--pinned-at <file>]");
    return 2;
  }
  const text = readFileSync(file, "utf8");
  const { pr } = parseDraft(text);
  const repo = repoOf(flag);
  const diffText = flag("--diff") ? readFileSync(flag("--diff"), "utf8") : readDiff(pr, repo);
  const result = lintDraft(text, diffText, mapLanguage("pr_review"));
  if (result.problems.length) {
    for (const item of result.problems) console.log(`${item.index}. ${item.location}: ${item.problem}`);
    return 1;
  }
  const bodies = result.comments.map((comment) => comment.body);
  const taken = await sourcePins(bodies.join("\n"), {}, { pr, repo, readKey: pinnedAt ?? file });
  if (!taken) return 1;
  return record(file, text, taken.pins, { clean: `clean: ${result.comments.length} comments, PR #${result.pr}, head ${result.sha}`, none: "no repo in the project map", texts: bodies, pinnedAt, warnings: taken.warnings });
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`draft-lint: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

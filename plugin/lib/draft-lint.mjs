import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STATE_DIR } from "./hook-io.mjs";
import { chatLanguage } from "./labels.mjs";
import { resolveMap } from "./project-map.mjs";
import { nodeId } from "./source-pin-links.mjs";
import { describePin, pinSourcesOf, readPinMeta, recordPins, writeReadPins } from "./source-pins.mjs";
import { prdLocator } from "./prd-section.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { MAX_BODY, MAX_CHAT, MAX_FIGMA_CHAT, PRD_HEADER, SPEC_HEADER, commentRules, lintChatComment, lintChatCommentWarnings, lintComment } from "./draft-prose-lint.mjs";

export { MAX_BODY, MAX_CHAT, MAX_FIGMA_CHAT, PRD_HEADER, SPEC_HEADER, commentRules, lintChatComment, lintChatCommentWarnings, lintComment };

const HEADER = /^# PR #(\d+)(:| —) comment line by line \(head ([0-9a-f]{7,40})\)\s*$/m;
const SECTION = /^## (\d+)\. `([^`]+):(\d+)`\s*$/gm;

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

export const mapLanguage = (field) => {
  const fromMap = resolveMap(process.cwd())?.map.language?.[field];
  if (fromMap === "vi" || fromMap === "en") return fromMap;
  const chat = chatLanguage();
  return chat === "vi" || chat === "en" ? chat : "en";
};

export const mapLocator = () => prdLocator(resolveMap(process.cwd())?.map);

export const mapFileName = () => parse(resolveMap(process.cwd())?.file ?? "").name;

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
  const flag = (name) => {
    const eq = flags.find((arg) => arg.startsWith(`${name}=`));
    if (eq !== undefined) return eq.slice(name.length + 1);
    return flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
  };
  const hasFlag = (name) => flags.includes(name) || flags.some((arg) => arg.startsWith(`${name}=`));
  const every = (name) => flags.flatMap((arg, index) => (arg === name && flags[index + 1] !== undefined ? [flags[index + 1]] : arg.startsWith(`${name}=`) ? [arg.slice(name.length + 1)] : []));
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
    const channel = kind.replace("-comment", "");
    const problems = lintChatComment(text, channel, mapLanguage("doc_figma"), mapLocator());
    for (const problem of problems) console.log(problem);
    if (problems.length) return 1;
    const { extra, warnings } = chatTargets(kind, flag);
    const taken = await sourcePins(text, extra, { readKey: pinnedAt ?? file });
    if (!taken) return 1;
    if (kind === "figma-comment") {
      const targetFile = extra.figma?.[0]?.file;
      const targetNodeId = extra.figma?.[0]?.nodes?.[0];
      const targetFlags = {
        "target-node": flag("--target-node"),
        "target-text": flag("--target-text"),
        "whole-frame": hasFlag("--whole-frame") && flag("--whole-frame") !== "false",
        point: hasFlag("--point") && flag("--point") !== "false",
      };
      const hasExplicitTarget = Boolean(targetFlags["target-node"] || targetFlags["target-text"] || targetFlags["whole-frame"]);
      if (targetFile && targetNodeId) {
        const { client, readNodes, resolvePinTarget, validatePinContainer } = await import("./figma-comments.mjs");
        const figma = client({ file: targetFile });
        let cachedDoc = figma.read?.nodes?.get(targetNodeId)?.document;
        if (!cachedDoc && hasExplicitTarget) {
          const loaded = await readNodes(figma, [targetNodeId]);
          cachedDoc = loaded.nodes.get(targetNodeId)?.document;
        }
        if (cachedDoc) {
          validatePinContainer(cachedDoc, targetNodeId);
          if (hasExplicitTarget) resolvePinTarget(cachedDoc, targetFlags, text);
        } else {
          const pinMeta = readPinMeta(pinnedAt ?? file, targetFile, targetNodeId);
          if (pinMeta) validatePinContainer(pinMeta, targetNodeId);
        }
      }
    }
    const softWarnings = lintChatCommentWarnings(text, channel);
    const none = kind === "figma-comment" ? "no Figma file in the project map and no link in the comment" : "no PRD doc in the project map and no link in the comment";
    return record(file, text, taken.pins, { clean: `clean: ${kind}`, none, texts: [text], pinnedAt, warnings: [...warnings, ...softWarnings, ...taken.warnings] });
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
    console.error("usage: draft-lint.mjs pin-sources <draft or ledger> [--pr <n> [--repo <owner/repo>]] [--branch <repo>:<branch>]… [--doc <id>] [--file <key> --node <node-id>[,<node-id>…]] | pr-comment <draft.md> [--diff <file>] [--repo <owner/repo>] [--pinned-at <file>] | carry <draft.md> --repo <owner/repo> | pr-reply <body.txt> --pr <n> [--repo <owner/repo>] [--pinned-at <file>] | doc-comment <body.txt> [--doc <id>] [--pinned-at <file>] | figma-comment <body.txt> [--file <key>] [--node <node-id>] [--target-node <id> | --target-text <text> | --whole-frame] [--pinned-at <file>]");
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

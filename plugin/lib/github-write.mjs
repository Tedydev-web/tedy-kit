import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { pathToFileURL } from "node:url";
import { GITHUB_WRITE_DRY_RUN_VERBS, githubWriteDryRun, parseFlags } from "./cli-flags.mjs";
import { lintComment, lintDraft, mapLanguage, parseDraft, PRD_HEADER, readDiff, snapshotPath, SPEC_HEADER } from "./draft-lint.mjs";
import { fetchTab, indexTab, prdFormat, quoteInText } from "./prd-section.mjs";
import { isT3Host, logGate, logRefusal, refusedLine } from "./hook-io.mjs";
import { trackerOf } from "./tracker.mjs";
import { prdFiles, resolveMap } from "./project-map.mjs";
import { secretShaped } from "./public-scan.mjs";
import { findUnsafeUnicode } from "./unicode-safety.mjs";
import { withRecords } from "./record-lock.mjs";
import { pinnedSources, recheckPinned } from "./source-pins.mjs";
import { extractFigmaNodeRefs, readFigmaNodeTexts } from "./figma-read.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { recordUndo } from "./undo.mjs";

const normalise = (text) => text.replace(/\s+/g, " ").trim();
const figmaRefsIn = (line) => extractFigmaNodeRefs(line);

export const alreadyOnPr = (existing, comments) =>
  comments.flatMap((comment) => {
    const twin = existing.find((candidate) => !candidate.in_reply_to_id && candidate.path === comment.path && normalise(candidate.body) === normalise(comment.body));
    return twin ? [{ comment, id: twin.id }] : [];
  });

export const replyExists = (existing, id, body) => existing.find((candidate) => String(candidate.in_reply_to_id) === String(id) && normalise(candidate.body) === normalise(body))?.id ?? null;

export function stackedOwnReply(existing, id, me) {
  if (!me) return null;
  const rootId = existing.find((candidate) => String(candidate.id) === String(id))?.in_reply_to_id ?? id;
  const thread = existing
    .filter((candidate) => String(candidate.id) === String(rootId) || String(candidate.in_reply_to_id) === String(rootId))
    .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.id) - Number(b.id));
  const last = thread.at(-1);
  if (!last || !last.user?.login) return null;
  return last.user.login.toLowerCase() === me.toLowerCase() ? last.id : null;
}

const prComments = (repo, pr) => JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${pr}/comments`])).flat();

export function buildReviewPayload(comments, commitId) {
  return { commit_id: commitId, event: "COMMENT", comments: comments.map(({ path, line, body }) => ({ path, line, side: "RIGHT", body })) };
}

function prdBlocks(lines) {
  const blocks = [];
  for (const line of lines) {
    if (line.startsWith("PRD ") || line.startsWith("SPEC ")) blocks.push({ header: line, quote: [] });
    else if (line.startsWith("> ") && blocks.length) blocks[blocks.length - 1].quote.push(line.slice(2));
  }
  return blocks;
}

function verifyWholePrd(header, id, quote, { prd, format = prdFormat(undefined), byEpic }) {
  if (byEpic) return [`"${header}" names no epic, but the project map splits the PRD into epic tabs; write "PRD EPIC <nn> · ${id} <locator>:"`];
  const text = prd.doc ?? prd["*"];
  if (!text) return [`"${header}" has no source: the project map has no prd.doc or prd.files; add it with /tedy:setup update`];
  const refusals = [];
  const entries = indexTab(text, format);
  if (!entries.length) refusals.push(`${id} is not a use case in the PRD: no heading in it matches ${format.heading.source}; set prd.heading in the project map when the PRD names its use cases another way`);
  else if (!entries.some((entry) => entry.id === id)) refusals.push(`${id} is not a use case in the PRD`);
  const quoted = quote.join(" ");
  if (!quoteInText(quoted, text)) refusals.push(`the quote under "${header}" is not verbatim in the PRD: "${quoted.slice(0, 80)}"`);
  return refusals;
}

export function verifyComment(comment, { prd, spec = {}, format, diff, inRepo, figmaTexts = {}, byEpic = false, wholePrd = false }) {
  const refusals = [];
  const unverified = [];
  const [first, ...rest] = comment.body.split("\n");
  for (const { header, quote } of prdBlocks(rest)) {
    const specPath = header.match(SPEC_HEADER)?.[1];
    if (header.startsWith("SPEC ")) {
      const quoted = quote.join(" ");
      if (!specPath || spec[specPath] === undefined) refusals.push(`${specPath ?? header} is not in the project map's prd.files; cite a file the map lists, or add its folder with /tedy:setup update`);
      else if (!quoteInText(quoted, spec[specPath])) refusals.push(`the quote under "${header}" is not verbatim in ${specPath}: "${quoted.slice(0, 80)}"`);
      continue;
    }
    const [, epic, id] = header.match(PRD_HEADER) ?? [];
    if (header.startsWith("PRD · ")) {
      refusals.push(...verifyWholePrd(header, id, quote, { prd, format, byEpic }));
      continue;
    }
    if (wholePrd) {
      refusals.push(`"${header}" names an epic, but the project map does not split the PRD into epic tabs; write "PRD · ${id} <locator>:"`);
      continue;
    }
    const text = prd[epic] ?? prd["*"];
    if (!text) {
      refusals.push(`PRD EPIC ${epic} has no source in the project map; add it with /tedy:setup update`);
      continue;
    }
    const known = prd[epic] ? indexTab(text, format).some((entry) => entry.id === id) : text.includes(id);
    if (!known) refusals.push(`${id} is not a use case in PRD EPIC ${epic}`);
    const quoted = quote.join(" ");
    if (!quoteInText(quoted, text)) refusals.push(`the quote under "${header}" is not verbatim in the PRD: "${quoted.slice(0, 80)}"`);
  }
  for (const [, copy] of first.replace(/`[^`]*`/g, "").matchAll(/"([^"]+)"/g)) {
    if (diff.includes(copy) || inRepo(copy) || Object.values(prd).some((text) => quoteInText(copy, text))) continue;
    const refs = figmaRefsIn(first);
    if (!refs.length) {
      refusals.push(`"${copy}" is not in the diff, the repository at the pinned head, or the PRD; quote it exactly or cite its Figma node`);
      continue;
    }
    const needle = normalise(copy);
    const present = [];
    const missing = [];
    const unchecked = [];
    for (const ref of refs) {
      const val = Object.hasOwn(figmaTexts, ref.key) ? figmaTexts[ref.key] : Object.hasOwn(figmaTexts, ref.node) ? figmaTexts[ref.node] : undefined;
      if (typeof val === "string") present.push({ ref, text: val });
      else if (val === null) missing.push(ref);
      else unchecked.push(ref);
    }
    if (present.some((item) => normalise(item.text).includes(needle))) continue;
    if (!unchecked.length) {
      if (missing.length && !present.length) {
        refusals.push(`"${copy}" could not be verified because cited Figma node(s) (${missing.map((ref) => ref.node).join(", ")}) were not found in the file`);
      } else {
        refusals.push(`"${copy}" is not in the cited Figma frame (${refs.map((ref) => ref.node).join(", ")}); quote the exact visible text shown on that frame`);
      }
    } else {
      unverified.push(`"${copy}" (Figma ${unchecked.map((ref) => ref.node).join(", ")})`);
    }
  }
  return { refusals, unverified };
}

function gh(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

let sent = false;

function send(args, input) {
  sent = true;
  return gh(args, input);
}

function currentRepo(flags, verb) {
  if (!flags["dry-run"] && typeof flags.repo !== "string") throw new Error(`refused: name the target repository with --repo <owner/repo> on the command line, so the one-way [AP-<8hex>] approval card shows it: github-write.mjs ${verb} … --repo <owner/repo>`);
  return flags.repo ?? gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]).trim();
}

function inRepoAt(head) {
  return (text) => {
    try {
      execFileSync("git", ["grep", "-F", "-q", "-e", text, head, "--"], { stdio: "ignore" });
      return true;
    } catch (error) {
      if (error.status === 1) return false;
      throw new Error(`git grep at ${head.slice(0, 8)} failed; fetch the PR head first (git fetch origin ${head})`);
    }
  };
}

async function loadPrd(comments) {
  const map = resolveMap(process.cwd())?.map;
  const prd = {};
  const spec = {};
  const format = prdFormat(map);
  if (!map?.prd) return { prd, spec, format };
  const byEpic = Object.keys(map.prd.tabs ?? {}).length > 0;
  for (const file of prdFiles(map)) spec[relative(map.paths[0], file)] = readFileSync(file, "utf8");
  if (map.prd.files?.length) prd["*"] = Object.values(spec).join("\n");
  const epics = new Set(comments.flatMap((comment) => [...comment.body.matchAll(/^PRD EPIC (\d{2}) · /gm)].map((match) => match[1])));
  for (const epic of epics) {
    const tab = map.prd.tabs?.[epic]?.tab;
    if (map.prd.doc && tab) prd[epic] = await fetchTab(map.prd.doc, tab);
  }
  if (map.prd.doc && !byEpic && comments.some((comment) => /^PRD · /m.test(comment.body))) prd.doc = await fetchTab(map.prd.doc);
  return { prd, spec, format, byEpic, wholePrd: !byEpic && Boolean(map.prd.doc || map.prd.files?.length) };
}

async function loadFigmaTexts(comments, { diff, inRepo, prd }) {
  const byFile = new Map();
  for (const comment of comments) {
    const [first] = comment.body.split("\n");
    const refs = figmaRefsIn(first);
    if (!refs.length) continue;
    const needsCheck = [...first.replace(/`[^`]*`/g, "").matchAll(/"([^"]+)"/g)].some(
      ([, copy]) => !(diff.includes(copy) || inRepo(copy) || Object.values(prd).some((text) => quoteInText(copy, text))),
    );
    if (!needsCheck) continue;
    for (const ref of refs) {
      if (!byFile.has(ref.file)) byFile.set(ref.file, new Set());
      byFile.get(ref.file).add(ref.node);
    }
  }
  if (!byFile.size) return {};
  const figmaTexts = {};
  for (const [fileKey, nodes] of byFile) {
    try {
      Object.assign(figmaTexts, await readFigmaNodeTexts(fileKey, [...nodes]));
    } catch (error) {
      logGate({ hook: "github-write", decision: "figma-verify-skipped", file: fileKey, error: error?.message ?? String(error) });
    }
  }
  return figmaTexts;
}

function refuse(layer, lines) {
  say(lines);
  logRefusal(layer, lines.join("\n"));
  console.log(refusedLine(layer));
  return 1;
}

async function recheckSources(file, relint, texts) {
  if (typeof file !== "string") {
    refuse("github-write", ["refused: pass the body as --body-file <file> so draft-lint can pin its sources"]);
    return null;
  }
  const { refusals, notices } = await recheckPinned(file, relint, { texts });
  if (!refusals.length) return { notices };
  say(refusals);
  console.log(refusedLine("pins"));
  return null;
}

const prHead = (repo, pr) => gh(["pr", "view", String(pr), "--repo", repo, "--json", "headRefOid", "-q", ".headRefOid"]).trim();

function pullTargetRefusal(file, repo, pr, relint, head = prHead(repo, pr)) {
  const pulls = (pinnedSources(file, "").sources ?? []).filter((pin) => pin.kind === "git" && pin.pr !== undefined);
  const pin = pulls.find((candidate) => candidate.pr === Number(pr) && candidate.github?.toLowerCase() === repo.toLowerCase());
  if (!pin) return `refused: ${file} was linted for ${pulls.map((candidate) => `${candidate.github}#${candidate.pr}`).join(", ") || "no PR"}, not ${repo}#${pr}; run ${relint} from the checkout of ${repo}, then ask the user again`;
  if (head !== pin.sha) return `refused: GitHub shows ${repo}#${pr} at ${head.slice(0, 8) || "no head"}, not at the pinned ${pin.sha.slice(0, 8)}, so the PR changed; re-read it, lint again and ask the user again`;
  return null;
}

const say = (lines) => {
  for (const line of lines) console.log(line);
};

const prKey = (repo, pr) => `github:${repo.toLowerCase()}#${pr}`;

const nodeKey = (id) => `github:node:${id}`;

const writing = (flags, keys, write) => withRecords(flags["dry-run"] ? [] : keys, write);

async function post(file, flags) {
  const repo = currentRepo(flags, "post");
  return writing(flags, [prKey(repo, parseDraft(readFileSync(file, "utf8")).pr)], (recorded) => postDraft(file, flags, repo, recorded));
}

async function postDraft(file, flags, repo, recorded) {
  const finalText = readFileSync(file, "utf8");
  const original = existsSync(snapshotPath(file)) ? readFileSync(snapshotPath(file), "utf8") : finalText;
  const draft = parseDraft(original);
  const final = lintDraft(finalText, readDiff(parseDraft(finalText).pr, repo), mapLanguage("pr_review"));
  if (final.pr !== draft.pr || final.sha !== draft.sha) return refuse("github-write", [`refused: the draft now names a different PR or head than the frozen original at ${snapshotPath(file)}; never edit the head line by hand: to move the draft to a new PR head run draft-lint.mjs carry ${file} --repo ${repo}`]);
  if (final.problems.length) return refuse("github-write", final.problems.map((item) => `${item.index}. ${item.location}: ${item.problem}`));
  const head = prHead(repo, final.pr);
  if (!head.startsWith(final.sha)) return refuse("github-write", [`refused: PR head moved from ${final.sha} to ${head.slice(0, 8)}; if the new commits change no commented file, run draft-lint.mjs carry ${file} --repo ${repo}, otherwise review them and redraft`]);
  const prdSources = await loadPrd(final.comments);
  const diff = readDiff(final.pr, repo);
  const inRepo = inRepoAt(head);
  const figmaTexts = await loadFigmaTexts(final.comments, { diff, inRepo, prd: prdSources.prd });
  const sources = { ...prdSources, diff, inRepo, figmaTexts };
  const refused = [];
  for (const comment of final.comments) {
    const { refusals, unverified } = verifyComment(comment, sources);
    for (const note of unverified) console.log(`unverified ${comment.index}. ${comment.path}:${comment.line}: ${note}`);
    refused.push(...refusals.map((reason) => `refused ${comment.index}. ${comment.path}:${comment.line}: ${reason}`));
  }
  if (refused.length) return refuse("github-write", refused);
  const twins = alreadyOnPr(prComments(repo, final.pr), final.comments);
  if (twins.length) return refuse("github-write", twins.map((twin) => `refused ${twin.comment.index}. ${twin.comment.path}:${twin.comment.line}: already on the PR as comment ${twin.id}; drop it from the draft`));
  const relint = `draft-lint.mjs pr-comment ${file} --repo ${repo}`;
  const fresh = await recheckSources(file, relint, final.comments.map((comment) => comment.body));
  if (!fresh) return 1;
  const target = pullTargetRefusal(file, repo, final.pr, relint, head);
  if (target) return refuse("pins", [target]);
  const payload = buildReviewPayload(final.comments, head);
  console.log(`WRITE → ${repo}#${final.pr} : 1 review · ${final.comments.length} comments`);
  if (flags["dry-run"]) {
    say(fresh.notices);
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }
  say(fresh.notices);
  const review = JSON.parse(send(["api", "-X", "POST", `repos/${repo}/pulls/${final.pr}/reviews`, "--input", "-"], JSON.stringify(payload)));
  recorded();
  const posted = JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${final.pr}/reviews/${review.id}/comments`])).flat();
  const drafted = (comment) => final.comments.find((candidate) => candidate.path === comment.path && normalise(candidate.body) === normalise(comment.body ?? ""))?.line;
  for (const comment of posted) console.log(`${comment.id} ${comment.path}:${comment.line ?? comment.original_line ?? drafted(comment) ?? "?"} ${comment.side ?? "RIGHT"} ${comment.commit_id.slice(0, 8)}`);
  if (posted.length !== final.comments.length) {
    console.log(`posted ${posted.length} of ${final.comments.length} comments; open the PR and check`);
    return 1;
  }
  console.log(`posted ${posted.length}/${final.comments.length}: ${review.html_url}`);
  if (isT3Host()) console.log(`next in T3 Code: finish the closing steps of the review (archive the draft, remove the worktree, name the next step), then call watch_pull_request on https://github.com/${repo}/pull/${final.pr} without \`until\` as the last call of the turn; a wake is handled by "On a wake" in review-pr's references/follow-up.md`);
  return 0;
}

function readBody(flags) {
  const body = (flags["body-file"] ? readFileSync(flags["body-file"], "utf8") : flags.body ?? "").trim();
  const problems = lintComment(body, mapLanguage("pr_review"));
  if (!body || problems.length) throw new Error(`body not posted: ${problems.join("; ") || "empty"}`);
  return body;
}

async function edit(id, flags) {
  const repo = currentRepo(flags, "edit");
  const body = readBody(flags);
  const pr = JSON.parse(gh(["api", `repos/${repo}/pulls/comments/${id}`])).pull_request_url?.match(/\/pulls\/(\d+)$/)?.[1];
  if (!pr) return refuse("github-write", [`refused: review comment ${id} in ${repo} names no pull request; nothing edited`]);
  return writing(flags, [prKey(repo, pr)], async (recorded) => {
    const relint = `draft-lint.mjs pr-reply ${flags["body-file"]} --pr ${pr} --repo ${repo}`;
    const fresh = await recheckSources(flags["body-file"], relint, [body]);
    if (!fresh) return 1;
    const refusal = pullTargetRefusal(flags["body-file"], repo, pr, relint);
    if (refusal) return refuse("pins", [refusal]);
    console.log(`WRITE → ${repo} : edit review comment ${id}`);
    say(fresh.notices);
    const updated = JSON.parse(send(["api", "-X", "PATCH", `repos/${repo}/pulls/comments/${id}`, "--input", "-"], JSON.stringify({ body })));
    recorded();
    if (normalise(updated.body) !== normalise(body)) throw new Error(`comment ${id} body differs after PATCH`);
    console.log(`edited ${id}: ${updated.html_url}`);
    return 0;
  });
}

function minimize(nodeId, flags) {
  return writing(flags, [nodeKey(nodeId)], async (recorded) => {
    console.log(`WRITE → minimize ${nodeId} as OUTDATED`);
    const query = "mutation($id: ID!) { minimizeComment(input: {subjectId: $id, classifier: OUTDATED}) { minimizedComment { isMinimized } } }";
    const result = JSON.parse(send(["api", "graphql", "-f", `query=${query}`, "-f", `id=${nodeId}`]));
    recorded();
    if (result.data?.minimizeComment?.minimizedComment?.isMinimized !== true) throw new Error(`${nodeId} is not minimized: ${JSON.stringify(result.errors ?? result)}`);
    console.log(`minimized ${nodeId}`);
    return 0;
  });
}

export function threadMutation(resolved) {
  const name = resolved ? "resolveReviewThread" : "unresolveReviewThread";
  return { name, verb: resolved ? "resolve" : "unresolve", query: `mutation($id: ID!) { ${name}(input: {threadId: $id}) { thread { isResolved } } }` };
}

function setThreadsResolved(threadIds, resolved, flags) {
  const { name, verb, query } = threadMutation(resolved);
  return writing(flags, threadIds.map(nodeKey), async (recorded) => {
    for (const threadId of threadIds) {
      console.log(`WRITE → ${verb} review thread ${threadId}`);
      const result = JSON.parse(send(["api", "graphql", "-f", `query=${query}`, "-f", `id=${threadId}`]));
      if (result.data?.[name]?.thread?.isResolved !== resolved) throw new Error(`${threadId} is not ${verb}d: ${JSON.stringify(result.errors ?? result)}`);
      recorded(nodeKey(threadId));
      console.log(`${verb}d ${threadId}`);
    }
    return 0;
  });
}

async function reply(pr, id, flags) {
  const repo = currentRepo(flags, "reply");
  const body = readBody(flags);
  return writing(flags, [prKey(repo, pr)], async (recorded) => {
    const existing = prComments(repo, pr);
    const twin = replyExists(existing, id, body);
    if (twin) return refuse("github-write", [`refused: reply ${twin} under ${id} already says this; nothing posted`]);
    const rootId = existing.find((candidate) => String(candidate.id) === String(id))?.in_reply_to_id ?? id;
    if (existing.some((candidate) => (String(candidate.id) === String(rootId) || String(candidate.in_reply_to_id) === String(rootId)) && candidate.user?.login)) {
      const me = gh(["api", "user", "-q", ".login"]).trim();
      const stacked = stackedOwnReply(existing, id, me);
      if (stacked) return refuse("github-write", [`refused: your comment ${stacked} is already the latest message on thread ${rootId}; edit it with github-write.mjs edit ${stacked} instead of stacking a second reply`]);
    }
    const relint = `draft-lint.mjs pr-reply ${flags["body-file"]} --pr ${pr} --repo ${repo}`;
    const fresh = await recheckSources(flags["body-file"], relint, [body]);
    if (!fresh) return 1;
    const refusal = pullTargetRefusal(flags["body-file"], repo, pr, relint);
    if (refusal) return refuse("pins", [refusal]);
    console.log(`WRITE → ${repo}#${pr} : reply to ${id}`);
    say(fresh.notices);
    const created = JSON.parse(send(["api", "-X", "POST", `repos/${repo}/pulls/${pr}/comments/${id}/replies`, "--input", "-"], JSON.stringify({ body })));
    recorded();
    console.log(`replied ${created.id}: ${created.html_url}`);
    return 0;
  });
}

export const headerPart = (body) => String(body ?? "").split(/\r?\n/).slice(0, 2).join("\n").trim();

export function prBodyRefusal(pr, me, body, generatedFor, tracker) {
  const ref = tracker.ref;
  const op = ref?.first(body);
  if (ref && !op) return `the body has no ${ref.example}`;
  if (pr.author?.login !== me) return `#${pr.number} belongs to ${pr.author?.login}, not ${me}`;
  if (pr.isDraft || !ref) return null;
  const current = ref.first(pr.body);
  if (current !== op) return `#${pr.number} is ready and points to ${current ? ref.format(current) : "no work package"}, not ${ref.format(op)}; a ready PR keeps its work package`;
  if (generatedFor !== op) return `#${pr.number} is ready; its body starts with the unedited output of ${tracker.cli} pr-body ${op}`;
  return null;
}

function prBody(number, flags) {
  if (typeof flags["body-file"] !== "string") throw new Error("pr-body needs --body-file <file>");
  const repo = currentRepo(flags, "pr-body");
  const body = readFileSync(flags["body-file"], "utf8").trim();
  if (body.split("\n").some(secretShaped)) return refuse("github-write", ["refused: credential-shaped text in the PR body; remove it"]);
  const unsafeUni = findUnsafeUnicode(body);
  if (unsafeUni.length) return refuse("github-write", [`refused: unsafe invisible/Bidi Unicode (${unsafeUni[0].kind} ${unsafeUni[0].codePoint} at line ${unsafeUni[0].line}) in the PR body; remove it`]);
  const view = () => JSON.parse(gh(["pr", "view", String(number), "--repo", repo, "--json", "number,isDraft,author,body"]));
  return writing(flags, [prKey(repo, number)], async (recorded) => {
    const pr = view();
    const tracker = trackerOf(resolveMap(process.cwd())?.map);
    const runtime = tracker.runtime ? await tracker.runtime() : null;
    const generatedFor = runtime ? runtime.generatedFor(body) ?? runtime.generatedFor(headerPart(body)) : null;
    const refusal = prBodyRefusal(pr, gh(["api", "user", "-q", ".login"]).trim(), body, generatedFor, tracker);
    if (refusal) return refuse("github-write", [`refused: ${refusal}`]);
    if (pr.body.trim() === body) {
      console.log(`#${number} already has this body; nothing written`);
      return 0;
    }
    console.log(`WRITE → ${repo}#${number} : PR body`);
    if (flags["dry-run"]) return 0;
    try {
      recordUndo({
        kind: "pr-body",
        repo,
        pr: String(number),
        previousBody: String(pr.body ?? ""),
        summary: `PR ${repo}#${number} body`,
        cwd: process.cwd(),
      });
    } catch {}
    send(["api", "-X", "PATCH", `repos/${repo}/pulls/${number}`, "--input", "-"], JSON.stringify({ body }));
    recorded();
    const same = view().body.trim() === body;
    console.log(same ? `updated #${number} body` : `written, but the read-back differs; open #${number} and check`);
    return same ? 0 : 1;
  });
}

const UNREACHABLE = /dial tcp|error connecting to|connection (?:timed out|refused|reset)|i\/o timeout|TLS handshake timeout|no such host|could not resolve host|network is unreachable/i;

const USAGE = `usage:
  github-write.mjs post <draft.md> [--repo <owner/repo>] [--dry-run]
  github-write.mjs edit <comment-id> --body-file <file> [--repo <owner/repo>]
  github-write.mjs minimize <node-id>
  github-write.mjs resolve <thread-node-id>...
  github-write.mjs unresolve <thread-node-id>...
  github-write.mjs reply <pr> <comment-id> --body-file <file> [--repo <owner/repo>]
  github-write.mjs pr-body <pr> --body-file <file> [--repo <owner/repo>] [--dry-run]`;

async function main(input) {
  const [command, ...args] = input;
  const { positional, flags, unknownFlags } = parseFlags(args, { boolean: ["dry-run"], value: ["repo", "body-file", "body"] });
  if (unknownFlags.length) {
    console.error(`github-write: unknown or incomplete flag ${unknownFlags[0]}; nothing written\n${USAGE}`);
    return 2;
  }
  if ("dry-run" in flags && !githubWriteDryRun(command, flags)) {
    console.error(`github-write: --dry-run is a bare flag of ${GITHUB_WRITE_DRY_RUN_VERBS.join(" and ")} only; nothing written`);
    return 2;
  }
  if (command === "post" && positional[0]) return post(positional[0], flags);
  if (command === "edit" && positional[0]) return edit(positional[0], flags);
  if (command === "minimize" && positional[0]) return minimize(positional[0], flags);
  if (command === "resolve" && positional.length) return setThreadsResolved(positional, true, flags);
  if (command === "unresolve" && positional.length) return setThreadsResolved(positional, false, flags);
  if (command === "reply" && positional[1]) return reply(positional[0], positional[1], flags);
  if (command === "pr-body" && positional[0]) return prBody(positional[0], flags);
  console.error(USAGE);
  return 2;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      logGate({ hook: "github-write", decision: "failed", sent, error: error.message });
      console.error(`github-write: ${error.message}`);
      console.error(sent ? "github-write: a write was sent before this failed; check on GitHub what it changed before running this again" : UNREACHABLE.test(error.message) ? "github-write: GitHub could not be reached, so nothing was written. Stop and tell the user; run this again only once `gh api user -q .login` answers." : "github-write: nothing was written");
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { trackerWriters } from "./tracker.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "./publish-args.mjs";
import { mapFileName, parseDraft } from "./draft-lint.mjs";
import { chatLanguage, fill, labels } from "./labels.mjs";
import { KIT_PUBLISH_APPLY_VERBS, KIT_PUBLISH_WRITE_VERBS } from "./publish-approval-settings.mjs";
import { LINEAGE_ENV, actionFingerprint, revokeSessionGrants, stageAction } from "./action-grant.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { gateSwitches, logGate } from "./hook-io.mjs";
import { stateDir, statusBatchDir } from "./state-dir.mjs";
import { collapseDisplayPadding } from "./unicode-safety.mjs";

export { parseArgs };

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const EXCERPT = 70;

const quote = (word) => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);
const clean = (text) => collapseDisplayPadding(String(text ?? "")).replace(/["`$\\]/g, "").replace(/\s+/g, " ").trim();
const excerpt = (text) => {
  const line = clean(String(text ?? "").split("\n").map((part) => part.trim()).find(Boolean) ?? "");
  return line.length > EXCERPT ? `${line.slice(0, EXCERPT - 1)}…` : line;
};
const quoted = (text) => (text ? ` «${text}»` : "");

function writeKind(script, verb) {
  if (KIT_PUBLISH_WRITE_VERBS[script]?.includes(verb)) return "write";
  if (KIT_PUBLISH_APPLY_VERBS[script]?.includes(verb)) return "apply";
  return null;
}

function itemError(item) {
  if (!Array.isArray(item) || !item.length || !item.every((word) => typeof word === "string")) return "must be an array of strings";
  const [script, verb] = item;
  const kind = writeKind(script, verb);
  if (!kind) return `(${item.slice(0, 2).join(" ")}) is not a write of a kit writer, the only commands a batch may run`;
  if (kind === "apply" && !item.includes("--apply")) return "has no --apply, so it would not write";
  if (item.includes("--dry-run")) return "is a dry run, so it would not write";
  return null;
}

export function readBatch(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not readable as JSON (${error.code ?? error.name})`);
  }
  const items = data?.items;
  if (!Array.isArray(items) || !items.length) throw new Error(`${file} needs a non-empty "items" array`);
  items.forEach((item, index) => {
    const error = itemError(item);
    if (error) throw new Error(`item ${index + 1} ${error}`);
  });
  return items;
}

function otherProject(file) {
  const planned = JSON.parse(readFileSync(file, "utf8")).project;
  if (!planned) return null;
  const here = mapFileName();
  return here === planned ? null : `the batch was planned in the project ${planned}, and this folder ${here ? `belongs to ${here}` : "has no project map"}; run the command in the folder the plan ran in, or plan again there`;
}

export const itemCommand = (item) => `node ${quote(join(SCRIPTS, item[0]))} ${item.slice(1).map(quote).join(" ")}`;

function readText(dir, path) {
  try {
    return path ? readFileSync(resolve(dir, path), "utf8") : "";
  } catch {
    return "";
  }
}

function readJson(dir, path) {
  try {
    return JSON.parse(readText(dir, path));
  } catch {
    return null;
  }
}

export function itemSummary(item, dir) {
  const [script, verb, ...rest] = item;
  const { positional, flags } = parseArgs(rest);
  const body = quoted(excerpt(readText(dir, flags["body-file"])));
  const tracker = trackerWriters().find((adapter) => adapter.cli === script);
  if (tracker) return tracker.summarize(verb, positional, flags, { body, excerpt, readJson: (file) => readJson(dir, file) });
  if (script === "figma-comments.mjs") {
    if (verb === "post") {
      const aim = flags["target-text"] ? ` @ "${flags["target-text"]}"` : flags["target-node"] ? ` @ ${flags["target-node"]}` : flags["whole-frame"] ? " (whole-frame)" : "";
      return `Figma ${flags.file ?? "?"} ${positional[0] ?? "?"}${aim} comment${body}`;
    }
    return `Figma ${verb} ${positional[0] ?? "?"}${body}`;
  }
  if (script === "gdoc-comments.mjs") return `Doc ${verb}${positional[0] ? ` ${positional[0]}` : ""}${body}`;
  if (script === "doc-comment-file.mjs") {
    const items = readJson(dir, positional[0])?.items;
    const list = Array.isArray(items) ? items : [];
    return `Doc ${list.length} question${quoted(excerpt(list[0]?.comment))}`;
  }
  if (script === "github-write.mjs") {
    if (verb === "post") {
      let draft = null;
      try {
        draft = parseDraft(readText(dir, positional[0]));
      } catch {
        draft = null;
      }
      return draft ? `PR #${draft.pr} review ${draft.comments.length} comment${quoted(excerpt(draft.comments[0]?.body))}` : `PR review ${positional[0] ?? "?"}`;
    }
    if (["resolve", "unresolve", "minimize"].includes(verb)) return `PR ${verb} ${positional.length} thread`;
    if (verb === "pr-body") return `PR #${positional[0]} body${body}`;
    if (verb === "reply") return `PR #${positional[0]} reply${body}`;
    return `PR ${verb} ${positional[0] ?? ""}${body}`.trim();
  }
  return `${script} ${verb}`;
}

const language = () => {
  try {
    return chatLanguage();
  } catch {
    return "en";
  }
};

export const batchSummary = (items, dir, lang = language()) =>
  fill(labels(lang)["batch.summary"], { count: items.length, items: items.map((item, index) => `${index + 1}) ${clean(itemSummary(item, dir))}`).join("; ") });

export function shownSummary(words, flag = "--shows") {
  const at = words.indexOf(flag);
  if (at !== -1) return words[at + 1] ?? "";
  const glued = words.find((word) => word.startsWith(`${flag}=`));
  return glued === undefined ? null : glued.slice(flag.length + 1);
}

const MOVE_FIELDS = new Set(["status", "assignee", "accountable"]);

function isMove(item) {
  const [script, verb, ...rest] = item;
  if (script === "github-write.mjs" && verb === "pr-body") {
    const { positional, flags } = parseArgs(rest);
    return positional.length === 1 && !flags["dry-run"] && (typeof flags["body-file"] === "string" || typeof flags.body === "string");
  }
  if (verb !== "set" || !trackerWriters().some((adapter) => adapter.cli === script)) return false;
  const { positional, flags } = parseArgs(rest);
  const fields = Object.keys(flags).filter((key) => !["apply", "lock"].includes(key));
  return positional.length === 1 && flags.apply === true && fields.length > 0 && fields.every((key) => MOVE_FIELDS.has(key));
}

export const movesOnly = (items) => items.length > 0 && items.every(isMove);

export const SHOWS_REFUSAL = "--shows is not this batch's summary; run publish-batch.mjs <batch.json> --summary and pass the line it prints, unchanged, as --shows";
export const MOVES_REFUSAL = '--moves runs without a prompt only when gates.approvals is "standard" or "light" and every item sets only the status, assignee or accountable of one tracker item or updates a PR body; pass the --summary line as --shows instead';
export const movesAllowed = (items, approvals) => approvals !== "strict" && movesOnly(items);

const DNS_RESULT_ORDER_OPT = /(?:^|\s)["']?--dns-result-order["']?(?:=|\s|$)/;

function explicitDnsOrderArg(execArgv) {
  if (!Array.isArray(execArgv)) return null;
  for (let i = 0; i < execArgv.length; i += 1) {
    const arg = String(execArgv[i] ?? "");
    if (/^--dns-result-order=\S+$/.test(arg)) return arg;
    if (arg === "--dns-result-order" && execArgv[i + 1]) return `--dns-result-order=${String(execArgv[i + 1])}`;
  }
  return null;
}

export function withIpv4FirstNodeOptions(existing, execArgv = process.execArgv) {
  const trimmed = String(existing ?? "").trim();
  if (DNS_RESULT_ORDER_OPT.test(trimmed)) return trimmed;
  const flag = explicitDnsOrderArg(execArgv) ?? "--dns-result-order=ipv4first";
  return trimmed ? `${trimmed} ${flag}` : flag;
}

export function runBatch(items, { shows, summary, scriptsDir = SCRIPTS, out = process.stdout, state = stateDir(), session = process.env.TEDY_SESSION_ID || "default", env = process.env, execArgv = process.execArgv } = {}) {
  if (shows !== summary) {
    out.write(`publish-batch: ${SHOWS_REFUSAL}\nrefused by publish-batch: nothing was written\n`);
    return 2;
  }
  const childLineage = env?.[LINEAGE_ENV] ? `${env[LINEAGE_ENV]}>publish-batch` : "publish-batch";
  const childEnv = { ...env, [LINEAGE_ENV]: childLineage, NODE_OPTIONS: withIpv4FirstNodeOptions(env?.NODE_OPTIONS, execArgv) };
  for (const [index, item] of items.entries()) {
    out.write(`[${index + 1}/${items.length}] ${item.slice(0, 3).join(" ")}\n`);
    try {
      execFileSync(process.execPath, [join(scriptsDir, item[0]), ...item.slice(1)], { stdio: "inherit", env: childEnv });
    } catch (error) {
      let revoked = 0;
      try {
        revoked = revokeSessionGrants(session, { state, reason: `publish-batch item ${index + 1} failed` });
      } catch (revokeError) {
        logGate({ hook: "publish-batch", decision: "revoke-on-failure-error", session, error: revokeError.message });
      }
      const left = items.length - index - 1;
      const rest = left === 0 ? "no item was left" : left === 1 ? `item ${index + 2} was not run` : `items ${index + 2}-${items.length} were not run`;
      const revokedNote = revoked > 0 ? `; ${revoked} remaining approval grant(s) revoked (failure_seen)` : "";
      out.write(`publish-batch: item ${index + 1} of ${items.length} failed (exit ${error.status ?? "?"}); ${index} item${index === 1 ? "" : "s"} ran before it; ${rest}${revokedNote}\n`);
      return 1;
    }
  }
  out.write(`publish-batch: all ${items.length} items ran\n`);
  return 0;
}

function archiveBatch(file) {
  if (dirname(file) === statusBatchDir()) return rmSync(file, { force: true });
  if (!file.split(sep).join("/").includes("/plans/drafts/")) return;
  const done = spawnSync(process.execPath, [join(SCRIPTS, "pending.mjs"), "done", file], { cwd: dirname(file), encoding: "utf8" });
  process.stdout.write(done.status === 0 ? done.stdout : `all items published, but the batch file is not archived: ${clean(done.stderr || done.error?.message)}\n`);
}

export function run() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write('usage: publish-batch.mjs <batch.json> --summary | publish-batch.mjs <batch.json> --shows|--moves "<the line --summary printed>"\n  batch.json = { "items": [["github-write.mjs", "reply", "<pr>", "<comment id>", "--body-file", "<file>", "--repo", "<owner/repo>"], …] }\n');
    process.exit(0);
  }
  const { positional, flags } = parseArgs(argv);
  const moves = shownSummary(argv, "--moves");
  if (positional.length !== 1 || (!flags.summary && moves === null && shownSummary(argv) === null)) {
    console.error('usage: publish-batch.mjs <batch.json> --summary | publish-batch.mjs <batch.json> --shows|--moves "<the line --summary printed>"\n  batch.json = { "items": [["github-write.mjs", "reply", "<pr>", "<comment id>", "--body-file", "<file>", "--repo", "<owner/repo>"], …] }');
    process.exit(2);
  }
  const file = resolve(positional[0]);
  let items;
  try {
    items = readBatch(file);
  } catch (error) {
    console.error(`publish-batch: ${error.message}\nrefused by publish-batch: nothing was written`);
    process.exit(2);
  }
  const summary = batchSummary(items, process.cwd());
  const approvals = gateSwitches().approvals;
  const light = movesAllowed(items, approvals);
  if (flags.summary) {
    const printedCmd = `node ${quote(join(SCRIPTS, "publish-batch.mjs"))} ${quote(positional[0])} ${light ? "--moves" : "--shows"} "${summary}"`;
    let tokenLine = "";
    if (!light) {
      try {
        const cwd = process.cwd();
        const absCmd = `node ${quote(join(SCRIPTS, "publish-batch.mjs"))} ${quote(file)} --shows "${summary}"`;
        const singleQuotedSummary = quote(summary);
        const variants = [
          absCmd,
          `node ${quote(join(SCRIPTS, "publish-batch.mjs"))} ${quote(positional[0])} --shows ${singleQuotedSummary}`,
          `node ${quote(join(SCRIPTS, "publish-batch.mjs"))} ${quote(file)} --shows ${singleQuotedSummary}`,
        ].filter((candidate) => candidate !== printedCmd);
        const extra = [...new Set(variants.map((candidate) => actionFingerprint({ cwd, tool_name: "Bash", tool_input: { command: candidate } }).fingerprint))];
        const staged = stageAction(
          { session_id: process.env.TEDY_SESSION_ID || "default", cwd, tool_name: "Bash", tool_input: { command: printedCmd } },
          summary,
          { extraFingerprints: extra, anyOf: true },
        );
        const moveCount = approvals === "strict" ? 0 : items.filter(isMove).length;
        const splitHint =
          moveCount > 0
            ? `\nNote: ${moveCount} of ${items.length} item(s) are reversible --moves; put them in a moves-only batch so status/PR-body updates run without approval and [AP-${staged.token}] covers only new external writes.`
            : "";
        tokenLine = `\nApproval token: [AP-${staged.token}] (run the printed command verbatim after approval — no cd ...; or $(...) wrappers)${splitHint}\n`;
      } catch (stageError) {
        logGate({ hook: "publish-batch", decision: "stage-summary-error", error: stageError.message });
      }
    }
    process.stdout.write(`${summary}\n\n${printedCmd}\n${tokenLine}`);
    process.exit(0);
  }
  if (moves !== null && !light) {
    console.error(`publish-batch: ${MOVES_REFUSAL}\nrefused by publish-batch: nothing was written`);
    process.exit(2);
  }
  const elsewhere = otherProject(file);
  if (elsewhere) {
    console.error(`publish-batch: ${elsewhere}\nrefused by publish-batch: nothing was written`);
    process.exit(2);
  }
  const code = runBatch(items, { shows: moves ?? shownSummary(argv), summary });
  if (code === 0) archiveBatch(file);
  exitAfterOutput(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

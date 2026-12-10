import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stamp } from "./pending.mjs";
import { assessPrMergeReadiness } from "./pr-safety.mjs";
import { itemCommand } from "./publish-batch.mjs";
import { STATE_DIR, atomicWriteSync } from "./hook-io.mjs";
import { trackerOf } from "./tracker.mjs";
import { batchItems, sweepPlan } from "./status-plan.mjs";
import { resolveMap } from "./project-map.mjs";
import { notBefore, sinceTime } from "./since.mjs";
import { listPullRequests } from "./op-status.mjs";
import { mapRepos } from "./source-pin-git.mjs";
import { flowOf } from "./status-flow.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

export const searchSince = (since) => `${new Date(sinceTime(since)).toISOString().slice(0, 19)}Z`;

const FIRST_RUN_DAYS = 7;


function writeBatch(map, items) {
  const dir = join(map.paths[0], "plans", "drafts");
  mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n += 1) {
    const file = join(dir, `${stamp()}-status-from-prs${n === 1 ? "" : `-${n}`}.json`);
    try {
      writeFileSync(file, `${JSON.stringify({ items }, null, 2)}\n`, { flag: "wx" });
      return file;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

const sincePath = (dir) => join(dir, "merged-sweep.json");

function readAll(dir) {
  return existsSync(sincePath(dir)) ? JSON.parse(readFileSync(sincePath(dir), "utf8")) : {};
}

export const readSince = (name, dir = STATE_DIR) => readAll(dir)[name] ?? null;

export function writeSince(name, at, dir = STATE_DIR) {
  atomicWriteSync(sincePath(dir), `${JSON.stringify({ ...readAll(dir), [name]: at }, null, 2)}\n`, { mode: 0o644 });
}

export function annotateOpenPrReadiness(prs = []) {
  return (Array.isArray(prs) ? prs : []).map((pr) => {
    if (!pr || pr.mergedAt) return pr;
    return { ...pr, mergeReadiness: assessPrMergeReadiness({ state: "OPEN", ...pr }) };
  });
}

export function formatOpenPrReadinessWarnings(prs = []) {
  const lines = [];
  for (const pr of Array.isArray(prs) ? prs : []) {
    if (!pr || pr.mergedAt || pr.isDraft) continue;
    const readiness = pr.mergeReadiness ?? assessPrMergeReadiness({ state: "OPEN", ...pr });
    const reasons = Array.isArray(readiness.blockedReasons) ? readiness.blockedReasons : [];
    if (!readiness.ready && reasons.length) {
      const label = pr.repo ? `${pr.repo}#${pr.number}` : `#${pr.number}`;
      lines.push(`open PR not merge-ready ${label}: ${reasons.join(", ")}`);
    }
  }
  return lines;
}

function listedPrs(map, since, withOpen) {
  const prs = [];
  const skipped = [];
  for (const repo of map.repos ?? []) {
    const dir = isAbsolute(repo.path) ? repo.path : resolve(map.paths[0], repo.path);
    const list = (args, fields = "number,title,body,mergedAt,createdAt,url") =>
      JSON.parse(execFileSync("gh", ["pr", "list", ...args, "--limit", "100", "--json", fields], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    try {
      prs.push(...list(["--state", "merged", "--search", `merged:>=${searchSince(since)}`]).filter((pr) => notBefore(pr.mergedAt, since)).map((pr) => ({ ...pr, repo: repo.path })));
      if (withOpen) {
        const openRaw = list(
          ["--state", "open", "--author", "@me"],
          "number,title,body,mergedAt,createdAt,url,state,isDraft,mergeable,mergeStateStatus,reviewDecision,isCrossRepository,statusCheckRollup",
        );
        prs.push(
          ...annotateOpenPrReadiness(openRaw.filter((pr) => notBefore(pr.createdAt, since)).map((pr) => ({ ...pr, mergedAt: null, repo: repo.path }))),
        );
      }
    } catch (error) {
      skipped.push(repo.path);
      console.log(`skip ${repo.path}: ${String(error.stderr || error.message).split("\n")[0]}`);
    }
  }
  return { prs, skipped };
}

async function main(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (["--handoff", "--from", "--job"].some((name) => argv.includes(name)) || argv.some((arg, index) => !arg.startsWith("--") && argv[index - 1] !== "--since")) {
    console.error("usage: merged-sweep.mjs [--since <ISO time>]");
    return 2;
  }
  const resolved = resolveMap(process.cwd());
  if (!resolved) throw new Error(`no project map covers ${process.cwd()}; run /tedy:setup`);
  const { map } = resolved;
  const adapter = trackerOf(map);
  if (!adapter.runtime) {
    console.log(`the map ${map.name} has no tracker, so no work item status moves`);
    return 0;
  }
  const runtime = await adapter.runtime();
  if (!Object.keys(flowOf(map.tracker ?? {})).length) {
    console.log(`the map ${map.name} has no tracker.flow or tracker.merge_status; add the status per work package type with /tedy:setup update`);
    return 1;
  }
  const startedAt = new Date().toISOString();
  const since = flag("--since") ?? readSince(map.name) ?? new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000).toISOString();
  sinceTime(since);
  const { prs, skipped } = listedPrs(map, since, true);
  const ids = [...new Set(prs.flatMap((pr) => adapter.linkedIds(pr.body)))];
  const readinessWarnings = formatOpenPrReadinessWarnings(prs);
  console.log(`since ${since}: ${prs.filter((pr) => pr.mergedAt).length} merged and ${prs.filter((pr) => !pr.mergedAt).length} newly opened PR(s), ${ids.length} linked work package(s)`);
  for (const warning of readinessWarnings) console.log(warning);
  let updates = [];
  if (ids.length) {
    const client = runtime.connect();
    const meId = await client.me();
    const repos = mapRepos(map).map((repo) => ({ ...repo, integration: repo.branches[0] }));
    const gathered = [];
    for (const id of ids) {
      try {
        gathered.push({ id, ...(await runtime.gatherFacts(id, { request: client.request, listPrs: listPullRequests, repos, project: map.tracker.project, tracker: map.tracker, started: false })) });
      } catch (error) {
        console.log(`#${id}: ${error.message}`);
        gathered.push({ id });
      }
    }
    const picked = sweepPlan({ gathered, meId, tracker: map.tracker });
    updates = picked.updates;
    for (const update of updates) console.log(`update #${update.id} ${update.type} ${[update.from, ...update.via, update.to].join(" → ")}${update.assign ? `, assign ${update.assign}` : ""} · ${update.event} ${update.prs.map((pr) => `${pr.repo}#${pr.number}`).join(", ")}`);
    for (const skip of picked.skipped) console.log(`skip #${skip.id}: ${skip.why}`);
  }
  if (updates.length) {
    const path = writeBatch(map, batchItems(updates, runtime));
    console.log(`batch: ${path}\n${itemCommand(["publish-batch.mjs", path, "--summary"])}`);
  }
  if (skipped.length) console.log(`mark kept at ${since}: ${skipped.length} repo(s) could not be listed`);
  else writeSince(map.name, startedAt);
  return 0;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`merged-sweep: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, parse } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { atomicWriteSync } from "./hook-io.mjs";
import { resolveMap } from "./project-map.mjs";
import { mapRepos } from "./source-pin-git.mjs";
import { flowOf } from "./status-flow.mjs";
import { trackerOf } from "./tracker.mjs";
import { batchItems, moveOf, planLine } from "./status-plan.mjs";
import { statusBatchDir } from "./state-dir.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

export function listPullRequests(repo, id) {
  return JSON.parse(execFileSync("gh", ["pr", "list", "--state", "all", "--search", `${id} in:body`, "--limit", "50", "--json", "number,state,baseRefName,title,mergedAt,body,url"], { cwd: repo.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
}

const PUBLISH_BATCH = fileURLToPath(new URL("../scripts/publish-batch.mjs", import.meta.url));

export const readyCommand = (file) => execFileSync(process.execPath, [PUBLISH_BATCH, file, "--summary"], { encoding: "utf8" }).trimEnd();

function writeStatusBatch(project, moves, runtime) {
  const text = `${JSON.stringify({ project, items: batchItems(moves, runtime) }, null, 2)}\n`;
  const file = join(statusBatchDir(), `${createHash("sha256").update(text).digest("hex").slice(0, 12)}.json`);
  atomicWriteSync(file, text);
  return file;
}

async function main(argv) {
  const at = argv.indexOf("--merging");
  const mergingNumber = at >= 0 ? Number(argv[at + 1]) : null;
  const ids = [...new Set(argv.filter((arg, index) => /^\d+$/.test(arg) && index !== at + 1))];
  if (argv[0] !== "plan" || !ids.length || (at >= 0 && !Number.isInteger(mergingNumber))) {
    console.error("usage: op-status.mjs plan <work package id>... [--started] [--merging <PR number of the repo checked out here>]");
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
    console.log(`the map ${map.name} has no tracker.flow; add it with /tedy:setup update`);
    return 1;
  }
  const client = runtime.connect();
  const repos = mapRepos(map).map((repo) => ({ ...repo, integration: repo.branches[0] }));
  let merging = null;
  if (mergingNumber !== null) {
    const top = realpathSync(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
    const here = repos.find((repo) => realpathSync(repo.dir) === top);
    if (!here) throw new Error(`--merging needs the checkout of a map repository; ${top} is not one`);
    merging = { repo: here.name, number: mergingNumber };
  }
  const moves = [];
  let unread = false;
  for (const id of ids) {
    let gathered;
    try {
      gathered = await runtime.gatherFacts(id, { request: client.request, listPrs: listPullRequests, repos, project: map.tracker.project, tracker: map.tracker, started: argv.includes("--started"), merging });
    } catch (error) {
      console.log(`#${id} not planned: ${error.message}`);
      unread = true;
      continue;
    }
    const move = moveOf(gathered, map.tracker);
    console.log(planLine(gathered, move));
    if (!move.skip && !merging) moves.push(move);
  }
  if (moves.length) console.log(readyCommand(writeStatusBatch(parse(resolved.file).name, moves, runtime)));
  return unread ? 1 : 0;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`op-status: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

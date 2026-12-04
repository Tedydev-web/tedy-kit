import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";

const USAGE = "usage: prior-art-sweep.mjs --topic <query> [--out <dir>] | --help";

export function formatSweepReceipt(results) {
  const hash = createHash("sha256");
  let totalHits = 0;
  const channels = [];
  for (const item of results) {
    channels.push(item.channel);
    totalHits += Number(item.hits ?? 0);
    hash.update(`${item.channel}\n${item.hits ?? 0}\n${item.raw ?? ""}\n`);
  }
  return `sweep-receipt: sha256:${hash.digest("hex")} (${channels.join(", ")}, ${totalHits} hits)`;
}

function runProbe(bin, args, timeout = 45_000) {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout, maxBuffer: 16 * 1024 * 1024 });
  if (res.error) return { ok: false, stdout: "", stderr: res.error.message };
  return { ok: res.status === 0, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function countJsonArray(text) {
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.length;
    if (Array.isArray(parsed?.items)) return parsed.items.length;
    if (Array.isArray(parsed?.clusters)) return parsed.clusters.length;
  } catch {}
  return 0;
}

export function executeSweep(topic, { outDir } = {}) {
  const results = [];
  const ghRepos = runProbe("gh", ["search", "repos", topic, "--sort", "stars", "--limit", "15", "--json", "fullName,stargazersCount,updatedAt,description"]);
  const ghCode = runProbe("gh", ["search", "code", topic, "--limit", "15", "--json", "path,repository"]);
  const ghRaw = `${ghRepos.stdout}\n${ghCode.stdout}`;
  results.push({ channel: "github", hits: countJsonArray(ghRepos.stdout) + countJsonArray(ghCode.stdout), raw: ghRaw });

  const xProbe = runProbe("agent-reach", ["search-twitter", topic]);
  if (xProbe.ok) {
    results.push({ channel: "x", hits: countJsonArray(xProbe.stdout), raw: xProbe.stdout });
  } else {
    const opencliX = runProbe("opencli", ["twitter", "search", topic, "-f", "json"]);
    results.push({ channel: "x", hits: countJsonArray(opencliX.stdout), raw: opencliX.stdout });
  }

  const redditProbe = runProbe("agent-reach", ["search-reddit", topic]);
  results.push({ channel: "reddit", hits: countJsonArray(redditProbe.stdout), raw: redditProbe.stdout });

  const last30Bin = join(homedir(), ".local", "bin", "last30days");
  if (existsSync(last30Bin)) {
    const targetDir = outDir ? resolve(outDir) : null;
    if (targetDir) {
      mkdirSync(targetDir, { recursive: true });
      const planPath = join(targetDir, "sweep-plan.json");
      writeFileSync(
        planPath,
        `${JSON.stringify({ topic, subqueries: [{ label: "primary", query: topic, sources: ["github", "hackernews", "reddit", "youtube", "arxiv"], weight: 1.0 }] }, null, 2)}\n`,
      );
      const l30 = runProbe(last30Bin, ["--plan", planPath, "--emit=json"], 120_000);
      results.push({ channel: "last30days", hits: countJsonArray(l30.stdout), raw: l30.stdout });
    }
  }

  const receipt = formatSweepReceipt(results);
  if (outDir) {
    const abs = resolve(outDir);
    mkdirSync(abs, { recursive: true });
    for (const item of results) {
      writeFileSync(join(abs, `${item.channel}.raw.txt`), item.raw ?? "");
    }
    writeFileSync(join(abs, "sweep-receipt.txt"), `${receipt}\n`);
  }
  return { receipt, results };
}

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return { help: true };
  let topic = "";
  let outDir = "";
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--topic" && argv[index + 1]) {
      topic = argv[index + 1];
      index += 1;
    } else if (argv[index] === "--out" && argv[index + 1]) {
      outDir = argv[index + 1];
      index += 1;
    } else {
      return null;
    }
  }
  return topic ? { topic, outDir: outDir || undefined } : null;
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (!parsed) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const { receipt } = executeSweep(parsed.topic, { outDir: parsed.outDir });
  process.stdout.write(`${receipt}\n`);
  return 0;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();

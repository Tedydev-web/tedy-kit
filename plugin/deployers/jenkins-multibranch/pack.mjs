import { objectOr } from "../../lib/deploy-tiers.mjs";
import { branchHead, repoPath } from "../git-branch-head.mjs";
import { buildMatch, clientFor } from "../jenkins-job.mjs";
import { jobName, repoKey } from "../jenkins-rest-client.mjs";
import { kind } from "./meta.mjs";

export * from "./meta.mjs";
export { childEnv, classify, conflict, execute, ownsArgv, programs, syncReadbacks, syncs } from "../jenkins-job.mjs";

const branchJob = (target, value) => `${jobName(target.job)}/${value}`;

export const trigger = ({ target, value }) => ["jenkins", "build", branchJob(target, value), ...Object.entries(objectOr(target.select)).flatMap(([key, item]) => ["-p", `${key}=${item}`])];

const deployedBy = (context, target) => (context.tier === "prod" && target.confirm_param ? { [target.confirm_param]: true } : {});

export async function status({ execute, envFor, context, target, value }) {
  const repo = repoPath(context, target);
  const origin = await execute("git", ["-C", repo, "remote", "get-url", "origin"], { env: envFor("git") });
  if (origin.status !== 0) return { failure: `git remote get-url origin in ${repo} failed (exit ${origin.status})` };
  const key = repoKey(origin.stdout);
  if (!key) return { failure: `the origin of ${repo} is not a URL or path git can name` };
  const read = await branchHead({ execute, envFor, repo, branch: value, failure: (result) => ({ failure: `git ls-remote origin in ${repo} failed (exit ${result.status})` }) });
  if (read.failure) return read;
  const job = branchJob(target, value);
  let build;
  try {
    build = await clientFor(context).lastBuild(job, deployedBy(context, target));
  } catch (error) {
    return { failure: error.message };
  }
  if (!build) return { live: null, head: read.head };
  const shas = [...new Set(build.revisions.filter((revision) => revision.remotes.includes(key)).map((revision) => revision.sha))];
  if (shas.length === 1) return { live: shas[0], head: read.head };
  return { failure: `build #${build.number} of ${job} records ${shas.length ? `${shas.length} revisions` : "no revision"} of ${key}, so its live SHA is unknown` };
}

export async function preflight({ execute, envFor, context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const read = await status({ execute, envFor, context, target: match.target, value: match.value });
  if (read.failure) return read;
  return { text: `live ${read.live ?? "none"}\nhead ${read.head}`, shas: { live: read.live, deploy: read.head, head: read.head } };
}

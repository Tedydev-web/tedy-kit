import { join } from "node:path";
import { listOr } from "../../lib/deploy-tiers.mjs";
import { string } from "../../lib/schema-builders.mjs";
import { expandHome } from "../../lib/shell-segments.mjs";
import { buildMatch, failed, jobFields, paramFields } from "../jenkins-job.mjs";

export { childEnv, classify, conflict, gaps, infraPaths, infraSections, ownsArgv, programs, refs, syncs, trigger } from "../jenkins-job.mjs";

export const kind = "amplify-pointer";
export const meaning = "a Jenkins job moves a branch an Amplify app builds";
export const fields = { ...jobFields, app: string("Amplify app id"), branch: string("Amplify branch; <env> stands for the job's environment value"), ...paramFields };
export const needs = ["jenkins", "job", "app", "branch", "env_param", "sha_param"];

export const awsOperations = {
  "amplify list-jobs": { cls: "R0" },
  "amplify list-apps": { cls: "R1", why: "app env vars and basic-auth fields" },
  "amplify get-app": { cls: "R1", why: "app env vars and basic-auth fields" },
  "amplify list-branches": { cls: "R1", why: "branch env vars and basic-auth fields" },
  "amplify get-branch": { cls: "R1", why: "branch env vars and basic-auth fields" },
  "amplify get-job": { cls: "R1", why: "build steps carry log and artifact URLs" },
  "amplify list-backend-environments": { cls: "R1" },
  "amplify get-backend-environment": { cls: "R1" },
  "amplify get-artifact-url": { cls: "P", why: "mints a URL to build artifacts", refused: true },
  "amplify generate-access-logs": { cls: "P", why: "mints a URL to access logs", refused: true },
  "amplify start-job": { cls: "P", why: "deploys", deploy: true },
  "amplify create-deployment": { cls: "P", why: "deploys", deploy: true },
  "amplify start-deployment": { cls: "P", why: "deploys", deploy: true },
};

export const secretReads = ["amplify get-app", "amplify list-apps", "amplify get-branch", "amplify list-branches"];

const branchOf = (target, value) => String(target.branch ?? "").replace("<env>", value);

export async function status({ execute, envFor, context, target, value }) {
  const branch = branchOf(target, value);
  const jobs = await execute("aws", ["amplify", "list-jobs", "--app-id", target.app, "--branch-name", branch, "--max-items", "10", "--output", "json"], { env: envFor("aws") });
  if (jobs.status !== 0) return failed("aws amplify list-jobs", jobs);
  let live;
  try {
    live = listOr(JSON.parse(jobs.stdout).jobSummaries).find((job) => job?.status === "SUCCEED")?.commitId ?? null;
  } catch (error) {
    return { failure: `aws amplify list-jobs printed no JSON (${error.message})` };
  }
  const repo = join(expandHome(String(listOr(context.map.paths)[0] ?? "")), target.repo);
  const remote = await execute("git", ["-C", repo, "ls-remote", "origin", `refs/heads/${branch}`], { env: envFor("git") });
  const head = remote.stdout.trim().split(/\s+/)[0];
  if (remote.status !== 0) return failed("git ls-remote", remote);
  return head ? { live, head } : { failure: `origin of ${repo} has no branch ${branch}` };
}

export async function preflight({ execute, envFor, context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const read = await status({ execute, envFor, context, target: match.target, value: match.value });
  if (read.failure) return read;
  return { text: `live ${read.live}\nhead ${read.head}`, shas: { live: read.live, deploy: match.sha, head: read.head } };
}

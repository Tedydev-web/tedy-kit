import { listOr } from "../../lib/deploy-tiers.mjs";
import { branchHead, repoPath } from "../git-branch-head.mjs";
import { buildMatch, failed } from "../jenkins-job.mjs";
import { kind } from "./meta.mjs";

export * from "./meta.mjs";
export { childEnv, classify, conflict, execute, ownsArgv, programs, syncReadbacks, syncs, trigger } from "../jenkins-job.mjs";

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
  const read = await branchHead({ execute, envFor, repo: repoPath(context, target), branch, failure: (result) => failed("git ls-remote", result) });
  return read.failure ? read : { live, head: read.head };
}

export async function preflight({ execute, envFor, context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const read = await status({ execute, envFor, context, target: match.target, value: match.value });
  if (read.failure) return read;
  return { text: `live ${read.live}\nhead ${read.head}`, shas: { live: read.live, deploy: match.sha, head: read.head } };
}

import { join } from "node:path";
import { listOr } from "../lib/deploy-tiers.mjs";
import { expandHome } from "../lib/shell-segments.mjs";

export const repoPath = (context, target) => join(expandHome(String(listOr(context.map.paths)[0] ?? "")), target.repo);

export async function branchHead({ execute, envFor, repo, branch, failure }) {
  const remote = await execute("git", ["-C", repo, "ls-remote", "origin", `refs/heads/${branch}`], { env: envFor("git") });
  if (remote.status !== 0) return failure(remote);
  const head = remote.stdout.trim().split(/\s+/)[0];
  return head ? { head } : { failure: `origin of ${repo} has no branch ${branch}` };
}

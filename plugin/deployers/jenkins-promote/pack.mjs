import { buildMatch, lastBuild } from "../jenkins-job.mjs";
import { kind } from "./meta.mjs";

export * from "./meta.mjs";
export { childEnv, classify, conflict, ownsArgv, programs, syncs, trigger } from "../jenkins-job.mjs";

export const status = ({ execute, envFor, target, value }) => lastBuild({ execute, env: envFor("jenkins"), target, value });

export async function preflight({ execute, envFor, context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const live = await status({ execute, envFor, target: match.target, value: match.value });
  if (live.failure) return live;
  return { text: `live ${live.live}`, shas: { live: live.live, deploy: match.sha, head: null } };
}

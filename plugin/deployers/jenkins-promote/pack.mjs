import { buildMatch, lastBuild } from "../jenkins-job.mjs";
import { kind } from "./meta.mjs";

export * from "./meta.mjs";
export { childEnv, classify, conflict, execute, ownsArgv, programs, syncReadbacks, syncs, trigger } from "../jenkins-job.mjs";

export const status = ({ context, target, value }) => lastBuild({ context, target, value });

export async function preflight({ context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const live = await status({ context, target: match.target, value: match.value });
  if (live.failure) return live;
  return { text: `live ${live.live}`, shas: { live: live.live, deploy: match.sha, head: null } };
}

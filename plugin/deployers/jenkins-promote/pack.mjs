import { buildMatch, jobFields, lastBuild, paramFields } from "../jenkins-job.mjs";

export { childEnv, classify, conflict, gaps, infraPaths, infraSections, ownsArgv, programs, refs, syncs, trigger } from "../jenkins-job.mjs";

export const kind = "jenkins-promote";
export const meaning = "a Jenkins job deploys an image by SHA";
export const fields = { ...jobFields, ...paramFields };
export const needs = ["jenkins", "job", "env_param", "sha_param"];

export const status = ({ execute, envFor, target, value }) => lastBuild({ execute, env: envFor("jenkins"), target, value });

export async function preflight({ execute, envFor, context, finding }) {
  const match = buildMatch(context, finding, kind);
  if (match.failure) return match;
  const live = await status({ execute, envFor, target: match.target, value: match.value });
  if (live.failure) return live;
  return { text: `live ${live.live}`, shas: { live: live.live, deploy: match.sha, head: null } };
}

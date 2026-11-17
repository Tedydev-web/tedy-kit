import { string } from "../../lib/schema-builders.mjs";
import { jobFields, paramFields } from "../jenkins-job-meta.mjs";

export { gaps, infraPaths, infraSections, refs, syncKinds } from "../jenkins-job-meta.mjs";

export const kind = "amplify-pointer";
export const meaning = "a Jenkins job moves a branch an Amplify app builds";
export const fields = { ...jobFields, app: string("Amplify app id"), branch: string("Amplify branch; <env> stands for the job's environment value"), ...paramFields };
export const needs = ["jenkins", "job", "app", "branch", "env_param", "sha_param"];

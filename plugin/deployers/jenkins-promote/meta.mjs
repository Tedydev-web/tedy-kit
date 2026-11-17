import { jobFields, paramFields } from "../jenkins-job-meta.mjs";

export { gaps, infraPaths, infraSections, refs, syncKinds } from "../jenkins-job-meta.mjs";

export const kind = "jenkins-promote";
export const meaning = "a Jenkins job deploys an image by SHA";
export const fields = { ...jobFields, ...paramFields };
export const needs = ["jenkins", "job", "env_param", "sha_param"];

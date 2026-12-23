import { jobFields, MULTIBRANCH, paramFields } from "../jenkins-job-meta.mjs";

export { gaps, infraPaths, infraSections, refs, syncKinds } from "../jenkins-job-meta.mjs";

export const kind = MULTIBRANCH;
export const meaning = "a Jenkins multibranch job builds and deploys the head of the branch each envs key names";
export const fields = { ...jobFields, confirm_param: paramFields.confirm_param, select: paramFields.select };
export const needs = ["jenkins", "job"];

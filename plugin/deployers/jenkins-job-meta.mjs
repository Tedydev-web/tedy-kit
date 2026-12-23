import { infraEntry, isObject, objectOr, refName } from "../lib/deploy-tiers.mjs";
import { infraRef, mapOf, object, string } from "../lib/schema-builders.mjs";

export const SECTION = "jenkins";

export const MULTIBRANCH = "jenkins-multibranch";

export const infraSections = {
  [SECTION]: mapOf(
    object(
      {
        url: string("base URL, with no user or token in it", { required: true, pattern: "^https?://[^\\s/@]+(?:/\\S*)?$" }),
        credentials_file: string("path of the CSV file whose header row names a user column and a token column (one data row), ~/ allowed; never the token itself", { required: true }),
      },
      "one Jenkins server",
    ),
    "Jenkins servers keyed by name",
  ),
};

export const jobFields = {
  jenkins: infraRef("Jenkins the job runs on"),
  job: string("Jenkins job path that promotes the target"),
};

export const paramFields = {
  env_param: string("job parameter that names the environment"),
  sha_param: string("job parameter that takes the SHA or image tag"),
  confirm_param: string("job parameter a prod run must set"),
  select: mapOf(string("value"), "job parameters this map always sets, such as the project or app"),
};

export const syncKinds = ["jenkins-credential"];

export const refs = (target) => [[SECTION, target?.jenkins]];

export function gaps(target, at, infra) {
  const name = refName(target.jenkins);
  return name !== null && isObject(infra) && !infraEntry(infra, SECTION, name) ? [`${at}.jenkins ${target.jenkins} is not a jenkins entry in infra.json, so devops cannot reach the job`] : [];
}

export const infraPaths = (infra) => Object.entries(objectOr(infra?.[SECTION])).map(([name, server]) => [`${SECTION}.${name}.credentials_file`, server?.credentials_file]);

import { list, mapOf, object, string } from "./schema-builders.mjs";

export const INFRA_SCHEMA_FILE = "infra.schema.json";
export const INFRA_SCHEMA_REF = `./${INFRA_SCHEMA_FILE}`;

const TIERS = ["prod", "staging", "dev"];
const VERIFY = "<verify[^>]*>";
const DAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)";
const DATE = "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2})?$";
const infraRef = (meaning) => string(`${meaning}: infra:<name> of an entry in <profile>/infra.json`, { pattern: `^(?:infra:[\\w.-]+|${VERIFY})$` });

export const DEPLOY_SCHEMA = object(
  {
    release_model: string("how a change reaches each environment, in one or two sentences"),
    owner: mapOf(string("person, or user for the map's owner"), "who owns each part of the release, keyed by area"),
    timezone: string("IANA time zone that allowed_hours and freeze are read in"),
    environments: mapOf(
      object(
        {
          tier: string("prod, staging or dev; an unknown or unresolvable one counts as prod", { required: true, values: TIERS }),
          approval: string("none: it ships on merge; ask: devops runs it after one approval; user: only the user runs it", { required: true, values: ["none", "ask", "user"] }),
          allowed_hours: list(string("a window such as Mon-Thu 09:00-16:00", { pattern: `^${DAY}(?:-${DAY})? (?:[01]\\d|2[0-3]):[0-5]\\d-(?:[01]\\d|2[0-4]):[0-5]\\d$` }), "windows a write may start in; unset means any time"),
          freeze: list(object({ from: string("first day, YYYY-MM-DD", { required: true, pattern: DATE }), to: string("last day, YYYY-MM-DD", { required: true, pattern: DATE }), reason: string("why") }, "one freeze"), "dates no write may start on"),
          hosts: list(infraRef("ssh host"), "ssh hosts the environment runs on"),
          aws: infraRef("AWS profile of the environment's account"),
        },
        "one environment",
      ),
      "environments keyed by name",
    ),
    targets: list(
      object(
        {
          name: string("target name the secrets and the skill use", { required: true }),
          repo: string("repos[].path the target builds from", { required: true }),
          kind: string("jenkins-promote: a Jenkins job deploys an image by SHA; amplify-pointer: a Jenkins job moves a branch an Amplify app builds", { required: true, values: ["jenkins-promote", "amplify-pointer"] }),
          jenkins: infraRef("Jenkins the job runs on"),
          job: string("Jenkins job path that promotes the target"),
          app: string("Amplify app id"),
          branch: string("Amplify branch; <env> stands for the job's environment value"),
          env_param: string("job parameter that names the environment"),
          sha_param: string("job parameter that takes the SHA or image tag"),
          confirm_param: string("job parameter a prod run must set"),
          select: mapOf(string("value"), "job parameters this map always sets, such as the project or app"),
          envs: { ...mapOf(string("a deploy.environments key"), "the job's environment value keyed to the environment it deploys"), required: true },
        },
        "one deploy target",
      ),
      "what devops can promote",
    ),
    secrets: list(
      object(
        {
          target: string("deploy.targets name that reads it", { required: true }),
          env: string("deploy.environments key", { required: true }),
          source: string("pass:<path under the pass store root>; never the value", { required: true, pattern: `^(?:pass:\\S+|${VERIFY})$` }),
          sync: string("jenkins-credential:<id> or ssm:<name> the source is synced to", { required: true, pattern: `^(?:(?:jenkins-credential|ssm):\\S+|${VERIFY})$` }),
          aws: infraRef("AWS profile an ssm sync writes with, when not the environment's"),
        },
        "one secret source and the place it is synced to",
      ),
      "secret sources paired with their sync targets, names only",
    ),
    health: list(object({ env: string("deploy.environments key", { required: true }), url: string("URL that answers when the environment is up", { required: true }) }, "one health check"), "health URLs per environment"),
    rollback: string("how a bad release is undone, and who runs it"),
    gotchas: list(string("one trap"), "deploy traps the repositories do not reveal"),
  },
  "how the project ships: references only, never secret values",
);

export const INFRA_SCHEMA = object(
  {
    $schema: string(`the JSON Schema editors check infra.json against: ${INFRA_SCHEMA_REF}`),
    jenkins: mapOf(
      object(
        {
          url: string("base URL, with no user or token in it", { required: true, pattern: "^https?://[^\\s/@]+(?:/\\S*)?$" }),
          credentials_file: string("path of the file that holds the API user and token, ~/ allowed; never the token itself", { required: true }),
        },
        "one Jenkins server",
      ),
      "Jenkins servers keyed by name",
    ),
    ssh: mapOf(object({ tier: string("prod, staging or dev: the highest environment the host serves", { required: true, values: TIERS }) }, "one ssh alias from ~/.ssh/config"), "ssh host aliases keyed by alias"),
    aws: mapOf(object({ account_id: string("12-digit account id", { required: true, pattern: "^\\d{12}$" }), region: string("default region", { required: true }) }, "one AWS CLI profile"), "AWS CLI profiles keyed by profile name"),
    pass: object({ root: string("pass store directory, ~/ allowed", { required: true }) }, "the pass store"),
  },
  "infrastructure several maps share: names and paths only",
);

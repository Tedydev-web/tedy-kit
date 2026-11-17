export const INFRA = {
  $schema: "./infra.schema.json",
  jenkins: { ci: { url: "https://ci.example.com", credentials_file: "~/secrets/ci-credentials.csv" } },
  ssh: { "dev-box": { tier: "dev" }, "prod-box": { tier: "prod" } },
  aws: { shop_aws: { account_id: "123456789012", region: "ap-southeast-1" } },
  pass: { root: "~/.password-store" },
};

export const DEPLOY = {
  release_model: "Trunk builds once per SHA and deploys dev; staging and prod move only through the promote job",
  owner: { ci_cd: "Sam", prod_release: "user" },
  timezone: "Asia/Saigon",
  environments: {
    dev: { tier: "dev", approval: "none", hosts: ["infra:dev-box"], aws: "infra:shop_aws" },
    staging: { tier: "staging", approval: "ask", aws: "infra:shop_aws" },
    prod: { tier: "prod", approval: "ask", allowed_hours: ["Mon-Thu 09:00-16:00"], freeze: [{ from: "2026-12-24", to: "2026-12-26", reason: "holiday" }], hosts: ["infra:prod-box"], aws: "infra:shop_aws" },
  },
  targets: [
    { name: "shop-api", repo: "api", kind: "jenkins-promote", jenkins: "infra:ci", job: "Shop/api-promote", env_param: "PROMOTE_TO", sha_param: "IMAGE_TAG", confirm_param: "CONFIRM_PROD", select: { PROJECT: "shop" }, envs: { dev: "dev", staging: "staging", main: "prod" } },
    { name: "shop-web", repo: "fe", kind: "amplify-pointer", jenkins: "infra:ci", job: "Shop/web-promote", app: "d000example", branch: "deploy/<env>", env_param: "PROMOTE_TO", sha_param: "SHA", confirm_param: "CONFIRM_PROD", select: { APPS: "shop" }, envs: { dev: "dev", staging: "staging", prod: "prod" } },
  ],
  secrets: [
    { target: "shop-api", env: "dev", source: "pass:projects/shop-api/.env.dev.pass.gpg", sync: "jenkins-credential:shop-api-env-dev" },
    { target: "shop-web", env: "prod", source: "pass:projects/amplify-app/shop/prod/dotenv.pass.gpg", sync: "ssm:/amplify-app/shop/prod/dotenv", aws: "infra:shop_aws" },
  ],
  health: [{ env: "dev", url: "https://api-dev.example.com/health" }],
  rollback: "Promote the previous SHA through the same job; tell the user the SHA, and the user runs it",
  gotchas: ["Each promote is a full outage of that project; one project per prod run"],
};

export const BASE = { name: "shop", paths: ["/w/shop"], repos: [{ path: "fe", role: "FE" }, { path: "api", role: "BE" }], language: { pr_review: "en" }, prd: false, figma: false, tracker: false };

export const clone = (value) => JSON.parse(JSON.stringify(value));

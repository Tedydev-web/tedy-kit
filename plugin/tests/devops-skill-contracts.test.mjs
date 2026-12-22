import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const PLUGIN = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, PLUGIN), "utf8");
const skill = () => read("skills/devops/SKILL.md");
const operate = () => read("skills/devops/references/operate.md");
const section = (text, heading) => {
  const start = text.indexOf(heading);
  assert.ok(start >= 0, heading);
  const next = text.indexOf("\n## ", start + heading.length);
  return text.slice(start, next < 0 ? undefined : next);
};

test("/tedy:devops is a model-invocable role skill with six modes, each pointing at its method file", () => {
  const text = skill();
  assert.match(text, /^name: devops$/m);
  assert.doesNotMatch(text, /^disable-model-invocation:/m);
  assert.match(text, /^argument-hint: ".*assess.*design.*build.*operate.*review.*incident.*"$/m);
  const modes = section(text, "## Modes");
  for (const [mode, file] of [["assess", "assess-method.md"], ["design", "architecture-method.md"], ["build", "validators.md"], ["operate", "operate.md"], ["review", "validators.md"], ["incident", "incident.md"]]) {
    assert.match(modes, new RegExp(`^- \\*\\*${mode}\\b[^\\n]*\`references/${file.replace(".", "\\.")}\``, "m"), mode);
  }
});

test("every reference the devops skill or its operate procedure names exists", () => {
  for (const text of [skill(), operate()]) {
    for (const [, file] of text.matchAll(/`references\/([\w.-]+\.md)`/g)) assert.ok(existsSync(new URL(`skills/devops/references/${file}`, PLUGIN)), file);
  }
  assert.match(read("skills/devops/references/index.md"), /\| `operate\.md` \|/);
});

test("devops takes project facts only from the map's deploy block, infra.json and the profile's devops-standards.md, routed by the reference index", () => {
  const context = skill().split("\n").find((line) => line.startsWith("1. **Context.**")) ?? "";
  for (const phrase of ["project-map.mjs resolve", "`deploy` block", "`infra.json`", "profile.mjs path projects/<map>/devops-standards.md", "`references/index.md`", "`references/team-standards.md`", "only the stack and provider files"]) assert.ok(context.includes(phrase), phrase);
  assert.match(section(skill(), "## Iron laws"), /never from memory or another project/);
});

test("operate runs every infra command through infra-run.mjs as a plain Bash command, each write a quoted preview and one approval", () => {
  const text = operate();
  assert.match(text, /node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/infra-run\.mjs (?:read|preview|run|input) <map>\/<env>/);
  for (const verb of ["read", "preview", "run", "input"]) assert.match(text, new RegExp(`infra-run\\.mjs ${verb} `), verb);
  assert.match(text, /never from a context-mode tool/);
  assert.match(text, /quote(?:s|d)? .*environment, tier, argv, preview hash and SHAs verbatim/i);
  assert.match(text, /Stage the `run --preview <hash>` command with `outbox\.mjs stage --cmd "<cmd>"`.*confirm once through one `\[AP-<8hex>\]` `AskUserQuestion` card/);
  for (const command of ["status", "triage", "drift", "go-no-go", "plan promote", "backup-check", "promote", "secret set"]) assert.match(text, new RegExp(`^\\| \`${command}\\b`, "m"), command);
  assert.match(text, /names only/);
  const status = text.split("\n").find((line) => line.startsWith("| `status ")) ?? "";
  assert.match(status, /`jenkins-promote`.*jenkins last-build <job>/);
  assert.match(status, /`amplify-pointer`.*aws amplify list-jobs --app-id <app> --branch-name <branch>.*`SUCCEED`.*commitId/);
  assert.match(status, /`jenkins-multibranch`: `read --sha <sha> -- jenkins last-build <job>\/<branch>`.*`-p <confirm_param>=true` on prod.*`revision matches --sha` or `revision differs from --sha`.*`live:` line of `preview <map>\/<env> --sha <branch head> -- <trigger>`.*git ls-remote origin refs\/heads\/<branch>/);
  assert.match(section(text, "### Promote"), /A `jenkins-multibranch` run only queues a build, and the build number it prints .* is the confirmation.*until it shows build `#<n>` as `SUCCESS` with `revision matches --sha`\. A run that printed no number .*failed build never shows.* is a failed check to report/);
  const plan = text.split("\n").find((line) => line.startsWith("| `plan promote ")) ?? "";
  assert.match(plan, /`jenkins-multibranch` it is `jenkins build <job>\/<branch> -p <select…>`.*branch head.*its rollback is the map's `deploy\.rollback`/);
  const secret = section(text, "### Secret set");
  assert.match(secret, /No pair: propose one from the repository's Jenkinsfile and the pass store's entry names/);
  assert.match(secret, /folder credential store of the target's job, then of each parent folder, then in the system store, and writes only when exactly one store holds it/);
  assert.match(secret, /`pass:<store file>` with the file's `\.gpg`, whose `<entry>` below is that path without `pass:` and `\.gpg`/);
  assert.match(secret, /`pass git ls-files <folder>`, dotfile entries such as `\.env\.dev\.pass\.gpg` included.*`pass ls <name>` or `pass show <name>` prints a value/);
  assert.doesNotMatch(text, /--profile /);
});

test("every operate run ends with a Change / Verify / Rollback report, and every promote with a smoke check", () => {
  const text = operate();
  assert.match(text, /Change \/ Verify \/ Rollback/);
  assert.match(text, /^## Report$/m);
  for (const heading of ["Change", "Verify", "Rollback"]) assert.match(section(text, "## Report"), new RegExp(`\\*\\*${heading}\\*\\*`), heading);
  assert.match(text, /Every promote is followed by a smoke check/);
  assert.match(text, /the map's `deploy\.health`/);
});

test("on a prod-tier or unknown target, IAM changes, destroys, DNS record changes and host file edits are drafted for the user to run", () => {
  for (const text of [section(skill(), "## Iron laws"), operate()]) {
    for (const kind of ["IAM", "destroy", "DNS record", "host file edit"]) assert.match(text, new RegExp(kind), kind);
    assert.match(text, /draft the exact command and its preview for the user to run by hand/i);
  }
});

test("the secret set input file is filled by the user and reaches only the runner's --input", () => {
  const text = operate();
  assert.match(text, /infra-run\.mjs input <map>\/<env> -- pass insert -m <entry>/);
  assert.match(text, /never read, list or copy it/);
  assert.match(text, /--input <file>/);
  assert.match(text, /git -C <store> push/);
});

test("build makes draft PRs through the dev flow, proves each artifact with its validator, and never applies", () => {
  const build = skill().split("\n").find((line) => line.startsWith("- **build**")) ?? "";
  for (const phrase of ["`/tedy:dev`", "draft PR", "`references/validators.md`", "Never apply", "lens `infra`"]) assert.ok(build.includes(phrase), phrase);
});

test("review is an infra lens the reviewer agent runs for review-pr and dev, and devops never posts", () => {
  const review = skill().split("\n").find((line) => line.startsWith("- **review**")) ?? "";
  assert.ok(review.includes("lens `infra`"));
  assert.ok(review.includes("`/tedy:review-pr`"));
  const agent = read("agents/reviewer.md");
  assert.match(agent, /^description: .*\(spec, bugs, standards or infra\)/m);
  assert.match(agent, /^- `lens`: `spec`, `bugs`, `standards` or `infra`\.$/m);
  assert.match(agent, /^- \*\*infra\*\*: .*<plugin>\/skills\/devops\/references\/index\.md/m);
  const checks = read("skills/review-pr/references/stack-checks.md");
  assert.match(checks.slice(checks.indexOf("## Lens threshold"), checks.indexOf("## Pre-pass")), /also gets lens `infra`/);
  const step = read("skills/review-pr/SKILL.md").split("\n").find((line) => line.startsWith("6. **Independent lenses.**")) ?? "";
  assert.match(step, /`infra`/);
});

test("devops runs inline like the other roles and is registered where the other skills are", () => {
  const notThis = section(skill(), "## Not this skill");
  assert.ok(notThis.includes("Work for another role: name it in the reply and ask with `AskUserQuestion` whether to run that skill now."));
  assert.match(read("shared/decision-points.md"), /`tedy:devops`/);
  const readme = readFileSync(new URL("../README.md", PLUGIN), "utf8");
  assert.match(readme, /^\| `\/tedy:devops /m);
});

const architecture = () => read("skills/devops/references/architecture-method.md");
const REFERENCE_SHAPE = ["## Decision table", "## Checklist", "## Model mistakes", "## Validators", "## Live sources"];
const headings = (text) => text.split("\n").filter((line) => line.startsWith("## "));

test("design states one cost rule in the skill and its method: live-priced with source and date, or \"unverified, to price\" with the command or page that prices it, never a bare number", () => {
  const unpriced = /"unverified, to price" with the command or page that prices it/;
  const design = skill().split("\n").find((line) => line.startsWith("- **design**")) ?? "";
  assert.match(design, /live-priced with its source and date/);
  assert.match(design, unpriced);
  assert.match(design, /never a bare number/);
  assert.match(section(skill(), "## Iron laws"), /^7\. .*or marked unverified with the read that settles it/m);
  const method = architecture();
  const cost = method.split("\n").find((line) => line.startsWith("| Cost per option |")) ?? "";
  for (const text of [cost, section(method, "## Checklist"), section(method, "## Model mistakes")]) assert.match(text, /never a bare number|bare number/, text);
  for (const text of [cost, section(method, "## Checklist"), method.split("\n").find((line) => line.startsWith("| Prices |")) ?? ""]) assert.match(text, unpriced, text);
  assert.deepEqual(headings(method), REFERENCE_SHAPE);
});

test("leaving Swarm or Compose is provider-neutral: on-prem, a VPS or any cloud, an unknown provider is asked for, and AWS is one case", () => {
  const method = architecture();
  const row = method.split("\n").find((line) => line.startsWith("| Moving off Swarm or plain Compose")) ?? "";
  assert.doesNotMatch(row, /^\| Moving off Swarm or plain Compose on AWS/);
  for (const phrase of ["on-prem", "a VPS", "any cloud", "provider is unknown", "ask for it", "managed container runtime", "AWS: ECS Fargate before EKS", "`gcp-cloud-run.md`"]) assert.ok(row.includes(phrase), phrase);
  assert.match(section(method, "## Checklist"), /provider is named or asked for/);
  assert.match(section(method, "## Model mistakes"), /Assuming the hosts are on AWS/);
  for (const text of [method.split("\n").find((line) => line.startsWith("| Prices |")) ?? "", section(method, "## Live sources")]) assert.match(text, /the provider's pricing/i, text);
  assert.ok(existsSync(new URL("skills/devops/references/gcp-cloud-run.md", PLUGIN)));
  assert.deepEqual(headings(method), REFERENCE_SHAPE);
});

test("assess of one CI/CD setup serving several products writes one finding per shared cause, lists the products in it, and splits status only where they differ", () => {
  const method = read("skills/devops/references/assess-method.md");
  const row = method.split("\n").find((line) => line.startsWith("| Shared CI or deploy code |")) ?? "";
  for (const phrase of ["several products", "one finding per shared cause", "lists the affected products", "per product only where the products differ"]) assert.ok(row.includes(phrase), phrase);
  assert.match(method.split("\n").find((line) => line.startsWith("| Status per item |")) ?? "", /per product where a shared finding's products differ/);
  assert.match(section(method, "## Model mistakes"), /once per product/);
  assert.deepEqual(headings(method), REFERENCE_SHAPE);
});
